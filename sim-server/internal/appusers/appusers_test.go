package appusers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/rs/zerolog"

	"feed-mapper-sim/internal/mapper"
	"feed-mapper-sim/internal/state"
	"feed-mapper-sim/internal/trace"
)

// fakeMapper answers POST /api/v1/auth/token: 503 while down, else a token
// named after the user. It counts the requests per user.
type fakeMapper struct {
	mu    sync.Mutex
	down  bool
	calls map[string]int
}

func (f *fakeMapper) serve(t *testing.T) *httptest.Server {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req mapper.TokenRequest
		_ = json.NewDecoder(r.Body).Decode(&req)
		f.mu.Lock()
		f.calls[req.User.ID]++
		down := f.down
		f.mu.Unlock()
		if down {
			http.Error(w, `{"error":"down"}`, http.StatusServiceUnavailable)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"token": "TOKEN-" + req.User.ID, "expires_at": time.Now().Add(time.Hour), "expires_in": 3600, "user": req.User,
		})
	}))
	t.Cleanup(srv.Close)
	return srv
}

func (f *fakeMapper) count(id string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.calls[id]
}

// openSaved opens a store whose users.json already lists users (a restart).
func openSaved(t *testing.T, f *fakeMapper, users ...User) *Store {
	t.Helper()
	st, err := state.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := st.Save(file, users); err != nil {
		t.Fatal(err)
	}
	s, err := Open(st, mapper.New(f.serve(t).URL, "KEY"), trace.New(100), zerolog.Nop())
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestAutoRenewUserGetsATokenAtStart(t *testing.T) {
	f := &fakeMapper{calls: map[string]int{}}
	s := openSaved(t, f, User{ID: "amy", Name: "Amy", AutoRenew: true})
	// Pending until the first pass: no token to use, none shown.
	if _, ok := s.Token("amy"); ok {
		t.Fatal("token before the first pass")
	}
	if v, _ := s.Get("amy"); v.Token != nil {
		t.Fatalf("pending shown as %+v", v.Token)
	}
	s.renewDue(context.Background())
	tok, ok := s.Token("amy")
	if !ok || tok != "TOKEN-amy" {
		t.Fatalf("token = %q, %v", tok, ok)
	}
	v, _ := s.Get("amy")
	if v.Token == nil || !v.Token.AutoRenew || v.Token.RenewError != "" || time.Until(v.Token.ExpiresAt) < 50*time.Minute {
		t.Fatalf("view = %+v", v.Token)
	}
	// Not due again for an hour.
	s.renewDue(context.Background())
	if n := f.count("amy"); n != 1 {
		t.Fatalf("issued %d times", n)
	}
}

func TestUserWithoutAutoRenewGetsNoTokenAtStart(t *testing.T) {
	f := &fakeMapper{calls: map[string]int{}}
	s := openSaved(t, f, User{ID: "ken", Name: "Ken"})
	s.renewDue(context.Background())
	if _, ok := s.Token("ken"); ok {
		t.Fatal("ken got a token")
	}
	if v, _ := s.Get("ken"); v.Token != nil {
		t.Fatalf("view = %+v", v.Token)
	}
	if n := f.count("ken"); n != 0 {
		t.Fatalf("asked %d times", n)
	}
}

func TestFailedTokenAtStartIsRetried(t *testing.T) {
	f := &fakeMapper{calls: map[string]int{}, down: true}
	s := openSaved(t, f, User{ID: "amy", Name: "Amy", AutoRenew: true})
	s.renewDue(context.Background())
	if _, ok := s.Token("amy"); ok {
		t.Fatal("token while mapper-server is down")
	}
	v, _ := s.Get("amy")
	if v.Token == nil || v.Token.RenewError == "" {
		t.Fatalf("no error shown: %+v", v.Token)
	}
	t.Logf("shown: %s", v.Token.RenewError)
	// Within 30 s of the failure: not tried again.
	s.renewDue(context.Background())
	if n := f.count("amy"); n != 1 {
		t.Fatalf("tried %d times within 30 s", n)
	}
	// 30 s later, mapper-server is up: the next pass gets it.
	f.mu.Lock()
	f.down = false
	f.mu.Unlock()
	s.mu.Lock()
	s.tokens["amy"].renewFailed = time.Now().Add(-31 * time.Second)
	s.mu.Unlock()
	s.renewDue(context.Background())
	if tok, ok := s.Token("amy"); !ok || tok != "TOKEN-amy" {
		t.Fatalf("token = %q, %v", tok, ok)
	}
	if v, _ := s.Get("amy"); v.Token == nil || v.Token.RenewError != "" {
		t.Fatalf("view = %+v", v.Token)
	}
}

func TestDroppedPendingUserIsNotRetried(t *testing.T) {
	f := &fakeMapper{calls: map[string]int{}, down: true}
	s := openSaved(t, f, User{ID: "amy", Name: "Amy", AutoRenew: true})
	s.renewDue(context.Background())
	if err := s.DropToken("amy"); err != nil {
		t.Fatal(err)
	}
	f.mu.Lock()
	f.down = false
	f.mu.Unlock()
	s.renewDue(context.Background())
	if _, ok := s.Token("amy"); ok {
		t.Fatal("dropped user got a token")
	}
	if n := f.count("amy"); n != 1 {
		t.Fatalf("tried %d times", n)
	}
}
