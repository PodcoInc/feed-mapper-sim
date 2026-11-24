package sources

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"sort"
	"sync"

	"feed-mapper-sim/internal/state"
)

const fileName = "sources.json"

// Errors the API maps to status codes.
var (
	ErrNotFound = errors.New("no such source")
	ErrExists   = errors.New("a source with this name already exists")
	ErrInUse    = errors.New("channels use this source")
)

// Store keeps the sources (state/sources.json).
type Store struct {
	st *state.Dir

	mu      sync.RWMutex
	sources map[string]*Source
	// OnChange is called after a source changes (devices read the new one).
	OnChange func(name string)
	// UsedBy lists the wires on a source ("SITE: CABLE-END L1").
	UsedBy func(name string) []string
}

// Open loads the saved sources.
func Open(st *state.Dir) (*Store, error) {
	s := &Store{st: st, sources: map[string]*Source{}}
	var list []*Source
	if err := st.Load(fileName, &list); err != nil {
		return nil, fmt.Errorf("reading %s: %w", fileName, err)
	}
	for _, src := range list {
		src.Defaults()
		s.sources[src.Name] = src
	}
	return s, nil
}

func (s *Store) save() error {
	list := s.listLocked()
	return s.st.Save(fileName, list)
}

func (s *Store) listLocked() []*Source {
	list := make([]*Source, 0, len(s.sources))
	for _, src := range s.sources {
		list = append(list, src)
	}
	sort.Slice(list, func(i, j int) bool { return list[i].Name < list[j].Name })
	return list
}

// Get returns a copy of a source (nil if there is none): safe to read while
// the store changes.
func (s *Store) Get(name string) *Source {
	s.mu.RLock()
	defer s.mu.RUnlock()
	src, ok := s.sources[name]
	if !ok {
		return nil
	}
	return copyOf(src)
}

func copyOf(src *Source) *Source {
	c := *src
	c.Harmonics = append([]Harmonic(nil), src.Harmonics...)
	c.Load.Steps = append([]Step(nil), src.Load.Steps...)
	if src.On != nil {
		on := *src.On
		c.On = &on
	}
	return &c
}

// Twins are the other sources with the same parameters: lines a run cannot
// tell from this one.
func (s *Store) Twins(name string) []string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	src, ok := s.sources[name]
	if !ok {
		return nil
	}
	var out []string
	for _, o := range s.listLocked() {
		if o.Name != name && src.SameAs(o) {
			out = append(out, o.Name)
		}
	}
	return out
}

// Copy makes a new source with from's parameters; a varying load gets a
// seed of its own (taken from the new name), so the copy looks alike but is
// another line.
func (s *Store) Copy(from, name string) (Source, error) {
	src := s.Get(from)
	if src == nil {
		return Source{}, ErrNotFound
	}
	src.Name = name
	if src.Load.Kind == "random" {
		src.Load.Seed = 0
	}
	made, err := s.Create(*src, "")
	if err != nil {
		return Source{}, err
	}
	return made[0], nil
}

// Listed is a source as listed: with who uses it and what to look at.
type Listed struct {
	Source
	UsedBy   []string `json:"used_by"`
	Warnings []string `json:"warnings"`
	// Twins: other sources with the same parameters.
	Twins []string `json:"twins"`
}

// List is every source, by name.
func (s *Store) List() []Listed {
	s.mu.RLock()
	list := s.listLocked()
	s.mu.RUnlock()
	out := make([]Listed, 0, len(list))
	for _, src := range list {
		l := Listed{Source: *src, UsedBy: []string{}, Warnings: []string{}, Twins: []string{}}
		if s.UsedBy != nil {
			l.UsedBy = s.UsedBy(src.Name)
		}
		for _, o := range list {
			if o.Name != src.Name && src.SameAs(o) {
				l.Warnings = append(l.Warnings, fmt.Sprintf("the same line as %s: a run cannot tell them apart", o.Name))
				l.Twins = append(l.Twins, o.Name)
			}
		}
		out = append(out, l)
	}
	return out
}

// Templates for new sources.
const (
	TemplateVarying    = "varying"     // random load (the default)
	TemplateSteady     = "steady"      // constant load
	TemplateMotor      = "motor"       // steps: on 4 s, off 6 s
	TemplateThreePhase = "three_phase" // NAME.L1/L2/L3 at 0°, 120°, 240°, one load
)

// Create adds a source, or with three_phase three of them (NAME.L1, .L2, .L3).
func (s *Store) Create(src Source, template string) ([]Source, error) {
	var made []Source
	switch template {
	case "", TemplateVarying:
		made = []Source{src}
	case TemplateSteady:
		src.Load = Load{Kind: "constant"}
		made = []Source{src}
	case TemplateMotor:
		src.Load = Load{Kind: "steps", PeriodS: 10, Steps: []Step{{0, 100}, {4, 5}}}
		made = []Source{src}
	case TemplateThreePhase:
		if src.Load.Kind == "" || src.Load.Kind == "random" {
			// One load for the three phases, as on a three-phase feeder.
			seed := src.Load.Seed
			if seed == 0 {
				seed = int64(hash64(src.Name, 77)>>33) + 1
			}
			src.Load = Load{Kind: "random", Seed: seed}
		}
		for i, ph := range []float64{0, 120, 240} {
			p := src
			p.Name = fmt.Sprintf("%s.L%d", src.Name, i+1)
			p.PhaseDeg = src.PhaseDeg + ph
			made = append(made, p)
		}
	default:
		return nil, fmt.Errorf("template: varying, steady, motor or three_phase")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range made {
		made[i].Defaults()
		if err := made[i].Validate(); err != nil {
			return nil, err
		}
		if _, ok := s.sources[made[i].Name]; ok {
			return nil, fmt.Errorf("%w: %s", ErrExists, made[i].Name)
		}
	}
	for i := range made {
		c := made[i]
		s.sources[c.Name] = &c
	}
	return made, s.save()
}

// Update changes a source's parameters: the fields given in patch (a JSON
// object) replace its own; the name stays.
func (s *Store) Update(name string, patch json.RawMessage) (Source, error) {
	s.mu.Lock()
	cur, ok := s.sources[name]
	if !ok {
		s.mu.Unlock()
		return Source{}, ErrNotFound
	}
	next := *cur
	if err := json.Unmarshal(patch, &next); err != nil {
		s.mu.Unlock()
		return Source{}, err
	}
	next.Name = name
	next.Defaults()
	if err := next.Validate(); err != nil {
		s.mu.Unlock()
		return Source{}, err
	}
	s.sources[name] = &next
	err := s.save()
	s.mu.Unlock()
	if s.OnChange != nil {
		s.OnChange(name)
	}
	return next, err
}

// Delete removes a source no channel uses.
func (s *Store) Delete(name string) error {
	if s.UsedBy != nil {
		if used := s.UsedBy(name); len(used) > 0 {
			return fmt.Errorf("%w: %v", ErrInUse, used)
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.sources[name]; !ok {
		return ErrNotFound
	}
	delete(s.sources, name)
	return s.save()
}

// Preview is a stretch of a source: the waveform at 4000 Hz over the first
// WaveMs, and the RMS of each mains cycle over the whole stretch.
type Preview struct {
	FromUs int64     `json:"from_us"`
	Ms     int       `json:"ms"`
	WaveHz int       `json:"wave_hz"`
	Wave   []float64 `json:"wave"`
	// One RMS per cycle (1 ÷ freq_hz apart), amps.
	Rms []float64 `json:"rms"`
}

// MakePreview samples src over ms milliseconds from fromUs.
func MakePreview(src *Source, fromUs int64, ms int) Preview {
	const waveHz = 4000
	waveMs := min(ms, 200)
	p := Preview{FromUs: fromUs, Ms: ms, WaveHz: waveHz}
	for i := 0; i < waveMs*waveHz/1000; i++ {
		p.Wave = append(p.Wave, round3(src.Amps(float64(fromUs)+float64(i)*1e6/waveHz)))
	}
	cycleUs := 1e6 / src.FreqHz
	for c := 0.0; c*cycleUs < float64(ms)*1000; c++ {
		var sq float64
		const n = 40
		for k := 0; k < n; k++ {
			a := src.Amps(float64(fromUs) + c*cycleUs + float64(k)*cycleUs/n)
			sq += a * a
		}
		p.Rms = append(p.Rms, round3(math.Sqrt(sq/n)))
	}
	return p
}

func round3(v float64) float64 { return math.Round(v*1000) / 1000 }
