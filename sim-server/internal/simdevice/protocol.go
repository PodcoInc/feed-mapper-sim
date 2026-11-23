// Package simdevice is one simulated feed mapper device. It speaks the device
// protocol as written in feed-mapper/docs/design/websocket/device-protocol
// (the version mapper-server implements: v0.12 of 2026-11-19), and nothing
// else: no code is shared with mapper-server.
package simdevice

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"hash/crc32"
	"strings"
	"time"
)

const (
	// ProtoVersion is sent in register and connect.
	ProtoVersion = 1
	// FWVersion and HWRev are what the device reports; "SIM" tells a simulated
	// device apart from real hardware.
	FWVersion = "sim-go-0.1.0"
	HWRev     = "SIM"

	// ChunkSamples is the suggested samples per binary chunk (0.4 s at 4000 Hz).
	ChunkSamples = 1600
	// FullScaleCounts is the largest value of the signed 24-bit ADC.
	FullScaleCounts = 8_388_607

	chunkHeaderLen     = 12
	frameCaptureChunk  = 0x01
	chunkHeaderVersion = 1
)

// Close codes (protocol: Close codes).
const (
	CloseAuthRevoked      = 4001
	CloseReplaced         = 4002
	CloseUnsupportedProto = 4003
	CloseProtocolError    = 4004
	CloseNotApproved      = 4005
)

// NowUs is the protocol's time: microseconds since the Unix epoch.
func NowUs() int64 { return time.Now().UnixMicro() }

// NormalizeMAC writes a MAC as AA-BB-CC-DD-EE-FF. It accepts any case with
// ':', '-' or no separators, and refuses the all-zero and broadcast addresses.
func NormalizeMAC(s string) (string, bool) {
	hex := strings.NewReplacer(":", "", "-", "").Replace(strings.TrimSpace(s))
	if len(hex) != 12 {
		return "", false
	}
	for _, c := range hex {
		if !strings.ContainsRune("0123456789abcdefABCDEF", c) {
			return "", false
		}
	}
	hex = strings.ToUpper(hex)
	if hex == "000000000000" || hex == "FFFFFFFFFFFF" {
		return "", false
	}
	parts := make([]string, 6)
	for i := range parts {
		parts[i] = hex[i*2 : i*2+2]
	}
	return strings.Join(parts, "-"), true
}

// encode writes a message: the payload's fields plus the envelope (type, id,
// re, ts).
func encode(typ string, id uint32, re *uint32, payload any) ([]byte, error) {
	fields := map[string]any{}
	if payload != nil {
		raw, err := json.Marshal(payload)
		if err != nil {
			return nil, err
		}
		if err := json.Unmarshal(raw, &fields); err != nil {
			return nil, err
		}
	}
	fields["type"] = typ
	fields["id"] = id
	if re != nil {
		fields["re"] = *re
	}
	fields["ts"] = NowUs()
	return json.Marshal(fields)
}

// Device → server payloads.

type registerMsg struct {
	Proto     uint32 `json:"proto"`
	MAC       string `json:"mac"`
	FWVersion string `json:"fw_version"`
	HWRev     string `json:"hw_rev"`
}

type pendingUpload struct {
	RunID string `json:"run_id"`
}

type connectMsg struct {
	Proto          uint32          `json:"proto"`
	MAC            string          `json:"mac"`
	FWVersion      string          `json:"fw_version"`
	HWRev          string          `json:"hw_rev"`
	PendingUploads []pendingUpload `json:"pending_uploads,omitempty"`
}

type ctConfigAck struct {
	OK      bool   `json:"ok"`
	Code    string `json:"code,omitempty"`
	Message string `json:"message,omitempty"`
}

type statusChannel struct {
	Channel   uint8  `json:"channel"`
	RMSCounts uint32 `json:"rms_counts"`
}

type statusMsg struct {
	BatteryPct  uint8           `json:"battery_pct"`
	Charging    bool            `json:"charging"`
	RSSIdBm     int32           `json:"rssi_dbm"`
	WifiSSID    string          `json:"wifi_ssid,omitempty"`
	WifiChannel uint8           `json:"wifi_channel,omitempty"`
	IP          string          `json:"ip,omitempty"`
	Channels    []statusChannel `json:"channels"`
}

type liveChannel struct {
	Channel   uint8    `json:"channel"`
	RMSCounts []uint32 `json:"rms_counts"`
}

type liveMsg struct {
	StartTs       int64         `json:"start_ts"`
	AverageCycles uint8         `json:"average_cycles"`
	Channels      []liveChannel `json:"channels"`
}

type prepareAck struct {
	RunID     string `json:"run_id"`
	OK        bool   `json:"ok"`
	Code      string `json:"code,omitempty"`
	Retryable *bool  `json:"retryable,omitempty"`
	Message   string `json:"message,omitempty"`
}

type captureStarted struct {
	RunID   string `json:"run_id"`
	StartTs int64  `json:"start_ts"`
}

type captureFailed struct {
	RunID  string `json:"run_id"`
	Reason string `json:"reason"`
}

type uploadBegin struct {
	TransferID uint32   `json:"transfer_id"`
	RunID      string   `json:"run_id"`
	StartTs    int64    `json:"start_ts"`
	SampleRate uint32   `json:"sample_rate"`
	NSamples   uint32   `json:"n_samples"`
	Channels   chanList `json:"channels"`
	TotalBytes uint32   `json:"total_bytes"`
	ChunkCount uint32   `json:"chunk_count"`
}

type uploadEnd struct {
	TransferID   uint32 `json:"transfer_id"`
	RunID        string `json:"run_id"`
	ChunkCount   uint32 `json:"chunk_count"`
	TotalBytes   uint32 `json:"total_bytes"`
	TotalSamples uint32 `json:"total_samples"`
	CRC32        uint32 `json:"crc32"`
}

// chanList is a list of channel numbers. It is not []uint8: encoding/json
// writes a []uint8 ([]byte) as a base64 string, not as a JSON array.
type chanList []int

func toChanList(chans []uint8) chanList {
	out := make(chanList, len(chans))
	for i, c := range chans {
		out[i] = int(c)
	}
	return out
}

// serverMsg holds any server → device message; which fields are set depends
// on Type. channels differs by type (ct_config: objects, capture_prepare:
// numbers), so it is decoded later.
type serverMsg struct {
	Type string  `json:"type"`
	ID   uint32  `json:"id"`
	Re   *uint32 `json:"re"`
	Ts   int64   `json:"ts"`

	MAC      string `json:"mac"`
	TimeoutS uint32 `json:"timeout_s"`
	Seconds  uint32 `json:"seconds"`
	DeviceID string `json:"device_id"`
	Token    string `json:"token"`

	Settings        *settings `json:"settings"`
	StatusIntervalS *uint32   `json:"status_interval_s"`

	SampleRateHz uint32          `json:"sample_rate_hz"`
	MainsHz      uint32          `json:"mains_hz"`
	Channels     json.RawMessage `json:"channels"`

	On            *bool  `json:"on"`
	AverageCycles *uint8 `json:"average_cycles"`

	RunID         string `json:"run_id"`
	DurationMs    uint32 `json:"duration_ms"`
	UploadDelayMs uint32 `json:"upload_delay_ms"`

	TransferID uint32 `json:"transfer_id"`
	Reason     string `json:"reason"`
	Code       string `json:"code"`
	Message    string `json:"message"`
}

type settings struct {
	StatusIntervalS *uint32 `json:"status_interval_s"`
}

// CTSampling is what ct_config says about one channel's CT.
type CTSampling struct {
	Model string  `json:"model"`
	Range string  `json:"range"`
	Gain  float64 `json:"gain"`
}

type ctChannel struct {
	Channel uint8      `json:"channel"`
	CT      CTSampling `json:"ct"`
}

// ctConfig is the device's current ct_config.
type ctConfig struct {
	SampleRateHz uint32
	MainsHz      uint32
	// By channel 1–3; a channel not listed has no CT bound.
	CTs map[uint8]CTSampling
}

func parseServerMsg(data []byte) (*serverMsg, error) {
	var m serverMsg
	if err := json.Unmarshal(data, &m); err != nil {
		return nil, err
	}
	if m.Type == "" {
		return nil, fmt.Errorf("message without a type")
	}
	return &m, nil
}

func (m *serverMsg) ctConfig() (*ctConfig, error) {
	var chans []ctChannel
	if len(m.Channels) > 0 {
		if err := json.Unmarshal(m.Channels, &chans); err != nil {
			return nil, fmt.Errorf("ct_config channels: %w", err)
		}
	}
	c := &ctConfig{SampleRateHz: m.SampleRateHz, MainsHz: m.MainsHz, CTs: map[uint8]CTSampling{}}
	for _, ch := range chans {
		c.CTs[ch.Channel] = ch.CT
	}
	return c, nil
}

func (m *serverMsg) prepareChannels() ([]uint8, error) {
	var list []int
	if err := json.Unmarshal(m.Channels, &list); err != nil {
		return nil, fmt.Errorf("capture_prepare channels: %w", err)
	}
	chans := make([]uint8, 0, len(list))
	for _, c := range list {
		if c < 1 || c > 3 {
			return nil, fmt.Errorf("capture_prepare channel %d is not 1–3", c)
		}
		chans = append(chans, uint8(c))
	}
	return chans, nil
}

// encodeSamples lays out a capture: per sample, one signed 24-bit
// little-endian value for each recorded channel, in channel order.
func encodeSamples(counts [][]int32) []byte {
	if len(counts) == 0 {
		return nil
	}
	n := len(counts[0])
	out := make([]byte, 0, n*len(counts)*3)
	for i := 0; i < n; i++ {
		for _, ch := range counts {
			v := uint32(ch[i])
			out = append(out, byte(v), byte(v>>8), byte(v>>16))
		}
	}
	return out
}

// encodeChunk is one binary frame: the 12-byte header and whole samples.
func encodeChunk(transferID, seq uint32, nSamples uint16, payload []byte) []byte {
	b := make([]byte, chunkHeaderLen, chunkHeaderLen+len(payload))
	b[0] = frameCaptureChunk
	b[1] = chunkHeaderVersion
	binary.LittleEndian.PutUint16(b[2:], nSamples)
	binary.LittleEndian.PutUint32(b[4:], transferID)
	binary.LittleEndian.PutUint32(b[8:], seq)
	return append(b, payload...)
}

// checksum is IEEE 802.3 CRC32 over the whole capture (esp_crc32_le).
func checksum(payload []byte) uint32 { return crc32.ChecksumIEEE(payload) }
