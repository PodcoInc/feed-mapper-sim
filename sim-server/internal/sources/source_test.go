package sources

import (
	"math"
	"testing"

	"feed-mapper-sim/internal/state"
)

func mk(s Source) *Source {
	s.Defaults()
	return &s
}

func rms(s *Source, t0 float64, ms int) float64 {
	n := ms * 4
	var sq float64
	for i := 0; i < n; i++ {
		a := s.Amps(t0 + float64(i)*250)
		sq += a * a
	}
	return math.Sqrt(sq / float64(n))
}

const t0 = 1_793_608_860_000_000.0

func TestConstantRmsIsRmsA(t *testing.T) {
	s := mk(Source{Name: "F", RmsA: 30, Harmonics: []Harmonic{{Order: 3, Pct: 20}}, Load: Load{Kind: "constant"}})
	if r := rms(s, t0, 1000); math.Abs(r-30) > 0.1 {
		t.Fatalf("rms %v, want 30", r)
	}
}

func TestSameSourceSameCurrentOtherSeedOther(t *testing.T) {
	a := mk(Source{Name: "A", Load: Load{Kind: "random", Seed: 1}})
	a2 := mk(Source{Name: "A2", Load: Load{Kind: "random", Seed: 1}})
	b := mk(Source{Name: "B", Load: Load{Kind: "random", Seed: 2}})
	if a.Amps(t0+1234) != a2.Amps(t0+1234) {
		t.Fatal("same parameters and seed, different current")
	}
	if a.LoadPct(t0) == b.LoadPct(t0) {
		t.Fatal("other seed, same load")
	}
	if !a.SameAs(a2) || a.SameAs(b) {
		t.Fatal("SameAs")
	}
}

func TestFrequencyIsContinuous(t *testing.T) {
	s := mk(Source{Name: "F", FreqHz: 49.98, Load: Load{Kind: "constant"}})
	// Across a whole second the waveform has no jump.
	sec := math.Floor(t0/1e6) * 1e6
	before, after := s.Amps(sec-1), s.Amps(sec+1)
	if math.Abs(before-after) > 0.1 {
		t.Fatalf("jump at the second: %v → %v", before, after)
	}
}

func TestSteps(t *testing.T) {
	s := mk(Source{Name: "M", Load: Load{Kind: "steps", PeriodS: 10, Steps: []Step{{0, 100}, {4, 5}}}})
	base := math.Floor(t0/10e6) * 10e6
	if s.LoadPct(base+1e6) != 1 || s.LoadPct(base+5e6) != 0.05 {
		t.Fatalf("%v %v", s.LoadPct(base+1e6), s.LoadPct(base+5e6))
	}
}

func TestValidate(t *testing.T) {
	bad := []Source{
		{Name: "", RmsA: 1},
		{Name: "a b", RmsA: 1},
		{Name: "F", FreqHz: 90},
		{Name: "F", Harmonics: []Harmonic{{Order: 1, Pct: 5}}},
		{Name: "F", Load: Load{Kind: "wobble"}},
	}
	for _, s := range bad {
		s.Defaults()
		if s.Validate() == nil {
			t.Errorf("accepted %+v", s)
		}
	}
	if err := mk(Source{Name: "MDB-F1.L1"}).Validate(); err != nil {
		t.Fatal(err)
	}
}

func TestThreePhaseTemplate(t *testing.T) {
	dir, err := state.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	st, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.Create(Source{Name: "F9"}, TemplateThreePhase); err != nil {
		t.Fatal(err)
	}
	l1, l2 := st.Get("F9.L1"), st.Get("F9.L2")
	if l1 == nil || l2 == nil || l2.PhaseDeg-l1.PhaseDeg != 120 || l1.Load.Seed != l2.Load.Seed {
		t.Fatalf("%+v %+v", l1, l2)
	}
	// Saved and read back.
	again, err := Open(dir)
	if err != nil || again.Get("F9.L3") == nil {
		t.Fatalf("not saved: %v", err)
	}
	if _, err := st.Create(Source{Name: "F9.L1"}, ""); err == nil {
		t.Fatal("a second source with the same name")
	}
}
