// Package devices manages every simulated device: creating, controlling and
// saving them (state/devices.json: the token and the simulated world, which
// mapper-server cannot give back).
package devices

import (
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"sync"

	"github.com/rs/zerolog"

	"feed-mapper-sim/internal/simdevice"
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
	log     zerolog.Logger

	mu      sync.Mutex
	devices map[string]*simdevice.Device
	saveMu  sync.Mutex
}

// New makes a manager; Load starts the saved devices. env's Source, Trace,
// OnConfig and OnChange are set by the manager.
func New(env simdevice.Env, st *state.Dir, srcs *sources.Store, hub *trace.Hub, log zerolog.Logger) *Manager {
	m := &Manager{env: env, state: st, hub: hub, sources: srcs, log: log, devices: map[string]*simdevice.Device{}}
	m.env.Source = srcs.Get
	srcs.UsedBy = m.usedBy
	srcs.OnChange = m.sourceChanged
	return m
}

// saved is a device as in devices.json, with the fields of before signal
// sources (conductor labels), read once to carry them over.
type saved struct {
	simdevice.Config
	OldCurrent    *[3]bool `json:"current,omitempty"`
	OldConductors any      `json:"conductors,omitempty"`
	OldPPM        *float64 `json:"ppm,omitempty"`
}

// Load starts every saved device.
func (m *Manager) Load() error {
	var list []saved
	if err := m.state.Load(fileName, &list); err != nil {
		return fmt.Errorf("reading %s: %w", fileName, err)
	}
	migrated := false
	for _, s := range list {
		cfg := s.Config
		if s.OldPPM != nil || s.OldConductors != nil {
			// Conductor labels are not sources: the channels start without one.
			cfg.Channels = defaultChannels()
			if s.OldCurrent != nil {
				for i := range cfg.Channels {
					cfg.Channels[i].Current = s.OldCurrent[i]
				}
			}
			cfg.Errors = simdevice.DefaultErrors(cfg.MAC)
			if s.OldPPM != nil {
				cfg.Errors.ClockPPM = *s.OldPPM
			}
			migrated = true
		}
		m.start(cfg)
	}
	if migrated {
		m.save()
		m.log.Info().Msg("devices.json carried over to signal sources: channels start without a source")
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
	var d *simdevice.Device
	var last string
	var lastMu sync.Mutex
	env.OnChange = func() {
		if d == nil {
			return
		}
		s := d.Snapshot()
		key := fmt.Sprintf("%s/%s/%t/%d/%v/%v/%v", s.State, s.Phase, s.Watched, s.PendingUploads, s.Faults, s.CtConfigOK, s.Power)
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

// usedBy lists the channels ("MAC:chN") on a source.
func (m *Manager) usedBy(name string) []string {
	var out []string
	for _, d := range m.all() {
		cfg := d.Config()
		for i, c := range cfg.Channels {
			if c.Source == name {
				out = append(out, fmt.Sprintf("%s:ch%d", cfg.MAC, i+1))
			}
		}
	}
	sort.Strings(out)
	if out == nil {
		out = []string{}
	}
	return out
}

// sourceChanged: the devices on it read the new parameters at once.
func (m *Manager) sourceChanged(name string) {
	for _, d := range m.all() {
		for _, c := range d.Config().Channels {
			if c.Source == name {
				d.SourcesChanged()
				break
			}
		}
	}
}

// View is a device as shown: its snapshot and what to look at.
type View struct {
	simdevice.Snapshot
	Warnings []string `json:"warnings"`
}

func (m *Manager) view(s simdevice.Snapshot) View {
	return View{Snapshot: s, Warnings: m.warnings(s.Config)}
}

var expectRe = regexp.MustCompile(`^match:([0-9A-F]{2}(?:-[0-9A-F]{2}){5}):ch([1-3])$`)

// warnings: settings that contradict each other, or are likely not meant
// (design §10).
func (m *Manager) warnings(cfg simdevice.Config) []string {
	out := []string{}
	others := map[string]simdevice.Config{}
	for _, d := range m.all() {
		c := d.Config()
		others[c.MAC] = c
	}
	shares := func(src, self string) bool {
		for mac, c := range others {
			for i, ch := range c.Channels {
				if ch.Source == src && fmt.Sprintf("%s:ch%d", mac, i+1) != self {
					return true
				}
			}
		}
		return false
	}
	for i, c := range cfg.Channels {
		self := fmt.Sprintf("%s:ch%d", cfg.MAC, i+1)
		name := fmt.Sprintf("ch%d", i+1)
		if c.Source != "" && m.sources.Get(c.Source) == nil {
			out = append(out, fmt.Sprintf("%s: source %s does not exist", name, c.Source))
		}
		switch {
		case c.Expect == "no_match" && c.Source != "" && shares(c.Source, self):
			out = append(out, fmt.Sprintf("%s: expected to match nothing, but other channels read %s too", name, c.Source))
		case strings.HasPrefix(c.Expect, "match:"):
			mm := expectRe.FindStringSubmatch(c.Expect)
			if mm == nil {
				break
			}
			o, ok := others[mm[1]]
			if !ok {
				out = append(out, fmt.Sprintf("%s: expected to match %s, which is not a simulated device", name, mm[1]))
				break
			}
			var n int
			fmt.Sscanf(mm[2], "%d", &n)
			if src := o.Channels[n-1].Source; src != c.Source || src == "" {
				out = append(out, fmt.Sprintf("%s: expected to match %s:ch%d, which reads another source (%s, not %s)", name, mm[1], n, orNone(src), orNone(c.Source)))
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

func orNone(s string) string {
	if s == "" {
		return "none"
	}
	return s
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

func defaultChannels() [3]simdevice.Channel {
	var c [3]simdevice.Channel
	for i := range c {
		c[i] = simdevice.Channel{Current: true, Scale: 1, Expect: "auto"}
	}
	return c
}

// checkChannels refuses sources that do not exist and malformed settings.
func (m *Manager) checkChannels(chs [3]simdevice.Channel) error {
	var problems []string
	for i, c := range chs {
		n := fmt.Sprintf("ch%d", i+1)
		if c.Source != "" && m.sources.Get(c.Source) == nil {
			problems = append(problems, fmt.Sprintf("%s: no source %q", n, c.Source))
		}
		if c.Scale <= 0 || c.Scale > 100 {
			problems = append(problems, n+": scale is more than 0, at most 100")
		}
		switch {
		case c.Expect == "auto", c.Expect == "no_match", c.Expect == "inconclusive":
		case expectRe.MatchString(c.Expect):
		default:
			problems = append(problems, n+": expect is auto, no_match, inconclusive or match:AA-BB-CC-DD-EE-FF:chN")
		}
	}
	if len(problems) > 0 {
		return errors.New(strings.Join(problems, "; "))
	}
	return nil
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
	MAC      string                `json:"mac"`
	Token    string                `json:"token"`
	Label    string                `json:"label"`
	Channels *[3]simdevice.Channel `json:"channels"`
	Errors   *simdevice.Errors     `json:"errors"`
	Battery  *uint8                `json:"battery"`
}

// Create starts a new device: without a token it asks to join (approve it in
// the portal). Its channels read no source until given one.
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
		Channels: defaultChannels(),
		Errors:   simdevice.DefaultErrors(mac),
		Battery:  85,
	}
	if n.Channels != nil {
		cfg.Channels = fillChannels(*n.Channels)
	}
	if n.Errors != nil {
		cfg.Errors = *n.Errors
	}
	if n.Battery != nil {
		cfg.Battery = min(*n.Battery, 100)
	}
	if err := m.checkChannels(cfg.Channels); err != nil {
		return View{}, err
	}
	if err := checkErrors(cfg.Errors); err != nil {
		return View{}, err
	}
	d := m.start(cfg)
	m.save()
	return m.view(d.Snapshot()), nil
}

func fillChannels(chs [3]simdevice.Channel) [3]simdevice.Channel {
	for i := range chs {
		if chs[i].Scale == 0 {
			chs[i].Scale = 1
		}
		if chs[i].Expect == "" {
			chs[i].Expect = "auto"
		}
	}
	return chs
}

// Patch is what PATCH /sim/v1/devices/{mac} takes; nil fields stay. Errors
// is {"ideal": true} (all 0), {"default": true} (the device's own again), or
// the fields to change.
type Patch struct {
	Label    *string               `json:"label"`
	Channels *[3]simdevice.Channel `json:"channels"`
	Errors   json.RawMessage       `json:"errors"`
	Battery  *uint8                `json:"battery"`
}

// Update changes a device's simulated world.
func (m *Manager) Update(mac string, p Patch) (View, error) {
	d, err := m.get(mac)
	if err != nil {
		return View{}, err
	}
	cur := d.Config()
	var chs *[3]simdevice.Channel
	if p.Channels != nil {
		c := fillChannels(*p.Channels)
		if err := m.checkChannels(c); err != nil {
			return View{}, err
		}
		chs = &c
	}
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
	d.Update(p.Label, chs, errs, p.Battery)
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
