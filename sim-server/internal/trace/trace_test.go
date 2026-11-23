package trace

import "testing"

func TestRingAndSubscribe(t *testing.T) {
	h := New(3)
	for i := 0; i < 5; i++ {
		h.Publish(Entry{Kind: "k"})
	}
	backlog, ch, cancel := h.Subscribe(3)
	defer cancel()
	if len(backlog) != 2 || backlog[0].Seq != 4 || backlog[1].Seq != 5 {
		t.Fatalf("backlog %+v", backlog)
	}
	h.Publish(Entry{Kind: "new"})
	if e := <-ch; e.Seq != 6 || e.Kind != "new" {
		t.Fatalf("got %+v", e)
	}
}

func TestSlowSubscriberDropped(t *testing.T) {
	h := New(10)
	_, ch, cancel := h.Subscribe(0)
	defer cancel()
	for i := 0; i < 600; i++ {
		h.Publish(Entry{Kind: "k"})
	}
	n := 0
	for range ch {
		n++
	}
	if n != 512 {
		t.Fatalf("got %d before the channel closed", n)
	}
}
