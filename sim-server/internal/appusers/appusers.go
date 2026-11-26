// Package appusers is the app users the simulator acts as, and their user
// tokens (design §5). The sim-server plays the app's backend: it gets each
// user a token with the mapping key, keeps it in memory and never hands it to
// the browser. users.json keeps who was used, never a token.
package appusers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/rs/zerolog"

	"feed-mapper-sim/internal/mapper"
	"feed-mapper-sim/internal/sites"
	"feed-mapper-sim/internal/state"
	"feed-mapper-sim/internal/trace"
)

const file = "users.json"

// RenewBefore: an auto-renewed token is renewed when less than this is left.
const RenewBefore = 60 * time.Second

var (
	ErrNotFound = errors.New("no such app user")
	ErrBadID    = errors.New("a user id is 1–100 letters, digits or . _ @ : -, starting with a letter or digit")
	ErrNoSites  = errors.New("there is no site yet, so a token would allow no domain; make a site, or give the domains")
	ErrBadBody  = errors.New("domains is \"all\" or a list of domain external ids")
)

// User is one app user as kept in users.json.
type User struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	TTLs      int    `json:"ttl_s,omitempty"`
	AutoRenew bool   `json:"auto_renew,omitempty"`
}

// Scope is which domains a token was asked for: the simulator's sites (worked
// out again at each renewal, like a real backend: a new site comes with the
// next token), every
// domain, or a given list.
type Scope struct {
	Kind    string   `json:"kind"` // sites | all | list
	Domains []string `json:"domains,omitempty"`
}

type token struct {
	value     string
	expiresAt time.Time
	domains   []string // nil: all
	scope     Scope
	autoRenew bool
	// renewFailed: the last automatic renewal failed then; tried again 30 s later.
	renewFailed time.Time
}

// TokenView is what the browser sees of a token: never the token itself.
type TokenView struct {
	ExpiresAt time.Time `json:"expires_at"`
	Domains   []string  `json:"domains"` // null: every domain
	Scope     string    `json:"scope"`
	AutoRenew bool      `json:"auto_renew"`
}

// View is one user with their token, if any.
type View struct {
	User
	Token *TokenView `json:"token"`
}

// TokenRequest is POST /sim/v1/app/users/{id}/token's body.
type TokenRequest struct {
	Name      *string         `json:"name"`
	Domains   json.RawMessage `json:"domains"` // absent: the user's sites; "all"; or a list
	TTLs      *int            `json:"ttl_s"`
	AutoRenew *bool           `json:"auto_renew"`
}

// Store holds the users and their tokens.
type Store struct {
	st     *state.Dir
	client *mapper.Client
	sites  *sites.Store
	hub    *trace.Hub
	log    zerolog.Logger

	mu     sync.Mutex
	users  map[string]*User
	tokens map[string]*token
}

// Open reads users.json.
func Open(st *state.Dir, client *mapper.Client, s *sites.Store, hub *trace.Hub, log zerolog.Logger) (*Store, error) {
	var list []User
	if err := st.Load(file, &list); err != nil {
		return nil, fmt.Errorf("%s: %w", file, err)
	}
	u := &Store{st: st, client: client, sites: s, hub: hub, log: log, users: map[string]*User{}, tokens: map[string]*token{}}
	for i := range list {
		user := list[i]
		u.users[user.ID] = &user
	}
	return u, nil
}

func (s *Store) saveLocked() error {
	list := make([]User, 0, len(s.users))
	for _, u := range s.users {
		list = append(list, *u)
	}
	sort.Slice(list, func(i, j int) bool { return list[i].ID < list[j].ID })
	return s.st.Save(file, list)
}

func (s *Store) viewLocked(u *User) View {
	v := View{User: *u}
	if t, ok := s.tokens[u.ID]; ok {
		v.Token = &TokenView{ExpiresAt: t.expiresAt, Domains: t.domains, Scope: t.scope.Kind, AutoRenew: t.autoRenew}
	}
	return v
}

// List is every user used so far.
func (s *Store) List() []View {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]View, 0, len(s.users))
	for _, u := range s.users {
		out = append(out, s.viewLocked(u))
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

// Get is one user.
func (s *Store) Get(id string) (View, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	u, ok := s.users[id]
	if !ok {
		return View{}, fmt.Errorf("%w: %s", ErrNotFound, id)
	}
	return s.viewLocked(u), nil
}

// Token is the user's current token for a request to mapper-server.
func (s *Store) Token(id string) (string, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	t, ok := s.tokens[id]
	if !ok {
		return "", false
	}
	return t.value, true
}

func parseScope(raw json.RawMessage) (Scope, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return Scope{Kind: "sites"}, nil
	}
	var all string
	if json.Unmarshal(raw, &all) == nil {
		if all == "all" {
			return Scope{Kind: "all"}, nil
		}
		return Scope{}, ErrBadBody
	}
	var list []string
	if err := json.Unmarshal(raw, &list); err != nil {
		return Scope{}, ErrBadBody
	}
	return Scope{Kind: "list", Domains: list}, nil
}

// Issue gets the user a new token (and remembers the user). Errors from
// mapper-server come back as *mapper.HTTPError, to pass on as they are.
func (s *Store) Issue(ctx context.Context, id string, r TokenRequest) (View, error) {
	if !sites.IDRe.MatchString(id) {
		return View{}, ErrBadID
	}
	scope, err := parseScope(r.Domains)
	if err != nil {
		return View{}, err
	}
	s.mu.Lock()
	user := User{ID: id, Name: id}
	if u, ok := s.users[id]; ok {
		user = *u
	}
	s.mu.Unlock()
	if r.Name != nil {
		if n := strings.TrimSpace(*r.Name); n != "" {
			user.Name = n
		}
	}
	if r.TTLs != nil {
		user.TTLs = *r.TTLs
	}
	if r.AutoRenew != nil {
		user.AutoRenew = *r.AutoRenew
	}
	t, err := s.issue(ctx, user, scope)
	if err != nil {
		return View{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.users[id] = &user
	s.tokens[id] = t
	if err := s.saveLocked(); err != nil {
		return View{}, err
	}
	return s.viewLocked(&user), nil
}

func (s *Store) issue(ctx context.Context, user User, scope Scope) (*token, error) {
	req := mapper.TokenRequest{User: mapper.UserRef{ID: user.ID, Name: user.Name}, TTLs: user.TTLs}
	switch scope.Kind {
	case "sites":
		req.Domains = s.sites.Domains()
		if len(req.Domains) == 0 {
			return nil, ErrNoSites
		}
	case "list":
		req.Domains = scope.Domains
	}
	start := time.Now()
	resp, err := s.client.IssueToken(ctx, req)
	e := trace.Entry{Source: "sim", User: user.ID, Kind: "token", Method: "POST", Path: "/api/v1/auth/token", Ms: time.Since(start).Milliseconds()}
	e.Req, _ = json.Marshal(req)
	var he *mapper.HTTPError
	switch {
	case errors.As(err, &he):
		e.Status, e.Res = he.Status, he.Body
	case err != nil:
		e.Note = err.Error()
	default:
		// Everything but the token itself.
		e.Status = 200
		e.Res, _ = json.Marshal(map[string]any{"expires_at": resp.ExpiresAt, "expires_in": resp.ExpiresIn, "user": resp.User, "domains": resp.Domains})
	}
	s.hub.Publish(e)
	if err != nil {
		return nil, err
	}
	return &token{value: resp.Token, expiresAt: resp.ExpiresAt, domains: resp.Domains, scope: scope, autoRenew: user.AutoRenew}, nil
}

// DropToken forgets the user's token (like signing out of the app).
func (s *Store) DropToken(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.users[id]; !ok {
		return fmt.Errorf("%w: %s", ErrNotFound, id)
	}
	delete(s.tokens, id)
	return nil
}

// Delete forgets the user and their token.
func (s *Store) Delete(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.users[id]; !ok {
		return fmt.Errorf("%w: %s", ErrNotFound, id)
	}
	delete(s.users, id)
	delete(s.tokens, id)
	return s.saveLocked()
}

// RenewLoop renews tokens with auto_renew on when less than RenewBefore is
// left, with the scope they were asked with, until ctx ends.
func (s *Store) RenewLoop(ctx context.Context) {
	tick := time.NewTicker(5 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
		type due struct {
			user  User
			scope Scope
		}
		var list []due
		s.mu.Lock()
		for id, t := range s.tokens {
			if t.autoRenew && time.Until(t.expiresAt) < RenewBefore && time.Since(t.renewFailed) > 30*time.Second {
				if u, ok := s.users[id]; ok {
					list = append(list, due{*u, t.scope})
				}
			}
		}
		s.mu.Unlock()
		for _, d := range list {
			rctx, cancel := context.WithTimeout(ctx, 5*time.Second)
			t, err := s.issue(rctx, d.user, d.scope)
			cancel()
			if err != nil {
				s.log.Warn().Err(err).Str("user", d.user.ID).Msg("token renewal")
				s.mu.Lock()
				if cur, ok := s.tokens[d.user.ID]; ok {
					cur.renewFailed = time.Now()
				}
				s.mu.Unlock()
				continue
			}
			s.mu.Lock()
			if cur, ok := s.tokens[d.user.ID]; ok && cur.autoRenew {
				s.tokens[d.user.ID] = t
			}
			s.mu.Unlock()
		}
	}
}
