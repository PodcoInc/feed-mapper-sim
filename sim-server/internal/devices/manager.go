// Package devices manages every simulated device: creating, controlling and
// saving them (state/devices.json: the token and the simulated world, which
// mapper-server cannot give back).
package devices

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"sync"

	"github.com/rs/zerolog"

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

	// OnCapture is called when a device starts a capture, with its config
	// at that moment (set before Load).
	OnCapture func(runID string, cfg simdevice.Config)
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

// Line is what a clamp reads: its wire's source with the wire's adjustments;
// nil when there is no such wire, no source, or the source is off.
func (m *Manager) Line(c simdevice.Clamp) *simdevice.Line {
	w, ok := m.sites.Wire(c.Site, c.CableEnd, c.Wire)
	if !ok || w.Source == "" {
		return nil
	}
	src := m.sources.Get(w.Source)
	if src == nil || !src.IsOn() {
		return nil
	}
	return &simdevice.Line{Source: src, Scale: w.Scale, Invert: w.Invert, NoiseA: w.NoiseA, DelayUs: w.DelayUs}
}

// refresh: sources or wires changed; every device reads them anew at once.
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
	env.OnCapture = func(runID string, cfg simdevice.Config) {
		if m.OnCapture != nil {
			m.OnCapture(runID, cfg)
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
		clamps, _ := json.Marshal([2]any{s.Clamps, s.Assigned})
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
	Warnings []string `json:"warnings"`
}

func (m *Manager) view(s simdevice.Snapshot) View {
	return View{Snapshot: s, Warnings: m.warnings(s.Config)}
}

// warnings: what is likely not meant (design §10).
func (m *Manager) warnings(cfg simdevice.Config) []string {
	out := []string{}
	for i, c := range cfg.Clamps {
		name := fmt.Sprintf("ch%d", i+1)
		if c != nil {
			w, ok := m.sites.Wire(c.Site, c.CableEnd, c.Wire)
			switch {
			case !ok:
				out = append(out, fmt.Sprintf("%s: %s has no wire L%d on site %s: it reads no current", name, c.CableEnd, c.Wire, c.Site))
			case w.Source == "":
				out = append(out, fmt.Sprintf("%s: %s L%d carries no source: it reads no current", name, c.CableEnd, c.Wire))
			case m.sources.Get(w.Source) == nil:
				out = append(out, fmt.Sprintf("%s: source %s does not exist", name, w.Source))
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
	bad := e.ClockPPM < -1000 || e.ClockPPM > 1000 || e.NoiseA < 0 || e.NoiseA > 100
	for i := 0; i < 3; i++ {
		bad = bad || e.GainErrPct[i] <= -100 || e.GainErrPct[i] > 1000 ||
			e.PhaseErrDeg[i] < -180 || e.PhaseErrDeg[i] > 180 || e.OffsetA[i] < -100 || e.OffsetA[i] > 100
	}
	if bad {
		return errors.New("errors: clock_ppm ±1000, gain_err_pct > −100 and ≤ 1000, phase_err_deg ±180, offset_a ±100, noise_a 0–100")
	}
	return nil
}

// NewDevice is what POST /sim/v1/devices takes.
type NewDevice struct {
	MAC     string            `json:"mac"`
	Token   string            `json:"token"`
	Label   string            `json:"label"`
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
		MAC: mac, Token: n.Token, Label: n.Label, Power: true,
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
	Label   *string         `json:"label"`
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
	d.Update(p.Label, errs, p.Battery)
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
func (m *Manager) Drop(mac string) (View, error) {
	d, err := m.get(mac)
	if err != nil {
		return View{}, err
	}
	d.Drop()
	return m.view(d.Snapshot()), nil
}

// PushFault queues a fault.
func (m *Manager) PushFault(mac, kind string) (View, error) {
	f, err := simdevice.ParseFault(kind)
	if err != nil {
		return View{}, err
	}
	d, err := m.get(mac)
	if err != nil {
		return View{}, err
	}
	d.PushFault(f)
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

// AutoClamp clamps a device's CTs as the app assigned them: the first
// channel listed for a cable end on its L1, the second on L2, the third on L3.
// Mistakes made before are gone.
func (m *Manager) AutoClamp(mac, site string, ends []AssignedEnd) {
	d, err := m.get(mac)
	if err != nil {
		return // not a simulated device
	}
	var a [3]*simdevice.Clamp
	for _, e := range ends {
		for k, c := range e.Channels {
			if c.Channel >= 1 && c.Channel <= 3 {
				a[c.Channel-1] = &simdevice.Clamp{Site: site, CableEnd: e.ExternalID, Wire: k + 1}
			}
		}
	}
	d.SetClamps(a, a)
	m.save()
}

// ClearClamps: the device was taken off; its CTs are on nothing.
func (m *Manager) ClearClamps(mac string) {
	d, err := m.get(mac)
	if err != nil {
		return
	}
	d.SetClamps([3]*simdevice.Clamp{}, [3]*simdevice.Clamp{})
	m.save()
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
		clamps = cfg.Assigned
	}
	var problems []string
	for i, c := range clamps {
		if c == nil {
			continue
		}
		c.Site = site
		if _, ok := m.sites.Wire(site, c.CableEnd, c.Wire); !ok {
			problems = append(problems, fmt.Sprintf("ch%d: %s has no wire L%d on site %s", i+1, c.CableEnd, c.Wire, site))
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
