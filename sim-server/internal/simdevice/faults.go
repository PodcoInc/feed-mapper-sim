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
	// capture_prepare: no prepare_ack.
	FaultNoPrepareAck Fault = "no_prepare_ack"
	// capture_prepare: prepare_ack{ok:false, busy, retryable:true}.
	FaultPrepareBusy Fault = "prepare_busy"
	// capture_prepare: prepare_ack{ok:false, storage_full, retryable:false}.
	FaultPrepareFail Fault = "prepare_fail"
	// capture_start: no capture_started, no recording.
	FaultNoStart Fault = "no_start"
	// capture_start: capture_failed{busy}.
	FaultFail Fault = "fail"
	// capture_start: the run's configuration is lost first (as after a
	// reboot): capture_failed{no_config}.
	FaultLostConfig Fault = "lost_config"
	// capture_start: starts recording 1.5 s late.
	FaultLate Fault = "late"
	// capture_start: reports a first-sample time 10 s off.
	FaultWrongClock Fault = "wrong_clock"
	// capture_start: records but never uploads.
	FaultNoUpload Fault = "no_upload"
	// capture_start: the first upload has a wrong CRC (the retry is right).
	FaultBadCRC Fault = "bad_crc"
	// capture_start: the first upload_ok is lost: the device reconnects and
	// offers the capture again.
	FaultLostUploadOK Fault = "lost_upload_ok"
)

const lateStart = 1500 * time.Millisecond

type stage int

const (
	stageCtConfig stage = iota
	stagePrepare
	stageStart
)

var faultStages = map[Fault]stage{
	FaultNoCtAck:      stageCtConfig,
	FaultRefuseCt:     stageCtConfig,
	FaultNoPrepareAck: stagePrepare,
	FaultPrepareBusy:  stagePrepare,
	FaultPrepareFail:  stagePrepare,
	FaultNoStart:      stageStart,
	FaultFail:         stageStart,
	FaultLostConfig:   stageStart,
	FaultLate:         stageStart,
	FaultWrongClock:   stageStart,
	FaultNoUpload:     stageStart,
	FaultBadCRC:       stageStart,
	FaultLostUploadOK: stageStart,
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
