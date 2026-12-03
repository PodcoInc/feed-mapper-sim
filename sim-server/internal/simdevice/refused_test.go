package simdevice

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestAJoinRefusedForTooManyWaitingSaysSo(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusTooManyRequests)
	}))
	defer srv.Close()
	d := New(Config{MAC: "02-53-49-00-00-97", Power: true}, Env{WSURL: "ws" + strings.TrimPrefix(srv.URL, "http")})
	if e := d.join(); e != endRefused {
		t.Fatalf("join = %v, want endRefused", e)
	}
	if s := d.Snapshot(); s.State != "refused" || s.LastError != RefusedText {
		t.Fatalf("state %q, last error %q", s.State, s.LastError)
	}
}
