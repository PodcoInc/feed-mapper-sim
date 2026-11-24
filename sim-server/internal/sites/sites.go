// Package sites is the app backend's sites: external id, name, which app
// users may enter, and the cable ends to pick from when installing (design §6).
// mapper-server knows a site only as a domain, made when the first device is
// assigned to it; creating a site here does not call mapper-server.
package sites

import (
	"errors"
	"fmt"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"feed-mapper-sim/internal/state"
)

const file = "sites.json"

var (
	ErrNotFound = errors.New("no such site")
	ErrExists   = errors.New("a site with this external id exists")
)

// CableEnd is one breaker or panel feed of the site's catalogue. Side and
// phases only preselect choices when installing; nothing checks them.
type CableEnd struct {
	ExternalID string `json:"external_id"`
	Name       string `json:"name"`
	Side       string `json:"side,omitempty"` // head | tail | "" (either)
	Phases     int    `json:"phases"`         // 1 or 3
}

// Site is one site.
type Site struct {
	ExternalID string     `json:"external_id"`
	Name       string     `json:"name"`
	Members    []string   `json:"members"`
	CableEnds  []CableEnd `json:"cable_ends"`
	CreatedAt  time.Time  `json:"created_at"`
}

// Patch changes a site; nil leaves a field as it is. The external id cannot
// change.
type Patch struct {
	Name      *string     `json:"name"`
	Members   *[]string   `json:"members"`
	CableEnds *[]CableEnd `json:"cable_ends"`
}

// IDRe is what an external id (of a site, a cable end) or an app user id may
// look like: it goes into URL paths.
var IDRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._@:-]{0,99}$`)

// Store keeps the sites in sites.json.
type Store struct {
	st    *state.Dir
	mu    sync.Mutex
	sites map[string]*Site
}

// Open reads sites.json.
func Open(st *state.Dir) (*Store, error) {
	var list []Site
	if err := st.Load(file, &list); err != nil {
		return nil, fmt.Errorf("%s: %w", file, err)
	}
	s := &Store{st: st, sites: map[string]*Site{}}
	for i := range list {
		site := list[i]
		s.sites[site.ExternalID] = &site
	}
	return s, nil
}

func (s *Store) save() error {
	return s.st.Save(file, s.listLocked(""))
}

func (s *Store) listLocked(user string) []Site {
	out := []Site{}
	for _, site := range s.sites {
		if user == "" || slices.Contains(site.Members, user) {
			out = append(out, clone(site))
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ExternalID < out[j].ExternalID })
	return out
}

func clone(site *Site) Site {
	c := *site
	c.Members = slices.Clone(site.Members)
	c.CableEnds = slices.Clone(site.CableEnds)
	return c
}

// List is every site, or only those user is a member of.
func (s *Store) List(user string) []Site {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.listLocked(user)
}

// Get is one site.
func (s *Store) Get(id string) (Site, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	site, ok := s.sites[id]
	if !ok {
		return Site{}, fmt.Errorf("%w: %s", ErrNotFound, id)
	}
	return clone(site), nil
}

// DomainsFor is the external ids of the sites user is a member of: the
// domains their token may use.
func (s *Store) DomainsFor(user string) []string {
	out := []string{}
	for _, site := range s.List(user) {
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
	if site.Members == nil {
		site.Members = []string{}
	}
	if site.CableEnds == nil {
		site.CableEnds = []CableEnd{}
	}
	if err := validate(&site); err != nil {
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
	return clone(&site), nil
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
	if p.Members != nil {
		next.Members = slices.Clone(*p.Members)
	}
	if p.CableEnds != nil {
		next.CableEnds = slices.Clone(*p.CableEnds)
	}
	if next.Members == nil {
		next.Members = []string{}
	}
	if next.CableEnds == nil {
		next.CableEnds = []CableEnd{}
	}
	if err := validate(&next); err != nil {
		return Site{}, err
	}
	s.sites[id] = &next
	if err := s.save(); err != nil {
		s.sites[id] = cur
		return Site{}, err
	}
	return clone(&next), nil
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

// validate checks a site and tidies its lists (trimmed, members without
// repeats, cable end names defaulting to their ids).
func validate(site *Site) error {
	var problems []string
	if !IDRe.MatchString(site.ExternalID) {
		problems = append(problems, "external_id: 1–100 letters, digits or . _ @ : -, starting with a letter or digit")
	}
	if site.Name == "" || len(site.Name) > 200 {
		problems = append(problems, "name: 1–200 characters")
	}
	members := []string{}
	for _, m := range site.Members {
		m = strings.TrimSpace(m)
		if !IDRe.MatchString(m) {
			problems = append(problems, fmt.Sprintf("members: %q is not a user id", m))
			continue
		}
		if !slices.Contains(members, m) {
			members = append(members, m)
		}
	}
	site.Members = members
	seen := map[string]bool{}
	for i := range site.CableEnds {
		ce := &site.CableEnds[i]
		ce.ExternalID = strings.TrimSpace(ce.ExternalID)
		ce.Name = strings.TrimSpace(ce.Name)
		if ce.Name == "" {
			ce.Name = ce.ExternalID
		}
		if ce.Phases == 0 {
			ce.Phases = 1
		}
		switch {
		case !IDRe.MatchString(ce.ExternalID):
			problems = append(problems, fmt.Sprintf("cable_ends: %q is not an external id", ce.ExternalID))
		case seen[ce.ExternalID]:
			problems = append(problems, fmt.Sprintf("cable_ends: %s is listed twice", ce.ExternalID))
		}
		seen[ce.ExternalID] = true
		if len(ce.Name) > 200 {
			problems = append(problems, fmt.Sprintf("cable_ends: the name of %s is over 200 characters", ce.ExternalID))
		}
		if ce.Side != "" && ce.Side != "head" && ce.Side != "tail" {
			problems = append(problems, fmt.Sprintf("cable_ends: side of %s is head, tail or empty", ce.ExternalID))
		}
		if ce.Phases != 1 && ce.Phases != 3 {
			problems = append(problems, fmt.Sprintf("cable_ends: phases of %s is 1 or 3", ce.ExternalID))
		}
	}
	if len(problems) > 0 {
		return errors.New(strings.Join(problems, "; "))
	}
	return nil
}
