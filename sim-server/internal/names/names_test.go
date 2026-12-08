package names

import (
	"context"
	"errors"
	"slices"
	"sync/atomic"
	"testing"
	"time"
)

func ptr(s string) *string { return &s }

func TestNamesFollowTheServer(t *testing.T) {
	s := New()
	var told [][]string
	s.OnChange = func(m []string) { slices.Sort(m); told = append(told, m) }

	// Approved and named, approved without a name yet (null or ""), and one the server does not list.
	s.Set([]Device{{DeviceID: "A", Name: ptr("Panel 1")}, {DeviceID: "B", Name: nil}, {DeviceID: "C", Name: ptr("")}})
	if s.Name("A") != "Panel 1" || s.Name("B") != "" || s.Name("C") != "" || s.Name("D") != "" {
		t.Fatalf("names: A=%q B=%q C=%q D=%q", s.Name("A"), s.Name("B"), s.Name("C"), s.Name("D"))
	}
	// Renamed in the portal, B named, A unchanged next time.
	s.Set([]Device{{DeviceID: "A", Name: ptr("Panel 1 west")}, {DeviceID: "B", Name: ptr("Feeder 2")}})
	if s.Name("A") != "Panel 1 west" || s.Name("B") != "Feeder 2" {
		t.Fatalf("renamed: A=%q B=%q", s.Name("A"), s.Name("B"))
	}
	if ch := s.Set([]Device{{DeviceID: "A", Name: ptr("Panel 1 west")}, {DeviceID: "B", Name: ptr("Feeder 2")}}); len(ch) != 0 {
		t.Fatalf("nothing changed, yet told %v", ch)
	}
	// Gone from the list (retired or deleted): no name any more.
	s.Set([]Device{{DeviceID: "B", Name: ptr("Feeder 2")}})
	if s.Name("A") != "" {
		t.Fatalf("A kept %q after leaving the list", s.Name("A"))
	}
	want := [][]string{{"A"}, {"A", "B"}, {"A"}}
	if len(told) != len(want) {
		t.Fatalf("told %v, want %v", told, want)
	}
	for i := range want {
		if !slices.Equal(told[i], want[i]) {
			t.Fatalf("told %v, want %v", told, want)
		}
	}
}

func TestRunKeepsNamesWhenTheServerFails(t *testing.T) {
	s := New()
	var calls atomic.Int32
	fetch := func(context.Context) ([]Device, error) {
		switch calls.Add(1) {
		case 1:
			return []Device{{DeviceID: "A", Name: ptr("Panel 1")}}, nil
		case 2:
			return nil, errors.New("mapper-server not reachable")
		default:
			return []Device{{DeviceID: "A", Name: ptr("Panel 1 west")}}, nil
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { s.Run(ctx, 20*time.Millisecond, fetch); close(done) }()
	waitFor := func(what string, ok func() bool) {
		for i := 0; i < 200 && !ok(); i++ {
			time.Sleep(5 * time.Millisecond)
		}
		if !ok() {
			t.Fatalf("%s: calls %d, A=%q", what, calls.Load(), s.Name("A"))
		}
	}
	waitFor("first read", func() bool { return s.Name("A") == "Panel 1" })
	waitFor("failed read kept the name", func() bool { return calls.Load() >= 2 && s.Name("A") == "Panel 1" })
	waitFor("rename followed", func() bool { return s.Name("A") == "Panel 1 west" })
	cancel()
	<-done
}
