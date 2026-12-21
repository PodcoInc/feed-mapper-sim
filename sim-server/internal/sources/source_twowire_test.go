package sources

import (
	"encoding/json"
	"math"
	"testing"
)

// A two-wire source with no loads of its own: B is A turned over (180°
// apart), even with harmonics of an even order.
func TestTwoWireAntiphase(t *testing.T) {
	s := mk(Source{Name: "SP", Phases: 2, RmsA: 30, PhaseDeg: 17,
		Harmonics: []Harmonic{{Order: 2, Pct: 10}, {Order: 3, Pct: 20, PhaseDeg: 40}},
		Load:      Load{Kind: "random", SlotMs: 300, MinPct: 20, MaxPct: 150}})
	if err := s.Validate(); err != nil {
		t.Fatal(err)
	}
	a, b := s.Line(9, 1), s.Line(9, 2)
	if s.Line(9, 3) != nil {
		t.Fatal("a third conductor on a two-wire source")
	}
	for i := 0; i < 400; i++ {
		at := t0 + float64(i)*137
		if x, y := a.Amps(at), b.Amps(at); math.Abs(x+y) > 1e-9 || x == 0 {
			t.Fatalf("at %d: A %v, B %v", i, x, y)
		}
	}
	if !PhasesAlike(a, b) {
		t.Fatal("A and B of the shared load only: alike")
	}
}

// Each wire's own load is added to the shared one, in step with its wire.
func TestTwoWireOwnLoads(t *testing.T) {
	s := mk(Source{Name: "SP", Phases: 2, RmsA: 10,
		Load:     Load{Kind: "constant"},
		LegLoads: []Load{{Kind: "constant", Pct: 40}, {Kind: "steps", PeriodS: 4, Steps: []Step{{0, 30}, {2, 0}}}}})
	if err := s.Validate(); err != nil {
		t.Fatal(err)
	}
	a, b := s.Line(5, 1), s.Line(5, 2)
	if v := a.LoadPct(t0); math.Abs(v-1.4) > 1e-12 {
		t.Fatalf("A: shared 100%% + own 40%% = %v", v)
	}
	// B's own steps: 130% for half its period, 100% for the other half.
	seen := map[float64]bool{}
	for k := 0.0; k < 40; k++ {
		seen[math.Round(b.LoadPct(t0+k*1e5)*100)/100] = true
	}
	if len(seen) != 2 || !seen[1.3] || !seen[1] {
		t.Fatalf("B's levels %v", seen)
	}
	// RMS follows the level; B still turned over against A where both are 130%/140%.
	if r := rms(a, t0, 200); math.Abs(r-14) > 0.05 {
		t.Fatalf("A rms %v, want 14", r)
	}
	at := t0 + 1234
	if x, y := a.Amps(at), b.Amps(at); x*y > 0 {
		t.Fatalf("B in step with A: %v %v", x, y)
	}
	if PhasesAlike(a, b) {
		t.Fatal("wires with loads of their own: not alike")
	}
	if !Same(s.Line(5, 1), s.Line(5, 1)) {
		t.Fatal("the same line: same")
	}
	// Two random own loads alike in parameters still have their own levels.
	r := mk(Source{Name: "R", Phases: 2, Load: Load{Kind: "constant"}, LegLoads: []Load{{Kind: "random"}, {Kind: "random"}}})
	if r.Line(5, 1).LoadPct(t0) == r.Line(5, 2).LoadPct(t0) {
		t.Fatal("own loads share levels")
	}
	if Same(r.Line(5, 1), r.Line(6, 1)) {
		t.Fatal("another instance: another line")
	}
}

func TestTwoWireImbalance(t *testing.T) {
	s := mk(Source{Name: "SP", Phases: 2, ImbalancePct: 20, Load: Load{Kind: "constant"}})
	if err := s.Validate(); err != nil {
		t.Fatal(err)
	}
	a, b := s.Line(3, 1), s.Line(3, 2)
	if a.LoadPct(t0+5e5) == b.LoadPct(t0+5e5) {
		t.Fatal("wires wander on their own")
	}
	if PhasesAlike(a, b) {
		t.Fatal("wandering wires: not alike")
	}
}

func TestTwoWireValidate(t *testing.T) {
	bad := map[string]Source{
		"phase_loads on two wires":  {Name: "A", Phases: 2, PhaseLoads: []Load{{}, {}}},
		"leg_loads on one phase":    {Name: "B", LegLoads: []Load{{}, {}}},
		"leg_loads on three phases": {Name: "C", Phases: 3, LegLoads: []Load{{}, {}}},
		"one leg load":              {Name: "D", Phases: 2, LegLoads: []Load{{}}},
		"bad leg load":              {Name: "E", Phases: 2, LegLoads: []Load{{Kind: "x"}, {}}},
		"three harmonics on two":    {Name: "F", Phases: 2, PhaseHarmonics: [][]Harmonic{{}, {}, {}}},
		"two harmonics on three":    {Name: "G", Phases: 3, PhaseHarmonics: [][]Harmonic{{}, {}}},
		"phases 4":                  {Name: "H", Phases: 4},
	}
	for why, s := range bad {
		s.Defaults()
		if s.Validate() == nil {
			t.Errorf("%s: accepted", why)
		}
	}
	ok := mk(Source{Name: "OK", Phases: 2, PhaseHarmonics: [][]Harmonic{{{Order: 3, Pct: 10}}, {}}, LegLoads: []Load{{}, {Kind: "constant"}}})
	if err := ok.Validate(); err != nil {
		t.Fatal(err)
	}
	if ok.LegLoads[0].Kind != "random" || ok.LegLoads[0].SlotMs != 200 {
		t.Fatalf("leg loads not defaulted: %+v", ok.LegLoads[0])
	}
	if h := ok.Line(1, 2).Harmonics; len(h) != 0 || len(ok.Line(1, 1).Harmonics) != 1 {
		t.Fatalf("per-wire harmonics: %v", h)
	}
}

// A recorded line (through JSON) keeps what makes B B and each wire's own load.
func TestTwoWireLineThroughJSON(t *testing.T) {
	s := mk(Source{Name: "SP", Phases: 2, RmsA: 10, Load: Load{Kind: "steps", PeriodS: 10, Steps: []Step{{0, 100}, {4, 0}}},
		LegLoads: []Load{{Kind: "random", SlotMs: 3000, MinPct: 20, MaxPct: 60}, {Kind: "steps", PeriodS: 7, Steps: []Step{{0, 30}, {3, 5}}}}})
	for c := 1; c <= 2; c++ {
		live := s.Line(4, c)
		b, err := json.Marshal(live)
		if err != nil {
			t.Fatal(err)
		}
		var rec Source
		if err := json.Unmarshal(b, &rec); err != nil {
			t.Fatal(err)
		}
		for i := 0; i < 50; i++ {
			at := t0 + float64(i)*311e3
			if x, y := live.Amps(at), rec.Amps(at); math.Abs(x-y) > 1e-9 {
				t.Fatalf("wire %d at %d: live %v, recorded %v", c, i, x, y)
			}
		}
	}
	a, b := s.Line(4, 1), s.Line(4, 2)
	if Same(a, b) || PhasesAlike(a, b) {
		t.Fatal("A and B with loads of their own: neither same nor alike")
	}
	if mk(Source{Name: "X", Negated: true}).Validate() == nil || mk(Source{Name: "Y", LegLoad: &Load{Kind: "constant"}}).Validate() == nil {
		t.Fatal("a line's fields accepted on a source")
	}
}
