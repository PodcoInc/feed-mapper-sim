package simdevice

import (
	"fmt"
	"sort"
	"time"
)

// Fault is a misbehaviour queued for the next message it applies to. The names
// are those of mapper-server's device-sim, so both simulators read the same.
type Fault string

const (
	// ct_config: no ct_config_ack (keeps reading as before).
	FaultNoCtAck Fault = "no_ct_ack"
	// ct_config: ct_config_ack{ok:false, unsupported_range} (keeps reading as before).
	FaultRefuseCt Fault = "refuse_ct"
	// ct_config: applied at once, ct_config_ack only after the fault's delay.
	FaultLateCtAck Fault = "late_ct_ack"
	// capture_prepare: no prepare_ack.
	FaultNoPrepareAck Fault = "no_prepare_ack"
	// capture_prepare: prepare_ack{ok:false, busy, retryable:true}.
	FaultPrepareBusy Fault = "prepare_busy"
	// capture_prepare: prepare_ack{ok:false, storage_full, retryable:false}.
	FaultPrepareFail Fault = "prepare_fail"
	// capture_prepare: prepared at once, prepare_ack only after the delay.
	FaultLatePrepareAck Fault = "late_prepare_ack"
	// capture_start: no capture_started, no recording.
	FaultNoStart Fault = "no_start"
	// capture_start: records and uploads as usual, but capture_started is
	// lost on the way.
	FaultNoCaptureStarted Fault = "no_capture_started"
	// capture_start: capture_failed{busy}.
	FaultFail Fault = "fail"
	// capture_start: the run's configuration is lost first (as after a
	// reboot): capture_failed{no_config}.
	FaultLostConfig Fault = "lost_config"
	// capture_start: starts recording (and sends capture_started) after the
	// delay.
	FaultLate Fault = "late"
	// capture_start: reports a first-sample time 10 s off.
	FaultWrongClock Fault = "wrong_clock"
	// upload (its next capture's): recorded, never uploaded.
	FaultNoUpload Fault = "no_upload"
	// upload: the first try has a wrong CRC (the retry is right).
	FaultBadCRC Fault = "bad_crc"
	// upload: the first upload_ok is lost: the device reconnects and offers
	// the capture again.
	FaultLostUploadOK Fault = "lost_upload_ok"
	// upload: the connection drops halfway through the chunks (first try
	// only); once back, the device offers the capture again.
	FaultDropMidUpload Fault = "drop_mid_upload"
	// upload: starts uploading only after the fault's delay.
	FaultLateUpload Fault = "late_upload"
	// upload: one chunk in the middle is left out (first try only); the
	// sequence numbers and upload_end count it, so the gap shows.
	FaultMissingChunk Fault = "missing_chunk"
)

// DefaultDelay is a late fault's delay when none is given.
const DefaultDelay = 1500 * time.Millisecond

// MaxDelay is the longest a late fault may wait.
const MaxDelay = 60 * time.Second

// Delayed tells whether a fault takes a delay.
func Delayed(f Fault) bool {
	return f == FaultLateCtAck || f == FaultLatePrepareAck || f == FaultLate || f == FaultLateUpload
}

// QueuedFault is a fault waiting in a device's queue, as shown.
type QueuedFault struct {
	Kind   string  `json:"kind"`
	DelayS float64 `json:"delay_s,omitempty"`
}

type queued struct {
	f     Fault
	delay time.Duration
}

type stage int

const (
	stageCtConfig stage = iota
	stagePrepare
	stageStart
	// The upload of a capture just recorded: apart from the capture's own,
	// so a run can take one of each.
	stageUpload
)

var faultStages = map[Fault]stage{
	FaultNoCtAck:          stageCtConfig,
	FaultRefuseCt:         stageCtConfig,
	FaultLateCtAck:        stageCtConfig,
	FaultNoPrepareAck:     stagePrepare,
	FaultPrepareBusy:      stagePrepare,
	FaultPrepareFail:      stagePrepare,
	FaultLatePrepareAck:   stagePrepare,
	FaultNoStart:          stageStart,
	FaultNoCaptureStarted: stageStart,
	FaultFail:             stageStart,
	FaultLostConfig:       stageStart,
	FaultLate:             stageStart,
	FaultWrongClock:       stageStart,
	FaultNoUpload:         stageUpload,
	FaultBadCRC:           stageUpload,
	FaultLostUploadOK:     stageUpload,
	FaultDropMidUpload:    stageUpload,
	FaultLateUpload:       stageUpload,
	FaultMissingChunk:     stageUpload,
}

// Faults lists every fault name.
func Faults() []string {
	out := make([]string, 0, len(faultStages))
	for f := range faultStages {
		out = append(out, string(f))
	}
	sort.Strings(out)
	return out
}

// ParseFault checks a fault name.
func ParseFault(s string) (Fault, error) {
	f := Fault(s)
	if _, ok := faultStages[f]; !ok {
		return "", fmt.Errorf("unknown fault %q", s)
	}
	return f, nil
}
