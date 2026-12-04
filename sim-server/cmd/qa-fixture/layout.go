package main

import "fmt"

// The fixture's people: eight app users made for this site only.
var people = []user{
	{"qa-fx-1", "FX Ann"}, {"qa-fx-2", "FX Ben"}, {"qa-fx-3", "FX Cat"}, {"qa-fx-4", "FX Dan"},
	{"qa-fx-5", "FX Eve"}, {"qa-fx-6", "FX Fay"}, {"qa-fx-7", "FX Gus"}, {"qa-fx-8", "FX Hal"},
}

type user struct{ ID, Name string }

func person(id string) user {
	for _, p := range people {
		if p.ID == id {
			return p
		}
	}
	panic("no such fixture user " + id)
}

// line is one line on the site (a sim instance) and the cable ends on it.
type line struct {
	id, source string
	n          int
	seed       int64
	phases     int
	heads      []string
	tails      []string
	// conductors: which conductor each channel is clamped on (nil: 1, 2, 3 in order).
	conductors []int
}

// The site: one line (or two) for each state, with fixed seeds and sources whose answer does not
// change from run to run.
// Feeder-3P-2's phases differ in size and pair up every time (10 of 10 tries). Phases unclear is
// made sure, not left to chance: on CB-5 and DB-5 channels 1 and 2 are both on L1, so which goes
// with which cannot be told (8 of 8). Sources whose phases are only alike (S5B-P, Feeder-3P,
// VFD-2) came back either way from run to run.
var lines = []line{
	{"i1", "Feeder", 1, 9101, 1, []string{"CB-1"}, []string{"DB-1"}, nil},                 // ✓ matched
	{"i2", "Feeder", 2, 9202, 1, []string{"CB-2"}, []string{"DB-2"}, nil},                 // ? to confirm
	{"i3", "Feeder", 3, 9303, 1, []string{"CB-3"}, []string{"DB-3A", "DB-3B"}, nil},       // ! conflict in force
	{"i4", "Feeder-3P-2", 1, 9404, 3, []string{"CB-4"}, []string{"DB-4"}, nil},            // 3-phase ✓
	{"i5", "Feeder-3P-2", 2, 9505, 3, []string{"CB-5"}, []string{"DB-5"}, []int{1, 1, 2}}, // ≈ phases unclear
	{"i6", "S3-F1", 1, 9606, 1, []string{"CB-6A", "CB-6B"}, []string{"DB-6"}, nil},        // ≈ cannot tell
	{"i7", "Feeder", 4, 9707, 1, []string{"CB-7"}, []string{"DB-7"}, nil},                 // ↻ newer run
	{"i8", "Feeder", 5, 9808, 1, []string{"CB-8"}, []string{"DB-8A", "DB-8B"}, nil},       // ⇄ replaced
	{"i9", "Feeder", 6, 9909, 1, []string{"CB-9"}, []string{"DB-9"}, nil},                 // ⌫ cleared
	{"i10", "Feeder", 7, 10010, 1, []string{"CB-10"}, []string{"DB-10"}, nil},             // ✕ not right
	{"i11", "Feeder", 8, 10111, 1, []string{"CB-11"}, nil, nil},                           // a head with no tail
	{"i12", "S4-LONE", 1, 10212, 1, nil, []string{"DB-12"}, nil},                          // a tail with no head
}

// The CT every fixture device uses.
const ctModel = "FR050"

// end is one cable end with its own device.
type end struct {
	id, side, line string
	phases         int
	mac            string
}

// ends lists every cable end, heads first, each on its own device (02-46-58-… : "FX").
func ends() []end {
	var out []end
	n := 0
	add := func(id, side string, l line) {
		n++
		out = append(out, end{id: id, side: side, line: l.id, phases: l.phases, mac: fmt.Sprintf("02-46-58-00-00-%02X", n)})
	}
	for _, l := range lines {
		for _, h := range l.heads {
			add(h, "head", l)
		}
	}
	for _, l := range lines {
		for _, t := range l.tails {
			add(t, "tail", l)
		}
	}
	return out
}

func endByID(id string) end {
	for _, e := range ends() {
		if e.id == id {
			return e
		}
	}
	panic("no such fixture cable end " + id)
}

// The site's record for sim-server: its lines and terminals, laid out heads | lines | tails.
func siteBody(site string) map[string]any {
	on := true
	var inst, terms []map[string]any
	row := map[string]int{}
	for i, l := range lines {
		y := 44 + 90*float64(i)
		row[l.id] = i
		inst = append(inst, map[string]any{"id": l.id, "source": l.source, "n": l.n, "seed": l.seed, "on": on, "color": "#465fff", "x": 228, "y": y})
	}
	slots := func(l line) []map[string]any {
		var s []map[string]any
		for c := 1; c <= l.phases; c++ {
			k := c
			if l.conductors != nil {
				k = l.conductors[c-1]
			}
			s = append(s, map[string]any{"instance": l.id, "conductor": k})
		}
		return s
	}
	for _, l := range lines {
		for k, h := range l.heads {
			terms = append(terms, map[string]any{"id": h, "name": h, "side": "head", "channels": l.phases, "slots": slots(l), "x": 16, "y": 44 + 90*float64(row[l.id]) + 40*float64(k)})
		}
		for k, t := range l.tails {
			terms = append(terms, map[string]any{"id": t, "name": t, "side": "tail", "channels": l.phases, "slots": slots(l), "x": 450, "y": 44 + 90*float64(row[l.id]) + 40*float64(k)})
		}
	}
	return map[string]any{"external_id": site, "name": "QA Fixture", "instances": inst, "terminals": terms}
}

// step is one thing a person does in the app (or the portal's Clear).
type step struct {
	who, tail, do string
	note          string
}

// The story, in order. do: run | confirm | reject | replace | clear (the last four act on the
// tail's latest run).
var story = []step{
	{who: "qa-fx-1", tail: "DB-1", do: "run"},
	{who: "qa-fx-1", tail: "DB-1", do: "confirm"},
	{who: "qa-fx-2", tail: "DB-2", do: "run"},
	{who: "qa-fx-3", tail: "DB-3A", do: "run"},
	{who: "qa-fx-3", tail: "DB-3A", do: "confirm"},
	{who: "qa-fx-4", tail: "DB-3B", do: "run"},
	{who: "qa-fx-4", tail: "DB-4", do: "run"},
	{who: "qa-fx-4", tail: "DB-4", do: "confirm"},
	{who: "qa-fx-5", tail: "DB-5", do: "run"},
	{who: "qa-fx-5", tail: "DB-6", do: "run"},
	{who: "qa-fx-6", tail: "DB-7", do: "run"},
	{who: "qa-fx-6", tail: "DB-7", do: "run"},
	{who: "qa-fx-6", tail: "DB-7", do: "confirm"},
	{who: "qa-fx-7", tail: "DB-8A", do: "run"},
	{who: "qa-fx-7", tail: "DB-8A", do: "confirm"},
	{who: "qa-fx-8", tail: "DB-8B", do: "run"},
	{who: "qa-fx-8", tail: "DB-8B", do: "replace", note: "QA fixture: DB-8B takes CB-8 over from DB-8A"},
	{who: "qa-fx-8", tail: "DB-9", do: "run"},
	{who: "qa-fx-8", tail: "DB-9", do: "confirm"},
	{who: "qa-fx-8", tail: "DB-9", do: "clear", note: "QA fixture: cleared in Feed Portal"},
	{who: "qa-fx-2", tail: "DB-10", do: "run"},
	{who: "qa-fx-2", tail: "DB-10", do: "reject", note: "QA fixture: not right"},
	{who: "qa-fx-6", tail: "DB-12", do: "run"},
}

// The installer of every head.
const headInstaller = "qa-fx-1"

// The tail's installer: whoever runs it first.
func installer(tail string) string {
	for _, s := range story {
		if s.tail == tail {
			return s.who
		}
	}
	return headInstaller
}

// want is how each tail must read on the Results board once the story is told. A replaced,
// cleared or rejected result leaves the board on the run's own answer, with the flag beside it.
type want struct {
	status, reason, matched string
	flag                    string // "", replaced, cleared, rejected
}

var wants = map[string]want{
	"DB-1":  {status: "matched", matched: "CB-1"},
	"DB-2":  {status: "suggested", matched: "CB-2"},
	"DB-3A": {status: "matched", matched: "CB-3"},
	"DB-3B": {status: "conflict", matched: "CB-3"},
	"DB-4":  {status: "matched", matched: "CB-4"},
	"DB-5":  {status: "inconclusive", reason: "channel_ambiguous"},
	"DB-6":  {status: "inconclusive", reason: "ambiguous"},
	"DB-7":  {status: "matched", matched: "CB-7"},
	"DB-8A": {status: "conflict", matched: "CB-8", flag: "replaced"},
	"DB-8B": {status: "matched", matched: "CB-8"},
	"DB-9":  {status: "suggested", matched: "CB-9", flag: "cleared"},
	"DB-10": {status: "no_match", flag: "rejected"},
	"DB-12": {status: "no_match"},
}
