// Package auth is the testers' sign-in to the simulator (design §5, first
// layer): SIM_USERS name:bcrypt pairs, a session cookie kept in memory. With
// SIM_AUTH=off (only on a loopback address) everyone is "local".
package auth

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
)

// Cookie is the session cookie's name.
const Cookie = "sim_session"

// SessionTTL is how long a sign-in lasts.
const SessionTTL = 12 * time.Hour

// Header must be on every request that changes something, so another site
// cannot make the browser send one (with the cookie) by itself.
const Header = "X-Requested-With"

// HeaderValue is its value.
const HeaderValue = "sim-web"

// ErrWrong is a wrong name or password.
var ErrWrong = errors.New("wrong name or password")

// ParseUsers reads SIM_USERS: "name:hash,name:hash".
func ParseUsers(s string) (map[string][]byte, error) {
	out := map[string][]byte{}
	for _, part := range strings.Split(s, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		name, hash, ok := strings.Cut(part, ":")
		if !ok || name == "" || !strings.HasPrefix(hash, "$2") {
			return nil, fmt.Errorf("SIM_USERS: %q is not name:bcrypt-hash", part)
		}
		out[name] = []byte(hash)
	}
	if len(out) == 0 {
		return nil, errors.New("SIM_USERS is empty")
	}
	return out, nil
}

// Hash is a bcrypt hash of a password, for SIM_USERS.
func Hash(password string) (string, error) {
	h, err := bcrypt.GenerateFromPassword([]byte(password), 12)
	return string(h), err
}

type session struct {
	name    string
	expires time.Time
}

// Auth checks sign-ins and sessions. On false, everyone is "local".
type Auth struct {
	On    bool
	users map[string][]byte
	dummy []byte // a hash to compare against for unknown names

	mu       sync.Mutex
	sessions map[string]session
}

// New: users is nil when the sign-in is off.
func New(on bool, users map[string][]byte) *Auth {
	a := &Auth{On: on, users: users, sessions: map[string]session{}}
	if on {
		a.dummy, _ = bcrypt.GenerateFromPassword([]byte("not a password"), 12)
	}
	return a
}

// Login checks a name and password and starts a session.
func (a *Auth) Login(name, password string) (string, error) {
	hash, ok := a.users[name]
	if !ok {
		// The same work as a wrong password, so names cannot be guessed by time.
		_ = bcrypt.CompareHashAndPassword(a.dummy, []byte(password))
		return "", ErrWrong
	}
	if bcrypt.CompareHashAndPassword(hash, []byte(password)) != nil {
		return "", ErrWrong
	}
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	id := hex.EncodeToString(b)
	a.mu.Lock()
	defer a.mu.Unlock()
	now := time.Now()
	for k, s := range a.sessions {
		if now.After(s.expires) {
			delete(a.sessions, k)
		}
	}
	a.sessions[id] = session{name: name, expires: now.Add(SessionTTL)}
	return id, nil
}

// Logout ends a session.
func (a *Auth) Logout(id string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	delete(a.sessions, id)
}

// Who is the signed-in tester of a request: "local" when the sign-in is off,
// "" when nobody is signed in.
func (a *Auth) Who(r *http.Request) string {
	if !a.On {
		return "local"
	}
	c, err := r.Cookie(Cookie)
	if err != nil {
		return ""
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	s, ok := a.sessions[c.Value]
	if !ok || time.Now().After(s.expires) {
		delete(a.sessions, c.Value)
		return ""
	}
	return s.name
}

// Require refuses requests without a session (401 sim_signin_required) and
// writes without the X-Requested-With header (403 sim_header_required).
func (a *Auth) Require() gin.HandlerFunc {
	return func(c *gin.Context) {
		if !a.On {
			c.Next()
			return
		}
		if a.Who(c.Request) == "" {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": gin.H{"code": "sim_signin_required", "message": "sign in to the simulator first"}})
			return
		}
		switch c.Request.Method {
		case http.MethodGet, http.MethodHead, http.MethodOptions:
		default:
			if c.GetHeader(Header) != HeaderValue {
				c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": gin.H{"code": "sim_header_required", "message": Header + ": " + HeaderValue + " is required"}})
				return
			}
		}
		c.Next()
	}
}
