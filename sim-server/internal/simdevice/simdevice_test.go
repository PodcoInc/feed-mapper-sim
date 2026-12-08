package simdevice

import (
	"bytes"
	"encoding/json"
	"math"
	"testing"
	"time"

	"feed-mapper-sim/internal/sources"
)

func TestNormalizeMAC(t *testing.T) {
	for in, want := range map[string]string{
		"02:53:49:aa:bb:cc": "02-53-49-AA-BB-CC",
		"025349AABBCC":      "02-53-49-AA-BB-CC",
		"02-53-49-aa-bb-cc": "02-53-49-AA-BB-CC",
	} {
		if got, ok := NormalizeMAC(in); !ok || got != want {
			t.Errorf("NormalizeMAC(%q) = %q, %v", in, got, ok)
		}
	}
	for _, bad := range []string{"", "00:00:00:00:00:00", "FF-FF-FF-FF-FF-FF", "02:53:49:aa:bb", "zz:53:49:aa:bb:cc"} {
		if _, ok := NormalizeMAC(bad); ok {
			t.Errorf("NormalizeMAC(%q) accepted", bad)
		}
	}
}

// The protocol's examples: 1198372 = 0x124924 → 24 49 12; −5 → FB FF FF.
func TestSampleLayout(t *testing.T) {
	got := encodeSamples([][]int32{{1198372, 1}, {-5, 2}})
	want := []byte{0x24, 0x49, 0x12, 0xFB, 0xFF, 0xFF, 0x01, 0x00, 0x00, 0x02, 0x00, 0x00}
	if !bytes.Equal(got, want) {
		t.Fatalf("encodeSamples = % X, want % X", got, want)
	}
}

func TestChunkHeader(t *testing.T) {
	got := encodeChunk(7, 2, 3, []byte{0xAA})
	want := []byte{0x01, 0x01, 0x03, 0x00, 0x07, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0xAA}
	if !bytes.Equal(got, want) {
		t.Fatalf("encodeChunk = % X, want % X", got, want)
	}
}

// IEEE 802.3 CRC32's check value.
func TestChecksum(t *testing.T) {
	if got := checksum([]byte("123456789")); got != 0xCBF43926 {
		t.Fatalf("checksum = %08X", got)
	}
}

func TestEncodeEnvelope(t *testing.T) {
	b, err := encode("ct_config_ack", 5, ptr(uint32(2)), ctConfigAck{OK: true})
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]any
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatal(err)
	}
	if m["type"] != "ct_config_ack" || m["id"] != 5.0 || m["re"] != 2.0 || m["ok"] != true {
		t.Fatalf("encoded %s", b)
	}
	if _, has := m["code"]; has {
		t.Fatalf("empty code sent: %s", b)
	}
	if ts, _ := m["ts"].(float64); ts < 1.7e15 {
		t.Fatalf("ts not in µs: %s", b)
	}
}

func TestReadingAppliesTheDeviceError(t *testing.T) {
	src := &sources.Source{Name: "F1", RmsA: 20, Load: sources.Load{Kind: "constant"}}
	src.Defaults()
	const tUs = 1_793_608_860_123_456.0
	ideal := newReading(&Line{Source: src}, Errors{}, 0)
	if ideal.value(tUs) != src.Amps(tUs) {
		t.Fatal("an ideal device does not read the source as it is")
	}
	if r := ideal.rms(1_793_608_860_000_000, 1_000_000); math.Abs(r-20) > 0.2 {
		t.Fatalf("rms %v, want 20", r)
	}
	e := Errors{}
	e.GainErrPct[0] = 10
	if g := newReading(&Line{Source: src, Scale: 2, Invert: true}, e, 0).value(tUs); math.Abs(g-(-2.2*src.Amps(tUs))) > 1e-9 {
		t.Fatalf("scale × gain error × invert: %v", g)
	}
	e = Errors{}
	e.PhaseErrDeg[0] = 21.6 // 1 ms at the default 60 Hz (360° = 16.67 ms)
	if d := newReading(&Line{Source: src}, e, 0).value(tUs); math.Abs(d-src.Amps(tUs-1000)) > 1e-9 {
		t.Fatal("the phase error is not a delay")
	}
	if newReading(nil, Errors{OffsetA: [3]float64{0.5}}, 0).value(tUs) != 0.5 {
		t.Fatal("no source: only the offset")
	}
}

func TestDefaultErrors(t *testing.T) {
	a, b := DefaultErrors("02-53-49-00-00-01"), DefaultErrors("02-53-49-00-00-01")
	if a != b {
		t.Fatal("not the same for the same MAC")
	}
	if a == DefaultErrors("02-53-49-00-00-02") {
		t.Fatal("the same for two MACs")
	}
	if math.Abs(a.ClockPPM) > 50 || a.NoiseA != 0.02 {
		t.Fatalf("%+v", a)
	}
	for i := 0; i < 3; i++ {
		if math.Abs(a.GainErrPct[i]) > 0.5 || a.PhaseErrDeg[i] < 0 || a.PhaseErrDeg[i] > 0.5 || math.Abs(a.OffsetA[i]) > 0.05 {
			t.Fatalf("%+v", a)
		}
	}
}

// mapper-server's provisional formula: 5 × max_current ÷ full scale ÷ gain.
func TestAPerCount(t *testing.T) {
	ct := &CTSampling{Model: "FR020", Range: "R8", Gain: 2}
	if got, want := aPerCount(ct, 200), 5.0*200/8_388_607/2; math.Abs(got-want) > 1e-15 {
		t.Fatalf("aPerCount = %v, want %v", got, want)
	}
	if got, want := aPerCount(nil, 0), 100.0/8_388_607; got != want {
		t.Fatalf("no CT: %v, want %v", got, want)
	}
	// 30 A on an FR008 (max 30 A, gain 1) is a fifth of full scale.
	k := aPerCount(&CTSampling{Model: "FR008", Gain: 1}, 30)
	if c := toCounts(30 / k); c != 1_677_721 {
		t.Fatalf("30 A = %d counts", c)
	}
}

func TestClipping(t *testing.T) {
	if toCounts(1e9) != FullScaleCounts || toCounts(-1e9) != -FullScaleCounts-1 {
		t.Fatal("counts not clipped at the ADC's limits")
	}
}

func TestParseFault(t *testing.T) {
	if _, err := ParseFault("bad_crc"); err != nil {
		t.Fatal(err)
	}
	if _, err := ParseFault("nope"); err == nil {
		t.Fatal("unknown fault accepted")
	}
	if len(Faults()) != 19 {
		t.Fatalf("%d faults", len(Faults()))
	}
}

// Channel lists go out as JSON arrays, not base64 ([]uint8 is []byte).
func TestUploadBeginChannelsAreAnArray(t *testing.T) {
	b, err := encode("upload_begin", 1, nil, uploadBegin{Channels: toChanList([]uint8{1, 3})})
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(b, []byte(`"channels":[1,3]`)) {
		t.Fatalf("channels not an array: %s", b)
	}
	m := &serverMsg{Channels: json.RawMessage(`[1,3]`)}
	if got, err := m.prepareChannels(); err != nil || len(got) != 2 || got[1] != 3 {
		t.Fatalf("prepareChannels = %v, %v", got, err)
	}
}

func TestDropStaysOffTheNetwork(t *testing.T) {
	d := New(Config{MAC: "02-53-49-00-00-99", Power: true}, Env{})
	d.Drop(0, false)
	if s := d.Snapshot(); s.Offline != nil || s.State == "offline" {
		t.Fatalf("a plain drop reconnects at once: %+v", s.Offline)
	}
	d.Drop(2*time.Second, false)
	s := d.Snapshot()
	if s.State != "offline" || s.Offline == nil || s.Offline.Until == nil || time.Until(*s.Offline.Until) <= time.Second {
		t.Fatalf("offline for 2 s: %s %+v", s.State, s.Offline)
	}
	d.Reconnect()
	if s := d.Snapshot(); s.Offline != nil {
		t.Fatal("reconnect ends it")
	}
	d.Drop(0, true)
	if s := d.Snapshot(); s.Offline == nil || s.Offline.Until != nil {
		t.Fatalf("until reconnected: %+v", s.Offline)
	}
	// The Reconnect above left no signal behind that would end this at once.
	if w, held := d.held(); !held || w >= 0 {
		t.Fatal("held until reconnected")
	}
	select {
	case <-d.reconnectCh:
		t.Fatal("stale reconnect signal")
	default:
	}
	d.SetPower(false)
	if _, held := d.held(); held {
		t.Fatal("power off ends it")
	}
}

func TestCaptureAndUploadFaultsAreApart(t *testing.T) {
	d := New(Config{MAC: "02-53-49-00-00-98", Power: true}, Env{})
	d.PushFault(FaultBadCRC, time.Second)
	d.PushFault(FaultLate, 2500*time.Millisecond)
	d.PushFault(FaultLatePrepareAck, 0)
	q := d.Snapshot().Faults
	if q[0].DelayS != 0 || q[1].DelayS != 2.5 || q[2].DelayS != DefaultDelay.Seconds() {
		t.Fatalf("delays as queued: %+v", q)
	}
	if f, dl := d.takeFault(stageStart); f != FaultLate || dl != 2500*time.Millisecond {
		t.Fatalf("capture took %q %v", f, dl)
	}
	if f, _ := d.takeFault(stageUpload); f != FaultBadCRC {
		t.Fatalf("upload took %q", f)
	}
	if f, dl := d.takeFault(stagePrepare); f != FaultLatePrepareAck || dl != DefaultDelay {
		t.Fatalf("prepare took %q %v", f, dl)
	}
	if len(d.Snapshot().Faults) != 0 {
		t.Fatal("both used")
	}
}
