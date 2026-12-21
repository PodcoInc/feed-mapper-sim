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
	ErrInUse    = errors.New("instances of this source are on sites")
)

// Store keeps the sources (state/sources.json).
type Store struct {
	st *state.Dir

	mu      sync.RWMutex
	sources map[string]*Source
	// OnChange is called after a source changes (devices read the new one).
	OnChange func(name string)
	// UsedBy lists the instances of a source ("SITE: Feeder A #1").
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
	if src.PhaseHarmonics != nil {
		c.PhaseHarmonics = make([][]Harmonic, len(src.PhaseHarmonics))
		for i, h := range src.PhaseHarmonics {
			c.PhaseHarmonics[i] = append([]Harmonic(nil), h...)
		}
	}
	if src.PhaseLoads != nil {
		c.PhaseLoads = append([]Load(nil), src.PhaseLoads...)
		for i := range c.PhaseLoads {
			c.PhaseLoads[i].Steps = append([]Step(nil), src.PhaseLoads[i].Steps...)
		}
	}
	if src.LegLoads != nil {
		c.LegLoads = append([]Load(nil), src.LegLoads...)
		for i := range c.LegLoads {
			c.LegLoads[i].Steps = append([]Step(nil), src.LegLoads[i].Steps...)
		}
	}
	return &c
}

// Listed is a source as listed: with who uses it and what to look at.
type Listed struct {
	Source
	UsedBy   []string `json:"used_by"`
	Warnings []string `json:"warnings"`
}

// List is every source, by name.
func (s *Store) List() []Listed {
	s.mu.RLock()
	list := s.listLocked()
	s.mu.RUnlock()
	out := make([]Listed, 0, len(list))
	for _, src := range list {
		l := Listed{Source: *src, UsedBy: []string{}, Warnings: []string{}}
		if s.UsedBy != nil {
			l.UsedBy = s.UsedBy(src.Name)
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
	TemplateThreePhase = "three_phase" // three conductors at 0°, 120°, 240°, one random load
)

// Create adds a source from a template.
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
		src.Phases = 3
		if src.Load.Kind == "" {
			src.Load = Load{Kind: "random"}
		}
		if src.ImbalancePct == 0 {
			src.ImbalancePct = 20
		}
		made = []Source{src}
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
	// A deep copy: the patch must not write into the current source's lists.
	next := *copyOf(cur)
	if err := json.Unmarshal(patch, &next); err != nil {
		s.mu.Unlock()
		return Source{}, err
	}
	next.Name = name
	// A frequency given as 0 is a mistake to say, not a field left out (Defaults would make it DefaultFreqHz).
	if next.FreqHz == 0 {
		s.mu.Unlock()
		return Source{}, errors.New("freq_hz: 40–70")
	}
	next.Defaults()
	// A source's phases are fixed: its lines on sites are wired to its conductors.
	if next.Phases != cur.Phases {
		s.mu.Unlock()
		return Source{}, errors.New("phases: set when the source is created")
	}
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

// Rename gives a source a new name. Its instances on sites still name the
// old one: the caller renames them too (sites.Store.RenameSource).
func (s *Store) Rename(name, to string) (Source, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	cur, ok := s.sources[name]
	if !ok {
		return Source{}, ErrNotFound
	}
	if to == name {
		return *cur, nil
	}
	if _, ok := s.sources[to]; ok {
		return Source{}, fmt.Errorf("%w: %s", ErrExists, to)
	}
	next := *cur
	next.Name = to
	if err := next.Validate(); err != nil {
		return Source{}, err
	}
	delete(s.sources, name)
	s.sources[to] = &next
	if err := s.save(); err != nil {
		delete(s.sources, to)
		s.sources[name] = cur
		return Source{}, err
	}
	return next, nil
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

// Preview is a stretch of a line: per conductor, the waveform at 4000 Hz over
// the first waveMs, and the RMS of each mains cycle over the whole stretch.
type Preview struct {
	FromUs int64         `json:"from_us"`
	Ms     int           `json:"ms"`
	WaveHz int           `json:"wave_hz"`
	Lines  []PreviewLine `json:"lines"`
}

// PreviewLine is one conductor.
type PreviewLine struct {
	Wave []float64 `json:"wave"`
	// One RMS per cycle (1 ÷ freq_hz apart), amps.
	Rms []float64 `json:"rms"`
}

// MakePreview samples every conductor of src, as an instance with seed, over
// ms milliseconds from fromUs: the waveform over the first waveMs of it, the
// RMS of each cycle over all of it.
func MakePreview(src *Source, seed int64, fromUs int64, ms, waveMs int) Preview {
	const waveHz = 4000
	waveMs = min(waveMs, ms)
	p := Preview{FromUs: fromUs, Ms: ms, WaveHz: waveHz, Lines: []PreviewLine{}}
	for k := 1; k <= src.Phases; k++ {
		ln := src.Line(seed, k)
		var pl PreviewLine
		for i := 0; i < waveMs*waveHz/1000; i++ {
			pl.Wave = append(pl.Wave, round3(ln.Amps(float64(fromUs)+float64(i)*1e6/waveHz)))
		}
		cycleUs := 1e6 / ln.FreqHz
		for c := 0.0; c*cycleUs < float64(ms)*1000; c++ {
			var sq float64
			const n = 40
			for j := 0; j < n; j++ {
				a := ln.Amps(float64(fromUs) + c*cycleUs + float64(j)*cycleUs/n)
				sq += a * a
			}
			pl.Rms = append(pl.Rms, round3(math.Sqrt(sq/n)))
		}
		p.Lines = append(p.Lines, pl)
	}
	return p
}

func round3(v float64) float64 { return math.Round(v*1000) / 1000 }

// Trend is a source's current over time: RMS amps of A of an instance with
// Seed (taken from the name, so sources alike still draw apart) every stepMs.
type Trend struct {
	Name string `json:"name"`
	Seed int64  `json:"seed"`
	// Rms: one list per conductor (A–C on a three-phase source).
	Rms [][]float64 `json:"rms"`
}

// ShowSeed is the seed a source is shown with when no instance is meant.
func ShowSeed(name string) int64 { return int64(hash64(name, 7)%999_983) + 1 }

// Trends is every source's trend over ms milliseconds from fromUs. The RMS
// of a cycle is RmsA × the load then (harmonics are scaled to keep it so).
func (s *Store) Trends(fromUs int64, ms, stepMs int) []Trend {
	s.mu.RLock()
	list := s.listLocked()
	s.mu.RUnlock()
	out := make([]Trend, 0, len(list))
	for _, src := range list {
		seed := ShowSeed(src.Name)
		t := Trend{Name: src.Name, Seed: seed, Rms: [][]float64{}}
		for k := 1; k <= src.Phases; k++ {
			ln := src.Line(seed, k)
			rms := []float64{}
			for at := 0; at <= ms; at += stepMs {
				rms = append(rms, round3(ln.RmsA*ln.LoadPct(float64(fromUs)+float64(at)*1000)))
			}
			t.Rms = append(t.Rms, rms)
		}
		out = append(out, t)
	}
	return out
}
