package main

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os/exec"
	"strings"
	"time"
)

type fixture struct {
	config
	start time.Time
	// The latest run of each tail, and the cable end ids met so far (external id → id).
	runs map[string]runView
	ids  map[string]string
}

func (f *fixture) logf(format string, a ...any) {
	fmt.Printf("[%6.1fs] %s\n", time.Since(f.start).Seconds(), fmt.Sprintf(format, a...))
}

func (f *fixture) run() error {
	f.runs, f.ids = map[string]runView{}, map[string]string{}
	f.logf("site %s · sim %s · mapper %s", f.site, f.sim, f.mapper)
	var me struct {
		Target   string `json:"target"`
		TargetOK bool   `json:"target_ok"`
	}
	if err := f.call("GET", f.sim+"/sim/v1/me", nil, nil, &me); err != nil {
		return fmt.Errorf("sim-server: %w", err)
	}
	if !me.TargetOK {
		return fmt.Errorf("sim-server does not reach mapper-server (%s)", me.Target)
	}
	if !f.dryRun {
		// The people first: taking devices off goes through the app as the one who installed them.
		if err := f.users(); err != nil {
			return err
		}
	}
	if err := f.reset(); err != nil || f.dryRun || f.resetOnly {
		return err
	}
	for _, step := range []func() error{f.makeSite, f.devices, f.install, f.tell} {
		if err := step(); err != nil {
			return err
		}
	}
	return f.check()
}

// ---------------------------------------------------------------------------
// Reset
// ---------------------------------------------------------------------------

// reset takes the fixture's devices off the site, deletes its domain on mapper-server (one SQL
// transaction) and the site on sim-server.
func (f *fixture) reset() error {
	f.logf("reset: take the fixture devices off")
	for _, e := range ends() {
		var a struct {
			Assignment *struct {
				User *user `json:"user"`
			} `json:"assignment"`
		}
		// Read with the mapping key (sim-server's own), so a dry run needs no app user.
		err := f.call("GET", f.mapper+"/api/v1/devices/"+e.mac+"/assignment", f.mapping(), nil, &a)
		if isStatus(err, 404) || a.Assignment == nil {
			continue
		}
		if err != nil {
			return err
		}
		who := headInstaller
		if a.Assignment.User != nil && strings.HasPrefix(a.Assignment.User.ID, "qa-fx-") {
			who = a.Assignment.User.ID
		}
		if f.dryRun {
			f.logf("  %s (%s) is installed by %s: would take it off", e.mac, e.id, who)
			continue
		}
		if err := f.call("DELETE", f.app(who, "devices/"+e.mac+"/assignment"), nil, nil, nil); err != nil {
			return fmt.Errorf("take %s off: %w", e.mac, err)
		}
		f.logf("  %s (%s) off, as %s", e.mac, e.id, who)
	}
	finish := "COMMIT"
	if f.dryRun {
		finish = "ROLLBACK"
	}
	f.logf("reset: delete domain %s on mapper-server (%s)", f.site, finish)
	cmd := exec.Command("docker", "exec", "-i", f.pg, "psql", "-U", "mapper", "-d", "mapper",
		"-X", "-q", "-At", "-F", " ", "-v", "site="+f.site, "-v", "finish="+finish)
	cmd.Stdin = strings.NewReader(resetSQL)
	out, err := cmd.CombinedOutput()
	for _, l := range strings.Split(strings.TrimSpace(string(out)), "\n") {
		if l != "" {
			f.logf("  %s", l)
		}
	}
	if err != nil {
		return fmt.Errorf("reset SQL: %w", err)
	}
	if f.dryRun {
		f.logf("dry run: rolled back, nothing deleted")
		return nil
	}
	err = f.call("DELETE", f.sim+"/sim/v1/sites/"+f.site+"?force=true", nil, nil, nil)
	if err != nil && !isStatus(err, 404) {
		return fmt.Errorf("delete sim site: %w", err)
	}
	f.logf("reset: sim site %s deleted", f.site)
	return nil
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

// users signs the eight people in (sim-server makes the app user with its first token).
func (f *fixture) users() error {
	for _, p := range people {
		ttl, renew := 3600, true
		body := map[string]any{"name": p.Name, "ttl_s": ttl, "auto_renew": renew}
		if err := f.call("POST", f.sim+"/sim/v1/app/users/"+p.ID+"/token", nil, body, nil); err != nil {
			return fmt.Errorf("token for %s: %w", p.ID, err)
		}
	}
	f.logf("users: %d signed in (%s … %s)", len(people), people[0].Name, people[len(people)-1].Name)
	return nil
}

func (f *fixture) makeSite() error {
	if err := f.call("POST", f.sim+"/sim/v1/sites", nil, siteBody(f.site), nil); err != nil {
		return fmt.Errorf("create sim site: %w", err)
	}
	f.logf("site: %s made with %d lines", f.site, len(lines))
	return nil
}

type simDevice struct {
	MAC        string `json:"mac"`
	State      string `json:"state"`
	Phase      string `json:"phase"`
	HasToken   bool   `json:"has_token"`
	CtConfigOK *bool  `json:"ct_config_ok"`
}

// devices makes the fixture's devices (once) and approves the ones still waiting to join.
func (f *fixture) devices() error {
	made := 0
	for _, e := range ends() {
		var d simDevice
		err := f.call("GET", f.sim+"/sim/v1/devices/"+e.mac, nil, nil, &d)
		if isStatus(err, 404) {
			err = f.call("POST", f.sim+"/sim/v1/devices", nil, map[string]any{"mac": e.mac, "label": "FX " + e.id}, &d)
			made++
		}
		if err != nil {
			return fmt.Errorf("device %s: %w", e.mac, err)
		}
	}
	f.logf("devices: %d made, %d kept", made, len(ends())-made)
	for _, e := range ends() {
		err := f.until("device "+e.mac+" joins", 60*time.Second, func() (bool, error) {
			var d simDevice
			if err := f.call("GET", f.sim+"/sim/v1/devices/"+e.mac, nil, nil, &d); err != nil {
				return false, err
			}
			if d.HasToken && d.State == "online" {
				return true, nil
			}
			if d.HasToken {
				return false, nil
			}
			err := f.call("POST", f.mapper+"/api/v1/admin/pending-devices/"+e.mac+"/approve", f.admin(), map[string]any{"name": "FX " + e.id}, nil)
			if err != nil && !isStatus(err, 404) {
				return false, err
			}
			if err == nil {
				f.logf("  %s approved as FX %s", e.mac, e.id)
			}
			return false, nil
		})
		if err != nil {
			return err
		}
	}
	f.logf("devices: all %d online", len(ends()))
	return nil
}

// install assigns each device to its cable end in the app: heads by the head installer, each
// tail by the person who runs it first.
func (f *fixture) install() error {
	for _, e := range ends() {
		who := headInstaller
		if e.side == "tail" {
			who = installer(e.id)
		}
		var ch []map[string]any
		for c := 1; c <= e.phases; c++ {
			ch = append(ch, map[string]any{"channel": c, "ct": ctModel})
		}
		body := map[string]any{
			"domain":     map[string]any{"external_id": f.site, "name": "QA Fixture"},
			"side":       e.side,
			"cable_ends": []map[string]any{{"external_id": e.id, "name": e.id, "channels": ch}},
		}
		if err := f.call("PUT", f.app(who, "devices/"+e.mac+"/assignment"), nil, body, nil); err != nil {
			return fmt.Errorf("install %s on %s: %w", e.mac, e.id, err)
		}
	}
	f.logf("install: %d cable ends installed", len(ends()))
	for _, e := range ends() {
		err := f.until(e.mac+" takes its CTs", 60*time.Second, func() (bool, error) {
			var d simDevice
			if err := f.call("GET", f.sim+"/sim/v1/devices/"+e.mac, nil, nil, &d); err != nil {
				return false, err
			}
			return d.State == "online" && d.CtConfigOK != nil && *d.CtConfigOK, nil
		})
		if err != nil {
			return err
		}
	}
	f.logf("install: every device has its CTs")
	return nil
}

type endInfo struct {
	ID         string `json:"id"`
	ExternalID string `json:"external_id"`
}

type runView struct {
	ID     string  `json:"id"`
	State  string  `json:"state"`
	Reason *string `json:"failure_reason"`
	Result *struct {
		Ends []struct {
			CableEnd endInfo  `json:"cable_end"`
			Outcome  string   `json:"outcome"`
			Matched  *endInfo `json:"matched_end"`
			Reason   *string  `json:"reason"`
		} `json:"ends"`
	} `json:"result"`
}

// tell plays the story.
func (f *fixture) tell() error {
	for i, s := range story {
		p := person(s.who)
		label := fmt.Sprintf("%2d/%d %s %s %s", i+1, len(story), p.Name, s.do, s.tail)
		var err error
		switch s.do {
		case "run":
			err = f.runTail(label, s)
		case "confirm", "reject":
			r := f.runs[s.tail]
			body := map[string]any{"run_id": r.ID}
			if s.note != "" {
				body["note"] = s.note
			}
			err = f.call("POST", f.app(s.who, "domains/"+f.site+"/results/"+f.ids[s.tail]+"/"+s.do), nil, body, nil)
			if err == nil {
				f.logf("%s: done (run %s)", label, short(r.ID))
			}
		case "replace":
			err = f.replace(label, s)
		case "clear":
			err = f.clear(label, s)
		default:
			err = fmt.Errorf("unknown step %q", s.do)
		}
		if err != nil {
			return fmt.Errorf("%s: %w", label, err)
		}
	}
	return nil
}

func (f *fixture) runTail(label string, s step) error {
	var r runView
	body := map[string]any{"request_id": uuid(), "tail_device_ids": []string{endByID(s.tail).mac}}
	if err := f.call("POST", f.app(s.who, "domains/"+f.site+"/runs"), nil, body, &r); err != nil {
		return err
	}
	err := f.until("run "+short(r.ID), 120*time.Second, func() (bool, error) {
		if err := f.call("GET", f.app(s.who, "domains/"+f.site+"/runs/"+r.ID), nil, nil, &r); err != nil {
			return false, err
		}
		return r.State == "done" || r.State == "failed" || r.State == "cancelled", nil
	})
	if err != nil {
		return err
	}
	if r.State != "done" || r.Result == nil || len(r.Result.Ends) == 0 {
		reason := ""
		if r.Reason != nil {
			reason = *r.Reason
		}
		return fmt.Errorf("run %s ended %s %s", short(r.ID), r.State, reason)
	}
	// The answer lists every cable end of the run (the heads too): this tail's line is the story's.
	what := ""
	for _, e := range r.Result.Ends {
		f.ids[e.CableEnd.ExternalID] = e.CableEnd.ID
		if e.CableEnd.ExternalID != s.tail {
			continue
		}
		what = e.Outcome
		if e.Matched != nil {
			what += " " + e.Matched.ExternalID
		}
		if e.Reason != nil {
			what += " (" + *e.Reason + ")"
		}
	}
	if what == "" {
		return fmt.Errorf("run %s has no answer for %s", short(r.ID), s.tail)
	}
	f.runs[s.tail] = r
	f.logf("%s: run %s → %s", label, short(r.ID), what)
	return nil
}

type detail struct {
	Confirmed *struct {
		ID string `json:"id"`
	} `json:"confirmed"`
	ConflictWith []struct {
		ID string `json:"id"`
	} `json:"conflict_with"`
	WouldReplace []struct {
		ID string `json:"id"`
	} `json:"would_replace"`
	MatchedEnd *endInfo `json:"matched_end"`
}

// replace confirms the tail's latest run over the results it conflicts with (the app's Replace).
func (f *fixture) replace(label string, s step) error {
	var d detail
	if err := f.call("GET", f.app(s.who, "domains/"+f.site+"/results/"+f.ids[s.tail]), nil, nil, &d); err != nil {
		return err
	}
	var ids []string
	for _, c := range append(d.WouldReplace, d.ConflictWith...) {
		if !contains(ids, c.ID) {
			ids = append(ids, c.ID)
		}
	}
	if d.MatchedEnd == nil || len(ids) == 0 {
		return errors.New("nothing to replace: the run found no head held by another result")
	}
	r := f.runs[s.tail]
	body := map[string]any{"run_id": r.ID, "matched_end_id": d.MatchedEnd.ID, "replaces": ids, "note": s.note}
	if err := f.call("POST", f.app(s.who, "domains/"+f.site+"/results/"+f.ids[s.tail]+"/replace"), nil, body, nil); err != nil {
		return err
	}
	f.logf("%s: %s now holds %s, %d result(s) replaced", label, s.tail, d.MatchedEnd.ExternalID, len(ids))
	return nil
}

// clear is Feed Portal's Clear of the tail's confirmed result (admin key).
func (f *fixture) clear(label string, s step) error {
	var d detail
	if err := f.call("GET", f.app(s.who, "domains/"+f.site+"/results/"+f.ids[s.tail]), nil, nil, &d); err != nil {
		return err
	}
	if d.Confirmed == nil {
		return errors.New("nothing confirmed to clear")
	}
	p := person(s.who)
	body := map[string]any{"result_id": d.Confirmed.ID, "note": s.note, "user": map[string]any{"id": p.ID, "name": p.Name}}
	if err := f.call("POST", f.mapper+"/api/v1/admin/domains/"+f.site+"/results/"+f.ids[s.tail]+"/clear", f.admin(), body, nil); err != nil {
		return err
	}
	f.logf("%s: cleared in the portal", label)
	return nil
}

// ---------------------------------------------------------------------------
// Check
// ---------------------------------------------------------------------------

type resultRow struct {
	CableEnd struct {
		ExternalID string `json:"external_id"`
		Side       string `json:"side"`
	} `json:"cable_end"`
	Status   string   `json:"status"`
	Reason   *string  `json:"reason"`
	Matched  *endInfo `json:"matched_end"`
	Replaced bool     `json:"replaced"`
	Cleared  bool     `json:"cleared"`
	Rejected bool     `json:"rejected"`
	Conflict bool     `json:"conflict"`
}

// check reads the Results board and compares each tail with what the story must leave.
func (f *fixture) check() error {
	var list struct {
		Counts map[string]int `json:"counts"`
		Ends   []resultRow    `json:"ends"`
	}
	if err := f.call("GET", f.app(headInstaller, "domains/"+f.site+"/results"), nil, nil, &list); err != nil {
		return err
	}
	f.logf("results board:")
	bad := 0
	for _, r := range list.Ends {
		got := want{status: r.Status}
		if r.Reason != nil {
			got.reason = *r.Reason
		}
		if r.Matched != nil {
			got.matched = r.Matched.ExternalID
		}
		switch {
		case r.Cleared:
			got.flag = "cleared"
		case r.Replaced:
			got.flag = "replaced"
		case r.Rejected:
			got.flag = "rejected"
		}
		mark := " "
		if r.CableEnd.Side == "tail" {
			if w, ok := wants[r.CableEnd.ExternalID]; !ok || w != got {
				mark, bad = "✗", bad+1
				f.logf("  %s %-6s %-12s %-18s %-6s %s   want %+v", mark, r.CableEnd.ExternalID, got.status, got.reason, got.matched, got.flag, w)
				continue
			}
			mark = "✓"
		}
		f.logf("  %s %-6s %-12s %-18s %-6s %s", mark, r.CableEnd.ExternalID, got.status, got.reason, got.matched, got.flag)
	}
	f.logf("counts: %v", list.Counts)
	if bad > 0 {
		return fmt.Errorf("%d tail(s) do not read as the fixture wants", bad)
	}
	f.logf("done: every tail reads as it should")
	return nil
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

// app is an app API URL as a fixture person, through sim-server's proxy.
func (f *fixture) app(who, path string) string {
	return f.sim + "/app/u/" + url.PathEscape(who) + "/api/v1/" + path
}

func (f *fixture) mapping() map[string]string {
	return map[string]string{"Authorization": "Bearer " + f.mappingKey}
}

func (f *fixture) admin() map[string]string {
	return map[string]string{"Authorization": "Bearer " + f.adminKey}
}

type httpError struct {
	status int
	body   string
}

func (e *httpError) Error() string {
	return fmt.Sprintf("HTTP %d: %s", e.status, strings.TrimSpace(e.body))
}

func isStatus(err error, status int) bool {
	var h *httpError
	return errors.As(err, &h) && h.status == status
}

var client = &http.Client{Timeout: 30 * time.Second}

func (f *fixture) call(method, u string, headers map[string]string, body, out any) error {
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, u, rd)
	if err != nil {
		return err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	req.Header.Set("X-Requested-With", "sim-web")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	if resp.StatusCode >= 300 {
		return &httpError{resp.StatusCode, string(b)}
	}
	if out != nil && len(b) > 0 {
		return json.Unmarshal(b, out)
	}
	return nil
}

func (f *fixture) until(what string, limit time.Duration, ok func() (bool, error)) error {
	end := time.Now().Add(limit)
	for {
		done, err := ok()
		if err != nil {
			return fmt.Errorf("%s: %w", what, err)
		}
		if done {
			return nil
		}
		if time.Now().After(end) {
			return fmt.Errorf("%s: not within %s", what, limit)
		}
		time.Sleep(500 * time.Millisecond)
	}
}

func uuid() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:])
}

func short(id string) string {
	if len(id) > 13 {
		return id[:13]
	}
	return id
}

func contains(xs []string, x string) bool {
	for _, y := range xs {
		if y == x {
			return true
		}
	}
	return false
}
