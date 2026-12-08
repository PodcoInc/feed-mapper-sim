// Package api is the sim-server's HTTP and WebSocket API (/sim/v1), for
// sim-web only.
package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
	"github.com/rs/zerolog"

	"feed-mapper-sim/internal/appusers"
	"feed-mapper-sim/internal/auth"
	"feed-mapper-sim/internal/devices"
	"feed-mapper-sim/internal/mapper"
	"feed-mapper-sim/internal/proxy"
	"feed-mapper-sim/internal/simdevice"
	"feed-mapper-sim/internal/sites"
	"feed-mapper-sim/internal/sources"
	"feed-mapper-sim/internal/trace"
	"feed-mapper-sim/internal/verdict"
	"feed-mapper-sim/internal/version"
)

// Server holds what the handlers use.
type Server struct {
	Devices  *devices.Manager
	Sources  *sources.Store
	Hub      *trace.Hub
	Auth     *auth.Auth
	Users    *appusers.Store
	Sites    *sites.Store
	Mapper   *mapper.Client
	Proxy    *proxy.Proxy
	Verdicts *verdict.Service
	// Resolver looks up slots and lines (the answer key under a workspace).
	Resolver  verdict.Resolver
	Target    string
	PortalURL string
	// Probe: whether mapper-server answers (nil: not probed).
	Probe *Probe
	Log   zerolog.Logger
}

// versionOf answers GET /sim/v1/version: the version and commit it was built from (no sign-in).
func versionOf(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"version": version.Version, "commit": version.Commit})
}

// Router builds the routes.
func (s *Server) Router() *gin.Engine {
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.Use(gin.Recovery(), s.logRequests())
	r.HandleMethodNotAllowed = true
	r.NoRoute(func(c *gin.Context) { fail(c, http.StatusNotFound, "sim_not_found", "no such endpoint") })

	open := r.Group("/sim/v1")
	open.GET("/me", s.me)
	open.GET("/version", versionOf)
	open.POST("/login", s.login)
	open.POST("/logout", s.logout)

	v1 := r.Group("/sim/v1", s.Auth.Require())
	v1.GET("/app/users", func(c *gin.Context) { c.JSON(http.StatusOK, s.Users.List()) })
	v1.GET("/app/users/:id", s.getUser)
	v1.DELETE("/app/users/:id", s.deleteUser)
	v1.POST("/app/users/:id/token", s.issueToken)
	v1.DELETE("/app/users/:id/token", s.dropToken)
	v1.GET("/sites", func(c *gin.Context) {
		out := []siteView{}
		for _, site := range s.Sites.List() {
			out = append(out, s.siteView(site))
		}
		c.JSON(http.StatusOK, out)
	})
	v1.POST("/sites", s.createSite)
	v1.GET("/sites/:id", s.getSite)
	v1.PATCH("/sites/:id", s.patchSite)
	v1.DELETE("/sites/:id", s.deleteSite)
	v1.GET("/sites/:id/domain", s.siteDomain)
	v1.GET("/sites/:id/results", s.siteResults)
	v1.GET("/faults", func(c *gin.Context) { c.JSON(http.StatusOK, simdevice.Faults()) })
	v1.GET("/devices", func(c *gin.Context) { c.JSON(http.StatusOK, s.Devices.List()) })
	v1.POST("/devices", s.createDevice)
	v1.GET("/devices/:mac", s.device(func(mac string, _ *gin.Context) (devices.View, error) { return s.Devices.Get(mac) }))
	v1.PATCH("/devices/:mac", s.patchDevice)
	v1.POST("/devices/:mac/power", s.power)
	v1.POST("/devices/:mac/drop", s.drop)
	v1.POST("/devices/:mac/reconnect", s.device(func(mac string, _ *gin.Context) (devices.View, error) { return s.Devices.Reconnect(mac) }))
	v1.POST("/devices/:mac/faults", s.pushFault)
	v1.DELETE("/devices/:mac/faults", s.device(func(mac string, _ *gin.Context) (devices.View, error) { return s.Devices.ClearFaults(mac) }))
	v1.DELETE("/devices/:mac/faults/:i", s.device(func(mac string, c *gin.Context) (devices.View, error) {
		i, err := strconv.Atoi(c.Param("i"))
		if err != nil {
			return devices.View{}, devices.ErrNoFault
		}
		return s.Devices.RemoveFault(mac, i)
	}))
	v1.DELETE("/devices/:mac", s.deleteDevice)
	v1.PUT("/devices/:mac/clamps", s.putClamps)
	v1.PUT("/devices/:mac/wiring", s.putWiring)
	v1.DELETE("/devices/:mac/wiring", s.deleteWiring)
	v1.GET("/devices/:mac/readings", s.readings)
	v1.GET("/sites/:id/trend", s.siteTrend)
	v1.GET("/sources", func(c *gin.Context) { c.JSON(http.StatusOK, s.Sources.List()) })
	v1.POST("/sources", s.createSource)
	v1.POST("/sources/preview", s.previewDraft)
	v1.PATCH("/sources/:name", s.patchSource)
	v1.DELETE("/sources/:name", s.deleteSource)
	v1.POST("/sources/:name/rename", s.renameSource)
	v1.GET("/sources/:name/preview", s.previewSource)
	v1.GET("/sources/trend", s.sourcesTrend)
	v1.GET("/trace", s.trace)
	v1.GET("/verdicts", s.domainVerdicts)
	v1.GET("/verdicts/:domain/:run", s.runVerdict)

	r.Any("/app/u/:user/api/v1/*path", s.Auth.Require(), s.Proxy.Handle)
	return r
}

// fail writes {"error": {"code", "message"}}, as mapper-server does; the codes
// start with sim_ so they are not taken for mapper-server's.
func fail(c *gin.Context, status int, code, msg string) {
	c.AbortWithStatusJSON(status, gin.H{"error": gin.H{"code": code, "message": msg}})
}

func failFor(c *gin.Context, err error) {
	switch {
	case errors.Is(err, devices.ErrNotFound):
		fail(c, http.StatusNotFound, "sim_device_not_found", err.Error())
	case errors.Is(err, devices.ErrExists):
		fail(c, http.StatusConflict, "sim_device_exists", err.Error())
	case errors.Is(err, devices.ErrNotInstalled):
		fail(c, http.StatusConflict, "sim_not_installed", err.Error())
	case errors.Is(err, devices.ErrNoFault):
		fail(c, http.StatusNotFound, "sim_fault_not_found", err.Error())
	case errors.Is(err, devices.ErrBadMAC):
		fail(c, http.StatusUnprocessableEntity, "sim_mac_invalid", err.Error())
	case errors.Is(err, sources.ErrNotFound):
		fail(c, http.StatusNotFound, "sim_source_not_found", err.Error())
	case errors.Is(err, sources.ErrExists):
		fail(c, http.StatusConflict, "sim_source_exists", err.Error())
	case errors.Is(err, sources.ErrInUse):
		fail(c, http.StatusConflict, "sim_source_in_use", err.Error())
	default:
		fail(c, http.StatusUnprocessableEntity, "sim_invalid", err.Error())
	}
}

// bind reads a JSON body, refusing unknown fields.
func bind(c *gin.Context, v any) bool {
	dec := json.NewDecoder(c.Request.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		fail(c, http.StatusUnprocessableEntity, "sim_body_invalid", err.Error())
		return false
	}
	return true
}

func (s *Server) logRequests() gin.HandlerFunc {
	return func(c *gin.Context) {
		start := time.Now()
		c.Next()
		if c.FullPath() == "/sim/v1/trace" || c.FullPath() == "/app/u/:user/api/v1/*path" {
			return
		}
		s.Log.Debug().Str("method", c.Request.Method).Str("path", c.Request.URL.Path).
			Int("status", c.Writer.Status()).Dur("took", time.Since(start)).Msg("request")
	}
}

func (s *Server) device(fn func(mac string, c *gin.Context) (devices.View, error)) gin.HandlerFunc {
	return func(c *gin.Context) {
		snap, err := fn(c.Param("mac"), c)
		if err != nil {
			failFor(c, err)
			return
		}
		c.JSON(http.StatusOK, snap)
	}
}

func (s *Server) createDevice(c *gin.Context) {
	var n devices.NewDevice
	if !bind(c, &n) {
		return
	}
	snap, err := s.Devices.Create(n)
	if err != nil {
		failFor(c, err)
		return
	}
	c.JSON(http.StatusCreated, snap)
}

func (s *Server) patchDevice(c *gin.Context) {
	var p devices.Patch
	if !bind(c, &p) {
		return
	}
	snap, err := s.Devices.Update(c.Param("mac"), p)
	if err != nil {
		failFor(c, err)
		return
	}
	c.JSON(http.StatusOK, snap)
}

// drop closes a device's connection. Body (optional): {for_s} to stay off
// the network that long first (0–600; 0: reconnect at once), or
// {until_reconnected: true} until POST …/reconnect.
func (s *Server) drop(c *gin.Context) {
	var body struct {
		ForS             float64 `json:"for_s"`
		UntilReconnected bool    `json:"until_reconnected"`
	}
	if c.Request.ContentLength != 0 && !bind(c, &body) {
		return
	}
	if body.ForS < 0 || body.ForS > 600 {
		fail(c, http.StatusUnprocessableEntity, "sim_body_invalid", "for_s: 0–600")
		return
	}
	v, err := s.Devices.Drop(c.Param("mac"), time.Duration(body.ForS*float64(time.Second)), body.UntilReconnected)
	if err != nil {
		failFor(c, err)
		return
	}
	c.JSON(http.StatusOK, v)
}

func (s *Server) power(c *gin.Context) {
	var body struct {
		On *bool `json:"on"`
	}
	if !bind(c, &body) {
		return
	}
	if body.On == nil {
		fail(c, http.StatusUnprocessableEntity, "sim_body_invalid", "on is required")
		return
	}
	snap, err := s.Devices.SetPower(c.Param("mac"), *body.On)
	if err != nil {
		failFor(c, err)
		return
	}
	c.JSON(http.StatusOK, snap)
}

func (s *Server) pushFault(c *gin.Context) {
	var body struct {
		Kind   string  `json:"kind"`
		DelayS float64 `json:"delay_s"`
	}
	if !bind(c, &body) {
		return
	}
	snap, err := s.Devices.PushFault(c.Param("mac"), body.Kind, body.DelayS)
	if err != nil {
		failFor(c, err)
		return
	}
	c.JSON(http.StatusOK, snap)
}

func (s *Server) deleteDevice(c *gin.Context) {
	if err := s.Devices.Delete(c.Param("mac")); err != nil {
		failFor(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

var upgrader = websocket.Upgrader{
	// sim-web is served from the same origin (or the Vite proxy).
	CheckOrigin: func(*http.Request) bool { return true },
}

// trace streams the message log: first the kept entries after ?after=, then
// each new one.
func (s *Server) trace(c *gin.Context) {
	var after uint64
	if v := c.Query("after"); v != "" {
		n, err := strconv.ParseUint(v, 10, 64)
		if err != nil {
			fail(c, http.StatusBadRequest, "sim_query_invalid", "after is a sequence number")
			return
		}
		after = n
	}
	ws, err := upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		return
	}
	defer ws.Close()
	backlog, ch, cancel := s.Hub.Subscribe(after)
	defer cancel()

	// Reads only to notice the close.
	closed := make(chan struct{})
	go func() {
		defer close(closed)
		for {
			if _, _, err := ws.ReadMessage(); err != nil {
				return
			}
		}
	}()
	write := func(e trace.Entry) error {
		_ = ws.SetWriteDeadline(time.Now().Add(10 * time.Second))
		return ws.WriteJSON(e)
	}
	for _, e := range backlog {
		if write(e) != nil {
			return
		}
	}
	ping := time.NewTicker(30 * time.Second)
	defer ping.Stop()
	for {
		select {
		case e, ok := <-ch:
			if !ok {
				// Too slow: the client reconnects with ?after=.
				_ = ws.WriteControl(websocket.CloseMessage,
					websocket.FormatCloseMessage(websocket.ClosePolicyViolation, "lagging"), time.Now().Add(time.Second))
				return
			}
			if write(e) != nil {
				return
			}
		case <-ping.C:
			if ws.WriteControl(websocket.PingMessage, nil, time.Now().Add(5*time.Second)) != nil {
				return
			}
		case <-closed:
			return
		}
	}
}

func (s *Server) createSource(c *gin.Context) {
	var body struct {
		sources.Source
		Template string `json:"template"`
	}
	if !bind(c, &body) {
		return
	}
	made, err := s.Sources.Create(body.Source, body.Template)
	if err != nil {
		failFor(c, err)
		return
	}
	c.JSON(http.StatusCreated, made)
}

func (s *Server) patchSource(c *gin.Context) {
	raw, err := c.GetRawData()
	if err != nil || !json.Valid(raw) {
		fail(c, http.StatusUnprocessableEntity, "sim_body_invalid", "the body is a JSON object")
		return
	}
	src, err := s.Sources.Update(c.Param("name"), raw)
	if err != nil {
		failFor(c, err)
		return
	}
	c.JSON(http.StatusOK, src)
}

// renameSource: {"name": new}. The source's instances on sites follow it.
func (s *Server) renameSource(c *gin.Context) {
	var body struct {
		Name string `json:"name"`
	}
	if !bind(c, &body) {
		return
	}
	from := c.Param("name")
	src, err := s.Sources.Rename(from, strings.TrimSpace(body.Name))
	if err != nil {
		failFor(c, err)
		return
	}
	if err := s.Sites.RenameSource(from, src.Name); err != nil {
		failFor(c, err)
		return
	}
	c.JSON(http.StatusOK, src)
}

func (s *Server) deleteSource(c *gin.Context) {
	if err := s.Sources.Delete(c.Param("name")); err != nil {
		failFor(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

// previewSource: every conductor of an instance with ?seed= (default 1), over
// ?ms= (default 1000, at most 600000) from ?from= (µs since the epoch; default
// now); the waveform over the first ?wave_ms= (default 200, at most 6000).
func (s *Server) previewSource(c *gin.Context) {
	src := s.Sources.Get(c.Param("name"))
	if src == nil {
		failFor(c, sources.ErrNotFound)
		return
	}
	s.preview(c, src)
}

// previewDraft previews parameters not saved yet (the body), as they are
// being edited.
func (s *Server) previewDraft(c *gin.Context) {
	var src sources.Source
	if !bind(c, &src) {
		return
	}
	if src.Name == "" {
		src.Name = "draft"
	}
	src.Defaults()
	if err := src.Validate(); err != nil {
		failFor(c, err)
		return
	}
	s.preview(c, &src)
}

func (s *Server) preview(c *gin.Context, src *sources.Source) {
	ms, from, seed, waveMs := 1000, simdevice.NowUs(), int64(1), 200
	if v := c.Query("wave_ms"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 0 || n > 6000 {
			fail(c, http.StatusBadRequest, "sim_query_invalid", "wave_ms is 0–6000")
			return
		}
		waveMs = n
	}
	if v := c.Query("seed"); v != "" {
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil || n == 0 {
			fail(c, http.StatusBadRequest, "sim_query_invalid", "seed is a whole number other than 0")
			return
		}
		seed = n
	}
	if v := c.Query("ms"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 20 || n > 600000 {
			fail(c, http.StatusBadRequest, "sim_query_invalid", "ms is 20–600000")
			return
		}
		ms = n
	}
	if v := c.Query("from"); v != "" {
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil {
			fail(c, http.StatusBadRequest, "sim_query_invalid", "from is µs since the epoch")
			return
		}
		from = n
	}
	c.JSON(http.StatusOK, sources.MakePreview(src, seed, from, ms, waveMs))
}

// putClamps: installation mistakes, {"clamps": [{terminal, slot} | null ×3]},
// or {"auto": true} for the clamps the app assigned.
func (s *Server) putClamps(c *gin.Context) {
	var body struct {
		Clamps [3]*simdevice.Clamp `json:"clamps"`
		Auto   bool                `json:"auto"`
	}
	if !bind(c, &body) {
		return
	}
	v, err := s.Devices.SetClamps(c.Param("mac"), body.Clamps, body.Auto)
	if err != nil {
		failFor(c, err)
		return
	}
	c.JSON(http.StatusOK, v)
}

// putWiring: the tester's wiring for the next assignment (simulator only),
// {"site", "terminal", "slots": [slot of port 1, 2, 3; 0: unused]}.
func (s *Server) putWiring(c *gin.Context) {
	var body struct {
		Site     string `json:"site"`
		Terminal string `json:"terminal"`
		Slots    []int  `json:"slots"`
	}
	if !bind(c, &body) {
		return
	}
	v, err := s.Devices.SetWiring(c.Param("mac"), body.Site, body.Terminal, body.Slots, body.Slots == nil)
	if err != nil {
		failFor(c, err)
		return
	}
	c.JSON(http.StatusOK, v)
}

// deleteWiring: back to the order the app lists the channels in.
func (s *Server) deleteWiring(c *gin.Context) {
	v, err := s.Devices.SetWiring(c.Param("mac"), "", "", nil, true)
	if err != nil {
		failFor(c, err)
		return
	}
	c.JSON(http.StatusOK, v)
}

// siteTrend: every instance's current on a site, its RMS every ?step_ms=
// (default 250, at least 20) over the last ?ms= (default 30000, at most
// 120000): the workspace's curves.
func (s *Server) siteTrend(c *gin.Context) {
	ms, step := 30000, 250
	for _, q := range []struct {
		name     string
		v        *int
		min, max int
	}{{"ms", &ms, 100, 120000}, {"step_ms", &step, 20, 10000}} {
		if v := c.Query(q.name); v != "" {
			n, err := strconv.Atoi(v)
			if err != nil || n < q.min || n > q.max {
				fail(c, http.StatusBadRequest, "sim_query_invalid", fmt.Sprintf("%s: %d–%d", q.name, q.min, q.max))
				return
			}
			*q.v = n
		}
	}
	from := time.Now().UnixMicro() - int64(ms)*1000
	list, err := s.Sites.Trend(c.Param("id"), from, ms, step, verdict.LagUs(verdict.DefaultCaptureMs))
	if err != nil {
		failSites(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"from_us": from, "step_ms": step, "instances": list})
}

// readings: what each CT of a device reads, its RMS every ?step_ms= (default
// 250, at least 20) over the last ?ms= (default 30000, at most 120000): the
// device page's curves. A channel on nothing is null.
func (s *Server) readings(c *gin.Context) {
	ms, step := 30000, 250
	for _, q := range []struct {
		name     string
		v        *int
		min, max int
	}{{"ms", &ms, 100, 120000}, {"step_ms", &step, 20, 10000}} {
		if v := c.Query(q.name); v != "" {
			n, err := strconv.Atoi(v)
			if err != nil || n < q.min || n > q.max {
				fail(c, http.StatusBadRequest, "sim_query_invalid", fmt.Sprintf("%s: %d–%d", q.name, q.min, q.max))
				return
			}
			*q.v = n
		}
	}
	from := time.Now().UnixMicro() - int64(ms)*1000
	ch, err := s.Devices.Readings(c.Param("mac"), from, ms, step)
	if err != nil {
		failFor(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"from_us": from, "step_ms": step, "channels": ch})
}

// sourcesTrend: every source's RMS (L1, shown with its own seed) every ?step_ms=
// (default 125, at least 20) over ?ms= (default 10000, at most 60000) up to
// now, or from ?from= (µs since the epoch): the moving curves of the list.
func (s *Server) sourcesTrend(c *gin.Context) {
	ms, step := 10000, 125
	for _, q := range []struct {
		name     string
		v        *int
		min, max int
	}{{"ms", &ms, 100, 60000}, {"step_ms", &step, 20, 10000}} {
		if v := c.Query(q.name); v != "" {
			n, err := strconv.Atoi(v)
			if err != nil || n < q.min || n > q.max {
				fail(c, http.StatusBadRequest, "sim_query_invalid", fmt.Sprintf("%s is %d–%d", q.name, q.min, q.max))
				return
			}
			*q.v = n
		}
	}
	from := simdevice.NowUs() - int64(ms)*1000
	if v := c.Query("from"); v != "" {
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil {
			fail(c, http.StatusBadRequest, "sim_query_invalid", "from is µs since the epoch")
			return
		}
		from = n
	}
	c.JSON(http.StatusOK, gin.H{"from_us": from, "step_ms": step, "sources": s.Sources.Trends(from, ms, step)})
}
