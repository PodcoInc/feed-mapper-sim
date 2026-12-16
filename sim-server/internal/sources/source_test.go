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

func TestConstantLevel(t *testing.T) {
	s := mk(Source{Name: "F", RmsA: 40, Load: Load{Kind: "constant", Pct: 75}})
	if r := rms(s, t0, 1000); math.Abs(r-30) > 0.1 {
		t.Fatalf("rms %v, want 30", r)
	}
	// 100 is the default, kept as absent; other kinds drop it.
	if l := mk(Source{Name: "F", Load: Load{Kind: "constant", Pct: 100}}).Load; l.Pct != 0 {
		t.Fatalf("pct %v kept", l.Pct)
	}
	if l := mk(Source{Name: "F", Load: Load{Kind: "random", Pct: 75}}).Load; l.Pct != 0 {
		t.Fatalf("pct %v kept on random", l.Pct)
	}
	// Per phase: each phase its own level.
	p := mk(Source{Name: "P", Phases: 3, RmsA: 40, PhaseLoads: []Load{{Kind: "constant", Pct: 75}, {Kind: "constant"}, {Kind: "constant", Pct: 50}}})
	for k, want := range []float64{30, 40, 20} {
		if r := rms(p.Line(7, k+1), t0, 1000); math.Abs(r-want) > 0.1 {
			t.Errorf("L%d rms %v, want %v", k+1, r, want)
		}
	}
	if mk(Source{Name: "F", Load: Load{Kind: "constant", Pct: 1001}}).Validate() == nil {
		t.Fatal("accepted pct 1001")
	}
}

func TestWanderingLinesNotSame(t *testing.T) {
	for _, l := range []Load{{Kind: "constant"}, {Kind: "steps", PeriodS: 4}} {
		s := mk(Source{Name: "S", Phases: 3, RmsA: 50, ImbalancePct: 20, Load: l})
		a, b := s.Line(11, 1), s.Line(22, 1)
		if Same(a, b) || Alike(a, b, 3.75e6) {
			t.Errorf("%s: two wandering lines Same %v, Alike %v", l.Kind, Same(a, b), Alike(a, b, 3.75e6))
		}
		if !Same(a, s.Line(11, 1)) {
			t.Errorf("%s: a line not Same as itself", l.Kind)
		}
		// Without the imbalance they are the same again.
		s.ImbalancePct = 0
		if a, b := s.Line(11, 1), s.Line(22, 1); !Alike(a, b, 3.75e6) {
			t.Errorf("%s: steady or short steps lines not Alike without imbalance", l.Kind)
		}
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
	if !Same(a, a2) || Same(a, b) {
		t.Fatal("Same")
	}
	c1 := mk(Source{Name: "C", Load: Load{Kind: "constant"}})
	if !Same(c1.Line(1, 1), c1.Line(2, 1)) || Same(a.Line(1, 1), a.Line(2, 1)) {
		t.Fatal("instances: constant load the same whatever the seed, random not")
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
	f := st.Get("F9")
	if f == nil || f.Phases != 3 || f.Load.Kind != "random" {
		t.Fatalf("%+v", f)
	}
	l1, l2 := f.Line(7, 1), f.Line(7, 2)
	if l2.PhaseDeg-l1.PhaseDeg != 120 || l1.sharedLoadPct(t0) != l2.sharedLoadPct(t0) || f.ImbalancePct != 20 || f.Line(7, 4) != nil {
		t.Fatalf("%+v %+v", l1, l2)
	}
	if p := MakePreview(f, 7, int64(t0), 100, 100); len(p.Lines) != 3 {
		t.Fatalf("preview lines %d", len(p.Lines))
	}
	again, err := Open(dir)
	if err != nil || again.Get("F9") == nil {
		t.Fatalf("not saved: %v", err)
	}
	if _, err := st.Create(Source{Name: "F9"}, ""); err == nil {
		t.Fatal("a second source with the same name")
	}
}

func TestStepsShiftBySeed(t *testing.T) {
	m := mk(Source{Name: "M", Load: Load{Kind: "steps", PeriodS: 10, Steps: []Step{{0, 100}, {4, 5}}}})
	// Seeds whose shifts differ, and two with the same shift.
	var a, b, c *Source
	shifts := map[int]*Source{}
	for seed := int64(1); seed < 200 && (a == nil || c == nil); seed++ {
		l := m.Line(seed, 1)
		if o, ok := shifts[l.StepShift()]; ok && c == nil {
			b, c = o, l
		} else if !ok {
			shifts[l.StepShift()] = l
		}
		if a == nil && l.StepShift() != 0 {
			a = l
		}
	}
	if !Same(b, c) || Same(a, m.Line(0, 1)) {
		t.Fatal("Same: steps instances are the same only on the same shift")
	}
	// A shifted instance switches at another moment, by whole twentieths.
	shift := float64(a.StepShift()) * 10e6 / StepShifts
	base := math.Floor(t0/10e6) * 10e6
	for _, at := range []float64{1e6, 5e6} {
		if a.LoadPct(base+at-shift) != m.LoadPct(base+at) {
			t.Fatalf("at %v s: shifted %v, template %v", at/1e6, a.LoadPct(base+at-shift), m.LoadPct(base+at))
		}
	}
	// Constant loads stay the same whatever the seed.
	k := mk(Source{Name: "K", Load: Load{Kind: "constant"}})
	if !Same(k.Line(1, 1), k.Line(2, 1)) {
		t.Fatal("constant loads differ by seed")
	}
}

func TestAlikeWithinSlide(t *testing.T) {
	m := mk(Source{Name: "M", Load: Load{Kind: "steps", PeriodS: 10, Steps: []Step{{0, 100}, {4, 5}}}})
	byShift := map[int]*Source{}
	for seed := int64(1); len(byShift) < StepShifts && seed < 2000; seed++ {
		l := m.Line(seed, 1)
		byShift[l.StepShift()] = l
	}
	a, near, far := byShift[0], byShift[3], byShift[10] // 1.5 s and 5 s apart on 10 s
	if !Alike(a, near, 3.75e6) || Alike(a, far, 3.75e6) || !Alike(a, byShift[18], 3.75e6) {
		t.Fatal("alike within the slide (round the period), not beyond it")
	}
	f := mk(Source{Name: "F"})
	if Alike(f.Line(1, 1), f.Line(2, 1), 3.75e6) {
		t.Fatal("random loads are not alike by sliding")
	}
}

func TestStepsOneLevelIsConstant(t *testing.T) {
	one := mk(Source{Name: "O", Load: Load{Kind: "steps", PeriodS: 8, Steps: []Step{{0, 100}}}})
	if !Same(one.Line(1, 1), one.Line(99, 1)) {
		t.Fatal("steps at one level differ by seed")
	}
}

func TestPhaseImbalance(t *testing.T) {
	even := mk(Source{Name: "P", Phases: 3})
	if even.Line(5, 1).LoadPct(t0) != even.Line(5, 2).LoadPct(t0) {
		t.Fatal("no imbalance: the phases share one load")
	}
	odd := mk(Source{Name: "P", Phases: 3, ImbalancePct: 20})
	l1, l2 := odd.Line(5, 1), odd.Line(5, 2)
	differ := false
	for k := 0.0; k < 20; k++ {
		at := t0 + k*137e3
		shared := even.Line(5, 1).LoadPct(at)
		for _, l := range []*Source{l1, l2} {
			if r := l.LoadPct(at) / shared; r < 0.8-1e-9 || r > 1.2+1e-9 {
				t.Fatalf("phase load %v of shared, beyond ±20 %%", r)
			}
		}
		differ = differ || l1.LoadPct(at) != l2.LoadPct(at)
	}
	if !differ || Same(l1, odd.Line(5, 1)) == false {
		t.Fatal("phases wander apart; a phase is the same as itself")
	}
	if err := mk(Source{Name: "X", ImbalancePct: 150}).Validate(); err == nil {
		t.Fatal("imbalance over 100 accepted")
	}
}

func TestPhaseHarmonics(t *testing.T) {
	p := mk(Source{Name: "P", Phases: 3, Harmonics: []Harmonic{{3, 10, 0}},
		PhaseHarmonics: [][]Harmonic{{{3, 70, 180}}, {}, {{5, 20, 0}}}})
	if err := p.Validate(); err != nil {
		t.Fatal(err)
	}
	if h := p.Line(1, 1).Harmonics; len(h) != 1 || h[0].Pct != 70 {
		t.Fatalf("L1 %v", h)
	}
	if h := p.Line(1, 2).Harmonics; len(h) != 0 {
		t.Fatalf("L2 %v", h)
	}
	if p.Line(1, 3).PhaseHarmonics != nil {
		t.Fatal("a line keeps the per-phase lists")
	}
	one := mk(Source{Name: "S", PhaseHarmonics: [][]Harmonic{{}, {}, {}}})
	if one.Validate() == nil {
		t.Fatal("per-phase harmonics on a single-phase source accepted")
	}
}

func TestPhaseLoads(t *testing.T) {
	p := mk(Source{Name: "P", Phases: 3, ImbalancePct: 50, PhaseLoads: []Load{
		{Kind: "constant"},
		{Kind: "random", MinPct: 40, MaxPct: 60},
		{Kind: "steps", PeriodS: 4, Steps: []Step{{0, 150}, {2, 20}}},
	}})
	if err := p.Validate(); err != nil {
		t.Fatal(err)
	}
	l1, l2, l3 := p.Line(5, 1), p.Line(5, 2), p.Line(5, 3)
	if l1.Load.Kind != "constant" || l2.Load.SlotMs != 200 || l3.Load.Kind != "steps" || l3.PhaseLoads != nil {
		t.Fatalf("lines' loads %v %v %v", l1.Load, l2.Load, l3.Load)
	}
	for k := 0.0; k < 20; k++ {
		at := t0 + k*137e3
		if v := l1.LoadPct(at); v != 1 {
			t.Fatalf("constant phase at %v: imbalance applied", v)
		}
		if v := l2.LoadPct(at); v < 0.4 || v > 0.6 {
			t.Fatalf("random phase at %v", v)
		}
	}
	// Two phases with the same random load still have their own levels.
	q := mk(Source{Name: "Q", Phases: 3, PhaseLoads: []Load{{Kind: "random"}, {Kind: "random"}, {Kind: "random"}}})
	if q.Line(5, 1).LoadPct(t0) == q.Line(5, 2).LoadPct(t0) {
		t.Fatal("per-phase loads share levels")
	}
	if !Same(q.Line(5, 1), q.Line(5, 1)) || Same(q.Line(5, 1), q.Line(6, 1)) {
		t.Fatal("same instance same line; other instance other line")
	}
	bad := mk(Source{Name: "B", Phases: 3, PhaseLoads: []Load{{Kind: "random"}, {Kind: "x"}, {Kind: "random"}}})
	if bad.Validate() == nil {
		t.Fatal("unknown kind on a phase accepted")
	}
	if mk(Source{Name: "S", PhaseLoads: []Load{{}, {}, {}}}).Validate() == nil {
		t.Fatal("per-phase loads on a single-phase source accepted")
	}
}

func TestPhasesAlike(t *testing.T) {
	mk := func(s Source) *Source {
		s.Name, s.RmsA, s.Phases = "F", 30, 3
		s.Load = Load{Kind: "random", SlotMs: 400, MinPct: 50, MaxPct: 150}
		s.Defaults()
		return &s
	}
	one := mk(Source{})
	if !PhasesAlike(one.Line(3, 1), one.Line(3, 2)) {
		t.Fatal("phases of one load: alike")
	}
	if PhasesAlike(one.Line(3, 1), one.Line(4, 2)) {
		t.Fatal("another instance (seed): not alike")
	}
	if imb := mk(Source{ImbalancePct: 20}); PhasesAlike(imb.Line(3, 1), imb.Line(3, 2)) {
		t.Fatal("phases wandering on their own: not alike")
	}
	own := mk(Source{PhaseLoads: []Load{{Kind: "constant"}, {Kind: "constant"}, {Kind: "random", SlotMs: 300, MinPct: 40, MaxPct: 120}}})
	if PhasesAlike(own.Line(3, 1), own.Line(3, 3)) {
		t.Fatal("phases with loads of their own: not alike")
	}
}

// An LED-like source: one waveform, a random load that changes every slotMs.
func led(slotMs int, minPct, maxPct float64) *Source {
	return mk(Source{Name: "LED", RmsA: 6, Harmonics: []Harmonic{{Order: 3, Pct: 70, PhaseDeg: 180}, {Order: 5, Pct: 40}}, Load: Load{Kind: "random", SlotMs: slotMs, MinPct: minPct, MaxPct: maxPct}})
}

func TestMaybeAlikeSlowRandom(t *testing.T) {
	slow := led(3000, 85, 115)
	a, b := slow.Line(1074, 1), slow.Line(1592, 1)
	if Alike(a, b, 3.75e6) {
		t.Fatal("other seeds of a random load are not Alike")
	}
	if !MaybeAlike(a, b, 5000) {
		t.Fatal("a load that changes at most once in a 5 s capture: may be alike")
	}
	if MaybeAlike(a, b, 7000) {
		t.Fatal("a 7 s capture sees more than one change of a 3 s slot")
	}
	if MaybeAlike(a, slow.Line(1074, 1), 5000) {
		t.Fatal("the same line is Same, not MaybeAlike")
	}
}

func TestMaybeAlikeFastOrOther(t *testing.T) {
	fast := led(300, 60, 140)
	if MaybeAlike(fast.Line(1, 1), fast.Line(2, 1), 5000) {
		t.Fatal("a load that changes many times, widely, in a capture tells the lines apart")
	}
	narrow := led(300, 96, 104)
	if !MaybeAlike(narrow.Line(1, 1), narrow.Line(2, 1), 5000) {
		t.Fatal("a narrow range barely changes, however often: may be alike")
	}
	other := mk(Source{Name: "LED2", RmsA: 6, Harmonics: []Harmonic{{Order: 3, Pct: 50}}, Load: Load{Kind: "random", SlotMs: 3000, MinPct: 85, MaxPct: 115}})
	if MaybeAlike(led(3000, 85, 115).Line(1, 1), other.Line(2, 1), 5000) {
		t.Fatal("another waveform is not alike")
	}
}

func TestMaybeAlikeLeavesStepsAlone(t *testing.T) {
	m := mk(Source{Name: "M", Load: Load{Kind: "steps", PeriodS: 10, Steps: []Step{{0, 100}, {4, 5}}}})
	for s1 := int64(1); s1 < 30; s1++ {
		for s2 := s1 + 1; s2 < 30; s2++ {
			if MaybeAlike(m.Line(s1, 1), m.Line(s2, 1), 5000) {
				t.Fatal("steps loads: only Alike decides")
			}
		}
	}
	c := mk(Source{Name: "C", Load: Load{Kind: "constant"}})
	if MaybeAlike(c.Line(1, 1), c.Line(2, 1), 5000) {
		t.Fatal("constant loads are Same, not MaybeAlike")
	}
}
