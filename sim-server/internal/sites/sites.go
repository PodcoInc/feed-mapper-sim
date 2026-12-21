// Package sites is the app backend's sites: external id, name, which app
// users may enter; and the simulator's workspace: the terminals really on the
// site and the lines on them.
// mapper-server knows a site only as a domain, made when the first device is
// assigned to it; creating a site here does not call mapper-server.
package sites

import (
	"errors"
	"fmt"
	"math"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"feed-mapper-sim/internal/sources"
	"feed-mapper-sim/internal/state"
)

const file = "sites.json"

var (
	ErrNotFound = errors.New("no such site")
	ErrExists   = errors.New("a site with this external id exists")
)

// Terminal is where a cable starts (head: a breaker) or ends (tail: a panel
// feed, a socket, a machine), as it really is on the site: the simulator's,
// not the app's. Its id is the cable end external id the app is offered when
// installing; installing on that cable end clamps the CTs on this terminal.
type Terminal struct {
	ID       string  `json:"id"`
	Name     string  `json:"name"`
	Side     string  `json:"side"`     // head | tail
	Channels int     `json:"channels"` // 1–3
	Slots    []Slot  `json:"slots"`    // one per channel: L1, L2, L3
	X        float64 `json:"x"`
	Y        float64 `json:"y"`

	// PhasesOverride: how many phases the cable has, when not as wired (e.g.
	// a single-phase tap of a three-phase line: 1). 0: as wired.
	PhasesOverride int `json:"phases_override,omitempty"`
	// Phases is derived, never stored or taken from a request: the override,
	// else Channels, at most the phases of the line its first wired slot
	// carries (two wires of a three-phase line: 2).
	// The app sends it as the cable end's phases.
	Phases int `json:"phases"`
}

// Slot is a conductor of a terminal: the line it carries (an instance, and
// which of its conductors), and what this end alone adds (none of which makes
// it another line). A head and a tail slot on the same line are the two ends
// of one cable.
type Slot struct {
	Instance  string  `json:"instance"`            // "": no current
	Conductor int     `json:"conductor,omitempty"` // of a three-phase instance: 1–3 (0: 1)
	Scale     float64 `json:"scale,omitempty"`
	Invert    bool    `json:"invert,omitempty"`
	NoiseA    float64 `json:"noise_a,omitempty"`
	DelayUs   float64 `json:"delay_us,omitempty"`
}

// Instance is one line on the site, of a signal source: the source's
// parameters with a seed of its own, so two instances of one source look
// alike but are other lines.
type Instance struct {
	ID     string `json:"id"`
	Source string `json:"source"`
	N      int    `json:"n"` // Source #N
	Seed   int64  `json:"seed"`
	// On: the line carries current; off is a tripped breaker (both ends read
	// nothing).
	On    *bool   `json:"on"`
	Color string  `json:"color"`
	X     float64 `json:"x"`
	Y     float64 `json:"y"`
}

// Label is how an instance is named: "Feeder A #1".
func (i Instance) Label() string { return fmt.Sprintf("%s #%d", i.Source, i.N) }

// IsOn: the line carries current.
func (i Instance) IsOn() bool { return i.On == nil || *i.On }

// Site is one site: the app backend's (id, name) and the simulator's
// workspace (terminals and the lines on them). Every app user may enter every
// site: no members, so testing needs no setting up.
type Site struct {
	ExternalID string     `json:"external_id"`
	Name       string     `json:"name"`
	Instances  []Instance `json:"instances"`
	Terminals  []Terminal `json:"terminals"`
	CreatedAt  time.Time  `json:"created_at"`
	// CableEnds: v0.3 sites, read once and made into terminals.
	CableEnds []oldCableEnd `json:"cable_ends,omitempty"`
}

type oldCableEnd struct {
	ExternalID string `json:"external_id"`
	Name       string `json:"name"`
	Side       string `json:"side"`
	Phases     int    `json:"phases"`
	Wires      []struct {
		Source  string  `json:"source"`
		Scale   float64 `json:"scale"`
		Invert  bool    `json:"invert"`
		NoiseA  float64 `json:"noise_a"`
		DelayUs float64 `json:"delay_us"`
	} `json:"wires"`
}

// Patch changes a site; nil leaves a field as it is. The external id cannot
// change.
type Patch struct {
	Name      *string     `json:"name"`
	Instances *[]Instance `json:"instances"`
	Terminals *[]Terminal `json:"terminals"`
}

// IDRe is what an external id (of a site, a cable end) or an app user id may
// look like: it goes into URL paths.
var IDRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._@:-]{0,99}$`)

// Store keeps the sites in sites.json.
type Store struct {
	st    *state.Dir
	mu    sync.Mutex
	sites map[string]*Site

	// Source looks up a signal source (set before use; nil: none).
	Source func(name string) *sources.Source
	// OnChange is called after a site changes (devices read their lines anew).
	OnChange func()
}

// Open reads sites.json.
func Open(st *state.Dir) (*Store, error) {
	var list []Site
	if err := st.Load(file, &list); err != nil {
		return nil, fmt.Errorf("%s: %w", file, err)
	}
	s := &Store{st: st, sites: map[string]*Site{}}
	migrated := false
	for i := range list {
		site := list[i]
		if len(site.CableEnds) > 0 {
			fromCableEnds(&site)
			migrated = true
		}
		tidy(&site)
		s.sites[site.ExternalID] = &site
	}
	if migrated {
		if err := s.save(); err != nil {
			return nil, err
		}
	}
	return s, nil
}

func (s *Store) save() error {
	return s.st.Save(file, s.listLocked())
}

func (s *Store) listLocked() []Site {
	out := []Site{}
	for _, site := range s.sites {
		out = append(out, s.withPhases(clone(site)))
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ExternalID < out[j].ExternalID })
	return out
}

func clone(site *Site) Site {
	c := *site
	c.Instances = slices.Clone(site.Instances)
	for i := range c.Instances {
		if on := c.Instances[i].On; on != nil {
			v := *on
			c.Instances[i].On = &v
		}
	}
	c.Terminals = slices.Clone(site.Terminals)
	for i := range c.Terminals {
		c.Terminals[i].Slots = slices.Clone(c.Terminals[i].Slots)
	}
	return c
}

// List is every site.
func (s *Store) List() []Site {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.listLocked()
}

// Get is one site.
func (s *Store) Get(id string) (Site, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	site, ok := s.sites[id]
	if !ok {
		return Site{}, fmt.Errorf("%w: %s", ErrNotFound, id)
	}
	return s.withPhases(clone(site)), nil
}

func (s *Store) withPhases(site Site) Site {
	srcOf := map[string]string{}
	for _, in := range site.Instances {
		srcOf[in.ID] = in.Source
	}
	for i := range site.Terminals {
		t := &site.Terminals[i]
		t.Phases = t.Channels
		for _, sl := range t.Slots {
			if sl.Instance == "" {
				continue
			}
			if name, ok := srcOf[sl.Instance]; ok && s.Source != nil {
				// Auto: the wires the cable has, at most the source's phases
				// (two wires of a three-phase line: 2).
				if src := s.Source(name); src != nil && src.Phases > 0 {
					t.Phases = min(t.Channels, src.Phases)
				}
			}
			break
		}
		if t.PhasesOverride != 0 {
			t.Phases = t.PhasesOverride
		}
	}
	return site
}

// Domains is the external ids of every site: the domains an app user's token
// may use (every user may enter every site).
func (s *Store) Domains() []string {
	out := []string{}
	for _, site := range s.List() {
		out = append(out, site.ExternalID)
	}
	return out
}

// Create adds a site.
func (s *Store) Create(site Site) (Site, error) {
	site.ExternalID = strings.TrimSpace(site.ExternalID)
	site.Name = strings.TrimSpace(site.Name)
	if site.Name == "" {
		site.Name = site.ExternalID
	}
	if err := s.validate(&site); err != nil {
		return Site{}, err
	}
	site.CreatedAt = time.Now().UTC()
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.sites[site.ExternalID]; ok {
		return Site{}, fmt.Errorf("%w: %s", ErrExists, site.ExternalID)
	}
	s.sites[site.ExternalID] = &site
	if err := s.save(); err != nil {
		delete(s.sites, site.ExternalID)
		return Site{}, err
	}
	return s.withPhases(clone(&site)), nil
}

// Update changes a site.
func (s *Store) Update(id string, p Patch) (Site, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	cur, ok := s.sites[id]
	if !ok {
		return Site{}, fmt.Errorf("%w: %s", ErrNotFound, id)
	}
	next := clone(cur)
	if p.Name != nil {
		next.Name = strings.TrimSpace(*p.Name)
	}
	if p.Instances != nil {
		next.Instances = slices.Clone(*p.Instances)
	}
	if p.Terminals != nil {
		next.Terminals = slices.Clone(*p.Terminals)
	}
	if err := s.validate(&next); err != nil {
		return Site{}, err
	}
	s.sites[id] = &next
	if err := s.save(); err != nil {
		s.sites[id] = cur
		return Site{}, err
	}
	if s.OnChange != nil {
		go s.OnChange()
	}
	return s.withPhases(clone(&next)), nil
}

// RenameSource makes every instance of a source on every site name it by its
// new name. Instances keep their ids, numbers and seeds: they are the same
// lines.
func (s *Store) RenameSource(from, to string) error {
	s.mu.Lock()
	changed := false
	for _, st := range s.sites {
		for i := range st.Instances {
			if st.Instances[i].Source == from {
				st.Instances[i].Source = to
				changed = true
			}
		}
	}
	var err error
	if changed {
		err = s.save()
	}
	s.mu.Unlock()
	if changed && s.OnChange != nil {
		go s.OnChange()
	}
	return err
}

// Delete removes the site from the sim-server only: mapper-server's domain,
// assignments and results stay.
func (s *Store) Delete(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	cur, ok := s.sites[id]
	if !ok {
		return fmt.Errorf("%w: %s", ErrNotFound, id)
	}
	delete(s.sites, id)
	if err := s.save(); err != nil {
		s.sites[id] = cur
		return err
	}
	return nil
}

// validate checks a site and tidies its lists (trimmed, terminal names defaulting to their ids, one slot per channel,
// instances numbered and seeded).
func (s *Store) validate(site *Site) error {
	var problems []string
	if !IDRe.MatchString(site.ExternalID) {
		problems = append(problems, "external_id: 1–100 letters, digits or . _ @ : -, starting with a letter or digit")
	}
	if site.Name == "" || len(site.Name) > 200 {
		problems = append(problems, "name: 1–200 characters")
	}
	tidy(site)
	phases := map[string]int{} // instance → its source's phases
	for _, in := range site.Instances {
		at := "instances: " + in.ID
		switch {
		case !IDRe.MatchString(in.ID):
			problems = append(problems, fmt.Sprintf("instances: %q is not an id", in.ID))
			continue
		case phases[in.ID] != 0:
			problems = append(problems, at+" is listed twice")
			continue
		}
		var src *sources.Source
		if s.Source != nil {
			src = s.Source(in.Source)
		}
		if src == nil {
			problems = append(problems, fmt.Sprintf("%s: no source %s", at, in.Source))
			phases[in.ID] = 3
			continue
		}
		phases[in.ID] = src.Phases
	}
	seen := map[string]bool{}
	for _, t := range site.Terminals {
		switch {
		case !IDRe.MatchString(t.ID):
			problems = append(problems, fmt.Sprintf("terminals: %q is not an external id", t.ID))
		case seen[t.ID]:
			problems = append(problems, fmt.Sprintf("terminals: %s is listed twice", t.ID))
		}
		seen[t.ID] = true
		if len(t.Name) > 200 {
			problems = append(problems, fmt.Sprintf("terminals: the name of %s is over 200 characters", t.ID))
		}
		if t.Side != "head" && t.Side != "tail" {
			problems = append(problems, fmt.Sprintf("terminals: side of %s is head or tail", t.ID))
		}
		if t.PhasesOverride < 0 || t.PhasesOverride > 3 {
			problems = append(problems, fmt.Sprintf("terminals: phases_override of %s is 1, 2 or 3 (or none)", t.ID))
		}
		if t.Channels < 1 || t.Channels > 3 {
			problems = append(problems, fmt.Sprintf("terminals: %s has 1–3 channels", t.ID))
			continue
		}
		for k, sl := range t.Slots {
			at := fmt.Sprintf("terminals: %s L%d", t.ID, k+1)
			if sl.Instance != "" {
				n, ok := phases[sl.Instance]
				switch {
				case !ok:
					problems = append(problems, fmt.Sprintf("%s: no instance %s", at, sl.Instance))
				case sl.Conductor < 1 || sl.Conductor > n:
					problems = append(problems, fmt.Sprintf("%s: conductor %d of %s, which has %d", at, sl.Conductor, sl.Instance, n))
				}
			}
			if sl.Scale < 0 || sl.Scale > 100 {
				problems = append(problems, at+": scale is 0–100 (0: 1)")
			}
			if sl.NoiseA < 0 || sl.NoiseA > 100 {
				problems = append(problems, at+": noise_a is 0–100")
			}
			if sl.DelayUs < -1e6 || sl.DelayUs > 1e6 {
				problems = append(problems, at+": delay_us is ±1000000")
			}
		}
	}
	if len(problems) > 0 {
		return errors.New(strings.Join(problems, "; "))
	}
	return nil
}

// Colors for new instances, in turn.
var Colors = []string{"#465fff", "#f79009", "#12b76a", "#ee46bc", "#06aed4", "#a48afb", "#f04438", "#84cc16", "#eab308", "#14b8a6"}

// tidy fills what is left out: trimmed ids, names, a slot per channel, an
// instance's number, seed, color and being on.
func tidy(site *Site) {
	if site.Instances == nil {
		site.Instances = []Instance{}
	}
	if site.Terminals == nil {
		site.Terminals = []Terminal{}
	}
	for i := range site.Instances {
		in := &site.Instances[i]
		in.ID = strings.TrimSpace(in.ID)
		in.Source = strings.TrimSpace(in.Source)
		if in.N < 1 {
			n := 1
			for _, o := range site.Instances {
				if o.Source == in.Source && o.N >= n {
					n = o.N + 1
				}
			}
			in.N = n
		}
		if in.Seed == 0 {
			in.Seed = SeedOf(site.ExternalID, in.ID)
		}
		if in.Color == "" {
			in.Color = Colors[i%len(Colors)]
		}
		if in.On == nil {
			on := true
			in.On = &on
		}
	}
	for i := range site.Terminals {
		t := &site.Terminals[i]
		t.ID = strings.TrimSpace(t.ID)
		t.Name = strings.TrimSpace(t.Name)
		t.Phases = 0 // derived on the way out, never kept
		if t.Name == "" {
			t.Name = t.ID
		}
		if t.Channels < 1 || t.Channels > 3 {
			continue
		}
		for len(t.Slots) < t.Channels {
			t.Slots = append(t.Slots, Slot{})
		}
		t.Slots = t.Slots[:t.Channels]
		for k := range t.Slots {
			sl := &t.Slots[k]
			sl.Instance = strings.TrimSpace(sl.Instance)
			if sl.Instance == "" {
				*sl = Slot{Scale: sl.Scale, Invert: sl.Invert, NoiseA: sl.NoiseA, DelayUs: sl.DelayUs}
			} else if sl.Conductor == 0 {
				sl.Conductor = 1
			}
		}
	}
}

// SeedOf is a new instance's seed: the same for the same site and id, and
// never 0.
func SeedOf(site, id string) int64 {
	h := uint64(0xcbf29ce484222325)
	for _, c := range []byte(site + "/" + id) {
		h = (h ^ uint64(c)) * 0x100000001b3
	}
	return int64(h%999_983) + 1
}

// fromCableEnds makes a v0.3 site's cable ends into terminals, and each
// source their wires carried into one instance (laid out heads, lines,
// tails from left to right).
func fromCableEnds(site *Site) {
	ids := map[string]string{}
	y := map[string]float64{"head": 20, "tail": 20, "line": 20}
	for _, ce := range site.CableEnds {
		side := ce.Side
		if side != "tail" {
			side = "head"
		}
		t := Terminal{ID: ce.ExternalID, Name: ce.Name, Side: side, Channels: max(1, min(3, len(ce.Wires))), Y: y[side]}
		if side == "tail" {
			t.X = 526
		} else {
			t.X = 16
		}
		y[side] += 50 + 30*float64(t.Channels)
		for _, w := range ce.Wires {
			sl := Slot{Scale: w.Scale, Invert: w.Invert, NoiseA: w.NoiseA, DelayUs: w.DelayUs}
			if w.Source != "" {
				id, ok := ids[w.Source]
				if !ok {
					id = fmt.Sprintf("i%d", len(ids)+1)
					ids[w.Source] = id
					site.Instances = append(site.Instances, Instance{ID: id, Source: w.Source, X: 270, Y: y["line"]})
					y["line"] += 55
				}
				sl.Instance, sl.Conductor = id, 1
			}
			t.Slots = append(t.Slots, sl)
		}
		site.Terminals = append(site.Terminals, t)
	}
	site.CableEnds = nil
}

// Line is what a slot carries: one conductor of an instance.
type Line struct {
	// Key names the line: SITE/instance/conductor. Two slots with the same
	// key are the two ends of one cable.
	Key string `json:"key"`
	// Name: "Feeder A #1", with " B" on a three-phase instance (its conductor: A, B, C).
	Name string `json:"name"`
	On   bool   `json:"on"`
	// Source: the current (the source's parameters, with the instance's seed
	// and the conductor's phase).
	Source *sources.Source `json:"source,omitempty"`
}

// At is slot n (1–3) of a site's terminal and the line it carries (nil: none,
// or its instance or source is gone); ok is false when there is no such slot.
func (s *Store) At(site, terminal string, n int) (Slot, *Line, bool) {
	s.mu.Lock()
	st, ok := s.sites[site]
	if !ok {
		s.mu.Unlock()
		return Slot{}, nil, false
	}
	var sl Slot
	found := false
	for _, t := range st.Terminals {
		if t.ID == terminal && n >= 1 && n <= len(t.Slots) {
			sl, found = t.Slots[n-1], true
		}
	}
	var in *Instance
	for i := range st.Instances {
		if st.Instances[i].ID == sl.Instance {
			c := st.Instances[i]
			in = &c
		}
	}
	s.mu.Unlock()
	if !found {
		return Slot{}, nil, false
	}
	if in == nil {
		return sl, nil, true
	}
	return sl, s.line(site, *in, sl.Conductor), true
}

func (s *Store) line(site string, in Instance, conductor int) *Line {
	if s.Source == nil {
		return nil
	}
	src := s.Source(in.Source)
	if src == nil {
		return nil
	}
	cur := src.Line(in.Seed, max(conductor, 1))
	if cur == nil {
		return nil
	}
	name := in.Label()
	if src.Phases > 1 {
		name += " " + string(rune('A'+max(conductor, 1)-1))
	}
	return &Line{Key: fmt.Sprintf("%s/%s/%d", site, in.ID, max(conductor, 1)), Name: name, On: in.IsOn(), Source: cur}
}

// InstanceTrend is an instance's current over a stretch: its RMS every step,
// one list per conductor (A–C of a three-phase one).
type InstanceTrend struct {
	ID  string      `json:"id"`
	On  bool        `json:"on"`
	Rms [][]float64 `json:"rms"`
	// StepShift: on a steps load, how many twentieths of its period the
	// instance's seed shifts its steps by (A's).
	StepShift int `json:"step_shift,omitempty"`
	// Twins: the other instances a run cannot tell it from (their L1s alike,
	// within the server's slide).
	Twins []string `json:"twins"`
}

// Trend is every instance's current on a site from fromUs (µs since the
// epoch), every stepMs over ms: what the workspace draws. An instance whose
// source is gone has no curves. lagUs: how far the server may slide captures
// (for the twins).
func (s *Store) Trend(site string, fromUs int64, ms, stepMs int, lagUs float64) ([]InstanceTrend, error) {
	s.mu.Lock()
	st, ok := s.sites[site]
	var list []Instance
	if ok {
		list = slices.Clone(st.Instances)
	}
	s.mu.Unlock()
	if !ok {
		return nil, fmt.Errorf("%w: %s", ErrNotFound, site)
	}
	out := make([]InstanceTrend, 0, len(list))
	l1 := make([]*sources.Source, len(list))
	for n, in := range list {
		if s.Source != nil {
			if src := s.Source(in.Source); src != nil {
				l1[n] = src.Line(in.Seed, 1)
			}
		}
	}
	for n, in := range list {
		t := InstanceTrend{ID: in.ID, On: in.IsOn(), Rms: [][]float64{}, Twins: []string{}}
		for m, o := range list {
			if m != n && l1[n] != nil && l1[m] != nil && sources.Alike(l1[n], l1[m], lagUs) {
				t.Twins = append(t.Twins, o.ID)
			}
		}
		var src *sources.Source
		if s.Source != nil {
			src = s.Source(in.Source)
		}
		for k := 1; src != nil && k <= src.Phases; k++ {
			ln := src.Line(in.Seed, k)
			vals := make([]float64, 0, ms/stepMs+1)
			for at := 0; at <= ms; at += stepMs {
				vals = append(vals, math.Round(ln.RmsA*ln.LoadPct(float64(fromUs)+float64(at)*1000)*1000)/1000)
			}
			t.Rms = append(t.Rms, vals)
			if k == 1 {
				t.StepShift = ln.StepShift()
			}
		}
		out = append(out, t)
	}
	return out, nil
}

// Lines is every line on a site: each conductor of each instance.
func (s *Store) Lines(site string) []Line {
	s.mu.Lock()
	st, ok := s.sites[site]
	var list []Instance
	if ok {
		list = slices.Clone(st.Instances)
	}
	s.mu.Unlock()
	out := []Line{}
	for _, in := range list {
		for k := 1; k <= 3; k++ {
			if l := s.line(site, in, k); l != nil {
				out = append(out, *l)
			}
		}
	}
	return out
}

// Twins are the other lines on the site a run cannot tell from l, when it
// may slide captures up to lagUs against each other (keys).
func (s *Store) Twins(site string, l *Line, lagUs float64) []string {
	out := []string{}
	if l == nil {
		return out
	}
	for _, o := range s.Lines(site) {
		if o.Key != l.Key && sources.Alike(o.Source, l.Source, lagUs) {
			out = append(out, o.Key)
		}
	}
	return out
}

// UsedBy lists the instances of a source: "SITE: Feeder A #1".
func (s *Store) UsedBy(source string) []string {
	out := []string{}
	for _, st := range s.List() {
		for _, in := range st.Instances {
			if in.Source == source {
				out = append(out, fmt.Sprintf("%s: %s", st.ExternalID, in.Label()))
			}
		}
	}
	return out
}
