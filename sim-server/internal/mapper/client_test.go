package mapper

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

// Results asks for the domain's results with the mapping key and passes the
// body on as it is; an error status comes back as an HTTPError.
func TestResultsPassesTheListOn(t *testing.T) {
	var path, auth string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path, auth = r.URL.EscapedPath(), r.Header.Get("Authorization")
		if r.URL.Path == "/api/v1/domains/GONE/results" {
			http.Error(w, `{"code":"not_found"}`, http.StatusNotFound)
			return
		}
		_, _ = w.Write([]byte(`{"domain":"QA 1","ends":[]}`))
	}))
	defer srv.Close()
	c := New(srv.URL, "KEY")

	raw, err := c.Results(context.Background(), "QA 1")
	if err != nil {
		t.Fatal(err)
	}
	if string(raw) != `{"domain":"QA 1","ends":[]}` {
		t.Fatalf("body = %s", raw)
	}
	if path != "/api/v1/domains/QA%201/results" || auth != "Bearer KEY" {
		t.Fatalf("asked %s with %q", path, auth)
	}

	_, err = c.Results(context.Background(), "GONE")
	var he *HTTPError
	if !errors.As(err, &he) || he.Status != http.StatusNotFound {
		t.Fatalf("err = %v", err)
	}
}
