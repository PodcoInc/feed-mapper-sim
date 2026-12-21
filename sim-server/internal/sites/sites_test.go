package sites

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"feed-mapper-sim/internal/sources"
	"feed-mapper-sim/internal/state"
)

var testSources = map[string]*sources.Source{
	"F":  {Name: "F", Phases: 1, Load: sources.Load{Kind: "random"}},
	"P":  {Name: "P", Phases: 3, Load: sources.Load{Kind: "random"}},
	"Lt": {Name: "Lt", Phases: 1, Load: sources.Load{Kind: "constant"}},
}

func open(t *testing.T) (*Store, *state.Dir) {
	t.Helper()
	st, err := state.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s, err := Open(st)
	if err != nil {
		t.Fatal(err)
	}
	s.Source = func(name string) *sources.Source {
		src, ok := testSources[name]
		if !ok {
			return nil
		}
		c := *src
		c.Defaults()
		return &c
	}
	return s, st
}

func TestCreateListDomains(t *testing.T) {
	s, st := open(t)
	if _, err := s.Create(Site{ExternalID: "SITE-40",
		Terminals: []Terminal{{ID: "MDP-CB1", Side: "head", Channels: 3}}}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Create(Site{ExternalID: "SITE-41", Name: "Other"}); err != nil {
		t.Fatal(err)
	}
	site, _ := s.Get("SITE-40")
	if site.Name != "SITE-40" || site.Terminals[0].Name != "MDP-CB1" || len(site.Terminals[0].Slots) != 3 {
		t.Fatalf("defaults not applied: %+v", site)
	}
	if got := s.Domains(); len(got) != 2 || got[0] != "SITE-40" {
		t.Fatalf("domains: %v", got)
	}
	if _, err := s.Create(Site{ExternalID: "SITE-40"}); !errors.Is(err, ErrExists) {
		t.Fatalf("duplicate: %v", err)
	}
	again, err := Open(st)
	if err != nil || len(again.List()) != 2 {
		t.Fatalf("reload: %v %v", err, again.List())
	}
}

func TestValidate(t *testing.T) {
	s, _ := open(t)
	bad := []Site{
		{ExternalID: ""},
		{ExternalID: "a/b"},
		{ExternalID: "S", Terminals: []Terminal{{ID: "X", Side: "head", Channels: 1}, {ID: "X", Side: "tail", Channels: 1}}},
		{ExternalID: "S", Terminals: []Terminal{{ID: "X", Side: "head", Channels: 4}}},
		{ExternalID: "S", Terminals: []Terminal{{ID: "X", Side: "middle", Channels: 1}}},
		{ExternalID: "S", Instances: []Instance{{ID: "i1", Source: "nope"}}},
		{ExternalID: "S", Terminals: []Terminal{{ID: "X", Side: "head", Channels: 1, Slots: []Slot{{Instance: "i9"}}}}},
		{ExternalID: "S", Instances: []Instance{{ID: "i1", Source: "F"}},
			Terminals: []Terminal{{ID: "X", Side: "head", Channels: 1, Slots: []Slot{{Instance: "i1", Conductor: 2}}}}},
	}
	for _, b := range bad {
		if _, err := s.Create(b); err == nil {
			t.Errorf("accepted %+v", b)
		}
	}
}

func TestUpdateDelete(t *testing.T) {
	s, _ := open(t)
	if _, err := s.Create(Site{ExternalID: "S1"}); err != nil {
		t.Fatal(err)
	}
	name := "Site one"
	site, err := s.Update("S1", Patch{Name: &name})
	if err != nil || site.Name != name {
		t.Fatalf("update: %+v %v", site, err)
	}
	empty := ""
	if _, err := s.Update("S1", Patch{Name: &empty}); err == nil {
		t.Fatal("empty name accepted")
	}
	if err := s.Delete("S1"); err != nil {
		t.Fatal(err)
	}
	if err := s.Delete("S1"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("delete twice: %v", err)
	}
}

func TestLines(t *testing.T) {
	s, _ := open(t)
	_, err := s.Create(Site{ExternalID: "S", Instances: []Instance{
		{ID: "a", Source: "F"}, {ID: "b", Source: "F"}, {ID: "p", Source: "P"}, {ID: "l1", Source: "Lt"}, {ID: "l2", Source: "Lt"},
	}, Terminals: []Terminal{
		{ID: "H", Side: "head", Channels: 3, Slots: []Slot{{Instance: "p", Conductor: 1}, {Instance: "p", Conductor: 2}, {Instance: "p", Conductor: 3}}},
		{ID: "T", Side: "tail", Channels: 2, Slots: []Slot{{Instance: "a", Scale: 0.9}, {Instance: "l1"}}},
	}})
	if err != nil {
		t.Fatal(err)
	}
	site, _ := s.Get("S")
	if site.Instances[1].N != 2 || site.Instances[0].Seed == site.Instances[1].Seed {
		t.Fatalf("numbers and seeds: %+v", site.Instances)
	}
	sl, l, ok := s.At("S", "T", 1)
	if !ok || l == nil || sl.Scale != 0.9 || l.Name != "F #1" || l.Key != "S/a/1" || !l.On {
		t.Fatalf("T L1: %+v %+v %v", sl, l, ok)
	}
	_, l2, _ := s.At("S", "H", 2)
	if l2.Name != "P #1 B" || l2.Source.PhaseDeg != 120 {
		t.Fatalf("H L2: %+v", l2)
	}
	if _, _, ok := s.At("S", "T", 3); ok {
		t.Fatal("no slot 3 on T")
	}
	if tw := s.Twins("S", l, 0); len(tw) != 0 {
		t.Fatalf("random instances are not twins: %v", tw)
	}
	_, lt, _ := s.At("S", "T", 2)
	if tw := s.Twins("S", lt, 0); len(tw) != 1 || tw[0] != "S/l2/1" {
		t.Fatalf("constant instances are twins: %v", tw)
	}
	if u := s.UsedBy("F"); len(u) != 2 {
		t.Fatalf("used by %v", u)
	}
}

func TestFromCableEnds(t *testing.T) {
	dir, err := state.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	old := `[{"external_id":"S","name":"S","members":[],"cable_ends":[
	 {"external_id":"CB-1","name":"CB-1","side":"head","phases":1,"wires":[{"source":"F"}]},
	 {"external_id":"DB-1","name":"DB-1","side":"tail","phases":1,"wires":[{"source":"F","scale":0.9}]}]}]`
	if err := os.WriteFile(filepath.Join(dir.Path(), "sites.json"), []byte(old), 0o600); err != nil {
		t.Fatal(err)
	}
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	site, _ := s.Get("S")
	if len(site.Terminals) != 2 || len(site.Instances) != 1 || site.CableEnds != nil ||
		site.Terminals[1].Side != "tail" || site.Terminals[1].Slots[0].Instance != "i1" || site.Terminals[1].Slots[0].Scale != 0.9 {
		t.Fatalf("%+v", site)
	}
}

func TestRenameSource(t *testing.T) {
	s, _ := open(t)
	if _, err := s.Create(Site{ExternalID: "S", Instances: []Instance{{ID: "a", Source: "F"}}}); err != nil {
		t.Fatal(err)
	}
	if err := s.RenameSource("F", "G"); err != nil {
		t.Fatal(err)
	}
	site, _ := s.Get("S")
	if site.Instances[0].Source != "G" || site.Instances[0].ID != "a" {
		t.Fatalf("%+v", site.Instances[0])
	}
}

func TestTrendPerInstance(t *testing.T) {
	s, _ := open(t)
	if _, err := s.Create(Site{ExternalID: "S", Instances: []Instance{{ID: "i1", Source: "F"}, {ID: "i2", Source: "F"}}}); err != nil {
		t.Fatal(err)
	}
	tr, err := s.Trend("S", 1_793_608_860_000_000, 2000, 250, 3.75e6)
	if err != nil || len(tr) != 2 || len(tr[0].Rms) != 1 || len(tr[0].Rms[0]) != 9 {
		t.Fatalf("%+v %v", tr, err)
	}
	// Two instances of a random load, other seeds: apart.
	if len(tr[0].Twins) != 0 {
		t.Fatalf("twins %v", tr[0].Twins)
	}
	// Two instances of a steady load: twins.
	if _, err := s.Create(Site{ExternalID: "L", Instances: []Instance{{ID: "a", Source: "Lt"}, {ID: "b", Source: "Lt"}}}); err != nil {
		t.Fatal(err)
	}
	if tl, _ := s.Trend("L", 0, 1000, 250, 3.75e6); len(tl[0].Twins) != 1 || tl[0].Twins[0] != "b" {
		t.Fatalf("steady twins %+v", tl)
	}
	if _, err := s.Trend("nope", 0, 1000, 250, 3.75e6); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unknown site: %v", err)
	}
}

// A terminal's phases are its channels, at most the phases of the line it is
// wired to; an override wins; a terminal on nothing has as many phases as
// channels. Never taken from a
// request, never kept.
func TestTerminalPhases(t *testing.T) {
	s, st := open(t)
	site := Site{ExternalID: "PH",
		Instances: []Instance{{ID: "L1", Source: "F"}, {ID: "L3", Source: "P"}},
		Terminals: []Terminal{
			{ID: "T-1", Side: "tail", Channels: 1, Slots: []Slot{{Instance: "L1"}}},
			// A 3-phase line clamped with 1 CT: 1 (the phases sent are not taken).
			{ID: "T-19", Side: "tail", Channels: 1, Slots: []Slot{{Instance: "L3", Conductor: 1}}, Phases: 3},
			// Two wires of a 3-phase line: 2.
			{ID: "T-2W", Side: "tail", Channels: 2, Slots: []Slot{{Instance: "L3", Conductor: 1}, {Instance: "L3", Conductor: 2}}},
			// All three: 3.
			{ID: "T-3W", Side: "tail", Channels: 3, Slots: []Slot{{Instance: "L3", Conductor: 1}, {Instance: "L3", Conductor: 2}, {Instance: "L3", Conductor: 3}}},
			// A 2-wire cable on a 1-phase line: 1.
			{ID: "T-1L", Side: "tail", Channels: 2, Slots: []Slot{{Instance: "L1"}, {Instance: "L1"}}},
			{ID: "TAP", Side: "tail", Channels: 1, Slots: []Slot{{Instance: "L3", Conductor: 2}}, PhasesOverride: 1},
			{ID: "SPLIT", Side: "tail", Channels: 2, Slots: []Slot{{Instance: "L1"}, {Instance: "L1"}}, PhasesOverride: 2},
			{ID: "OFF", Side: "tail", Channels: 2},
		}}
	got, err := s.Create(site)
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]int{"T-1": 1, "T-19": 1, "T-2W": 2, "T-3W": 3, "T-1L": 1, "TAP": 1, "SPLIT": 2, "OFF": 2}
	check := func(what string, x Site) {
		t.Helper()
		for _, tm := range x.Terminals {
			if tm.Phases != want[tm.ID] {
				t.Fatalf("%s: %s has %d phases, want %d", what, tm.ID, tm.Phases, want[tm.ID])
			}
		}
	}
	check("create", got)
	g, _ := s.Get("PH")
	check("get", g)
	check("list", s.List()[0])
	// A whole site sent back (phases included) does not freeze them as overrides.
	ts := g.Terminals
	ts[0].Phases = 3
	up, err := s.Update("PH", Patch{Terminals: &ts})
	if err != nil {
		t.Fatal(err)
	}
	check("update", up)
	if up.Terminals[0].PhasesOverride != 0 {
		t.Fatalf("phases taken as an override: %+v", up.Terminals[0])
	}
	// The override is kept.
	again, err := Open(st)
	if err != nil {
		t.Fatal(err)
	}
	again.Source = s.Source
	r, _ := again.Get("PH")
	check("reload", r)
	// Only 1, 2 or 3 (or none).
	ts[0].PhasesOverride = 4
	if _, err := s.Update("PH", Patch{Terminals: &ts}); err == nil {
		t.Fatal("override 4 taken")
	}
}
