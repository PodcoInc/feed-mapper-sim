package verdict

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"feed-mapper-sim/internal/mapper"
	"feed-mapper-sim/internal/state"
)

// A run the simulated devices recorded nothing for (it failed before the
// capture) is listed too, unjudged, so the simulator's runs are the server's.
func TestDomainListsRunsTheDevicesNeverRecorded(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/domains/D/runs" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`[{"id":"r2","domain":"D","state":"failed","failure_reason":"prepare_failed","user":{"id":"amy"},"queued_at":"2026-12-03T10:00:00Z","tail_device_ids":["T1"]},
			{"id":"r1","domain":"D","state":"cancelled","user":{"id":"amy"},"queued_at":"2026-12-03T09:00:00Z","tail_device_ids":["T1"]}]`))
	}))
	defer srv.Close()
	dir, err := state.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	log, err := OpenLog(dir)
	if err != nil {
		t.Fatal(err)
	}
	s := &Service{Log: log, Mapper: mapper.New(srv.URL, "k"), cache: map[string]*RunVerdict{}}
	list, err := s.Domain(context.Background(), "D", 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 2 {
		t.Fatalf("%d runs, want both: %+v", len(list), list)
	}
	for _, sum := range list {
		if sum.Unjudged == "" || sum.Counts != nil {
			t.Fatalf("run %s: want unjudged, got %+v", sum.RunID, sum)
		}
	}
	if list[0].FailureReason == nil || *list[0].FailureReason != "prepare_failed" {
		t.Fatalf("the failure reason comes along: %+v", list[0])
	}
}
