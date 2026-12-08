//go:build e2e

// The protocol check: simulated devices against a running mapper-server, each
// message and fault answered as device-protocol says. Run it after the protocol
// or the server changes:
//
//	go test -tags e2e -v ./e2e/
//
// E2E_TARGET (default http://localhost:8081), E2E_MAPPING_KEY and
// E2E_ADMIN_KEY (the dev keys by default). The admin key only stands in for an
// admin approving devices in the portal; the sim-server never holds one.
package e2e

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"feed-mapper-sim/internal/mapper"
	"feed-mapper-sim/internal/simdevice"
	"feed-mapper-sim/internal/sources"
)

func env(name, def string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return def
}

var (
	target     = env("E2E_TARGET", "http://localhost:8081")
	mappingKey = env("E2E_MAPPING_KEY", "dev-mapping-key-0001")
	adminKey   = env("E2E_ADMIN_KEY", "dev-admin-key-00001")
)

// --- HTTP -------------------------------------------------------------------

func call(t *testing.T, method, path, auth string, body any) (int, map[string]any) {
	t.Helper()
	var r io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		r = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, target+"/api/v1"+path, r)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+auth)
	req.Header.Set("X-Operator", "sim e2e")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("%s %s: %v", method, path, err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	var out map[string]any
	if len(raw) > 0 && raw[0] == '{' {
		_ = json.Unmarshal(raw, &out)
	}
	if out == nil {
		out = map[string]any{"_raw": string(raw)}
	}
	return resp.StatusCode, out
}

func must(t *testing.T, method, path, auth string, body any, want ...int) map[string]any {
	t.Helper()
	code, out := call(t, method, path, auth, body)
	for _, w := range want {
		if code == w {
			return out
		}
	}
	t.Fatalf("%s %s: HTTP %d %v", method, path, code, out)
	return nil
}

func randHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return strings.ToUpper(fmt.Sprintf("%x", b))
}

func waitFor(t *testing.T, what string, timeout time.Duration, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if ok() {
			return
		}
		time.Sleep(200 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

// --- devices ----------------------------------------------------------------

type recorder struct {
	mu     sync.Mutex
	events []simdevice.TraceEvent
}

func (r *recorder) add(e simdevice.TraceEvent) {
	r.mu.Lock()
	r.events = append(r.events, e)
	r.mu.Unlock()
}

// count of events of kind (in or out) whose message contains substr.
func (r *recorder) count(dir, kind, substr string) int {
	r.mu.Lock()
	defer r.mu.Unlock()
	n := 0
	for _, e := range r.events {
		if e.Dir == dir && e.Kind == kind && strings.Contains(string(e.Msg), substr) {
			n++
		}
	}
	return n
}

type simDev struct {
	*simdevice.Device
	rec *recorder
	mac string
}

// The signal sources of the check: one line per feeder, each varying in its
// own way. Devices read them while others are being started.
var (
	linesMu sync.Mutex
	lines   = map[string]*sources.Source{}
)

func line(name string) *sources.Source {
	linesMu.Lock()
	defer linesMu.Unlock()
	if l, ok := lines[name]; ok {
		return l
	}
	l := &sources.Source{Name: name, RmsA: 20}
	l.Defaults()
	lines[name] = l
	return l
}

// startDevice: channel 1 on the line source, with the device's own small error.
func startDevice(t *testing.T, client *mapper.Client, source string) *simDev {
	t.Helper()
	mac := "02-53-49-E2-" + randHex(1) + "-" + randHex(1)
	rec := &recorder{}
	line(source)
	cfg := simdevice.Config{
		MAC: mac, Power: true, Battery: 90,
		// Channel 1 on wire 1 of a cable end named after the source.
		Clamps: [3]*simdevice.Clamp{{Site: "e2e", Terminal: source, Slot: 1}},
		Errors: simdevice.DefaultErrors(mac),
	}
	d := simdevice.New(cfg, simdevice.Env{
		WSURL: client.DeviceWSURL(), CTMaxCurrent: client.MaxCurrent,
		Line:  func(c simdevice.Clamp) *simdevice.Line { return &simdevice.Line{Source: line(c.Terminal)} },
		Trace: rec.add, StatusOnChange: true,
	})
	d.Start()
	t.Cleanup(d.Stop)
	t.Cleanup(func() {
		if !t.Failed() {
			return
		}
		// What the device saw last, to see why.
		rec.mu.Lock()
		defer rec.mu.Unlock()
		from := max(0, len(rec.events)-30)
		for _, e := range rec.events[from:] {
			if e.Kind == "live" || e.Kind == "upload_chunk" {
				continue
			}
			t.Logf("%s %s %s %s %.160s", mac, e.Dir, e.Kind, e.Note, e.Msg)
		}
	})
	sd := &simDev{Device: d, rec: rec, mac: mac}
	// An admin approves it (the portal's Device approvals page).
	waitFor(t, mac+" asking to join", 10*time.Second, func() bool { return d.Snapshot().State == "awaiting_approval" })
	must(t, "POST", "/admin/pending-devices/"+mac+"/approve", adminKey, map[string]any{"name": "e2e " + mac}, 200)
	sd.waitOnline(t)
	return sd
}

func (d *simDev) waitOnline(t *testing.T) {
	t.Helper()
	waitFor(t, d.mac+" online", 15*time.Second, func() bool {
		s := d.Snapshot()
		return s.State == "online" && s.CtConfigOK != nil
	})
}

// --- the app's side ---------------------------------------------------------

type app struct {
	token, user, domain string
}

func newApp(t *testing.T, user, domain string) *app {
	out := must(t, "POST", "/auth/token", mappingKey, map[string]any{
		"user": map[string]any{"id": user, "name": "E2E " + user}, "domains": []string{domain}, "ttl_s": 3600,
	}, 200)
	return &app{token: out["token"].(string), user: user, domain: domain}
}

func (a *app) assign(t *testing.T, mac, side, end, ct string) {
	t.Helper()
	must(t, "PUT", "/devices/"+mac+"/assignment", a.token, map[string]any{
		"domain": map[string]any{"external_id": a.domain, "name": "Site " + a.domain},
		"side":   side,
		"cable_ends": []any{map[string]any{
			"external_id": end, "name": "Cable " + end, "phases": 1,
			"channels": []any{map[string]any{"channel": 1, "ct": ct}},
		}},
	}, 200, 201)
}

func (a *app) release(t *testing.T, mac string) {
	call(t, "DELETE", "/devices/"+mac+"/assignment", a.token, nil)
}

// run submits a run of these tails and waits until it ends.
func (a *app) run(t *testing.T, tails ...string) map[string]any {
	t.Helper()
	out := must(t, "POST", "/domains/"+a.domain+"/runs", a.token, map[string]any{
		"request_id":      fmt.Sprintf("%s-%s-%s-%s-%s", randHex(4), randHex(2), "4"+randHex(2)[1:], "8"+randHex(2)[1:], randHex(6)),
		"tail_device_ids": tails,
	}, 200, 202)
	id := out["id"].(string)
	var run map[string]any
	waitFor(t, "run "+id+" to end", 60*time.Second, func() bool {
		_, run = call(t, "GET", "/domains/"+a.domain+"/runs/"+id, a.token, nil)
		s, _ := run["state"].(string)
		return s == "done" || s == "failed" || s == "cancelled"
	})
	return run
}

// tailOutcome is the run's conclusion for the tail on mac: outcome and the
// device of the matched head.
func tailOutcome(run map[string]any, mac string) (string, string) {
	res, _ := run["result"].(map[string]any)
	ends, _ := res["ends"].([]any)
	for _, e := range ends {
		e := e.(map[string]any)
		ce := e["cable_end"].(map[string]any)
		if ce["side"] == "tail" && ce["device_id"] == mac {
			head := ""
			if m, ok := e["matched_end"].(map[string]any); ok {
				head, _ = m["device_id"].(string)
			}
			return e["outcome"].(string), head
		}
	}
	return "", ""
}

// --- the check --------------------------------------------------------------

func TestProtocol(t *testing.T) {
	client := mapper.New(target, mappingKey)
	tag := randHex(3)
	// Two feeders; the tail is on the second (each device reads it with its own error).
	h1 := startDevice(t, client, "E2E-"+tag+"-F1")
	h2 := startDevice(t, client, "E2E-"+tag+"-F2")
	tail := startDevice(t, client, "E2E-"+tag+"-F2")

	a := newApp(t, "e2e-"+strings.ToLower(tag), "E2E-"+tag)
	a.assign(t, h1.mac, "head", "F1", "FR008")
	a.assign(t, h2.mac, "head", "F2", "FR008")
	a.assign(t, tail.mac, "tail", "DB-1", "FR008")
	t.Cleanup(func() {
		for _, d := range []*simDev{tail, h1, h2} {
			a.release(t, d.mac)
		}
	})
	for _, d := range []*simDev{h1, h2, tail} {
		waitFor(t, d.mac+" ct_config with the CT", 10*time.Second, func() bool {
			return d.rec.count("in", "ct_config", "FR008") > 0 && d.rec.count("out", "ct_config_ack", `"ok":true`) >= 2
		})
	}

	expectMatch := func(t *testing.T) map[string]any {
		t.Helper()
		run := a.run(t, tail.mac)
		if run["state"] != "done" {
			t.Fatalf("run %v: %v %v", run["state"], run["failure_reason"], run["failure_detail"])
		}
		if outcome, head := tailOutcome(run, tail.mac); outcome != "matched" || head != h2.mac {
			t.Fatalf("tail: %s to %s, want matched to %s", outcome, head, h2.mac)
		}
		return run
	}

	t.Run("a run matches the tail to the head on its conductor", func(t *testing.T) {
		expectMatch(t)
		for _, d := range []*simDev{h1, h2, tail} {
			for _, k := range []struct{ dir, kind string }{
				{"in", "capture_prepare"}, {"out", "prepare_ack"}, {"in", "capture_start"},
				{"out", "capture_started"}, {"out", "upload_begin"}, {"in", "upload_ready"},
				{"out", "upload_end"}, {"in", "upload_ok"},
			} {
				if d.rec.count(k.dir, k.kind, "") == 0 {
					t.Errorf("%s: no %s %s", d.mac, k.dir, k.kind)
				}
			}
		}
	})

	t.Run("bad_crc: upload_retry crc_mismatch, then the upload goes through", func(t *testing.T) {
		tail.PushFault(simdevice.FaultBadCRC)
		expectMatch(t)
		if tail.rec.count("in", "upload_retry", "crc_mismatch") == 0 {
			t.Fatal("no upload_retry{crc_mismatch}")
		}
	})

	t.Run("prepare_busy: the server prepares the device again", func(t *testing.T) {
		before := tail.rec.count("in", "capture_prepare", "")
		tail.PushFault(simdevice.FaultPrepareBusy)
		expectMatch(t)
		if got := tail.rec.count("in", "capture_prepare", "") - before; got < 2 {
			t.Fatalf("capture_prepare sent %d times", got)
		}
	})

	t.Run("lost_upload_ok: after reconnecting, the stored capture is answered upload_ok at once", func(t *testing.T) {
		tail.PushFault(simdevice.FaultLostUploadOK)
		connects := tail.rec.count("out", "connect", "")
		expectMatch(t)
		waitFor(t, "the reconnect and its upload_ok", 15*time.Second, func() bool {
			return tail.rec.count("out", "connect", "pending_uploads") > 0 &&
				tail.rec.count("out", "connect", "") > connects && tail.Snapshot().PendingUploads == 0
		})
	})

	t.Run("no_start: the run fails, the devices are told to abort", func(t *testing.T) {
		tail.PushFault(simdevice.FaultNoStart)
		run := a.run(t, tail.mac)
		if run["state"] != "failed" {
			t.Fatalf("run %v, want failed", run["state"])
		}
		t.Logf("failure_reason %v", run["failure_reason"])
		if h2.rec.count("in", "capture_abort", "") == 0 {
			t.Fatal("no capture_abort to the heads")
		}
	})

	t.Run("refuse_ct: the run fails at once with the device's reason", func(t *testing.T) {
		// Twice: the server sends ct_config again before it prepares the run.
		tail.PushFault(simdevice.FaultRefuseCt)
		tail.PushFault(simdevice.FaultRefuseCt)
		a.assign(t, tail.mac, "tail", "DB-1", "FR020") // a new ct_config
		waitFor(t, "ct_config_ack{ok:false}", 10*time.Second, func() bool {
			return tail.rec.count("out", "ct_config_ack", "unsupported_range") > 0
		})
		run := a.run(t, tail.mac)
		detail, _ := json.Marshal(run["failure_detail"])
		if run["state"] != "failed" || !strings.Contains(string(detail), "ct_config_refused") {
			t.Fatalf("run %v %v %s", run["state"], run["failure_reason"], detail)
		}
	})
}
