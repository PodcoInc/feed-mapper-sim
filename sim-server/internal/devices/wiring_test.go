package devices

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/rs/zerolog"

	"feed-mapper-sim/internal/mapper"
	"feed-mapper-sim/internal/simdevice"
	"feed-mapper-sim/internal/sites"
	"feed-mapper-sim/internal/sources"
	"feed-mapper-sim/internal/state"
	"feed-mapper-sim/internal/trace"
	"feed-mapper-sim/internal/verdict"
)

const (
	headMAC = "02-57-49-00-00-01"
	tailMAC = "02-57-49-00-00-10"
)

// wiringSite: one three-phase line L from head H to tail T (3 slots each),
// and a single-phase line F to tail T1; two devices, powered off (no server).
func wiringSite(t *testing.T) (*Manager, *state.Dir, *sites.Store) {
	t.Helper()
	st, err := state.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	srcs, err := sources.Open(st)
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range []sources.Source{
		{Name: "P3", Phases: 3, RmsA: 20, Load: sources.Load{Kind: "constant"}},
		{Name: "F1", Phases: 1, RmsA: 20, Load: sources.Load{Kind: "constant"}},
	} {
		if _, err := srcs.Create(s, ""); err != nil {
			t.Fatal(err)
		}
	}
	ss, err := sites.Open(st)
	if err != nil {
		t.Fatal(err)
	}
	ss.Source = srcs.Get
	three := func(id, side string) sites.Terminal {
		return sites.Terminal{ID: id, Side: side, Channels: 3,
			Slots: []sites.Slot{{Instance: "L", Conductor: 1}, {Instance: "L", Conductor: 2}, {Instance: "L", Conductor: 3}}}
	}
	if _, err := ss.Create(sites.Site{ExternalID: "W",
		Instances: []sites.Instance{{ID: "L", Source: "P3"}, {ID: "F", Source: "F1"}},
		Terminals: []sites.Terminal{three("H", "head"), three("T", "tail"),
			{ID: "T1", Side: "tail", Channels: 1, Slots: []sites.Slot{{Instance: "F"}}},
			// Two wires of the three-phase line: 2 phases.
			{ID: "T2", Side: "tail", Channels: 2, Slots: []sites.Slot{{Instance: "L", Conductor: 1}, {Instance: "L", Conductor: 2}}}},
	}); err != nil {
		t.Fatal(err)
	}
	m := New(simdevice.Env{WSURL: "ws://127.0.0.1:1/device/v1/ws"}, st, srcs, ss, trace.New(16), zerolog.Nop())
	m.start(simdevice.Config{MAC: headMAC, Power: false})
	m.start(simdevice.Config{MAC: tailMAC, Power: false})
	t.Cleanup(m.StopAll)
	return m, st, ss
}

func ends(id string, chans ...int) []AssignedEnd {
	e := AssignedEnd{ExternalID: id}
	for _, c := range chans {
		e.Channels = append(e.Channels, struct {
			Channel int `json:"channel"`
		}{c})
	}
	return []AssignedEnd{e}
}

func slotsOf(c [3]*simdevice.Clamp) []int {
	out := make([]int, 3)
	for i, x := range c {
		if x != nil {
			out[i] = x.Slot
		}
	}
	return out
}

func TestWiringIsCheckedAndKept(t *testing.T) {
	m, _, _ := wiringSite(t)
	bad := []struct {
		site, term string
		slots      []int
		want       string
	}{
		{"W", "T", []int{3, 1}, "one per port"},
		{"W", "T", []int{3, 1, 4}, "L1–L3"},
		{"W", "T", []int{1, 1, 2}, "two ports on L1"},
		{"W", "T", []int{1, 2, 0}, "2 port(s) used, but T is 3-phase"},
		{"W", "T1", []int{1, 0, 0}, ""}, // fine: 1-phase on port 1
		{"W", "T2", []int{1, 0, 0}, "1 port(s) used, but T2 has 2 wires"},
		{"W", "NOPE", []int{1, 2, 3}, "no cable end NOPE"},
		{"X", "T", []int{1, 2, 3}, "X"},
	}
	for _, b := range bad {
		_, err := m.SetWiring(tailMAC, b.site, b.term, b.slots, false)
		switch {
		case b.want == "" && err != nil:
			t.Fatalf("%v: %v", b, err)
		case b.want != "" && (err == nil || !strings.Contains(err.Error(), b.want)):
			t.Fatalf("%v: got %v, want %q", b, err, b.want)
		}
	}
	// Stored only: no CT moves until the next assignment.
	v, err := m.SetWiring(tailMAC, "W", "T", []int{3, 1, 2}, false)
	if err != nil {
		t.Fatal(err)
	}
	if v.Wiring == nil || v.Wiring.Slots != [3]int{3, 1, 2} || v.Clamps != [3]*simdevice.Clamp{} {
		t.Fatalf("stored: %+v clamps %v", v.Wiring, v.Clamps)
	}
	// Installed on another site: take it off first.
	m.AutoClamp(headMAC, "W", ends("H", 1, 2, 3))
	if _, err := m.SetWiring(headMAC, "OTHER", "T", []int{1, 2, 3}, false); err == nil || !strings.Contains(err.Error(), "take it off first") {
		t.Fatalf("wiring for another site while installed on W: %v", err)
	}
}

func TestAutoClampAppliesTheWiring(t *testing.T) {
	m, st, ss := wiringSite(t)
	// In order without a wiring.
	m.AutoClamp(tailMAC, "W", ends("T", 1, 2, 3))
	cfg, _ := m.Config(tailMAC)
	if got := slotsOf(cfg.Clamps); got[0] != 1 || got[1] != 2 || got[2] != 3 {
		t.Fatalf("in order: %v", got)
	}
	// Rotated: port 1 on L3, port 2 on L1, port 3 on L2; Assigned says so too
	// (not a mistake).
	if _, err := m.SetWiring(tailMAC, "W", "T", []int{3, 1, 2}, false); err != nil {
		t.Fatal(err)
	}
	m.AutoClamp(tailMAC, "W", ends("T", 1, 2, 3))
	cfg, _ = m.Config(tailMAC)
	if got := slotsOf(cfg.Clamps); got[0] != 3 || got[1] != 1 || got[2] != 2 {
		t.Fatalf("wired: %v", got)
	}
	if slotsOf(cfg.Assigned)[0] != 3 || len(m.warnings(cfg)) != 0 {
		t.Fatalf("flagged as a mistake: %v %v", slotsOf(cfg.Assigned), m.warnings(cfg))
	}
	// Kept by a later Save of the same terminal, and across a restart.
	m.AutoClamp(tailMAC, "W", ends("T", 1, 2, 3))
	if cfg, _ = m.Config(tailMAC); cfg.Wiring == nil || slotsOf(cfg.Clamps)[0] != 3 {
		t.Fatalf("not kept: %+v", cfg.Wiring)
	}
	var saved []simdevice.Config
	if err := st.Load(fileName, &saved); err != nil {
		t.Fatal(err)
	}
	kept := false
	for _, c := range saved {
		kept = kept || (c.MAC == tailMAC && c.Wiring != nil && c.Wiring.Slots == [3]int{3, 1, 2})
	}
	if !kept {
		t.Fatalf("wiring not saved: %+v", saved)
	}

	// The answer key follows the clamps: head in order, tail rotated → head
	// ch1 (L1) ↔ tail ch2, ch2 (L2) ↔ ch3, ch3 (L3) ↔ ch1.
	m.AutoClamp(headMAC, "W", ends("H", 1, 2, 3))
	log, err := verdict.OpenLog(st)
	if err != nil {
		t.Fatal(err)
	}
	res := verdict.Resolver{At: ss.At, Twins: ss.Twins}
	for _, mac := range []string{headMAC, tailMAC} {
		c, _ := m.Config(mac)
		if err := log.Capture("r1", c, 5000, res); err != nil {
			t.Fatal(err)
		}
	}
	want := [][2]int{{1, 2}, {2, 3}, {3, 1}}
	v := verdict.Judge(rotatedRun(t, want), log.Run("r1"))
	if len(v) != 1 || v[0].Verdict != verdict.Correct {
		t.Fatalf("verdict: %+v", v)
	}
	got := v[0].Expected.Pairs
	if len(got) != 3 || got[0] != want[0] || got[1] != want[1] || got[2] != want[2] {
		t.Fatalf("expected pairs %v, want %v (%s)", got, want, v[0].Expected.Why)
	}

	// DELETE: back to the order at the next Save.
	if _, err := m.SetWiring(tailMAC, "", "", nil, true); err != nil {
		t.Fatal(err)
	}
	m.AutoClamp(tailMAC, "W", ends("T", 1, 2, 3))
	cfg, _ = m.Config(tailMAC)
	if got := slotsOf(cfg.Clamps); cfg.Wiring != nil || got[0] != 1 || got[1] != 2 || got[2] != 3 {
		t.Fatalf("after delete: %+v %v", cfg.Wiring, got)
	}
}

func TestWiringIsDroppedElsewhereAndOnTakeOff(t *testing.T) {
	m, _, _ := wiringSite(t)
	if _, err := m.SetWiring(tailMAC, "W", "T", []int{2, 3, 1}, false); err != nil {
		t.Fatal(err)
	}
	// Installed on another terminal: in order, and the wiring is gone.
	m.AutoClamp(tailMAC, "W", ends("T1", 1))
	cfg, _ := m.Config(tailMAC)
	if cfg.Wiring != nil || slotsOf(cfg.Clamps)[0] != 1 {
		t.Fatalf("another terminal: %+v %v", cfg.Wiring, slotsOf(cfg.Clamps))
	}
	// Taken off: gone too.
	if _, err := m.SetWiring(tailMAC, "W", "T", []int{2, 3, 1}, false); err != nil {
		t.Fatal(err)
	}
	m.ClearClamps(tailMAC)
	if cfg, _ = m.Config(tailMAC); cfg.Wiring != nil {
		t.Fatalf("after take off: %+v", cfg.Wiring)
	}
}

// rotatedRun: a done run where tail T (tailMAC) matched head H (headMAC) with
// these [head, tail] channel pairs.
func rotatedRun(t *testing.T, pairs [][2]int) *mapper.Run {
	t.Helper()
	end := func(id, side, dev string) map[string]any {
		return map[string]any{"id": id, "side": side, "device_id": dev, "external_id": id, "name": id}
	}
	chs := func(id, side, dev string) []any {
		var l []any
		for c := 1; c <= 3; c++ {
			l = append(l, map[string]any{"channel": c, "cable_end": end(id, side, dev)})
		}
		return l
	}
	var cm []any
	for _, p := range pairs {
		cm = append(cm, map[string]any{"head": map[string]any{"channel": p[0]}, "tail": map[string]any{"channel": p[1]}})
	}
	b, _ := json.Marshal(map[string]any{
		"id": "r1", "domain": "W", "state": "done",
		"devices": []any{
			map[string]any{"device_id": headMAC, "side": "head", "channels": chs("H", "head", headMAC)},
			map[string]any{"device_id": tailMAC, "side": "tail", "channels": chs("T", "tail", tailMAC)},
		},
		"result": map[string]any{
			"ends": []any{map[string]any{"cable_end": end("T", "tail", tailMAC), "outcome": "matched",
				"matched_end": end("H", "head", headMAC), "reason": nil}},
			"pairs": []any{map[string]any{"head": end("H", "head", headMAC), "tail": end("T", "tail", tailMAC),
				"matched": true, "channel_map": cm}},
		},
	})
	var run mapper.Run
	if err := json.Unmarshal(b, &run); err != nil {
		t.Fatal(err)
	}
	return &run
}
