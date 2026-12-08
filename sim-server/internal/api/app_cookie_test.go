package api

import (
	"crypto/tls"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"

	"feed-mapper-sim/internal/auth"
)

func TestSecureRequest(t *testing.T) {
	cases := []struct {
		name  string
		tls   bool
		proto string
		want  bool
	}{
		{"direct TLS", true, "", true},
		{"behind the proxy over https", false, "https", true},
		{"header case", false, "HTTPS", true},
		{"proxy chain, first hop https", false, "https, http", true},
		{"behind the proxy over http", false, "http", false},
		{"plain http, no header", false, "", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodPost, "/sim/v1/login", nil)
			if tc.tls {
				r.TLS = &tls.ConnectionState{}
			}
			if tc.proto != "" {
				r.Header.Set("X-Forwarded-Proto", tc.proto)
			}
			if got := secureRequest(r); got != tc.want {
				t.Fatalf("secureRequest = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestSessionCookieIsSecureBehindAnHTTPSProxy(t *testing.T) {
	hash, err := bcrypt.GenerateFromPassword([]byte("pw-for-the-test"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	s := &Server{Auth: auth.New(true, map[string][]byte{"tester": hash})}
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.POST("/sim/v1/login", s.login)
	r.POST("/sim/v1/logout", s.logout)

	for _, tc := range []struct {
		proto      string
		wantSecure bool
	}{{"https", true}, {"", false}} {
		for _, path := range []string{"/sim/v1/login", "/sim/v1/logout"} {
			body := strings.NewReader(`{"name":"tester","password":"pw-for-the-test"}`)
			req := httptest.NewRequest(http.MethodPost, path, body)
			req.Header.Set("Content-Type", "application/json")
			if tc.proto != "" {
				req.Header.Set("X-Forwarded-Proto", tc.proto)
			}
			w := httptest.NewRecorder()
			r.ServeHTTP(w, req)
			if w.Code >= 300 {
				t.Fatalf("%s: status %d: %s", path, w.Code, w.Body.String())
			}
			cookies := w.Result().Cookies()
			if len(cookies) != 1 || cookies[0].Name != auth.Cookie {
				t.Fatalf("%s: cookies %v", path, cookies)
			}
			if cookies[0].Secure != tc.wantSecure {
				t.Fatalf("%s with X-Forwarded-Proto %q: Secure = %v, want %v", path, tc.proto, cookies[0].Secure, tc.wantSecure)
			}
		}
	}
}
