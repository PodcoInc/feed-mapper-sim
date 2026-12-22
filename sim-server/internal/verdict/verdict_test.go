package verdict

import (
	"encoding/json"
	"fmt"
	"math"
	"strings"
	"testing"

	"feed-mapper-sim/internal/mapper"
	"feed-mapper-sim/internal/simdevice"
	"feed-mapper-sim/internal/sites"
	"feed-mapper-sim/internal/sources"
)

const (
	h1 = "02-53-49-00-00-01"
	h2 = "02-53-49-00-00-02"
	t1 = "02-53-49-00-00-10"
)

func src(name string) *sources.Source {
	s := &sources.Source{Name: name, RmsA: 20}
	s.Defaults()
	return s
}

func rec(mac string, chs ...ChannelRecord) Record {
	r := Record{MAC: mac}
	copy(r.Channels[:], chs)
	return r
}

// on: clamped as assigned on a slot carrying line name.
func on(name string) ChannelRecord {
	c := &simdevice.Clamp{Site: "S", Terminal: "X", Slot: 1}
	return ChannelRecord{Clamp: c, Assigned: c, Line: &sites.Line{Key: "S/" + name, Name: name, On: true, Source: src(name)}}
}

func off(name string) ChannelRecord {
	r := on(name)
	r.Line.On = false
	return r
}

// runJSON builds a run: heads h1 (CB-1) and h2 (CB-2), tail t1 (DB-1) with
// nch channels; the conclusion for DB-1 and the matched pair's channels.
func runJSON(t *testing.T, nch int, outcome, matched string, pairs [][2]int) []byte {
	t.Helper()
	end := func(id, side, dev string) map[string]any {
		return map[string]any{"id": id, "side": side, "device_id": dev, "external_id": id, "name": id}
	}
	tailChs := []any{}
	for c := 1; c <= nch; c++ {
		tailChs = append(tailChs, map[string]any{"channel": c, "cable_end": end("DB-1", "tail", t1)})
	}
	headChs := func(id, dev string) []any {
		l := []any{}
		for c := 1; c <= nch; c++ {
			l = append(l, map[string]any{"channel": c, "cable_end": end(id, "head", dev)})
		}
		return l
	}
	e := map[string]any{"cable_end": end("DB-1", "tail", t1), "outcome": outcome, "matched_end": nil, "reason": nil}
	ps := []any{}
	if matched != "" {
		dev := h1
		if matched == "CB-2" {
			dev = h2
		}
		e["matched_end"] = end(matched, "head", dev)
		cm := []any{}
		for _, p := range pairs {
			cm = append(cm, map[string]any{"head": map[string]any{"channel": p[0]}, "tail": map[string]any{"channel": p[1]}})
		}
		ps = append(ps, map[string]any{"head": end(matched, "head", dev), "tail": end("DB-1", "tail", t1), "matched": true, "channel_map": cm})
	} else if outcome == "inconclusive" {
		e["reason"] = "ambiguous"
	}
	b, _ := json.Marshal(map[string]any{
		"id": "r1", "domain": "D", "state": "done",
		"devices": []any{
			map[string]any{"device_id": h1, "side": "head", "channels": headChs("CB-1", h1)},
			map[string]any{"device_id": h2, "side": "head", "channels": headChs("CB-2", h2)},
			map[string]any{"device_id": t1, "side": "tail", "channels": tailChs},
		},
		"result": map[string]any{"ends": []any{e}, "pairs": ps},
	})
	return b
}

func judgeOne(t *testing.T, b []byte, recs ...Record) EndVerdict {
	t.Helper()
	var run struct{ Run mapper.Run }
	if err := json.Unmarshal(b, &run.Run); err != nil {
		t.Fatal(err)
	}
	m := map[string]Record{}
	for _, r := range recs {
		m[r.MAC] = r
	}
	out := Judge(&run.Run, m)
	if len(out) != 1 {
		t.Fatalf("%d ends", len(out))
	}
	return out[0]
}

func TestVerdicts(t *testing.T) {
	f1, f2 := rec(h1, on("F1")), rec(h2, on("F2"))
	cases := []struct {
		name    string
		tail    Record
		outcome string
		matched string
		pairs   [][2]int
		want    string
		expect  string
	}{
		{"right head", rec(t1, on("F1")), "matched", "CB-1", [][2]int{{1, 1}}, Correct, ExpectMatch},
		{"wrong head", rec(t1, on("F1")), "matched", "CB-2", [][2]int{{1, 1}}, Wrong, ExpectMatch},
		{"missed", rec(t1, on("F1")), "no_match", "", nil, Missed, ExpectMatch},
		{"undecided", rec(t1, on("F1")), "inconclusive", "", nil, Undecided, ExpectMatch},
		{"no head reads it", rec(t1, on("F9")), "no_match", "", nil, Correct, ExpectNoMatch},
		{"matched what it should not", rec(t1, on("F9")), "matched", "CB-1", [][2]int{{1, 1}}, Wrong, ExpectNoMatch},
		// No current: not judged, whatever the server says.
		{"on nothing", rec(t1, ChannelRecord{}), "inconclusive", "", nil, Unknown, ExpectInconclusive},
		{"on nothing, matched", rec(t1, ChannelRecord{}), "matched", "CB-1", [][2]int{{1, 1}}, Unknown, ExpectInconclusive},
		{"twin on a head, matched", rec(t1, twin("F3", "F1")), "matched", "CB-1", [][2]int{{1, 1}}, Wrong, ExpectInconclusive},
	}
	for _, c := range cases {
		v := judgeOne(t, runJSON(t, 1, c.outcome, c.matched, c.pairs), f1, f2, c.tail)
		if v.Verdict != c.want || v.Expected.Kind != c.expect {
			t.Errorf("%s: %s / %s, want %s / %s (%s)", c.name, v.Expected.Kind, v.Verdict, c.expect, c.want, v.Note)
		}
	}
}

func twin(name, of string) ChannelRecord {
	r := on(name)
	r.Twins = []string{"S/" + of}
	return r
}

func TestSourceOff(t *testing.T) {
	v := judgeOne(t, runJSON(t, 1, "inconclusive", "", nil), rec(h1, off("F1")), rec(h2, on("F2")), rec(t1, off("F1")))
	if v.Expected.Kind != ExpectInconclusive || !v.Expected.NoCurrent || v.Verdict != Unknown {
		t.Fatalf("%s / %s", v.Expected.Kind, v.Verdict)
	}
}

func TestOnTwoHeads(t *testing.T) {
	v := judgeOne(t, runJSON(t, 1, "matched", "CB-1", [][2]int{{1, 1}}), rec(h1, on("F1")), rec(h2, on("F1")), rec(t1, on("F1")))
	if v.Expected.Kind != ExpectInconclusive || v.Verdict != Wrong {
		t.Fatalf("%s / %s", v.Expected.Kind, v.Verdict)
	}
}

func TestThreePhaseChannels(t *testing.T) {
	heads := []Record{rec(h1, on("A.L1"), on("A.L2"), on("A.L3")), rec(h2, on("B.L1"), on("B.L2"), on("B.L3"))}
	tail := rec(t1, on("A.L1"), on("A.L3"), on("A.L2")) // L2 and L3 swapped at the tail
	right := judgeOne(t, runJSON(t, 3, "matched", "CB-1", [][2]int{{1, 1}, {2, 3}, {3, 2}}), append(heads, tail)...)
	if right.Verdict != Correct || right.ChannelOK == nil || !*right.ChannelOK {
		t.Fatalf("right channels: %s %s", right.Verdict, right.Note)
	}
	wrong := judgeOne(t, runJSON(t, 3, "matched", "CB-1", [][2]int{{1, 1}, {2, 2}, {3, 3}}), append(heads, tail)...)
	if wrong.Verdict != Wrong || *wrong.ChannelOK {
		t.Fatalf("wrong channels: %s %s", wrong.Verdict, wrong.Note)
	}
}

func TestRealDevice(t *testing.T) {
	// A real head (CB-2: no record) reads a real line, never a simulated one:
	// it is no rival, so the simulated tail is still judged.
	v := judgeOne(t, runJSON(t, 1, "matched", "CB-1", [][2]int{{1, 1}}), rec(h1, on("F1")), rec(t1, on("F1")))
	if v.Verdict != Correct {
		t.Fatalf("real head: %s (%s)", v.Verdict, v.Expected.Why)
	}
	// A real tail (no record): the simulator cannot say what it should find.
	v = judgeOne(t, runJSON(t, 1, "matched", "CB-1", [][2]int{{1, 1}}), rec(h1, on("F1")), rec(h2, on("F2")))
	if v.Verdict != Unknown || !strings.Contains(v.Expected.Why, "not a simulated device") {
		t.Fatalf("real tail: %s (%s)", v.Verdict, v.Expected.Why)
	}
}

func TestTwoTailsOnOneLine(t *testing.T) {
	// Two tails on F1 with one head on it: a head matches one tail only.
	b := runJSON(t, 1, "inconclusive", "", nil)
	var run struct{ Run mapper.Run }
	if err := json.Unmarshal(b, &run.Run); err != nil {
		t.Fatal(err)
	}
	other := run.Run.Devices[2]
	other.Channels = append(other.Channels[:0:0], other.Channels...)
	other.DeviceID = "02-53-49-00-00-11"
	for i := range other.Channels {
		other.Channels[i].CableEnd.ID, other.Channels[i].CableEnd.Name = "DB-2", "DB-2"
	}
	run.Run.Devices = append(run.Run.Devices, other)
	m := map[string]Record{h1: rec(h1, on("F1")), h2: rec(h2, on("F2")), t1: rec(t1, on("F1")), "02-53-49-00-00-11": rec("02-53-49-00-00-11", on("F1"))}
	v := Judge(&run.Run, m)[0]
	if v.Expected.Kind != ExpectInconclusive || v.Verdict != Correct {
		t.Fatalf("%s / %s: %s", v.Expected.Kind, v.Verdict, v.Expected.Why)
	}
}

func TestOldRecord(t *testing.T) {
	// A v0.3 record: the source was the line, clamped on a cable end's wire.
	b := []byte(`{"run_id":"r1","mac":"` + t1 + `","channels":[{"clamp":{"site":"S","cable_end":"DB-1","wire":1},
	  "assigned":{"site":"S","cable_end":"DB-1","wire":1},"wire":{"source":"F1","scale":0.9},
	  "source":{"name":"F1","on":false,"freq_hz":50,"rms_a":20,"load":{"kind":"constant"}},"twins":["F2"]},{"clamp":null,"source":null},{"clamp":null,"source":null}]}`)
	var r Record
	if err := json.Unmarshal(b, &r); err != nil {
		t.Fatal(err)
	}
	r.Channels[0].upgrade()
	c := r.Channels[0]
	if c.Clamp.Terminal != "DB-1" || c.Clamp.Slot != 1 || c.Line == nil || c.Line.Key != "source:F1" || c.Line.On || c.Slot.Scale != 0.9 || c.Twins[0] != "source:F2" {
		t.Fatalf("%+v %+v", c, c.Line)
	}
}

func TestFlatCapture(t *testing.T) {
	// The tail's line did not change during the capture: cannot tell is right
	// too; the right head still is; another head is still wrong.
	flatOn := func(name string) ChannelRecord { c := on(name); c.Flat = true; return c }
	heads := []Record{rec(h1, flatOn("F1")), rec(h2, flatOn("F2"))}
	for _, c := range []struct {
		outcome, matched, want string
	}{{"inconclusive", "", Correct}, {"matched", "CB-1", Correct}, {"matched", "CB-2", Wrong}, {"no_match", "", Missed}} {
		v := judgeOne(t, runJSON(t, 1, c.outcome, c.matched, [][2]int{{1, 1}}), append(heads, rec(t1, flatOn("F1")))...)
		if !v.Expected.Either || v.Verdict != c.want {
			t.Errorf("%s %s: %s (%s)", c.outcome, c.matched, v.Verdict, v.Note)
		}
	}
}

func TestFlatNoMatch(t *testing.T) {
	flatOn := func(name string) ChannelRecord { c := on(name); c.Flat = true; return c }
	b := runJSON(t, 1, "inconclusive", "", nil)
	if v := judgeOne(t, b, rec(h1, flatOn("F1")), rec(h2, on("F2")), rec(t1, flatOn("F9"))); !v.Expected.Either || v.Verdict != Correct {
		t.Fatalf("both level: %s (%s)", v.Verdict, v.Note)
	}
	if v := judgeOne(t, b, rec(h1, on("F1")), rec(h2, on("F2")), rec(t1, flatOn("F9"))); v.Expected.Either || v.Verdict == Correct {
		t.Fatalf("no level head: %s", v.Verdict)
	}
}

func TestLevelFor(t *testing.T) {
	steady := src("K")
	steady.Load = sources.Load{Kind: "constant"}
	steps := src("M")
	steps.Load = sources.Load{Kind: "steps", PeriodS: 10, Steps: []sources.Step{{AtS: 0, Pct: 100}, {AtS: 4, Pct: 5}}}
	fast := src("F") // random, a new level every 200 ms
	fast.Load.Seed = 9
	at := math.Floor(1.79e15/10e6) * 10e6
	if !levelFor(steady, at, 5e6, 1.25e6) || !levelFor(steps, at+3e6, 5e6, 1.25e6) || levelFor(fast, at, 5e6, 1.25e6) {
		t.Fatal("level for 1.25 s: steady yes, steps yes, a fast random load no")
	}
}

func TestMinAmps(t *testing.T) {
	// Below the run's min_amps over the capture: no current; above it: a match.
	low := func(name string, a float64) ChannelRecord { c := on(name); c.CaptureRmsA = a; return c }
	b := runJSON(t, 1, "inconclusive", "", nil)
	if v := judgeOne(t, b, rec(h1, low("F1", 0.3)), rec(h2, on("F2")), rec(t1, low("F1", 0.3))); v.Expected.Kind != ExpectInconclusive || v.Verdict != Unknown {
		t.Fatalf("0.3 A: %s / %s (%s)", v.Expected.Kind, v.Verdict, v.Expected.Why)
	}
	m := runJSON(t, 1, "matched", "CB-1", [][2]int{{1, 1}})
	if v := judgeOne(t, m, rec(h1, low("F1", 0.8)), rec(h2, on("F2")), rec(t1, low("F1", 0.8))); v.Expected.Kind != ExpectMatch || v.Verdict != Correct {
		t.Fatalf("0.8 A: %s / %s", v.Expected.Kind, v.Verdict)
	}
	// A run's own threshold wins.
	var run mapper.Run
	_ = json.Unmarshal(m, &run)
	one := 1.0
	run.Thresholds = &struct {
		MinAmps *float64 `json:"min_amps"`
	}{&one}
	v := Judge(&run, map[string]Record{h1: rec(h1, low("F1", 0.8)), h2: rec(h2, on("F2")), t1: rec(t1, low("F1", 0.8))})[0]
	if v.Expected.Kind != ExpectInconclusive {
		t.Fatalf("min_amps 1 A: %s", v.Expected.Kind)
	}
}

func TestTwinNamesItsHeads(t *testing.T) {
	v := judgeOne(t, runJSON(t, 1, "inconclusive", "", nil), rec(h1, on("F1")), rec(h2, on("F2")), rec(t1, twin("F3", "F1")))
	if v.Expected.Kind != ExpectInconclusive || len(v.Expected.Alike) != 1 || v.Expected.Why != "same current as on CB-1" {
		t.Fatalf("%+v", v.Expected)
	}
}

// phase: conductor c of a three-phase instance whose phases share one load
// (imbalance 0) or wander on their own (imbalance > 0).
func phase(inst string, c int, imbalance float64) ChannelRecord {
	r := on(inst)
	r.Line.Key = fmt.Sprintf("S/%s/%d", inst, c)
	s := &sources.Source{Name: inst, RmsA: 20, Phases: 3, ImbalancePct: imbalance}
	s.Defaults()
	// As recorded: the line of one phase (single-phase, shifted 120° a conductor), through JSON.
	b, _ := json.Marshal(s.Line(7, c))
	var l sources.Source
	_ = json.Unmarshal(b, &l)
	r.Line.Source = &l
	return r
}

func TestThreePhaseWithOneLoad(t *testing.T) {
	for _, imb := range []float64{0, 20} {
		heads := []Record{rec(h1, phase("A", 1, imb), phase("A", 2, imb), phase("A", 3, imb)), rec(h2, on("B.L1"), on("B.L2"), on("B.L3"))}
		tail := rec(t1, phase("A", 1, imb), phase("A", 3, imb), phase("A", 2, imb)) // L2 and L3 swapped
		recs := append(heads, tail)
		unclear := judgeOne(t, runJSON(t, 3, "inconclusive", "", nil), recs...)
		right := judgeOne(t, runJSON(t, 3, "matched", "CB-1", [][2]int{{1, 1}, {2, 3}, {3, 2}}), recs...)
		wrong := judgeOne(t, runJSON(t, 3, "matched", "CB-1", [][2]int{{1, 3}, {2, 2}, {3, 1}}), recs...)
		if imb == 0 {
			// One load on every phase: phases unclear is the answer; a matched answer is judged by its channels.
			if !unclear.Expected.PhasesAlike || unclear.Expected.Kind != ExpectInconclusive || unclear.Verdict != Correct {
				t.Fatalf("one load, inconclusive: %+v %s %s", unclear.Expected, unclear.Verdict, unclear.Note)
			}
			if right.Verdict != Correct || wrong.Verdict != Wrong {
				t.Fatalf("one load, matched: right %s, wrong %s (%s)", right.Verdict, wrong.Verdict, wrong.Note)
			}
		} else {
			// Phases with loads of their own: a match is expected, as before.
			if unclear.Expected.PhasesAlike || unclear.Expected.Kind != ExpectMatch || unclear.Verdict != Undecided {
				t.Fatalf("imbalanced: %+v %s", unclear.Expected, unclear.Verdict)
			}
			if right.Verdict != Correct || wrong.Verdict != Wrong {
				t.Fatalf("imbalanced, matched: right %s, wrong %s", right.Verdict, wrong.Verdict)
			}
		}
	}
}

// ledOn: a slot carrying instance inst of an LED-like source (one waveform, a
// random load changing every slotMs), seeded as the instance.
func ledOn(inst string, seed int64, slotMs int) ChannelRecord {
	s := &sources.Source{Name: "LED", RmsA: 6, Harmonics: []sources.Harmonic{{Order: 3, Pct: 70, PhaseDeg: 180}}, Load: sources.Load{Kind: "random", SlotMs: slotMs, MinPct: 85, MaxPct: 115}}
	s.Defaults()
	c := &simdevice.Clamp{Site: "S", Terminal: "X", Slot: 1}
	return ChannelRecord{Clamp: c, Assigned: c, Line: &sites.Line{Key: "S/" + inst + "/1", Name: inst, On: true, Source: s.Line(seed, 1)}}
}

func TestLedMayBeAlike(t *testing.T) {
	heads := []Record{rec(h1, ledOn("LED #1", 1074, 3000)), rec(h2, ledOn("LED #2", 1592, 3000))}
	judge := func(tail Record, outcome, matched string) EndVerdict {
		var pairs [][2]int
		if matched != "" {
			pairs = [][2]int{{1, 1}}
		}
		return judgeOne(t, runJSON(t, 1, outcome, matched, pairs), append(heads, tail)...)
	}
	// DB-2 on LED #1: CB-1, or cannot tell (LED #2 on CB-2 looks the same).
	db2 := rec(t1, ledOn("LED #1", 1074, 3000))
	v := judge(db2, "inconclusive", "")
	if v.Expected.Kind != ExpectMatch || !v.Expected.Either || v.Verdict != Correct || len(v.Expected.MaybeAlike) != 1 || v.Expected.MaybeAlike[0] != "CB-2" {
		t.Fatalf("DB-2 cannot tell: %+v %s %s", v.Expected, v.Verdict, v.Note)
	}
	if !strings.Contains(v.Expected.Why, "LED #1 and LED #2 carry the same waveform") {
		t.Fatalf("why: %s", v.Expected.Why)
	}
	if v := judge(db2, "matched", "CB-1"); v.Verdict != Correct {
		t.Fatalf("DB-2 on CB-1: %s %s", v.Verdict, v.Note)
	}
	if v := judge(db2, "matched", "CB-2"); v.Verdict != Wrong {
		t.Fatalf("DB-2 on CB-2: %s", v.Verdict)
	}
	// DB-44 on LED #3, no head: no head, or cannot tell.
	db44 := rec(t1, ledOn("LED #3", 2628, 3000))
	if v := judge(db44, "inconclusive", ""); v.Expected.Kind != ExpectNoMatch || !v.Expected.Either || v.Verdict != Correct {
		t.Fatalf("DB-44 cannot tell: %+v %s", v.Expected, v.Verdict)
	}
	if v := judge(db44, "inconclusive", ""); !strings.Contains(v.Expected.Why, "may not tell it from CB-1 and CB-2") {
		t.Fatalf("DB-44 why: %s", v.Expected.Why)
	}
	if v := judge(db44, "no_match", ""); v.Verdict != Correct {
		t.Fatalf("DB-44 no head: %s", v.Verdict)
	}
	// A load that changes fast tells them apart: cannot tell is not right.
	fast := []Record{rec(h1, ledOn("LED #1", 1074, 300)), rec(h2, ledOn("LED #2", 1592, 300))}
	v = judgeOne(t, runJSON(t, 1, "inconclusive", "", nil), append(fast, rec(t1, ledOn("LED #1", 1074, 300)))...)
	if v.Expected.Either || v.Verdict != Undecided || len(v.Expected.MaybeAlike) != 0 {
		t.Fatalf("fast load: %+v %s", v.Expected, v.Verdict)
	}
}

// wire: conductor c of a two-wire instance, with the shared load only or each
// wire's own load added.
func wire(inst string, c int, own bool) ChannelRecord {
	r := on(inst)
	r.Line.Key = fmt.Sprintf("S/%s/%d", inst, c)
	s := &sources.Source{Name: inst, RmsA: 20, Phases: 2}
	if own {
		s.LegLoads = []sources.Load{{Kind: "random"}, {Kind: "steps"}}
	}
	s.Defaults()
	b, _ := json.Marshal(s.Line(7, c))
	var l sources.Source
	_ = json.Unmarshal(b, &l)
	r.Line.Source = &l
	return r
}

func TestTwoWires(t *testing.T) {
	for _, own := range []bool{false, true} {
		heads := []Record{rec(h1, wire("A", 1, own), wire("A", 2, own)), rec(h2, on("B.L1"), on("B.L2"))}
		tail := rec(t1, wire("A", 2, own), wire("A", 1, own)) // A and B swapped
		recs := append(heads, tail)
		unclear := judgeOne(t, runJSON(t, 2, "inconclusive", "", nil), recs...)
		right := judgeOne(t, runJSON(t, 2, "matched", "CB-1", [][2]int{{1, 2}, {2, 1}}), recs...)
		wrong := judgeOne(t, runJSON(t, 2, "matched", "CB-1", [][2]int{{1, 1}, {2, 2}}), recs...)
		if !own {
			// The shared load only: B is A turned over, phases unclear is the answer.
			if !unclear.Expected.PhasesAlike || unclear.Expected.Kind != ExpectInconclusive || unclear.Verdict != Correct {
				t.Fatalf("shared only, inconclusive: %+v %s %s", unclear.Expected, unclear.Verdict, unclear.Note)
			}
		} else if unclear.Expected.PhasesAlike || unclear.Expected.Kind != ExpectMatch || unclear.Verdict != Undecided {
			t.Fatalf("own loads: %+v %s", unclear.Expected, unclear.Verdict)
		}
		if right.Verdict != Correct || wrong.Verdict != Wrong {
			t.Fatalf("own %v, matched: right %s, wrong %s (%s)", own, right.Verdict, wrong.Verdict, wrong.Note)
		}
	}
}

// A head of another number of phases is never compared by a run: not judged, not Missed.
func TestHeadOfOtherPhases(t *testing.T) {
	var run map[string]any
	if err := json.Unmarshal(runJSON(t, 2, "no_match", "", nil), &run); err != nil {
		t.Fatal(err)
	}
	head := run["devices"].([]any)[0].(map[string]any)
	chs := head["channels"].([]any)
	third := map[string]any{"channel": 3, "cable_end": chs[0].(map[string]any)["cable_end"]}
	head["channels"] = append(chs, third)
	b, _ := json.Marshal(run)
	heads := []Record{rec(h1, on("A.L1"), on("A.L2"), on("A.L3")), rec(h2, on("B.L1"), on("B.L2"))}
	tail := rec(t1, on("A.L1"), on("A.L2")) // two wires of CB-1's three
	v := judgeOne(t, b, append(heads, tail)...)
	if v.Expected.Kind != ExpectUnknown || v.Verdict != Unknown {
		t.Fatalf("other phases: %+v %s", v.Expected, v.Verdict)
	}
	if want := "CB-1 is 3-phase and DB-1 has 2 wires"; !strings.Contains(v.Expected.Why, want) {
		t.Fatalf("why %q, want %q", v.Expected.Why, want)
	}
}
