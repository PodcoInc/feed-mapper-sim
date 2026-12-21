// Package devices manages every simulated device: creating, controlling and
// saving them (state/devices.json: the token and the simulated world, which
// mapper-server cannot give back).
package devices

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/rs/zerolog"

	"feed-mapper-sim/internal/names"
	"feed-mapper-sim/internal/simdevice"
	"feed-mapper-sim/internal/sites"
	"feed-mapper-sim/internal/sources"
	"feed-mapper-sim/internal/state"
	"feed-mapper-sim/internal/trace"
)

const fileName = "devices.json"

// Errors the API maps to status codes.
var (
	ErrNotFound = errors.New("no such simulated device")
	ErrExists   = errors.New("a simulated device with this MAC already exists")
	ErrBadMAC   = errors.New("not a valid MAC address")
)

// Manager holds the devices.
type Manager struct {
	env     simdevice.Env
	state   *state.Dir
	hub     *trace.Hub
	sources *sources.Store
	sites   *sites.Store
	log     zerolog.Logger

	mu      sync.Mutex
	devices map[string]*simdevice.Device
	saveMu  sync.Mutex

	// Names are the devices' names on mapper-server (set before Load).
	Names *names.Store

	// OnCapture is called when a device starts a capture, with its config
	// at that moment (set before Load).
	OnCapture func(runID string, cfg simdevice.Config, durationMs uint32)
}

// New makes a manager; Load starts the saved devices. env's Line, Trace,
// OnConfig and OnChange are set by the manager.
func New(env simdevice.Env, st *state.Dir, srcs *sources.Store, siteStore *sites.Store, hub *trace.Hub, log zerolog.Logger) *Manager {
	m := &Manager{env: env, state: st, hub: hub, sources: srcs, sites: siteStore, log: log, devices: map[string]*simdevice.Device{}}
	m.env.Line = m.Line
	srcs.OnChange = func(string) { m.refresh() }
	siteStore.OnChange = m.refresh
	return m
}

// Line is what a clamp reads: its slot's line with the slot's adjustments;
// nil when there is no such slot, nothing on it, or the line is off.
func (m *Manager) Line(c simdevice.Clamp) *simdevice.Line {
	sl, l, ok := m.sites.At(c.Site, c.Terminal, c.Slot)
	if !ok || l == nil || !l.On {
		return nil
	}
	return &simdevice.Line{Source: l.Source, Scale: sl.Scale, Invert: sl.Invert, NoiseA: sl.NoiseA, DelayUs: sl.DelayUs}
}

// refresh: sources or sites changed; every device reads them anew at once.
func (m *Manager) refresh() {
	for _, d := range m.all() {
		d.SourcesChanged()
	}
}

// Load starts every saved device.
func (m *Manager) Load() error {
	var list []simdevice.Config
	if err := m.state.Load(fileName, &list); err != nil {
		return fmt.Errorf("reading %s: %w", fileName, err)
	}
	for _, cfg := range list {
		m.start(cfg)
	}
	m.log.Info().Int("devices", len(list)).Msg("simulated devices loaded")
	return nil
}

// StopAll stops every device (on shutdown); nothing is removed.
func (m *Manager) StopAll() {
	var wg sync.WaitGroup
	for _, d := range m.all() {
		wg.Add(1)
		go func() { defer wg.Done(); d.Stop() }()
	}
	wg.Wait()
}

func (m *Manager) all() []*simdevice.Device {
	m.mu.Lock()
	defer m.mu.Unlock()
	list := make([]*simdevice.Device, 0, len(m.devices))
	for _, d := range m.devices {
		list = append(list, d)
	}
	return list
}

func (m *Manager) start(cfg simdevice.Config) *simdevice.Device {
	mac := cfg.MAC
	env := m.env
	env.Trace = func(e simdevice.TraceEvent) {
		m.hub.Publish(trace.Entry{
			Source: "device", Device: e.Device, Dir: e.Dir, Kind: e.Kind,
			Msg: e.Msg, Bytes: e.Bytes, SeqNo: e.SeqNo, Note: e.Note,
		})
	}
	env.OnConfig = func(simdevice.Config) { m.save() }
	env.OnCapture = func(runID string, cfg simdevice.Config, durationMs uint32) {
		if m.OnCapture != nil {
			m.OnCapture(runID, cfg, durationMs)
		}
	}
	var d *simdevice.Device
	var last string
	var lastMu sync.Mutex
	env.OnChange = func() {
		if d == nil {
			return
		}
		s := d.Snapshot()
		clamps, _ := json.Marshal([3]any{s.Clamps, s.Assigned, s.Wiring})
		key := fmt.Sprintf("%s/%s/%t/%d/%v/%v/%v/%s", s.State, s.Phase, s.Watched, s.PendingUploads, s.Faults, s.CtConfigOK, s.Power, clamps)
		lastMu.Lock()
		changed := key != last
		last = key
		lastMu.Unlock()
		if changed {
			m.hub.Publish(trace.Entry{Source: "sim", Kind: "device", Device: mac, State: m.view(s)})
		}
	}
	d = simdevice.New(cfg, env)
	m.mu.Lock()
	m.devices[mac] = d
	m.mu.Unlock()
	d.Start()
	return d
}

func (m *Manager) save() {
	m.saveMu.Lock()
	defer m.saveMu.Unlock()
	list := make([]simdevice.Config, 0)
	for _, d := range m.all() {
		list = append(list, d.Config())
	}
	sort.Slice(list, func(i, j int) bool { return list[i].MAC < list[j].MAC })
	if err := m.state.Save(fileName, list); err != nil {
		m.log.Error().Err(err).Msg("saving devices")
	}
}

// Config is a device's configuration now (its clamps where they are).
func (m *Manager) Config(mac string) (simdevice.Config, bool) {
	d, err := m.get(mac)
	if err != nil {
		return simdevice.Config{}, false
	}
	return d.Snapshot().Config, true
}

func (m *Manager) get(mac string) (*simdevice.Device, error) {
	norm, ok := simdevice.NormalizeMAC(mac)
	if !ok {
		return nil, ErrBadMAC
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	d, ok := m.devices[norm]
	if !ok {
		return nil, ErrNotFound
	}
	return d, nil
}

// View is a device as shown: its snapshot and what to look at.
type View struct {
	simdevice.Snapshot
	// Name: the device's name on mapper-server, given in the portal when it is
	// approved; "" until then.
	Name     string   `json:"name,omitempty"`
	Warnings []string `json:"warnings"`
}

func (m *Manager) view(s simdevice.Snapshot) View {
	v := View{Snapshot: s, Warnings: m.warnings(s.Config)}
	if m.Names != nil {
		v.Name = m.Names.Name(s.MAC)
	}
	return v
}

// NamesChanged: these devices were named or renamed on mapper-server; the
// pages are told at once.
func (m *Manager) NamesChanged(macs []string) {
	for _, mac := range macs {
		if d, err := m.get(mac); err == nil {
			m.hub.Publish(trace.Entry{Source: "sim", Kind: "device", Device: mac, State: m.view(d.Snapshot())})
		}
	}
}

// warnings: what is likely not meant.
func (m *Manager) warnings(cfg simdevice.Config) []string {
	out := []string{}
	for i, c := range cfg.Clamps {
		name := fmt.Sprintf("ch%d", i+1)
		if a := cfg.Assigned[i]; c == nil && a != nil {
			if _, _, ok := m.sites.At(a.Site, a.Terminal, a.Slot); !ok {
				out = append(out, fmt.Sprintf("%s: site %s has no cable end %s with L%d: say which cable end it is on", name, a.Site, a.Terminal, a.Slot))
			}
		}
		if c != nil {
			_, l, ok := m.sites.At(c.Site, c.Terminal, c.Slot)
			switch {
			case !ok:
				out = append(out, fmt.Sprintf("%s: site %s has no cable end %s with L%d: it reads no current", name, c.Site, c.Terminal, c.Slot))
			case l == nil:
				out = append(out, fmt.Sprintf("%s: %s L%d carries nothing: it reads no current", name, c.Terminal, c.Slot))
			case !l.On:
				out = append(out, fmt.Sprintf("%s: %s is off: it reads no current", name, l.Name))
			}
		}
		if g := cfg.Errors.GainErrPct[i]; g > 30 || g < -30 {
			out = append(out, fmt.Sprintf("%s: gain error %g %% may fail the h/t ratio, so the same line may not match", name, g))
		}
		if p := cfg.Errors.PhaseErrDeg[i]; p > 10 || p < -10 {
			out = append(out, fmt.Sprintf("%s: phase error %g° lowers r, so the same line may not match", name, p))
		}
	}
	return out
}

// List is every device, by MAC.
func (m *Manager) List() []View {
	list := make([]View, 0)
	for _, d := range m.all() {
		list = append(list, m.view(d.Snapshot()))
	}
	sort.Slice(list, func(i, j int) bool { return list[i].MAC < list[j].MAC })
	return list
}

// Get is one device.
func (m *Manager) Get(mac string) (View, error) {
	d, err := m.get(mac)
	if err != nil {
		return View{}, err
	}
	return m.view(d.Snapshot()), nil
}

func checkErrors(e simdevice.Errors) error {
	bad := e.ClockPPM < -20000 || e.ClockPPM > 20000 || e.NoiseA < 0 || e.NoiseA > 100
	for i := 0; i < 3; i++ {
		bad = bad || e.GainErrPct[i] <= -100 || e.GainErrPct[i] > 1000 ||
			e.PhaseErrDeg[i] < -180 || e.PhaseErrDeg[i] > 180 || e.OffsetA[i] < -100 || e.OffsetA[i] > 100
	}
	if bad {
		return errors.New("errors: clock_ppm ±20000, gain_err_pct > −100 and ≤ 1000, phase_err_deg ±180, offset_a ±100, noise_a 0–100")
	}
	return nil
}

// NewDevice is what POST /sim/v1/devices takes.
type NewDevice struct {
	MAC     string            `json:"mac"`
	Token   string            `json:"token"`
	Errors  *simdevice.Errors `json:"errors"`
	Battery *uint8            `json:"battery"`
}

// Create starts a new device: without a token it asks to join (approve it in
// the portal). Its CTs are on nothing until it is installed.
func (m *Manager) Create(n NewDevice) (View, error) {
	mac, ok := simdevice.NormalizeMAC(n.MAC)
	if !ok {
		return View{}, ErrBadMAC
	}
	if _, err := m.get(mac); err == nil {
		return View{}, ErrExists
	}
	cfg := simdevice.Config{
		MAC: mac, Token: n.Token, Power: true,
		Errors:  simdevice.DefaultErrors(mac),
		Battery: 85,
	}
	if n.Errors != nil {
		cfg.Errors = *n.Errors
	}
	if n.Battery != nil {
		cfg.Battery = min(*n.Battery, 100)
	}
	if err := checkErrors(cfg.Errors); err != nil {
		return View{}, err
	}
	d := m.start(cfg)
	m.save()
	return m.view(d.Snapshot()), nil
}

// Patch is what PATCH /sim/v1/devices/{mac} takes; nil fields stay. Errors
// is {"ideal": true} (all 0), {"default": true} (the device's own again), or
// the fields to change.
type Patch struct {
	Errors  json.RawMessage `json:"errors"`
	Battery *uint8          `json:"battery"`
}

// Update changes a device's simulated world.
func (m *Manager) Update(mac string, p Patch) (View, error) {
	d, err := m.get(mac)
	if err != nil {
		return View{}, err
	}
	cur := d.Config()
	var errs *simdevice.Errors
	if len(p.Errors) > 0 && string(p.Errors) != "null" {
		var flags struct {
			Ideal   bool `json:"ideal"`
			Default bool `json:"default"`
		}
		_ = json.Unmarshal(p.Errors, &flags)
		e := cur.Errors
		switch {
		case flags.Ideal:
			e = simdevice.Errors{}
		case flags.Default:
			e = simdevice.DefaultErrors(cur.MAC)
		default:
			if err := json.Unmarshal(p.Errors, &e); err != nil {
				return View{}, fmt.Errorf("errors: %w", err)
			}
		}
		if err := checkErrors(e); err != nil {
			return View{}, err
		}
		errs = &e
	}
	if p.Battery != nil {
		b := min(*p.Battery, 100)
		p.Battery = &b
	}
	d.Update(errs, p.Battery)
	m.save()
	return m.view(d.Snapshot()), nil
}

// SetPower turns a device on or off.
func (m *Manager) SetPower(mac string, on bool) (View, error) {
	d, err := m.get(mac)
	if err != nil {
		return View{}, err
	}
	d.SetPower(on)
	m.save()
	return m.view(d.Snapshot()), nil
}

// Drop closes a device's connection; it reconnects.
func (m *Manager) Drop(mac string, for_ time.Duration, untilReconnect bool) (View, error) {
	d, err := m.get(mac)
	if err != nil {
		return View{}, err
	}
	d.Drop(for_, untilReconnect)
	return m.view(d.Snapshot()), nil
}

// Reconnect ends a dropped device's time off the network.
func (m *Manager) Reconnect(mac string) (View, error) {
	d, err := m.get(mac)
	if err != nil {
		return View{}, err
	}
	d.Reconnect()
	return m.view(d.Snapshot()), nil
}

// PushFault queues a fault.
// delayS: a late fault's delay in seconds (0: the default), 0.1–30; the
// others take none.
func (m *Manager) PushFault(mac, kind string, delayS float64) (View, error) {
	f, err := simdevice.ParseFault(kind)
	if err != nil {
		return View{}, err
	}
	delay := time.Duration(delayS * float64(time.Second))
	switch {
	case delayS != 0 && !simdevice.Delayed(f):
		return View{}, fmt.Errorf("%s takes no delay", kind)
	case delayS != 0 && (delay < 100*time.Millisecond || delay > simdevice.MaxDelay):
		return View{}, fmt.Errorf("delay_s: 0.1–%g", simdevice.MaxDelay.Seconds())
	}
	d, err := m.get(mac)
	if err != nil {
		return View{}, err
	}
	d.PushFault(f, delay)
	return m.view(d.Snapshot()), nil
}

// ErrNoFault: no queued fault at that place.
var ErrNoFault = errors.New("no queued fault at that place")

// RemoveFault drops a device's queued fault i (0: the first).
func (m *Manager) RemoveFault(mac string, i int) (View, error) {
	d, err := m.get(mac)
	if err != nil {
		return View{}, err
	}
	if !d.RemoveFault(i) {
		return View{}, ErrNoFault
	}
	return m.view(d.Snapshot()), nil
}

// ClearFaults drops a device's queued faults.
func (m *Manager) ClearFaults(mac string) (View, error) {
	d, err := m.get(mac)
	if err != nil {
		return View{}, err
	}
	d.ClearFaults()
	return m.view(d.Snapshot()), nil
}

// Delete stops and forgets a device. Its record on mapper-server stays.
func (m *Manager) Delete(mac string) error {
	d, err := m.get(mac)
	if err != nil {
		return err
	}
	d.Stop()
	m.mu.Lock()
	delete(m.devices, d.MAC())
	m.mu.Unlock()
	m.save()
	m.hub.Publish(trace.Entry{Source: "sim", Kind: "device_deleted", Device: d.MAC()})
	return nil
}

// AssignedEnd is a cable end of an app assignment and its channels, in the
// order the app listed them.
type AssignedEnd struct {
	ExternalID string `json:"external_id"`
	Channels   []struct {
		Channel int `json:"channel"`
	} `json:"channels"`
}

// AutoClamp clamps a device's CTs as the app assigned them, on the terminal
// with the cable end's external id: the first channel listed for a cable end
// on its L1, the second on L2, the third on L3; or, on the terminal of the
// tester's wiring, each port on the slot the wiring gives it (not a mistake:
// Assigned says so too). A wiring for another terminal is dropped. With no
// such terminal (a cable end typed in the app) the CT is on nothing until the
// tester says where it is. Mistakes made before are gone.
//
// It runs only after the mapper accepted the assignment: when the assignment
// is refused (e.g. 422 cable_end_phases_mismatch) nothing is clamped and a
// wiring stays pending for the next accepted one.
func (m *Manager) AutoClamp(mac, site string, ends []AssignedEnd) {
	d, err := m.get(mac)
	if err != nil {
		return // not a simulated device
	}
	w := d.Config().Wiring
	used := false
	var a, on [3]*simdevice.Clamp
	for _, e := range ends {
		wired := w != nil && w.Site == site && w.Terminal == e.ExternalID
		used = used || wired
		for k, c := range e.Channels {
			if c.Channel >= 1 && c.Channel <= 3 {
				slot := k + 1
				if wired && w.Slots[c.Channel-1] > 0 {
					slot = w.Slots[c.Channel-1]
				}
				cl := simdevice.Clamp{Site: site, Terminal: e.ExternalID, Slot: slot}
				a[c.Channel-1] = &cl
				if _, _, ok := m.sites.At(site, cl.Terminal, cl.Slot); ok {
					x := cl
					on[c.Channel-1] = &x
				}
			}
		}
	}
	if w != nil && !used {
		d.SetWiring(nil)
	}
	d.SetClamps(on, a)
	m.save()
}

// ClearClamps: the device was taken off; its CTs are on nothing and its
// wiring is gone.
func (m *Manager) ClearClamps(mac string) {
	d, err := m.get(mac)
	if err != nil {
		return
	}
	d.SetWiring(nil)
	d.SetClamps([3]*simdevice.Clamp{}, [3]*simdevice.Clamp{})
	m.save()
}

// SetWiring keeps the tester's wiring for the device's next assignment of
// that terminal (nil: none, back to the order); it moves no CT. slots has one
// entry per port: the slot it reads, 0 for none. The used ports must be as
// many as the terminal's phases, each on its own slot of the terminal.
func (m *Manager) SetWiring(mac, site, terminal string, slots []int, clear bool) (View, error) {
	d, err := m.get(mac)
	if err != nil {
		return View{}, err
	}
	if clear {
		d.SetWiring(nil)
		m.save()
		return m.view(d.Snapshot()), nil
	}
	if len(slots) != 3 {
		return View{}, fmt.Errorf("slots: one per port, 3 (got %d)", len(slots))
	}
	for _, a := range d.Config().Assigned {
		if a != nil && a.Site != site {
			return View{}, fmt.Errorf("the device is installed on %s: take it off first", a.Site)
		}
	}
	s, err := m.sites.Get(site)
	if err != nil {
		return View{}, err
	}
	var t *sites.Terminal
	for i := range s.Terminals {
		if s.Terminals[i].ID == terminal {
			t = &s.Terminals[i]
		}
	}
	if t == nil {
		return View{}, fmt.Errorf("site %s has no cable end %s", site, terminal)
	}
	var w simdevice.Wiring
	w.Site, w.Terminal = site, terminal
	seen := map[int]bool{}
	n := 0
	for i, sl := range slots {
		switch {
		case sl == 0:
			continue
		case sl < 1 || sl > t.Channels:
			return View{}, fmt.Errorf("slots: port %d on L%d, but %s has L1–L%d", i+1, sl, terminal, t.Channels)
		case seen[sl]:
			return View{}, fmt.Errorf("slots: two ports on L%d", sl)
		}
		seen[sl] = true
		w.Slots[i] = sl
		n++
	}
	if n != t.Phases {
		return View{}, fmt.Errorf("slots: %d port(s) used, but %s %s", n, terminal, phasesIs(t.Phases))
	}
	d.SetWiring(&w)
	m.save()
	return m.view(d.Snapshot()), nil
}

// Readings is the RMS each CT reads (its line's, with the slot's scale and
// the device's gain error; noise and offset left out) every stepMs over ms
// from fromUs: nil for a channel on nothing.
func (m *Manager) Readings(mac string, fromUs int64, ms, stepMs int) ([3][]float64, error) {
	var out [3][]float64
	d, err := m.get(mac)
	if err != nil {
		return out, err
	}
	cfg := d.Config()
	for i, c := range cfg.Clamps {
		if c == nil {
			continue
		}
		ln := m.Line(*c)
		if ln == nil || ln.Source == nil {
			continue
		}
		gain := 1 + cfg.Errors.GainErrPct[i]/100
		if ln.Scale != 0 {
			gain *= ln.Scale
		}
		vals := make([]float64, 0, ms/stepMs+1)
		for at := 0; at <= ms; at += stepMs {
			v := ln.Source.RmsA * ln.Source.LoadPct(float64(fromUs)+float64(at)*1000) * math.Abs(gain)
			vals = append(vals, math.Round(v*1000)/1000)
		}
		out[i] = vals
	}
	return out, nil
}

// ErrNotInstalled: installation mistakes need an installed device.
var ErrNotInstalled = errors.New("the device is not installed: install it in the app first")

// SetClamps makes installation mistakes: what each CT is actually on (nil:
// nothing), on the site the device is installed at; auto: back to what the
// app assigned.
func (m *Manager) SetClamps(mac string, clamps [3]*simdevice.Clamp, auto bool) (View, error) {
	d, err := m.get(mac)
	if err != nil {
		return View{}, err
	}
	cfg := d.Config()
	site := ""
	for _, a := range cfg.Assigned {
		if a != nil {
			site = a.Site
		}
	}
	if site == "" {
		return View{}, ErrNotInstalled
	}
	if auto {
		clamps = [3]*simdevice.Clamp{}
		for i, c := range cfg.Assigned {
			if c != nil {
				if _, _, ok := m.sites.At(c.Site, c.Terminal, c.Slot); ok {
					x := *c
					clamps[i] = &x
				}
			}
		}
	}
	var problems []string
	for i, c := range clamps {
		if c == nil {
			continue
		}
		c.Site = site
		if _, _, ok := m.sites.At(site, c.Terminal, c.Slot); !ok {
			problems = append(problems, fmt.Sprintf("ch%d: site %s has no cable end %s with L%d", i+1, site, c.Terminal, c.Slot))
		}
	}
	if len(problems) > 0 {
		return View{}, errors.New(strings.Join(problems, "; "))
	}
	d.SetClamps(clamps, cfg.Assigned)
	m.save()
	return m.view(d.Snapshot()), nil
}

// AppCall follows the app's successful calls that move CTs: an assignment
// clamps them as assigned; cancelling it or a release takes them off. path is
// after /api/v1/.
func (m *Manager) AppCall(method, path string, body []byte) {
	parts := strings.Split(path, "/")
	switch {
	case len(parts) == 3 && parts[0] == "devices" && parts[2] == "assignment":
		mac, err := url.PathUnescape(parts[1])
		if err != nil {
			return
		}
		switch method {
		case http.MethodPut:
			var a struct {
				Domain struct {
					ExternalID string `json:"external_id"`
				} `json:"domain"`
				CableEnds []AssignedEnd `json:"cable_ends"`
			}
			if json.Unmarshal(body, &a) == nil {
				m.AutoClamp(mac, a.Domain.ExternalID, a.CableEnds)
			}
		case http.MethodDelete:
			m.ClearClamps(mac)
		}
	case method == http.MethodPost && path == "devices/release":
		var r struct {
			DeviceIDs []string `json:"device_ids"`
		}
		if json.Unmarshal(body, &r) == nil {
			for _, mac := range r.DeviceIDs {
				m.ClearClamps(mac)
			}
		}
	}
}

// phasesIs is a cable end's phases after its name, as the app says them: "is 1-phase", "has 2
// wires", "is 3-phase".
func phasesIs(n int) string {
	if n == 2 {
		return "has 2 wires"
	}
	return fmt.Sprintf("is %d-phase", n)
}
