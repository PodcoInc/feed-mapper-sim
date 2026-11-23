// Package devices manages every simulated device: creating, controlling and
// saving them (state/devices.json: the token and the simulated world, which
// mapper-server cannot give back).
package devices

import (
	"errors"
	"fmt"
	"sort"
	"sync"

	"github.com/rs/zerolog"

	"feed-mapper-sim/internal/simdevice"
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
	env   simdevice.Env
	state *state.Dir
	hub   *trace.Hub
	log   zerolog.Logger

	mu      sync.Mutex
	devices map[string]*simdevice.Device
	saveMu  sync.Mutex
}

// New makes a manager; Load starts the saved devices. env's Trace, OnConfig
// and OnChange are set by the manager.
func New(env simdevice.Env, st *state.Dir, hub *trace.Hub, log zerolog.Logger) *Manager {
	return &Manager{env: env, state: st, hub: hub, log: log, devices: map[string]*simdevice.Device{}}
}

// Load starts every saved device.
func (m *Manager) Load() error {
	var saved []simdevice.Config
	if err := m.state.Load(fileName, &saved); err != nil {
		return fmt.Errorf("reading %s: %w", fileName, err)
	}
	for _, cfg := range saved {
		m.start(cfg)
	}
	m.log.Info().Int("devices", len(saved)).Msg("simulated devices loaded")
	return nil
}

// StopAll stops every device (on shutdown); nothing is removed.
func (m *Manager) StopAll() {
	m.mu.Lock()
	list := make([]*simdevice.Device, 0, len(m.devices))
	for _, d := range m.devices {
		list = append(list, d)
	}
	m.mu.Unlock()
	var wg sync.WaitGroup
	for _, d := range list {
		wg.Add(1)
		go func() { defer wg.Done(); d.Stop() }()
	}
	wg.Wait()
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
			m.hub.Publish(trace.Entry{Source: "sim", Kind: "device", Device: mac, State: s})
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
	m.mu.Lock()
	list := make([]simdevice.Config, 0, len(m.devices))
	for _, d := range m.devices {
		list = append(list, d.Config())
	}
	m.mu.Unlock()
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

// List is every device, by MAC.
func (m *Manager) List() []simdevice.Snapshot {
	m.mu.Lock()
	list := make([]simdevice.Snapshot, 0, len(m.devices))
	for _, d := range m.devices {
		list = append(list, d.Snapshot())
	}
	m.mu.Unlock()
	sort.Slice(list, func(i, j int) bool { return list[i].MAC < list[j].MAC })
	return list
}

// Get is one device.
func (m *Manager) Get(mac string) (simdevice.Snapshot, error) {
	d, err := m.get(mac)
	if err != nil {
		return simdevice.Snapshot{}, err
	}
	return d.Snapshot(), nil
}

// NewDevice is what POST /sim/v1/devices takes.
type NewDevice struct {
	MAC        string     `json:"mac"`
	Token      string     `json:"token"`
	Label      string     `json:"label"`
	Current    *[3]bool   `json:"current"`
	Conductors *[3]string `json:"conductors"`
	Battery    *uint8     `json:"battery"`
	Scale      *float64   `json:"scale"`
}

// Create starts a new device: without a token it asks to join (approve it in
// the portal).
func (m *Manager) Create(n NewDevice) (simdevice.Snapshot, error) {
	mac, ok := simdevice.NormalizeMAC(n.MAC)
	if !ok {
		return simdevice.Snapshot{}, ErrBadMAC
	}
	m.mu.Lock()
	_, exists := m.devices[mac]
	m.mu.Unlock()
	if exists {
		return simdevice.Snapshot{}, ErrExists
	}
	cfg := simdevice.Config{
		MAC: mac, Token: n.Token, Label: n.Label, Power: true,
		Current: [3]bool{true, true, true},
		// Each channel on a conductor of its own: it matches nothing until
		// placed on a shared one.
		Conductors: [3]string{mac + ":ch1", mac + ":ch2", mac + ":ch3"},
		Battery:    85,
		Scale:      1,
		PPM:        ppmOf(mac),
	}
	if n.Current != nil {
		cfg.Current = *n.Current
	}
	if n.Conductors != nil {
		cfg.Conductors = *n.Conductors
	}
	if n.Battery != nil {
		cfg.Battery = min(*n.Battery, 100)
	}
	if n.Scale != nil && *n.Scale > 0 {
		cfg.Scale = *n.Scale
	}
	d := m.start(cfg)
	m.save()
	return d.Snapshot(), nil
}

// ppmOf is a stable, device-specific crystal error within ±50 ppm.
func ppmOf(mac string) float64 {
	var sum int
	for i := 0; i < len(mac); i++ {
		sum += int(mac[i])
	}
	return float64(sum%101) - 50
}

// Patch is what PATCH /sim/v1/devices/{mac} takes; nil fields stay.
type Patch struct {
	Label      *string    `json:"label"`
	Current    *[3]bool   `json:"current"`
	Conductors *[3]string `json:"conductors"`
	Battery    *uint8     `json:"battery"`
	Scale      *float64   `json:"scale"`
}

// Update changes a device's simulated world.
func (m *Manager) Update(mac string, p Patch) (simdevice.Snapshot, error) {
	d, err := m.get(mac)
	if err != nil {
		return simdevice.Snapshot{}, err
	}
	if p.Battery != nil {
		b := min(*p.Battery, 100)
		p.Battery = &b
	}
	d.Update(p.Label, p.Current, p.Conductors, p.Battery, p.Scale)
	m.save()
	return d.Snapshot(), nil
}

// SetPower turns a device on or off.
func (m *Manager) SetPower(mac string, on bool) (simdevice.Snapshot, error) {
	d, err := m.get(mac)
	if err != nil {
		return simdevice.Snapshot{}, err
	}
	d.SetPower(on)
	m.save()
	return d.Snapshot(), nil
}

// Drop closes a device's connection; it reconnects.
func (m *Manager) Drop(mac string) (simdevice.Snapshot, error) {
	d, err := m.get(mac)
	if err != nil {
		return simdevice.Snapshot{}, err
	}
	d.Drop()
	return d.Snapshot(), nil
}

// PushFault queues a fault.
func (m *Manager) PushFault(mac, kind string) (simdevice.Snapshot, error) {
	f, err := simdevice.ParseFault(kind)
	if err != nil {
		return simdevice.Snapshot{}, err
	}
	d, err := m.get(mac)
	if err != nil {
		return simdevice.Snapshot{}, err
	}
	d.PushFault(f)
	return d.Snapshot(), nil
}

// ClearFaults drops a device's queued faults.
func (m *Manager) ClearFaults(mac string) (simdevice.Snapshot, error) {
	d, err := m.get(mac)
	if err != nil {
		return simdevice.Snapshot{}, err
	}
	d.ClearFaults()
	return d.Snapshot(), nil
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
