// Package sources is the simulator's signal sources: templates of the current
// on a kind of line, as a function of absolute time. A line is an
// instance of a source on a site: the source's parameters with the instance's
// own seed. Two channels on the same instance read the same line (each through
// its device's own measurement error), so they should match.
package sources

import (
	"errors"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strings"
)

// Harmonic is one harmonic of the fundamental.
type Harmonic struct {
	Order    int     `json:"order"`     // 2–25
	Pct      float64 `json:"pct"`       // amplitude, % of the fundamental
	PhaseDeg float64 `json:"phase_deg"` // its phase
}

// Step is one level of a steps load: from AtS seconds into each period.
type Step struct {
	AtS float64 `json:"at_s"`
	Pct float64 `json:"pct"`
}

// Load is how the current varies over time, as a % of RmsA.
type Load struct {
	// constant | random | steps
	Kind string `json:"kind"`
	// constant: the level, % of RmsA; 0: 100.
	Pct float64 `json:"pct,omitempty"`
	// random: a new level every SlotMs, between MinPct and MaxPct, smoothly
	// joined; Seed picks the levels (an instance's seed; 0: taken from the
	// name).
	SlotMs int     `json:"slot_ms,omitempty"`
	MinPct float64 `json:"min_pct,omitempty"`
	MaxPct float64 `json:"max_pct,omitempty"`
	Seed   int64   `json:"seed,omitempty"`
	// steps: Steps repeated every PeriodS seconds; an instance's Seed shifts
	// them by a whole twentieth of the period or more (StepShift), so
	// instances switch at their own moments.
	PeriodS float64 `json:"period_s,omitempty"`
	Steps   []Step  `json:"steps,omitempty"`
}

// Source is a template of a line's current. Measurement error belongs to the
// devices that read it, not here.
type Source struct {
	Name string `json:"name"`
	// Phases: 1; 2 for a split-phase line: conductors A and B 180° apart
	// (B at PhaseDeg + 180°), Load shared by both (A +i, B −i) and each its
	// own LegLoads on top; or 3 for a three-phase line: conductors A–C at
	// PhaseDeg, +120° and +240°, with one load.
	Phases    int        `json:"phases"`
	FreqHz    float64    `json:"freq_hz"`
	RmsA      float64    `json:"rms_a"`
	PhaseDeg  float64    `json:"phase_deg"`
	Harmonics []Harmonic `json:"harmonics"`
	Load      Load       `json:"load"`
	// ImbalancePct: on a two-wire or three-phase source, each phase's load
	// wanders on its own up to ± this % around the load they share (a real
	// feeder's phases carry different loads); 0: the phases share one load
	// exactly.
	ImbalancePct float64 `json:"imbalance_pct,omitempty"`
	// PhaseHarmonics: on a two-wire or three-phase source, each phase's own
	// harmonics (A, B[, C]), for a feeder whose phases carry different
	// single-phase loads; nil: Harmonics on every phase.
	PhaseHarmonics [][]Harmonic `json:"phase_harmonics,omitempty"`
	// PhaseLoads: on a three-phase source, each phase's own load (A, B,
	// C), each with its own levels and moments; nil: Load on every phase,
	// with ImbalancePct. With them, ImbalancePct does nothing.
	PhaseLoads []Load `json:"phase_loads,omitempty"`
	// LegLoads: on a two-wire source, each wire's own load (A, B), added to
	// the shared Load, in step with its own wire; nil: the shared load only.
	LegLoads []Load `json:"leg_loads,omitempty"`

	// Set on a line of a two-wire source only (Line), kept when the line is
	// recorded: Negated on B, the negative of A's waveform; LegLoad the
	// wire's own load (from LegLoads), added to Load.
	Negated bool  `json:"negated,omitempty"`
	LegLoad *Load `json:"leg_load,omitempty"`

	// conductor: which phase this is (1–3), once made a line (Line).
	conductor int
	// ownLoad: the line's load is its phase's own (from PhaseLoads).
	ownLoad bool
}

var nameRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`)

// DefaultFreqHz is a source's mains frequency when none is given (Canada: 60 Hz).
const DefaultFreqHz = 60

// Defaults fills what is left out.
func (s *Source) Defaults() {
	if s.Phases == 0 {
		s.Phases = 1
	}
	if s.FreqHz == 0 {
		s.FreqHz = DefaultFreqHz
	}
	if s.RmsA == 0 {
		s.RmsA = 20
	}
	if s.Harmonics == nil {
		s.Harmonics = []Harmonic{}
	}
	s.Load.defaults()
	for i := range s.PhaseLoads {
		s.PhaseLoads[i].defaults()
	}
	for i := range s.LegLoads {
		s.LegLoads[i].defaults()
	}
}

func (l *Load) defaults() {
	if l.Kind == "" {
		l.Kind = "random"
	}
	if l.Kind != "constant" || l.Pct == 100 {
		l.Pct = 0 // 100 is the default; other kinds have no level of their own
	}
	switch l.Kind {
	case "random":
		if l.SlotMs == 0 {
			l.SlotMs = 200
		}
		if l.MinPct == 0 && l.MaxPct == 0 {
			l.MinPct, l.MaxPct = 30, 170
		}
	case "steps":
		if l.PeriodS == 0 {
			l.PeriodS = 10
		}
		if len(l.Steps) == 0 {
			l.Steps = []Step{{AtS: 0, Pct: 100}, {AtS: l.PeriodS / 2, Pct: 20}}
		}
	}
}

// Validate checks the parameters (after Defaults).
func (s *Source) Validate() error {
	var problems []string
	if !nameRe.MatchString(s.Name) {
		problems = append(problems, "name: 1–64 letters, digits, '.', '_' or '-', starting with a letter or digit")
	}
	if s.Phases < 1 || s.Phases > 3 {
		problems = append(problems, "phases: 1, 2 or 3")
	}
	if s.ImbalancePct < 0 || s.ImbalancePct > 100 {
		problems = append(problems, "imbalance_pct: 0–100")
	}
	if s.FreqHz < 40 || s.FreqHz > 70 {
		problems = append(problems, "freq_hz: 40–70")
	}
	if s.RmsA < 0 || s.RmsA > 5000 {
		problems = append(problems, "rms_a: 0–5000")
	}
	bad := func(list []Harmonic) bool {
		for _, h := range list {
			if h.Order < 2 || h.Order > 25 || h.Pct < 0 || h.Pct > 100 {
				return true
			}
		}
		return false
	}
	if bad(s.Harmonics) {
		problems = append(problems, "harmonics: order 2–25, pct 0–100")
	}
	if s.PhaseHarmonics != nil {
		switch {
		case s.Phases < 2 || len(s.PhaseHarmonics) != s.Phases:
			problems = append(problems, "phase_harmonics: one list per phase (A, B on a two-wire source; A, B, C on a three-phase one)")
		case slices.ContainsFunc(s.PhaseHarmonics, bad):
			problems = append(problems, "phase_harmonics: order 2–25, pct 0–100")
		}
	}
	problems = append(problems, s.Load.problems("load")...)
	if s.PhaseLoads != nil {
		if s.Phases != 3 || len(s.PhaseLoads) != 3 {
			problems = append(problems, "phase_loads: three loads (A, B, C), on a three-phase source only")
		} else {
			for i := range s.PhaseLoads {
				problems = append(problems, s.PhaseLoads[i].problems(fmt.Sprintf("phase_loads[%d]", i))...)
			}
		}
	}
	if s.Negated || s.LegLoad != nil {
		problems = append(problems, "negated, leg_load: a line's, not a source's")
	}
	if s.LegLoads != nil {
		if s.Phases != 2 || len(s.LegLoads) != 2 {
			problems = append(problems, "leg_loads: two loads (A, B), on a two-wire source only")
		} else {
			for i := range s.LegLoads {
				problems = append(problems, s.LegLoads[i].problems(fmt.Sprintf("leg_loads[%d]", i))...)
			}
		}
	}
	if len(problems) > 0 {
		return errors.New(strings.Join(problems, "; "))
	}
	return nil
}

// problems is what is wrong with a load, each named after field.
func (l *Load) problems(field string) []string {
	var problems []string
	switch l.Kind {
	case "constant":
		if l.Pct < 0 || l.Pct > 1000 {
			problems = append(problems, field+".pct: 0–1000")
		}
	case "random":
		if l.SlotMs < 20 || l.SlotMs > 60_000 {
			problems = append(problems, field+".slot_ms: 20–60000")
		}
		if l.MinPct < 0 || l.MaxPct < l.MinPct || l.MaxPct > 1000 {
			problems = append(problems, field+": 0 ≤ min_pct ≤ max_pct ≤ 1000")
		}
	case "steps":
		if l.PeriodS <= 0 || l.PeriodS > 3600 {
			problems = append(problems, field+".period_s: more than 0, at most 3600")
		}
		for _, st := range l.Steps {
			if st.AtS < 0 || st.AtS >= l.PeriodS || st.Pct < 0 || st.Pct > 1000 {
				problems = append(problems, field+".steps: 0 ≤ at_s < period_s, pct 0–1000")
				break
			}
		}
	default:
		problems = append(problems, field+".kind: constant, random or steps")
	}
	return problems
}

func hash64(s string, k uint64) uint64 {
	h := uint64(0xcbf29ce484222325)
	for i := 0; i < len(s); i++ {
		h = (h ^ uint64(s[i])) * 0x100000001b3
	}
	z := h ^ (k * 0x9e3779b97f4a7c15)
	z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9
	z = (z ^ (z >> 27)) * 0x94d049bb133111eb
	return z ^ (z >> 31)
}

// unit is uniform in [0, 1), the same for the same key and k.
func unit(key string, k uint64) float64 { return float64(hash64(key, k)>>11) / float64(uint64(1)<<53) }

func floorDiv(a, b int64) int64 {
	q := a / b
	if a%b != 0 && (a < 0) != (b < 0) {
		q--
	}
	return q
}

// seedKey is what picks a random load's levels and a steps load's shift: the
// instance's, and the phase's too when the phase has a load of its own.
func (s *Source) seedKey() string {
	key := "name:" + s.Name
	if s.Load.Seed != 0 {
		key = fmt.Sprintf("seed:%d", s.Load.Seed)
	}
	if s.ownLoad {
		key += fmt.Sprintf(":load%d", s.conductor)
	}
	return key
}

// LoadPct is the load at tUs (µs since the epoch), as a fraction of RmsA.
func (s *Source) LoadPct(tUs float64) float64 {
	p := s.sharedLoadPct(tUs)
	if s.ImbalancePct > 0 && s.conductor > 0 && !s.ownLoad {
		p *= 1 + s.ImbalancePct/100*s.phaseWander(tUs)
	}
	if s.LegLoad != nil {
		p += s.legLine().sharedLoadPct(tUs)
	}
	return p
}

// legLine is a two-wire line's own load as a line of its own: its levels and
// moments keyed by the instance and the wire (A, or B: Negated, which a
// recorded line keeps).
func (s *Source) legLine() *Source {
	wire := 1
	if s.Negated {
		wire = 2
	}
	return &Source{Name: s.Name, Load: *s.LegLoad, conductor: wire, ownLoad: true}
}

// phaseWander is this phase's own part of the load, in [-1, 1]: a new level
// as often as a random load changes (every second for the other kinds),
// smoothly joined, its own for each phase of each instance.
func (s *Source) phaseWander(tUs float64) float64 {
	slotUs := int64(1_000_000)
	if s.Load.Kind == "random" && s.Load.SlotMs > 0 {
		slotUs = int64(s.Load.SlotMs) * 1000
	}
	t := int64(math.Floor(tUs))
	slot := floorDiv(t, slotUs)
	f := (tUs - float64(slot*slotUs)) / float64(slotUs)
	key := fmt.Sprintf("%s:L%d", s.seedKey(), s.conductor)
	level := func(n int64) float64 { return 2*unit(key, uint64(n)) - 1 }
	smooth := f * f * (3 - 2*f)
	return level(slot) + (level(slot+1)-level(slot))*smooth
}

// sharedLoadPct is the load all phases share, as a fraction of RmsA.
func (s *Source) sharedLoadPct(tUs float64) float64 {
	switch s.Load.Kind {
	case "random":
		slotUs := int64(s.Load.SlotMs) * 1000
		t := int64(math.Floor(tUs))
		slot := floorDiv(t, slotUs)
		f := (tUs - float64(slot*slotUs)) / float64(slotUs)
		key := s.seedKey()
		level := func(n int64) float64 {
			return (s.Load.MinPct + (s.Load.MaxPct-s.Load.MinPct)*unit(key, uint64(n))) / 100
		}
		smooth := f * f * (3 - 2*f)
		return level(slot) + (level(slot+1)-level(slot))*smooth
	case "steps":
		period := s.Load.PeriodS * 1e6
		pos := math.Mod(tUs+float64(s.StepShift())*period/StepShifts, period) / 1e6
		if pos < 0 {
			pos += s.Load.PeriodS
		}
		pct := 100.0
		best := -1.0
		for _, st := range s.Load.Steps {
			if st.AtS <= pos && st.AtS > best {
				best, pct = st.AtS, st.Pct
			}
		}
		if best < 0 { // before the first step: the last one of the previous period
			for _, st := range s.Load.Steps {
				if st.AtS > best {
					best, pct = st.AtS, st.Pct
				}
			}
		}
		return pct / 100
	default:
		if s.Load.Pct > 0 {
			return s.Load.Pct / 100
		}
		return 1
	}
}

// StepShifts: a steps load is shifted by one of this many equal parts of
// its period. Two instances apart are at least a twentieth apart (half a
// second on a 10 s period); one in twenty pairs land on the same part, and so
// switch together.
const StepShifts = 20

// StepShift is which part of the period an instance's steps are shifted by
// (0 without a seed: the template itself; 0 when the steps never change the
// level, so shifting them changes nothing).
func (s *Source) StepShift() int {
	if s.Load.Kind != "steps" || s.Load.Seed == 0 || s.stepsLevel() {
		return 0
	}
	return int(hash64(s.seedKey(), 0x5e) % StepShifts)
}

// cycles is the fundamental's phase at tUs, in cycles, continuous over
// absolute time: whole seconds and the rest are taken apart so that float64
// keeps it exact enough for epoch-sized times.
func (s *Source) cycles(tUs float64) float64 {
	sec := math.Floor(tUs / 1e6)
	rest := tUs - sec*1e6
	whole := math.Mod(s.FreqHz*sec, 1)
	return whole + s.FreqHz*rest/1e6
}

// norm makes RmsA the RMS of the whole waveform, harmonics included.
func (s *Source) norm() float64 {
	sum := 1.0
	for _, h := range s.Harmonics {
		sum += (h.Pct / 100) * (h.Pct / 100)
	}
	return math.Sqrt(2) / math.Sqrt(sum)
}

// Amps is the line's current at tUs (µs since the epoch, fractions allowed).
func (s *Source) Amps(tUs float64) float64 {
	if s.RmsA == 0 {
		return 0
	}
	w := 2 * math.Pi * s.cycles(tUs)
	ph := s.PhaseDeg * math.Pi / 180
	v := math.Sin(w + ph)
	for _, h := range s.Harmonics {
		v += h.Pct / 100 * math.Sin(float64(h.Order)*(w+ph)+h.PhaseDeg*math.Pi/180)
	}
	if s.Negated {
		v = -v
	}
	return s.RmsA * s.LoadPct(tUs) * s.norm() * v
}

// Line is the current on conductor (1–3) of an instance with seed: this
// source's parameters, the instance's seed for a random load, and the
// conductor's phase on a three-phase source. On a two-wire source, B is the
// negative of A (180° apart: the shared load leaves on A and comes back on
// B), and each wire adds its own load (LegLoads) in step with itself. Nil
// past the source's phases.
func (s *Source) Line(seed int64, conductor int) *Source {
	if conductor < 1 || conductor > s.Phases {
		return nil
	}
	c := copyOf(s)
	c.Load.Seed = seed
	if s.Phases == 3 {
		c.PhaseDeg += 120 * float64(conductor-1)
	}
	c.Negated = s.Phases == 2 && conductor == 2
	c.LegLoad = nil
	if s.Phases == 2 && len(s.LegLoads) == 2 {
		l := s.LegLoads[conductor-1]
		l.Steps = append([]Step(nil), l.Steps...)
		l.Seed = seed
		c.LegLoad = &l
	}
	c.Phases = 1
	if s.Phases > 1 {
		c.conductor = conductor
		if len(s.PhaseHarmonics) == s.Phases {
			c.Harmonics = append([]Harmonic(nil), s.PhaseHarmonics[conductor-1]...)
		}
		if len(s.PhaseLoads) == s.Phases {
			l := s.PhaseLoads[conductor-1]
			l.Steps = append([]Step(nil), l.Steps...)
			l.Seed = seed
			c.Load = l
			c.ownLoad = true
		}
	}
	c.PhaseHarmonics = nil
	c.PhaseLoads = nil
	c.LegLoads = nil
	return c
}

// wanders: a three-phase line whose phase wanders on its own around the shared
// load (ImbalancePct), by its instance's seed (phaseWander).
func (s *Source) wanders() bool { return s.ImbalancePct > 0 && s.conductor > 0 && !s.ownLoad }

// Same: two lines (from Line) with the same current at every moment, so a run
// cannot tell them apart. The name does not count; of the seed, only what it
// does: a random load's levels, a steps load's shift, nothing on a constant
// one; all of it on a line that wanders (each instance its own wander).
func Same(a, b *Source) bool {
	x, y := *a, *b
	x.Name, y.Name = "", ""
	for _, z := range []*Source{&x, &y} {
		if z.wanders() {
			continue
		}
		switch z.Load.Kind {
		case "random":
		case "steps":
			z.Load.Seed = int64(z.StepShift())
		default:
			z.Load.Seed = 0
		}
	}
	// The wire's own load by value (a pointer prints as an address), with
	// only what its seed does, as above.
	leg := func(z *Source) string {
		if z.LegLoad == nil {
			return ""
		}
		l := *z.LegLoad
		switch l.Kind {
		case "random":
		case "steps":
			l.Seed = int64(z.legLine().StepShift())
		default:
			l.Seed = 0
		}
		z.LegLoad = nil
		return fmt.Sprint(l)
	}
	lx, ly := leg(&x), leg(&y)
	return lx == ly && fmt.Sprint(x) == fmt.Sprint(y)
}

// PhasesAlike: two phases (lines from Line) of one source that share one
// load exactly: the same current but for its phase (120° apart on a
// three-phase line, 180° on a two-wire one), so a run cannot tell which phase
// is which. Phases with an imbalance, or with loads or harmonics of their
// own, are not.
func PhasesAlike(a, b *Source) bool {
	if a.ImbalancePct != 0 || b.ImbalancePct != 0 || a.ownLoad || b.ownLoad || a.LegLoad != nil || b.LegLoad != nil {
		return false
	}
	x, y := *a, *b
	x.PhaseDeg, y.PhaseDeg = 0, 0
	x.conductor, y.conductor = 0, 0
	x.Negated, y.Negated = false, false
	return Same(&x, &y)
}

// Alike: two lines a run cannot tell apart when it may slide one against the
// other by up to lagUs in time to line them up (the server does, within a
// capture): the Same, or two steps loads alike but for a shift that sliding
// undoes (their period's shifts lie within lagUs of each other, round the
// period).
func Alike(a, b *Source, lagUs float64) bool {
	if Same(a, b) {
		return true
	}
	// Lines that wander apart stay apart however they slide.
	if a.Load.Kind != "steps" || b.Load.Kind != "steps" || a.wanders() || b.wanders() {
		return false
	}
	x, y := *a, *b
	x.Load.Seed, y.Load.Seed = 0, 0
	if !Same(&x, &y) {
		return false
	}
	period := a.Load.PeriodS * 1e6
	d := math.Abs(float64(a.StepShift()-b.StepShift())) * period / StepShifts
	return math.Min(d, period-d) <= lagUs
}

// NarrowPct: a random load whose levels lie within this many percent of
// each other barely changes, however often it changes.
const NarrowPct = 10

// MaybeAlike: two random loads with the same parameters, apart only by their
// seeds, whose load barely changes in a capture of captureMs: a new level at
// most about once in it (slot_ms × 2 ≥ the capture), or a narrow range. Their
// waveform is the same; only that slow load could tell them apart, so a run
// may not (or may). Lines that are Alike are not MaybeAlike.
func MaybeAlike(a, b *Source, captureMs float64) bool {
	if a == nil || b == nil || a.Load.Kind != "random" || b.Load.Kind != "random" || Same(a, b) {
		return false
	}
	x, y := *a, *b
	x.Name, y.Name = "", ""
	x.Load.Seed, y.Load.Seed = 0, 0
	if fmt.Sprint(x) != fmt.Sprint(y) {
		return false
	}
	return float64(a.Load.SlotMs)*2 >= captureMs || a.Load.MaxPct-a.Load.MinPct <= NarrowPct
}

// stepsLevel: a steps load whose steps are all at one level (a constant
// load, in effect).
func (s *Source) stepsLevel() bool {
	for _, st := range s.Load.Steps {
		if st.Pct != s.Load.Steps[0].Pct {
			return false
		}
	}
	return true
}
