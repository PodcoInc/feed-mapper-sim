package simdevice

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/rand/v2"
	"net/http"
	"sync"
	"time"

	"github.com/gorilla/websocket"

	"feed-mapper-sim/internal/sources"
)

// Config is how a simulated device runs: what it keeps in flash (token) and the
// physical world around it (which conductor each CT is on, whether it carries
// current, the battery). It is what the sim-server saves.
type Config struct {
	MAC   string `json:"mac"`
	Token string `json:"token,omitempty"`
	Label string `json:"label,omitempty"`
	// Power off: disconnected and not reconnecting; token, unsent captures and
	// settings are kept.
	Power bool `json:"power"`
	// Clamps: what each CT (channels 1–3) is actually clamped on; nil: nothing.
	Clamps [3]*Clamp `json:"clamps"`
	// Assigned: what the app's assignment says each channel is on (the
	// clamps, unless an installation mistake was made).
	Assigned [3]*Clamp `json:"assigned"`
	// The device's own measurement error, applied as it samples.
	Errors  Errors `json:"errors"`
	Battery uint8  `json:"battery"`

	// Wiring: which slot of a terminal each port reads, set by the tester
	// (simulator only) and applied by the next assignment of that terminal;
	// nil: in the order the app lists the channels.
	Wiring *Wiring `json:"wiring,omitempty"`
}

// Wiring is a tester's choice of which slot (L1–L3) of a terminal each port
// is clamped on. Slots[i] is port i+1's slot; 0: the port is not used.
type Wiring struct {
	Site     string `json:"site"`
	Terminal string `json:"terminal"`
	Slots    [3]int `json:"slots"`
}

// Clamp is where a CT is: slot 1–3 (L1–L3) of a terminal on a site.
type Clamp struct {
	Site     string `json:"site"`
	Terminal string `json:"terminal"`
	Slot     int    `json:"slot"`
}

// UnmarshalJSON also reads v0.3 clamps ({site, cable_end, wire}): a cable
// end became the terminal with its id.
func (c *Clamp) UnmarshalJSON(b []byte) error {
	var v struct {
		Site     string `json:"site"`
		Terminal string `json:"terminal"`
		Slot     int    `json:"slot"`
		CableEnd string `json:"cable_end"`
		Wire     int    `json:"wire"`
	}
	if err := json.Unmarshal(b, &v); err != nil {
		return err
	}
	*c = Clamp{Site: v.Site, Terminal: v.Terminal, Slot: v.Slot}
	if c.Terminal == "" {
		c.Terminal, c.Slot = v.CableEnd, v.Wire
	}
	return nil
}

// Line is what a clamped CT reads: the line's current and the slot's own
// adjustments (none of which make it another line).
type Line struct {
	Source  *sources.Source
	Scale   float64
	Invert  bool
	NoiseA  float64
	DelayUs float64
}

// Mistake tells whether channel i (0–2) is not clamped where the app says.
func (c Config) Mistake(i int) bool {
	a, b := c.Clamps[i], c.Assigned[i]
	if a == nil || b == nil {
		return a != b
	}
	return *a != *b
}

// Errors is a device's measurement error: small, and always there unless the
// device is ideal.
type Errors struct {
	// ClockPPM: the ADC crystal runs fast (+) or slow (−).
	ClockPPM float64 `json:"clock_ppm"`
	// Per channel: gain (%), phase (degrees, applied as a delay) and offset (A).
	GainErrPct  [3]float64 `json:"gain_err_pct"`
	PhaseErrDeg [3]float64 `json:"phase_err_deg"`
	OffsetA     [3]float64 `json:"offset_a"`
	// NoiseA: random noise on each sample (new on every capture).
	NoiseA float64 `json:"noise_a"`
}

// Env is what a device needs from its host.
type Env struct {
	// WSURL is ws(s)://host/device/v1/ws.
	WSURL string
	// Trace gets every message in and out, and connection events.
	Trace func(TraceEvent)
	// Line looks up what a clamp reads (nil: no current: no such slot, nothing
	// on it, or the line is off).
	Line func(Clamp) *Line
	// CTMaxCurrent looks up a CT model's max_current (GET /ct-types).
	CTMaxCurrent func(model string) (float64, bool)
	// OnConfig is called when the config changes on its own (a token
	// received or forgotten), so the host can save it.
	OnConfig func(Config)
	// OnChange is called whenever the snapshot may have changed.
	OnChange func()
	// OnCapture is called when a capture starts, with the config the device
	// records under (what the line looks like at that moment) and how long
	// it records.
	OnCapture func(runID string, cfg Config, durationMs uint32)
	// PingEvery is the WebSocket ping interval (protocol: 30 s).
	PingEvery time.Duration
	// StatusOnChange sends a status as soon as current or battery changes (the
	// simulator's shortcut; the protocol only needs the timer).
	StatusOnChange bool
}

// TraceEvent is one message or connection event of a device.
type TraceEvent struct {
	Device string          `json:"device"`
	Dir    string          `json:"dir"` // in | out | conn
	Kind   string          `json:"kind"`
	Msg    json.RawMessage `json:"msg,omitempty"`
	Bytes  int             `json:"bytes,omitempty"`
	SeqNo  *uint32         `json:"seq_no,omitempty"`
	Note   string          `json:"note,omitempty"`
}

// Stats counts what the device received and did.
type Stats struct {
	CtConfigs    uint32 `json:"ct_configs"`
	Prepares     uint32 `json:"prepares"`
	Captures     uint32 `json:"captures"`
	Aborts       uint32 `json:"aborts"`
	UploadsSent  uint32 `json:"uploads_sent"`
	UploadOK     uint32 `json:"upload_ok"`
	UploadRetry  uint32 `json:"upload_retry"`
	Identifies   uint32 `json:"identifies"`
	Watches      uint32 `json:"watches"`
	Reconnects   uint32 `json:"reconnects"`
	ServerErrors uint32 `json:"server_errors"`
}

// Snapshot is the device as shown.
type Snapshot struct {
	Config
	HasToken bool `json:"has_token"`
	// off | joining | awaiting_approval | rejected | connecting | online |
	// offline (dropped, staying off the network: Offline says how long)
	State string `json:"state"`
	// idle | prepared | capturing | uploading
	Phase          string        `json:"phase"`
	Watched        bool          `json:"watched"`
	WatchCycles    uint8         `json:"watch_cycles,omitempty"`
	CtConfigOK     *bool         `json:"ct_config_ok,omitempty"`
	Faults         []QueuedFault `json:"faults"`
	PendingUploads int           `json:"pending_uploads"`
	Stats          Stats         `json:"stats"`
	LastError      string        `json:"last_error,omitempty"`
	// Offline: dropped and staying off the network (Drop with a time); nil
	// otherwise.
	Offline *Offline `json:"offline,omitempty"`
}

// Offline is how long a dropped device stays off the network: until Until,
// or (Until nil) until Reconnect.
type Offline struct {
	Until *time.Time `json:"until,omitempty"`
}

type recording struct {
	runID      string
	startTs    int64
	sampleRate uint32
	channels   []uint8
	payload    []byte
	badCRC     bool
	loseOK     bool
	// First try only: drop the connection halfway, or leave a chunk out.
	dropMid   bool
	skipChunk bool
}

type prepared struct {
	runID         string
	durationMs    uint32
	uploadDelayMs uint32
	channels      []uint8
}

// Device is one simulated device. Its methods are safe from any goroutine.
type Device struct {
	env Env

	mu       sync.Mutex
	cfg      Config
	faults   []queued
	state    string
	phase    string
	watchOn  bool
	watchCyc uint8
	ctOK     *bool
	pending  []*recording
	aborted  map[string]bool
	prep     *prepared
	// The run being recorded now, if any.
	capturingRun string
	stats        Stats
	lastError    string
	stopped      bool
	// After Drop with a time: off the network until holdUntil, or until
	// Reconnect when holdManual.
	holdUntil   time.Time
	holdManual  bool
	reconnectCh chan struct{}
	wake        chan struct{}
	dropCh      chan struct{}
	poke        chan struct{}
	stopCh      chan struct{}
	done        chan struct{}
	maxCurrent  map[string]float64
}

// New makes a device; Start runs it.
func New(cfg Config, env Env) *Device {
	if env.PingEvery == 0 {
		env.PingEvery = 30 * time.Second
	}
	if env.Trace == nil {
		env.Trace = func(TraceEvent) {}
	}
	if env.OnConfig == nil {
		env.OnConfig = func(Config) {}
	}
	if env.OnChange == nil {
		env.OnChange = func() {}
	}
	return &Device{
		env:         env,
		cfg:         cfg,
		state:       "connecting",
		phase:       "idle",
		aborted:     map[string]bool{},
		wake:        make(chan struct{}, 1),
		dropCh:      make(chan struct{}, 1),
		reconnectCh: make(chan struct{}, 1),
		poke:        make(chan struct{}, 1),
		stopCh:      make(chan struct{}),
		done:        make(chan struct{}),
		maxCurrent:  map[string]float64{},
	}
}

// Start runs the device until Stop.
func (d *Device) Start() { go d.run() }

// Stop ends the device for good (its connection closes).
func (d *Device) Stop() {
	d.mu.Lock()
	if d.stopped {
		d.mu.Unlock()
		return
	}
	d.stopped = true
	d.mu.Unlock()
	close(d.stopCh)
	<-d.done
}

// MAC is the device id.
func (d *Device) MAC() string {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.cfg.MAC
}

// Config is the current config.
func (d *Device) Config() Config {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.cfg
}

// Snapshot is the device now.
func (d *Device) Snapshot() Snapshot {
	d.mu.Lock()
	defer d.mu.Unlock()
	s := Snapshot{
		Config:         d.cfg,
		HasToken:       d.cfg.Token != "",
		State:          d.state,
		Phase:          d.phase,
		Watched:        d.watchOn,
		CtConfigOK:     d.ctOK,
		Faults:         make([]QueuedFault, 0, len(d.faults)),
		PendingUploads: len(d.pending),
		Stats:          d.stats,
		LastError:      d.lastError,
	}
	s.Config.Token = ""
	if d.watchOn {
		s.WatchCycles = d.watchCyc
	}
	if !d.cfg.Power {
		s.State = "off"
	} else if d.holdManual || time.Now().Before(d.holdUntil) {
		s.State = "offline"
		s.Offline = &Offline{}
		if !d.holdManual {
			u := d.holdUntil
			s.Offline.Until = &u
		}
	}
	for _, q := range d.faults {
		s.Faults = append(s.Faults, QueuedFault{Kind: string(q.f), DelayS: q.delay.Seconds()})
	}
	return s
}

// SetPower turns the device on or off.
func (d *Device) SetPower(on bool) {
	d.mu.Lock()
	d.cfg.Power = on
	if !on {
		d.holdUntil, d.holdManual = time.Time{}, false
	}
	d.mu.Unlock()
	signal(d.wake)
	if !on {
		signal(d.dropCh)
	}
	d.env.OnChange()
}

// Drop closes the connection; the device reconnects.
//
// With a time (for > 0), or untilReconnect, it stays off the network that
// long first, as when its Wi-Fi is lost: a capture it is making goes on and
// is uploaded once it is back.
func (d *Device) Drop(for_ time.Duration, untilReconnect bool) {
	d.mu.Lock()
	d.holdManual = untilReconnect
	d.holdUntil = time.Time{}
	if for_ > 0 {
		d.holdUntil = time.Now().Add(for_)
	}
	d.mu.Unlock()
	// A Reconnect from before must not end this time off at once.
	select {
	case <-d.reconnectCh:
	default:
	}
	signal(d.dropCh)
	d.env.OnChange()
}

// Reconnect ends the time off the network that Drop began.
func (d *Device) Reconnect() {
	d.mu.Lock()
	d.holdUntil, d.holdManual = time.Time{}, false
	d.mu.Unlock()
	signal(d.reconnectCh)
	d.env.OnChange()
}

// held: how long it stays off the network (wait < 0: until Reconnect); ok
// false when it need not.
func (d *Device) held() (wait time.Duration, ok bool) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.holdManual {
		return -1, true
	}
	w := time.Until(d.holdUntil)
	return w, w > 0
}

// Update changes the device: the measurement error, the battery, the label.
// A nil field is left as is.
func (d *Device) Update(label *string, errs *Errors, battery *uint8) {
	d.mu.Lock()
	if label != nil {
		d.cfg.Label = *label
	}
	if errs != nil {
		d.cfg.Errors = *errs
	}
	if battery != nil {
		d.cfg.Battery = *battery
	}
	d.mu.Unlock()
	if errs != nil || battery != nil {
		d.SourcesChanged()
	}
	d.env.OnChange()
}

// SetClamps sets what each CT is clamped on and what the app says it is on.
func (d *Device) SetClamps(clamps, assigned [3]*Clamp) {
	d.mu.Lock()
	d.cfg.Clamps, d.cfg.Assigned = clamps, assigned
	d.mu.Unlock()
	d.SourcesChanged()
	d.env.OnChange()
}

// SetWiring keeps the tester's wiring (nil: none); it moves no CT.
func (d *Device) SetWiring(w *Wiring) {
	d.mu.Lock()
	d.cfg.Wiring = w
	d.mu.Unlock()
	d.env.OnChange()
}

// SourcesChanged: what the channels read changed (a source's parameters, say):
// a status goes now, if the host wants it.
func (d *Device) SourcesChanged() {
	if d.env.StatusOnChange {
		signal(d.poke)
	}
}

// PushFault queues a fault for the next message it applies to; delay: a
// late fault's (DefaultDelay if 0), ignored by the others.
func (d *Device) PushFault(f Fault, delay time.Duration) {
	if !Delayed(f) {
		delay = 0
	} else if delay <= 0 {
		delay = DefaultDelay
	}
	d.mu.Lock()
	d.faults = append(d.faults, queued{f, delay})
	d.mu.Unlock()
	d.env.OnChange()
}

// RemoveFault drops queued fault i (0 is the first queued); false if there is
// none.
func (d *Device) RemoveFault(i int) bool {
	d.mu.Lock()
	ok := i >= 0 && i < len(d.faults)
	if ok {
		d.faults = append(d.faults[:i], d.faults[i+1:]...)
	}
	d.mu.Unlock()
	if ok {
		d.env.OnChange()
	}
	return ok
}

// ClearFaults drops the queued faults.
func (d *Device) ClearFaults() {
	d.mu.Lock()
	d.faults = nil
	d.mu.Unlock()
	d.env.OnChange()
}

// takeFault takes the first queued fault of stage s, with its delay.
func (d *Device) takeFault(s stage) (Fault, time.Duration) {
	d.mu.Lock()
	defer d.mu.Unlock()
	for i, q := range d.faults {
		if faultStages[q.f] == s {
			d.faults = append(d.faults[:i], d.faults[i+1:]...)
			return q.f, q.delay
		}
	}
	return "", 0
}

// later runs fn on the session after delay (at once when 0), as a late
// answer: the session goes on meanwhile.
func (s *session) later(delay time.Duration, fn func() error) error {
	if delay <= 0 {
		return fn()
	}
	go func() {
		t := time.NewTimer(delay)
		defer t.Stop()
		select {
		case <-t.C:
			s.post(fn)
		case <-s.quit:
		}
	}()
	return nil
}

func (d *Device) set(fn func()) {
	d.mu.Lock()
	fn()
	d.mu.Unlock()
	d.env.OnChange()
}

func signal(c chan struct{}) {
	select {
	case c <- struct{}{}:
	default:
	}
}

func (d *Device) trace(e TraceEvent) {
	e.Device = d.MAC()
	d.env.Trace(e)
}

// --- the run loop -----------------------------------------------------------

type end int

const (
	endReconnect end = iota
	endProvisioned
	endRejected
	endRefused
	endPowerOff
	endStop
)

const (
	backoffMin       = time.Second
	backoffMax       = 30 * time.Second
	uploadBackoffMax = 60 * time.Second
	rejectWait       = 10 * time.Minute
	refusedWait      = 30 * time.Second
	writeWait        = 10 * time.Second
	uploadReplyWait  = 10 * time.Second
)

func offlineNote(wait time.Duration) string {
	if wait < 0 {
		return "off the network until reconnected"
	}
	return fmt.Sprintf("off the network for %.1f s", wait.Seconds())
}

func jitter(d time.Duration) time.Duration {
	return d + time.Duration(rand.Int64N(int64(d)/4+1))
}

func (d *Device) run() {
	defer close(d.done)
	backoff := backoffMin
	for {
		d.mu.Lock()
		power, token, stopped := d.cfg.Power, d.cfg.Token, d.stopped
		d.mu.Unlock()
		if stopped {
			return
		}
		if !power {
			d.set(func() { d.state = "off"; d.watchOn = false })
			select {
			case <-d.wake:
				continue
			case <-d.stopCh:
				return
			}
		}
		if wait, held := d.held(); held {
			d.set(func() { d.state = "offline"; d.watchOn = false })
			d.trace(TraceEvent{Dir: "conn", Kind: "offline", Note: offlineNote(wait)})
			var timer <-chan time.Time
			var t *time.Timer
			if wait > 0 {
				t = time.NewTimer(wait)
				timer = t.C
			}
			woke, stop := false, false
			select {
			case <-timer:
			case <-d.reconnectCh:
			case <-d.wake:
				woke = true
			case <-d.stopCh:
				stop = true
			}
			if t != nil {
				t.Stop()
			}
			if stop {
				return
			}
			if woke {
				continue
			}
			d.mu.Lock()
			d.holdUntil, d.holdManual = time.Time{}, false
			d.mu.Unlock()
			backoff = backoffMin
			continue
		}
		var e end
		var connected bool
		if token == "" {
			e = d.join()
		} else {
			e, connected = d.connect()
		}
		if connected {
			backoff = backoffMin
		}
		switch e {
		case endStop:
			return
		case endPowerOff:
			continue
		case endProvisioned:
			backoff = backoffMin
			continue
		case endRejected:
			d.set(func() { d.state = "rejected" })
			if !d.sleep(rejectWait) {
				return
			}
			continue
		case endRefused:
			if !d.sleep(refusedWait) {
				return
			}
			continue
		}
		d.set(func() { d.stats.Reconnects++ })
		// Dropped for a set time: that time is the whole wait, to the
		// tenth of a second, not the backoff first.
		if _, held := d.held(); held {
			continue
		}
		if !d.sleep(jitter(backoff)) {
			return
		}
		backoff = min(backoff*2, backoffMax)
	}
}

// sleep waits for wait, a power change or Stop; false on Stop.
func (d *Device) sleep(wait time.Duration) bool {
	t := time.NewTimer(wait)
	defer t.Stop()
	select {
	case <-t.C:
	case <-d.wake:
	case <-d.stopCh:
		return false
	}
	return true
}

// reader feeds a connection's messages to the loop until it fails.
type inFrame struct {
	typ  int
	data []byte
	err  error
}

func startReader(c *websocket.Conn) (<-chan inFrame, chan struct{}) {
	out := make(chan inFrame, 16)
	quit := make(chan struct{})
	go func() {
		for {
			t, b, err := c.ReadMessage()
			select {
			case out <- inFrame{t, b, err}:
			case <-quit:
				return
			}
			if err != nil {
				return
			}
		}
	}()
	return out, quit
}

func closeCode(err error) int {
	var ce *websocket.CloseError
	if errors.As(err, &ce) {
		return ce.Code
	}
	return 0
}

// conn is one connection: it numbers messages and traces them.
type conn struct {
	d      *Device
	ws     *websocket.Conn
	nextID uint32
}

func (c *conn) send(typ string, re *uint32, payload any) (uint32, error) {
	c.nextID++
	b, err := encode(typ, c.nextID, re, payload)
	if err != nil {
		return 0, err
	}
	_ = c.ws.SetWriteDeadline(time.Now().Add(writeWait))
	if err := c.ws.WriteMessage(websocket.TextMessage, b); err != nil {
		return 0, err
	}
	c.d.trace(TraceEvent{Dir: "out", Kind: typ, Msg: b})
	return c.nextID, nil
}

func (c *conn) sendBinary(b []byte, seq uint32) error {
	_ = c.ws.SetWriteDeadline(time.Now().Add(writeWait))
	if err := c.ws.WriteMessage(websocket.BinaryMessage, b); err != nil {
		return err
	}
	c.d.trace(TraceEvent{Dir: "out", Kind: "upload_chunk", Bytes: len(b), SeqNo: &seq})
	return nil
}

func (c *conn) traceIn(m *serverMsg, raw []byte) {
	if m.Type == "provisioned" {
		// The token is never written to the trace.
		var fields map[string]any
		if json.Unmarshal(raw, &fields) == nil {
			fields["token"] = "***"
			raw, _ = json.Marshal(fields)
		}
	}
	c.d.trace(TraceEvent{Dir: "in", Kind: m.Type, Msg: raw})
}

func ptr[T any](v T) *T { return &v }

// RefusedText: the server would not let one more device wait for approval from this address.
const RefusedText = "Refused: too many devices waiting for approval from this address"

// join asks to join with the MAC and waits for an admin's decision.
func (d *Device) join() end {
	d.set(func() { d.state = "joining" })
	mac := d.MAC()
	ws, resp, err := websocket.DefaultDialer.Dial(d.env.WSURL, nil)
	if err != nil {
		if resp != nil && resp.StatusCode == http.StatusTooManyRequests {
			// The server keeps a few devices waiting per address: tried again a little later.
			d.set(func() { d.state = "refused"; d.lastError = RefusedText })
			return endRefused
		}
		d.set(func() { d.lastError = "connect: " + err.Error() })
		return endReconnect
	}
	d.set(func() {
		if d.lastError == RefusedText {
			d.lastError = ""
		}
	})
	defer ws.Close()
	d.trace(TraceEvent{Dir: "conn", Kind: "connected", Note: "without a token"})
	c := &conn{d: d, ws: ws}
	if _, err := c.send("register", nil, registerMsg{ProtoVersion, mac, FWVersion, HWRev}); err != nil {
		return endReconnect
	}
	frames, quit := startReader(ws)
	defer close(quit)
	for {
		select {
		case f := <-frames:
			if f.err != nil {
				code := closeCode(f.err)
				d.trace(TraceEvent{Dir: "conn", Kind: "closed", Note: f.err.Error()})
				if code == CloseNotApproved {
					return endRejected
				}
				return endReconnect
			}
			if f.typ != websocket.TextMessage {
				continue
			}
			m, err := parseServerMsg(f.data)
			if err != nil {
				continue
			}
			c.traceIn(m, f.data)
			switch m.Type {
			case "awaiting_approval":
				d.set(func() { d.state = "awaiting_approval" })
			case "identify":
				d.set(func() { d.stats.Identifies++ })
			case "provisioned":
				if m.Token == "" {
					continue
				}
				d.mu.Lock()
				d.cfg.Token = m.Token
				cfg := d.cfg
				d.mu.Unlock()
				d.env.OnConfig(cfg)
				return endProvisioned
			case "error":
				d.set(func() { d.stats.ServerErrors++; d.lastError = m.Code + ": " + m.Message })
			}
		case <-d.dropCh:
			return d.afterDrop()
		case <-d.stopCh:
			return endStop
		}
	}
}

// afterDrop tells a drop from a power off.
func (d *Device) afterDrop() end {
	d.mu.Lock()
	power := d.cfg.Power
	d.mu.Unlock()
	if !power {
		return endPowerOff
	}
	return endReconnect
}

// forgetToken: the server no longer takes the token; ask to join again.
func (d *Device) forgetToken() {
	d.mu.Lock()
	d.cfg.Token = ""
	cfg := d.cfg
	d.mu.Unlock()
	d.env.OnConfig(cfg)
}

// session is the state of one connection with a token.
type session struct {
	*conn
	out          chan func() error // from capture goroutines, run on the loop
	quit         chan struct{}
	cts          *ctConfig
	statusSecs   uint32
	statusTicker *time.Ticker
	watch        *watching
	inFlight     *transfer
	nextTransfer uint32
	uploadWait   time.Duration
	uploadTimer  *time.Timer
}

type watching struct {
	cycles uint8
	next   int64 // where the next window starts (µs)
}

type transfer struct {
	id        uint32
	runID     string
	beginID   uint32
	rec       *recording
	replyTill time.Time
}

// post runs fn on the session's loop, unless the session is over.
func (s *session) post(fn func() error) {
	select {
	case s.out <- fn:
	case <-s.quit:
	}
}

// connect runs one connection with the token. connected: connect_ack came.
func (d *Device) connect() (end, bool) {
	d.set(func() { d.state = "connecting" })
	d.mu.Lock()
	mac, token := d.cfg.MAC, d.cfg.Token
	pend := make([]pendingUpload, 0, len(d.pending))
	for _, p := range d.pending {
		pend = append(pend, pendingUpload{p.runID})
	}
	d.mu.Unlock()

	h := http.Header{}
	h.Set("Authorization", "Bearer "+token)
	ws, resp, err := websocket.DefaultDialer.Dial(d.env.WSURL, h)
	if err != nil {
		if resp != nil && resp.StatusCode == http.StatusUnauthorized {
			d.trace(TraceEvent{Dir: "conn", Kind: "refused", Note: "HTTP 401: token not accepted; asking to join again"})
			d.forgetToken()
			return endReconnect, false
		}
		d.set(func() { d.lastError = "connect: " + err.Error() })
		return endReconnect, false
	}
	defer ws.Close()
	d.trace(TraceEvent{Dir: "conn", Kind: "connected", Note: "with a token"})

	s := &session{
		conn:       &conn{d: d, ws: ws},
		out:        make(chan func() error, 16),
		quit:       make(chan struct{}),
		statusSecs: 60,
		uploadWait: backoffMin,
	}
	defer close(s.quit)
	defer func() {
		if s.statusTicker != nil {
			s.statusTicker.Stop()
		}
		if s.uploadTimer != nil {
			s.uploadTimer.Stop()
		}
		d.set(func() {
			d.watchOn = false
			if d.phase == "uploading" {
				d.phase = "idle"
			}
		})
	}()

	if _, err := s.send("connect", nil, connectMsg{ProtoVersion, mac, FWVersion, HWRev, pend}); err != nil {
		return endReconnect, false
	}
	frames, quit := startReader(ws)
	defer close(quit)

	ping := time.NewTicker(d.env.PingEvery)
	defer ping.Stop()
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	connected := false

	statusC := func() <-chan time.Time {
		if s.statusTicker == nil {
			return nil
		}
		return s.statusTicker.C
	}
	uploadC := func() <-chan time.Time {
		if s.uploadTimer == nil {
			return nil
		}
		return s.uploadTimer.C
	}

	for {
		select {
		case f := <-frames:
			if f.err != nil {
				code := closeCode(f.err)
				d.trace(TraceEvent{Dir: "conn", Kind: "closed", Note: f.err.Error()})
				if code == CloseAuthRevoked {
					d.forgetToken()
				}
				d.set(func() { d.lastError = "closed: " + f.err.Error() })
				return endReconnect, connected
			}
			if f.typ != websocket.TextMessage {
				continue
			}
			m, err := parseServerMsg(f.data)
			if err != nil {
				d.set(func() { d.lastError = "bad message: " + err.Error() })
				continue
			}
			s.traceIn(m, f.data)
			if m.Type == "connect_ack" {
				connected = true
			}
			if err := d.handle(s, m); err != nil {
				return endReconnect, connected
			}
		case fn := <-s.out:
			if err := fn(); err != nil {
				return endReconnect, connected
			}
		case <-ping.C:
			_ = ws.SetWriteDeadline(time.Now().Add(writeWait))
			if err := ws.WriteMessage(websocket.PingMessage, nil); err != nil {
				return endReconnect, connected
			}
		case <-statusC():
			if err := d.sendStatus(s); err != nil {
				return endReconnect, connected
			}
		case <-d.poke:
			if s.cts != nil {
				if err := d.sendStatus(s); err != nil {
					return endReconnect, connected
				}
			}
		case <-tick.C:
			if err := d.sendLive(s); err != nil {
				return endReconnect, connected
			}
			// A capture queued while no session took it (late_upload, say):
			// upload it now; nextUpload does nothing while one is in flight.
			if connected {
				if err := d.nextUpload(s); err != nil {
					return endReconnect, connected
				}
			}
			if s.inFlight != nil && s.inFlight.beginID != 0 && !s.inFlight.replyTill.IsZero() && time.Now().After(s.inFlight.replyTill) {
				// No answer to upload_begin within 10 s: as upload_retry.
				d.trace(TraceEvent{Dir: "conn", Kind: "upload_timeout", Note: "no answer to upload_begin in 10 s"})
				s.inFlight = nil
				d.scheduleUpload(s)
			}
		case <-uploadC():
			s.uploadTimer = nil
			if err := d.nextUpload(s); err != nil {
				return endReconnect, connected
			}
		case <-d.dropCh:
			_ = ws.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, ""), time.Now().Add(time.Second))
			d.trace(TraceEvent{Dir: "conn", Kind: "dropped"})
			e := d.afterDrop()
			return e, connected
		case <-d.stopCh:
			_ = ws.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, ""), time.Now().Add(time.Second))
			return endStop, connected
		}
	}
}

// handle is one server message on a connection with a token.
func (d *Device) handle(s *session, m *serverMsg) error {
	re := ptr(m.ID)
	switch m.Type {
	case "connect_ack":
		if m.Settings != nil && m.Settings.StatusIntervalS != nil {
			s.statusSecs = clampInterval(*m.Settings.StatusIntervalS, s.statusSecs)
		}
		d.set(func() { d.state = "online"; d.lastError = "" })
		return d.nextUpload(s)

	case "settings":
		if m.StatusIntervalS != nil {
			s.statusSecs = clampInterval(*m.StatusIntervalS, s.statusSecs)
			if s.statusTicker != nil {
				s.statusTicker.Reset(time.Duration(s.statusSecs) * time.Second)
			}
		}

	case "ct_config":
		d.set(func() { d.stats.CtConfigs++ })
		fault, delay := d.takeFault(stageCtConfig)
		if fault != FaultLateCtAck {
			delay = 0
		}
		switch fault {
		case FaultNoCtAck:
			return nil
		case FaultRefuseCt:
			d.set(func() { d.ctOK = ptr(false) })
			if _, err := s.send("ct_config_ack", re, ctConfigAck{OK: false, Code: "unsupported_range", Message: "range not supported by this ADC (simulated)"}); err != nil {
				return err
			}
			// It still reads, with what it had, and reports.
			return d.startStatus(s)
		}
		cfg, err := m.ctConfig()
		if err != nil {
			_, err = s.send("ct_config_ack", re, ctConfigAck{OK: false, Code: "unsupported_ct", Message: err.Error()})
			return err
		}
		for _, ct := range cfg.CTs {
			d.lookupMaxCurrent(ct.Model)
		}
		s.cts = cfg
		if delay > 0 {
			d.trace(TraceEvent{Dir: "conn", Kind: "fault", Note: fmt.Sprintf("late_ct_ack: ct_config_ack in %.1f s", delay.Seconds())})
		}
		return s.later(delay, func() error {
			d.set(func() { d.ctOK = ptr(true) })
			if _, err := s.send("ct_config_ack", re, ctConfigAck{OK: true}); err != nil {
				return err
			}
			return d.startStatus(s)
		})

	case "identify":
		d.set(func() { d.stats.Identifies++ })

	case "watch":
		d.set(func() { d.stats.Watches++ })
		if m.On != nil && *m.On {
			cycles := uint8(5)
			if m.AverageCycles != nil {
				cycles = min(max(*m.AverageCycles, 1), 60)
			}
			next := NowUs()
			if s.watch != nil {
				next = s.watch.next
			}
			s.watch = &watching{cycles: cycles, next: next}
			d.set(func() { d.watchOn = true; d.watchCyc = cycles })
		} else {
			s.watch = nil
			d.set(func() { d.watchOn = false })
		}

	case "capture_prepare":
		return d.onPrepare(s, m, re)
	case "capture_start":
		return d.onStart(s, m, re)
	case "capture_abort":
		d.set(func() {
			d.stats.Aborts++
			d.aborted[m.RunID] = true
			keep := d.pending[:0]
			for _, p := range d.pending {
				if p.runID != m.RunID {
					keep = append(keep, p)
				}
			}
			d.pending = keep
			if d.prep != nil && d.prep.runID == m.RunID {
				d.prep = nil
				if d.phase == "prepared" {
					d.phase = "idle"
				}
			}
			// Stop at once: the recording is discarded and the device is idle.
			if d.capturingRun == m.RunID {
				d.capturingRun = ""
				d.phase = "idle"
			}
		})

	case "upload_ready":
		t := s.inFlight
		if t == nil || t.id != m.TransferID || t.runID != m.RunID {
			return nil // not the upload in progress: ignore it, the timeout retries
		}
		t.replyTill = time.Time{}
		return d.sendData(s, t)

	case "upload_ok":
		t := s.inFlight
		if t == nil || t.id != m.TransferID || t.runID != m.RunID {
			return nil
		}
		d.mu.Lock()
		lose := t.rec.loseOK
		t.rec.loseOK = false
		d.mu.Unlock()
		if lose {
			d.trace(TraceEvent{Dir: "conn", Kind: "fault", Note: "lost_upload_ok: upload_ok dropped; reconnecting"})
			return errors.New("upload_ok lost (fault)")
		}
		d.set(func() {
			d.stats.UploadOK++
			d.removePending(t.runID)
			d.phase = "idle"
		})
		s.inFlight = nil
		s.uploadWait = backoffMin
		return d.nextUpload(s)

	case "upload_retry":
		t := s.inFlight
		if t == nil || t.id != m.TransferID {
			return nil
		}
		d.set(func() { d.stats.UploadRetry++; d.phase = "idle" })
		s.inFlight = nil
		d.scheduleUpload(s)

	case "error":
		d.set(func() { d.stats.ServerErrors++; d.lastError = m.Code + ": " + m.Message })
		// A bad upload_begin is a firmware bug: drop the capture, do not resend.
		if t := s.inFlight; t != nil && m.Re != nil && *m.Re == t.beginID &&
			(m.Code == "bad_upload" || m.Code == "channel_not_requested") {
			d.set(func() { d.removePending(t.runID); d.phase = "idle" })
			s.inFlight = nil
			return d.nextUpload(s)
		}
	}
	return nil
}

func clampInterval(v, old uint32) uint32 {
	if v < 10 || v > 3600 {
		return old
	}
	return v
}

func (d *Device) lookupMaxCurrent(model string) float64 {
	d.mu.Lock()
	v, ok := d.maxCurrent[model]
	d.mu.Unlock()
	if ok {
		return v
	}
	v = 0
	if d.env.CTMaxCurrent != nil {
		if mc, found := d.env.CTMaxCurrent(model); found {
			v = mc
		}
	}
	if v <= 0 {
		v = fallbackMaxCurrent(model)
	}
	d.mu.Lock()
	d.maxCurrent[model] = v
	d.mu.Unlock()
	return v
}

// aPerCount of channel ch under the session's ct_config.
func (d *Device) aPerCountOf(s *session, ch uint8) float64 {
	if s.cts == nil {
		return aPerCount(nil, 0)
	}
	ct, ok := s.cts.CTs[ch]
	if !ok {
		return aPerCount(nil, 0)
	}
	return aPerCount(&ct, d.lookupMaxCurrent(ct.Model))
}

func (s *session) mains() uint32 {
	if s.cts == nil || s.cts.MainsHz == 0 {
		return 60 // the server's default
	}
	return s.cts.MainsHz
}

func (s *session) sampleRate() uint32 {
	if s.cts == nil || s.cts.SampleRateHz == 0 {
		return 4000
	}
	return s.cts.SampleRateHz
}

// readingOf is how channel ch (1–3) reads now; nil when it reads no current.
func (d *Device) readingOf(ch uint8) *reading {
	d.mu.Lock()
	i := int(ch) - 1
	if i < 0 || i > 2 {
		d.mu.Unlock()
		return nil
	}
	c, e := d.cfg.Clamps[i], d.cfg.Errors
	d.mu.Unlock()
	var ln *Line
	if c != nil && d.env.Line != nil {
		ln = d.env.Line(*c)
	}
	return newReading(ln, e, i)
}

func (d *Device) capturing() bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.phase == "capturing"
}

func (d *Device) startStatus(s *session) error {
	if s.statusTicker == nil {
		s.statusTicker = time.NewTicker(time.Duration(s.statusSecs) * time.Second)
	}
	// The first status goes right after ct_config_ack.
	return d.sendStatus(s)
}

func (d *Device) sendStatus(s *session) error {
	if d.capturing() {
		return nil // not sent while capturing
	}
	now := NowUs()
	chans := make([]statusChannel, 3)
	for i := range chans {
		ch := uint8(i + 1)
		amps := d.readingOf(ch).rms(now-1_000_000, 1_000_000)
		chans[i] = statusChannel{ch, uint32(math.Round(amps / d.aPerCountOf(s, ch)))}
	}
	d.mu.Lock()
	battery := d.cfg.Battery
	d.mu.Unlock()
	_, err := s.send("status", nil, statusMsg{
		BatteryPct: battery, RSSIdBm: -60,
		WifiSSID: "sim-wifi", WifiChannel: 6, IP: "192.168.1.50",
		Channels: chans,
	})
	return err
}

// sendLive sends every window finished since the last live, while watched.
func (d *Device) sendLive(s *session) error {
	w := s.watch
	if w == nil {
		return nil
	}
	if d.capturing() {
		w.next = NowUs() // not sent while capturing; resume from now
		return nil
	}
	window := int64(w.cycles) * 1_000_000 / int64(s.mains())
	n := (NowUs() - w.next) / window
	if n <= 0 {
		return nil
	}
	chans := make([]liveChannel, 3)
	for i := range chans {
		ch := uint8(i + 1)
		r := d.readingOf(ch)
		k := d.aPerCountOf(s, ch)
		vals := make([]uint32, n)
		for j := range vals {
			vals[j] = uint32(math.Round(r.rms(w.next+int64(j)*window, window) / k))
		}
		chans[i] = liveChannel{ch, vals}
	}
	msg := liveMsg{StartTs: w.next, AverageCycles: w.cycles, Channels: chans}
	w.next += n * window
	_, err := s.send("live", nil, msg)
	return err
}

// --- capture ----------------------------------------------------------------

func (d *Device) onPrepare(s *session, m *serverMsg, re *uint32) error {
	d.set(func() { d.stats.Prepares++ })
	fault, delay := d.takeFault(stagePrepare)
	if fault != FaultLatePrepareAck {
		delay = 0
	} else {
		d.trace(TraceEvent{Dir: "conn", Kind: "fault", Note: fmt.Sprintf("late_prepare_ack: prepare_ack in %.1f s", delay.Seconds())})
	}
	ack := func(ok bool, code string, retryable *bool) error {
		return s.later(delay, func() error {
			_, err := s.send("prepare_ack", re, prepareAck{RunID: m.RunID, OK: ok, Code: code, Retryable: retryable})
			return err
		})
	}
	switch fault {
	case FaultNoPrepareAck:
		return nil
	case FaultPrepareBusy:
		return ack(false, "busy", ptr(true))
	case FaultPrepareFail:
		return ack(false, "storage_full", ptr(false))
	}
	chans, err := m.prepareChannels()
	if err != nil {
		return ack(false, "adc_error", ptr(false))
	}
	d.mu.Lock()
	same := d.prep != nil && d.prep.runID == m.RunID
	busy := !same && (d.phase == "capturing" || (s.inFlight != nil && d.phase == "uploading"))
	if !busy {
		d.prep = &prepared{runID: m.RunID, durationMs: m.DurationMs, uploadDelayMs: m.UploadDelayMs, channels: chans}
		if d.phase == "idle" {
			d.phase = "prepared"
		}
	}
	d.mu.Unlock()
	d.env.OnChange()
	if busy {
		return ack(false, "busy", ptr(true))
	}
	return ack(true, "", nil)
}

func (d *Device) onStart(s *session, m *serverMsg, re *uint32) error {
	d.set(func() { d.stats.Captures++ })
	fault, delay := d.takeFault(stageStart)
	if fault == FaultNoStart {
		return nil
	}
	if fault == FaultLostConfig {
		d.set(func() { d.prep = nil })
	}
	d.mu.Lock()
	p := d.prep
	if p != nil && p.runID != m.RunID {
		p = nil
	}
	d.mu.Unlock()
	failed := func(reason string) error {
		_, err := s.send("capture_failed", re, captureFailed{RunID: m.RunID, Reason: reason})
		return err
	}
	if p == nil {
		d.set(func() {
			if d.phase == "prepared" {
				d.phase = "idle"
			}
		})
		return failed("no_config")
	}
	if fault == FaultFail {
		return failed("busy")
	}
	// Recorded with the ct_config it holds: rate and each channel's scale.
	scales := make([]float64, len(p.channels))
	for i, ch := range p.channels {
		scales[i] = d.aPerCountOf(s, ch)
	}
	d.set(func() { d.phase = "capturing"; d.prep = nil; d.capturingRun = p.runID })
	if d.env.OnCapture != nil {
		d.env.OnCapture(p.runID, d.Config(), p.durationMs)
	}
	go d.record(s, p, scales, s.sampleRate(), fault, delay, *re)
	return nil
}

// record captures for duration_ms, then queues the upload.
func (d *Device) record(s *session, p *prepared, scales []float64, rate uint32, fault Fault, delay time.Duration, startID uint32) {
	if fault == FaultLate {
		time.Sleep(delay)
	}
	if d.isAborted(p.runID) {
		return // capture_abort already made it idle
	}
	startTs := NowUs()
	reported := startTs
	if fault == FaultWrongClock {
		reported += 10_000_000
	}
	if fault == FaultNoCaptureStarted {
		d.trace(TraceEvent{Dir: "conn", Kind: "fault", Note: "no_capture_started: recording, capture_started lost"})
	} else {
		s.post(func() error {
			_, err := s.send("capture_started", ptr(startID), captureStarted{RunID: p.runID, StartTs: reported})
			return err
		})
	}
	time.Sleep(time.Duration(p.durationMs) * time.Millisecond)
	if d.isAborted(p.runID) {
		return
	}
	n := int(uint64(p.durationMs) * uint64(rate) / 1000)
	d.mu.Lock()
	ppm := d.cfg.Errors.ClockPPM
	d.mu.Unlock()
	counts := make([][]int32, len(p.channels))
	for i, ch := range p.channels {
		counts[i] = d.readingOf(ch).sample(startTs, n, rate, ppm, scales[i])
	}
	payload := encodeSamples(counts)
	d.set(func() {
		if d.capturingRun == p.runID {
			d.capturingRun = ""
			d.phase = "idle"
		}
	})
	time.Sleep(time.Duration(p.uploadDelayMs) * time.Millisecond)
	if d.isAborted(p.runID) {
		return
	}
	up, upDelay := d.takeFault(stageUpload)
	switch up {
	case FaultNoUpload:
		d.trace(TraceEvent{Dir: "conn", Kind: "fault", Note: "no_upload: recorded, not uploading"})
		return
	case FaultLateUpload:
		d.trace(TraceEvent{Dir: "conn", Kind: "fault", Note: fmt.Sprintf("late_upload: uploading in %.1f s", upDelay.Seconds())})
		time.Sleep(upDelay)
		if d.isAborted(p.runID) {
			return
		}
	}
	rec := &recording{
		runID: p.runID, startTs: reported, sampleRate: rate,
		channels: p.channels, payload: payload,
		badCRC: up == FaultBadCRC, loseOK: up == FaultLostUploadOK,
		dropMid: up == FaultDropMidUpload, skipChunk: up == FaultMissingChunk,
	}
	d.set(func() { d.pending = append(d.pending, rec) })
	s.post(func() error { return d.nextUpload(s) })
}

func (d *Device) isAborted(runID string) bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.aborted[runID]
}

func (d *Device) removePending(runID string) {
	keep := d.pending[:0]
	for _, p := range d.pending {
		if p.runID != runID {
			keep = append(keep, p)
		}
	}
	d.pending = keep
}

// --- upload -----------------------------------------------------------------

// scheduleUpload retries after the upload backoff (1 → 2 → 4 … 60 s, jitter).
func (d *Device) scheduleUpload(s *session) {
	wait := jitter(s.uploadWait)
	s.uploadWait = min(s.uploadWait*2, uploadBackoffMax)
	if s.uploadTimer != nil {
		s.uploadTimer.Stop()
	}
	s.uploadTimer = time.NewTimer(wait)
}

// nextUpload starts the oldest pending capture, if none is in flight.
func (d *Device) nextUpload(s *session) error {
	if s.inFlight != nil || s.uploadTimer != nil {
		return nil
	}
	d.mu.Lock()
	var rec *recording
	if len(d.pending) > 0 {
		rec = d.pending[0]
	}
	online := d.state == "online"
	d.mu.Unlock()
	if rec == nil || !online {
		return nil
	}
	s.nextTransfer++
	per := 3 * len(rec.channels)
	n := len(rec.payload) / per
	chunks := (n + ChunkSamples - 1) / ChunkSamples
	id, err := s.send("upload_begin", nil, uploadBegin{
		TransferID: s.nextTransfer, RunID: rec.runID, StartTs: rec.startTs,
		SampleRate: rec.sampleRate, NSamples: uint32(n), Channels: toChanList(rec.channels),
		TotalBytes: uint32(len(rec.payload)), ChunkCount: uint32(chunks),
	})
	if err != nil {
		return err
	}
	s.inFlight = &transfer{id: s.nextTransfer, runID: rec.runID, beginID: id, rec: rec, replyTill: time.Now().Add(uploadReplyWait)}
	d.set(func() { d.stats.UploadsSent++; d.phase = "uploading" })
	return nil
}

// sendData sends the chunks (whole samples) and upload_end, after upload_ready.
func (d *Device) sendData(s *session, t *transfer) error {
	rec := t.rec
	per := 3 * len(rec.channels)
	step := ChunkSamples * per
	chunks := uint32((len(rec.payload) + step - 1) / step)
	d.mu.Lock()
	dropMid, skip := rec.dropMid, rec.skipChunk
	rec.dropMid, rec.skipChunk = false, false
	d.mu.Unlock()
	var seq uint32
	for off := 0; off < len(rec.payload); off += step {
		if dropMid && seq == chunks/2 {
			d.trace(TraceEvent{Dir: "conn", Kind: "fault", Note: fmt.Sprintf("drop_mid_upload: connection lost after %d of %d chunks", seq, chunks)})
			return errors.New("connection lost mid-upload (fault)")
		}
		chunk := rec.payload[off:min(off+step, len(rec.payload))]
		if skip && seq == chunks/2 {
			d.trace(TraceEvent{Dir: "conn", Kind: "fault", Note: fmt.Sprintf("missing_chunk: chunk %d of %d left out", seq, chunks)})
		} else if err := s.sendBinary(encodeChunk(t.id, seq, uint16(len(chunk)/per), chunk), seq); err != nil {
			return err
		}
		seq++
	}
	crc := checksum(rec.payload)
	d.mu.Lock()
	if rec.badCRC {
		crc ^= 1
		rec.badCRC = false // only the first try
	}
	d.mu.Unlock()
	_, err := s.send("upload_end", nil, uploadEnd{
		TransferID: t.id, RunID: rec.runID, ChunkCount: seq,
		TotalBytes: uint32(len(rec.payload)), TotalSamples: uint32(len(rec.payload) / per), CRC32: crc,
	})
	return err
}

// String is for logs.
func (s Snapshot) String() string {
	return fmt.Sprintf("%s %s/%s pending=%d", s.MAC, s.State, s.Phase, s.PendingUploads)
}
