package proxy

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
	"github.com/rs/zerolog"

	"feed-mapper-sim/internal/appusers"
	"feed-mapper-sim/internal/mapper"
	"feed-mapper-sim/internal/state"
	"feed-mapper-sim/internal/trace"
)

func TestAllowed(t *testing.T) {
	yes := []struct{ m, p string }{
		{"GET", "domains/SITE-1"},
		{"GET", "domains/SITE-1/runs/abc"},
		{"GET", "domains/SITE-1/runs/abc/tails/t/overlay"},
		{"GET", "domains/SITE-1/runs/abc/actions"},
		{"GET", "domains/SITE-1/results/x/history"},
		{"GET", "domains/SITE-1/results/x/runs"},
		{"GET", "devices"},
		{"GET", "ct-types"},
		{"PUT", "devices/02-53-49-00-00-01/assignment"},
		{"DELETE", "devices/02-53-49-00-00-01/assignment"},
		{"POST", "devices/release"},
		{"POST", "domains/S/runs"},
		{"POST", "domains/S/runs/r/cancel-queued"},
		{"POST", "domains/S/results/e/decide"},
		{"WS", "domains/S/events"},
	}
	for _, c := range yes {
		if !Allowed(c.m, c.p) {
			t.Errorf("refused %s %s", c.m, c.p)
		}
	}
	no := []struct{ m, p string }{
		{"POST", "auth/token"},
		{"GET", "admin/domains"},
		{"GET", "domains"},
		{"GET", "domains/"},
		{"DELETE", "domains/S"},
		{"GET", "domains/S/events"},
		{"WS", "domains/S"},
		{"POST", "devices/x/assignment"},
		{"GET", "domains/S/runs/r/captures"},
		{"GET", "domains/S/runs/r/tails/t"},
		{"POST", "domains/S/runs/r/tails/t/overlay"},
		{"POST", "domains/S/results/e/clear"},
	}
	for _, c := range no {
		if Allowed(c.m, c.p) {
			t.Errorf("allowed %s %s", c.m, c.p)
		}
	}
}

// A fake mapper-server: what the proxy passes on, and refusals of WebSocket
// upgrades.
func fakeTarget(t *testing.T) (*httptest.Server, *http.Request) {
	t.Helper()
	got := &http.Request{}
	up := websocket.Upgrader{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		*got = *r.Clone(r.Context())
		switch r.URL.Path {
		case "/api/v1/domains/NOPE/events":
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"error":{"code":"not_found","message":"domain not found"}}`))
		case "/api/v1/domains/S/events":
			c, err := up.Upgrade(w, r, nil)
			if err != nil {
				return
			}
			_ = c.WriteMessage(websocket.TextMessage, []byte(`{"type":"queue","queue":[],"active_run":null}`))
			_ = c.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(4401, "token_expired"), time.Now().Add(time.Second))
			_ = c.Close()
		default:
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusConflict)
			_, _ = w.Write([]byte(`{"error":{"code":"run_pending","message":"x"}}`))
		}
	}))
	t.Cleanup(srv.Close)
	return srv, got
}

func setup(t *testing.T) (*httptest.Server, *http.Request) {
	t.Helper()
	target, got := fakeTarget(t)
	tok := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"token":"TOKEN-KEN","expires_at":"2099-01-01T00:00:00Z","expires_in":3600,"user":{"id":"ken"}}`))
	}))
	t.Cleanup(tok.Close)
	st, err := state.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	hub := trace.New(100)
	users, _ := appusers.Open(st, mapper.New(tok.URL, "KEY"), hub, zerolog.Nop())
	if _, err := users.Issue(context.Background(), "ken", appusers.TokenRequest{}); err != nil {
		t.Fatal(err)
	}
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	p := &Proxy{Target: target.URL, Users: users, Hub: hub, Log: zerolog.Nop(), Client: http.DefaultClient}
	r.Any("/app/u/:user/api/v1/*path", p.Handle)
	srv := httptest.NewServer(r)
	t.Cleanup(srv.Close)
	return srv, got
}

func TestForwardHTTP(t *testing.T) {
	srv, got := setup(t)
	req, _ := http.NewRequest(http.MethodPost, srv.URL+"/app/u/ken/api/v1/domains/S/runs?x=1", strings.NewReader(`{"a":1}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer FROM-BROWSER")
	req.Header.Set("Cookie", "sim_session=abc")
	req.Header.Set("X-Operator", "op")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusConflict || !strings.Contains(string(body), "run_pending") {
		t.Fatalf("answer not passed as is: %d %s", resp.StatusCode, body)
	}
	if got.Header.Get("Authorization") != "Bearer TOKEN-KEN" || got.Header.Get("Cookie") != "" || got.Header.Get("X-Operator") != "op" {
		t.Fatalf("headers: %v", got.Header)
	}
	if got.URL.Path != "/api/v1/domains/S/runs" || got.URL.RawQuery != "x=1" {
		t.Fatalf("path: %s?%s", got.URL.Path, got.URL.RawQuery)
	}

	for _, c := range []struct {
		method, path, code string
		status             int
	}{
		{"POST", "/app/u/ken/api/v1/auth/token", "sim_not_app_api", 404},
		{"GET", "/app/u/zoe/api/v1/devices", "sim_user_not_found", 404},
	} {
		req, _ := http.NewRequest(c.method, srv.URL+c.path, nil)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		if resp.StatusCode != c.status || !strings.Contains(string(b), c.code) {
			t.Errorf("%s: %d %s", c.path, resp.StatusCode, b)
		}
	}
}

func TestForwardWebSocket(t *testing.T) {
	srv, _ := setup(t)
	base := "ws" + strings.TrimPrefix(srv.URL, "http") + "/app/u/ken/api/v1/domains/"

	// Refused upgrade: accepted, then closed with 4000 + status.
	c, _, err := websocket.DefaultDialer.Dial(base+"NOPE/events", nil)
	if err != nil {
		t.Fatal(err)
	}
	_, _, err = c.ReadMessage()
	var ce *websocket.CloseError
	if !errors.As(err, &ce) || ce.Code != 4404 || ce.Text != "not_found" {
		t.Fatalf("refusal: %v", err)
	}
	c.Close()

	// Frames and the close code pass as they are.
	c, _, err = websocket.DefaultDialer.Dial(base+"S/events", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	_, msg, err := c.ReadMessage()
	if err != nil || !strings.Contains(string(msg), `"queue"`) {
		t.Fatalf("frame: %s %v", msg, err)
	}
	_, _, err = c.ReadMessage()
	if !errors.As(err, &ce) || ce.Code != 4401 || ce.Text != "token_expired" {
		t.Fatalf("close: %v", err)
	}
}
