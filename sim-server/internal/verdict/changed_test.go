package verdict

import (
	"testing"

	"feed-mapper-sim/internal/simdevice"
	"feed-mapper-sim/internal/sites"
	"feed-mapper-sim/internal/state"
)

// A line switched off, or a CT moved, while a device recorded: the run cannot
// be judged by the world at the start (it is said which and how).
func TestAChangeDuringTheCaptureIsRecorded(t *testing.T) {
	dir, err := state.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	log, err := OpenLog(dir)
	if err != nil {
		t.Fatal(err)
	}
	on := true
	res := Resolver{
		At: func(site, terminal string, n int) (sites.Slot, *sites.Line, bool) {
			return sites.Slot{}, &sites.Line{Key: "S/i1/1", Name: "Feeder #1", On: on, Source: src("Feeder")}, true
		},
		Twins: func(string, *sites.Line, float64) []string { return nil },
		Name:  func(mac string) string { return map[string]string{t1: "XT1"}[mac] },
	}
	clamp := &simdevice.Clamp{Site: "S", Terminal: "DB-1", Slot: 1}
	cfg := simdevice.Config{MAC: t1}
	cfg.Clamps[0], cfg.Assigned[0] = clamp, clamp
	if err := log.Capture("r1", cfg, 5000, res); err != nil {
		t.Fatal(err)
	}
	// Nothing changed: nothing recorded.
	if err := log.CaptureEnd("r1", cfg, res); err != nil {
		t.Fatal(err)
	}
	if ch := log.Run("r1")[t1].Changed; len(ch) != 0 {
		t.Fatalf("nothing changed, got %v", ch)
	}
	// The record names the device as mapper-server does.
	if n := log.Run("r1")[t1].Name; n != "XT1" {
		t.Fatalf("name %q, want the server's XT1", n)
	}
	// The line was switched off meanwhile.
	on = false
	if err := log.CaptureEnd("r1", cfg, res); err != nil {
		t.Fatal(err)
	}
	if ch := log.Run("r1")[t1].Changed; len(ch) != 1 || ch[0] != "ch1: Feeder #1 was switched off" {
		t.Fatalf("switched off: %v", ch)
	}
	// Its CT moved to another slot.
	moved := cfg
	moved.Clamps[0] = &simdevice.Clamp{Site: "S", Terminal: "DB-2", Slot: 1}
	on = true
	if err := log.CaptureEnd("r1", moved, res); err != nil {
		t.Fatal(err)
	}
	if ch := log.Run("r1")[t1].Changed; len(ch) != 1 || ch[0] != "ch1: its CT was moved" {
		t.Fatalf("moved: %v", ch)
	}
}

func TestAChangedCaptureIsNotJudged(t *testing.T) {
	heads := []Record{rec(h1, on("A")), rec(h2, on("B"))}
	tail := rec(t1, on("A"))
	tail.Name = "XT1"
	tail.Changed = []string{"ch1: Feeder #1 was switched off"}
	v := judgeOne(t, runJSON(t, 1, "matched", "CB-2", [][2]int{{1, 1}}), append(heads, tail)...)
	if v.Verdict != Unknown || v.Note != "changed during the capture: XT1 ch1: Feeder #1 was switched off" {
		t.Fatalf("%s: %s", v.Verdict, v.Note)
	}
}
