// Package proxy forwards the app's requests of sim-web to mapper-server as
// one app user (design §7): ANY /app/u/{user}/api/v1/{path} goes to
// {target}/api/v1/{path} with that user's token. It only adds the token and
// records the messages: path, query, body, status and answer pass as they
// are. Only the app API's endpoints pass.
package proxy

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
	"github.com/rs/zerolog"

	"feed-mapper-sim/internal/appusers"
	"feed-mapper-sim/internal/trace"
)

// maxBody is the largest request or answer body passed on.
const maxBody = 8 << 20

// traceBody: bodies larger than this are recorded by size only.
const traceBody = 256 << 10

// Proxy forwards one user's app requests.
type Proxy struct {
	Target string // mapper-server, http(s)://host:port
	Users  *appusers.Store
	Hub    *trace.Hub
	Log    zerolog.Logger
	Client *http.Client
	// OnSuccess is told of every app call mapper-server answered with 2xx
	// (path after /api/v1/), so the simulated world can follow it.
	OnSuccess func(method, path string, body []byte)
}

// route is one allowed endpoint: a method and a path after /api/v1 where
// "*" is one segment.
type route struct {
	method string
	path   []string
}

func r(method, path string) route { return route{method, strings.Split(path, "/")} }

// ws is the method of the WebSocket upgrade.
const ws = "WS"

// routes is app-api.html's "At a glance" (less POST /auth/token, the
// backend's). Change it with the app API.
var routes = []route{
	r(http.MethodGet, "domains/*"),
	r(http.MethodGet, "domains/*/runs"),
	r(http.MethodGet, "domains/*/runs/*"),
	r(http.MethodGet, "domains/*/runs/*/tails/*/overlay"),
	r(http.MethodGet, "domains/*/runs/*/actions"),
	r(http.MethodGet, "domains/*/results"),
	r(http.MethodGet, "domains/*/results/*"),
	r(http.MethodGet, "domains/*/results/*/history"),
	r(http.MethodGet, "domains/*/results/*/runs"),
	r(http.MethodGet, "devices"),
	r(http.MethodGet, "devices/*"),
	r(http.MethodGet, "devices/*/assignment"),
	r(http.MethodGet, "ct-types"),
	r(http.MethodPut, "devices/*/assignment"),
	r(http.MethodDelete, "devices/*/assignment"),
	r(http.MethodPost, "devices/release"),
	r(http.MethodPost, "domains/*/runs"),
	r(http.MethodPost, "domains/*/runs/*/cancel-queued"),
	r(http.MethodPost, "domains/*/results/*/confirm"),
	r(http.MethodPost, "domains/*/results/*/reject"),
	r(http.MethodPost, "domains/*/results/*/decide"),
	r(http.MethodPost, "domains/*/results/*/replace"),
	r(ws, "domains/*/events"),
}

// Allowed tells whether method and path (after /api/v1/, still escaped) are
// an app endpoint.
func Allowed(method, path string) bool {
	segs := strings.Split(path, "/")
	for _, rt := range routes {
		if rt.method != method || len(rt.path) != len(segs) {
			continue
		}
		ok := true
		for i, p := range rt.path {
			if segs[i] == "" || (p != "*" && p != segs[i]) {
				ok = false
				break
			}
		}
		if ok {
			return true
		}
	}
	return false
}

func fail(c *gin.Context, status int, code, msg string) {
	c.AbortWithStatusJSON(status, gin.H{"error": gin.H{"code": code, "message": msg}})
}

// rest is the escaped path after /app/u/{user}/api/v1/.
func rest(c *gin.Context) (string, bool) {
	p := c.Request.URL.EscapedPath()
	prefix := "/app/u/" + c.Param("user") + "/api/v1/"
	if !strings.HasPrefix(p, prefix) {
		return "", false
	}
	return strings.TrimPrefix(p, prefix), true
}

// Handle is the route ANY /app/u/:user/api/v1/*path.
func (p *Proxy) Handle(c *gin.Context) {
	user := c.Param("user")
	path, ok := rest(c)
	method := c.Request.Method
	upgrade := websocket.IsWebSocketUpgrade(c.Request)
	if upgrade {
		method = ws
	}
	refuse := fail
	if upgrade {
		refuse = refuseUpgrade
	}
	if !ok || !Allowed(method, path) {
		refuse(c, http.StatusNotFound, "sim_not_app_api", "not an endpoint of the app API: "+c.Request.Method+" /api/v1/"+path)
		return
	}
	if _, err := p.Users.Get(user); err != nil {
		refuse(c, http.StatusNotFound, "sim_user_not_found", err.Error())
		return
	}
	tok, ok := p.Users.Token(user)
	if !ok {
		refuse(c, http.StatusUnauthorized, "sim_no_token", "this app user has no token: get one first")
		return
	}
	if upgrade {
		p.websocket(c, user, path, tok)
		return
	}
	p.http(c, user, path, tok)
}

func (p *Proxy) http(c *gin.Context, user, path, tok string) {
	body, err := io.ReadAll(io.LimitReader(c.Request.Body, maxBody+1))
	if err != nil || len(body) > maxBody {
		fail(c, http.StatusRequestEntityTooLarge, "sim_body_too_large", "the body is over 8 MB")
		return
	}
	url := p.Target + "/api/v1/" + path
	if q := c.Request.URL.RawQuery; q != "" {
		url += "?" + q
	}
	req, err := http.NewRequestWithContext(c.Request.Context(), c.Request.Method, url, bytes.NewReader(body))
	if err != nil {
		fail(c, http.StatusBadRequest, "sim_request_invalid", err.Error())
		return
	}
	// Only these pass; the browser's Authorization and Cookie never do.
	for _, h := range []string{"Content-Type", "Accept", "X-Operator"} {
		if v := c.GetHeader(h); v != "" {
			req.Header.Set(h, v)
		}
	}
	req.Header.Set("Authorization", "Bearer "+tok)

	e := trace.Entry{Source: "app", User: user, Dir: "out", Kind: "http", Method: c.Request.Method, Path: "/api/v1/" + path}
	if c.Request.URL.RawQuery != "" {
		e.Path += "?" + c.Request.URL.RawQuery
	}
	e.Req = jsonOrNil(body)
	start := time.Now()
	resp, err := p.Client.Do(req)
	if err != nil {
		e.Ms = time.Since(start).Milliseconds()
		e.Kind = "error"
		e.Note = err.Error()
		p.Hub.Publish(e)
		fail(c, http.StatusBadGateway, "sim_target_unreachable", "cannot reach mapper-server: "+err.Error())
		return
	}
	defer resp.Body.Close()
	out, err := io.ReadAll(io.LimitReader(resp.Body, maxBody))
	e.Ms = time.Since(start).Milliseconds()
	e.Status = resp.StatusCode
	if err != nil {
		e.Kind = "error"
		e.Note = err.Error()
		p.Hub.Publish(e)
		fail(c, http.StatusBadGateway, "sim_target_unreachable", "reading mapper-server's answer: "+err.Error())
		return
	}
	if len(out) > traceBody {
		e.Bytes = len(out)
		e.Note = "answer too large to keep in the log"
	} else {
		e.Res = jsonOrNil(out)
	}
	p.Hub.Publish(e)
	if ct := resp.Header.Get("Content-Type"); ct != "" {
		c.Header("Content-Type", ct)
	}
	c.Status(resp.StatusCode)
	_, _ = c.Writer.Write(out)
	if p.OnSuccess != nil && resp.StatusCode >= 200 && resp.StatusCode < 300 {
		p.OnSuccess(c.Request.Method, path, body)
	}
}

func jsonOrNil(b []byte) json.RawMessage {
	if len(b) == 0 || !json.Valid(b) {
		return nil
	}
	return json.RawMessage(b)
}

var upgrader = websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}

// Close codes for an upgrade mapper-server refused: a browser's WebSocket
// cannot read the HTTP answer, so the sim-server accepts and closes at once
// with 4000 + the status (4401, 4403, 4404, …) and the error code as the
// reason.
const refusedBase = 4000

// refuseUpgrade answers a WebSocket upgrade the sim-server itself refuses the
// same way as one mapper-server refused: accepted, then closed with 4000 +
// status and the code as the reason.
func refuseUpgrade(c *gin.Context, status int, code, _ string) {
	down, err := upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		return
	}
	_ = down.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(refusedBase+status, code), time.Now().Add(time.Second))
	_ = down.Close()
	c.Abort()
}

// websocket joins the browser's connection to one of its own to
// mapper-server, frame by frame. Close codes pass as they are.
func (p *Proxy) websocket(c *gin.Context, user, path, tok string) {
	target := p.Target + "/api/v1/" + path
	switch {
	case strings.HasPrefix(target, "https://"):
		target = "wss://" + strings.TrimPrefix(target, "https://")
	case strings.HasPrefix(target, "http://"):
		target = "ws://" + strings.TrimPrefix(target, "http://")
	}
	if q := c.Request.URL.RawQuery; q != "" {
		target += "?" + q
	}
	conn := trace.Entry{Source: "app", User: user, Dir: "conn", Kind: "ws_open", Path: "/api/v1/" + path}
	h := http.Header{"Authorization": {"Bearer " + tok}}
	dialer := websocket.Dialer{HandshakeTimeout: 10 * time.Second}
	up, resp, err := dialer.Dial(target, h)
	if err != nil {
		code, reason := refusedBase+502, "sim_target_unreachable"
		if resp != nil {
			b, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<16))
			resp.Body.Close()
			conn.Status, conn.Res = resp.StatusCode, jsonOrNil(b)
			code, reason = refusedBase+resp.StatusCode, errorCode(b, resp.Status)
		} else {
			conn.Note = err.Error()
		}
		conn.Kind = "ws_refused"
		p.Hub.Publish(conn)
		down, err := upgrader.Upgrade(c.Writer, c.Request, nil)
		if err != nil {
			return
		}
		_ = down.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(code, reason), time.Now().Add(time.Second))
		_ = down.Close()
		return
	}
	defer up.Close()
	down, err := upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		return
	}
	defer down.Close()
	conn.Status = http.StatusSwitchingProtocols
	p.Hub.Publish(conn)

	done := make(chan struct{}, 2)
	// mapper-server → browser.
	go func() {
		defer func() { done <- struct{}{} }()
		pump(up, down, func(kind string, msg []byte) {
			p.Hub.Publish(trace.Entry{Source: "app", User: user, Dir: "in", Kind: kind, Msg: jsonOrNil(msg)})
		}, func(code int, text string) {
			p.Hub.Publish(trace.Entry{Source: "app", User: user, Dir: "conn", Kind: "ws_closed", Path: "/api/v1/" + path,
				Note: closeNote("mapper-server", code, text)})
		})
	}()
	// browser → mapper-server.
	go func() {
		defer func() { done <- struct{}{} }()
		pump(down, up, func(kind string, msg []byte) {
			p.Hub.Publish(trace.Entry{Source: "app", User: user, Dir: "out", Kind: kind, Msg: jsonOrNil(msg)})
		}, func(code int, text string) {
			p.Hub.Publish(trace.Entry{Source: "app", User: user, Dir: "conn", Kind: "ws_closed", Path: "/api/v1/" + path,
				Note: closeNote("sim-web", code, text)})
		})
	}()
	<-done
}

// pump copies frames from src to dst until src closes, then closes dst with
// the same code and reason.
func pump(src, dst *websocket.Conn, onText func(kind string, msg []byte), onClose func(code int, text string)) {
	for {
		mt, msg, err := src.ReadMessage()
		if err != nil {
			code, text := websocket.CloseAbnormalClosure, err.Error()
			var ce *websocket.CloseError
			if errors.As(err, &ce) {
				code, text = ce.Code, ce.Text
			}
			onClose(code, text)
			send := code
			if send == websocket.CloseAbnormalClosure || send == websocket.CloseNoStatusReceived {
				// Not sendable in a close frame.
				send = websocket.CloseGoingAway
			}
			_ = dst.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(send, text), time.Now().Add(time.Second))
			return
		}
		if mt == websocket.TextMessage {
			onText(kindOf(msg), msg)
		}
		if err := dst.WriteMessage(mt, msg); err != nil {
			return
		}
	}
}

func kindOf(msg []byte) string {
	var m struct {
		Type string `json:"type"`
	}
	if json.Unmarshal(msg, &m) == nil && m.Type != "" {
		return m.Type
	}
	return "text"
}

func errorCode(body []byte, fallback string) string {
	var e struct {
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	if json.Unmarshal(body, &e) == nil && e.Error.Code != "" {
		return e.Error.Code
	}
	return fallback
}

func closeNote(who string, code int, text string) string {
	b, _ := json.Marshal(map[string]any{"by": who, "code": code, "reason": text})
	return string(b)
}
