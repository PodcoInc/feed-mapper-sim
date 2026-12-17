package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"feed-mapper-sim/internal/sources"
	"feed-mapper-sim/internal/state"
)

// PATCH with other phases answers 422 sim_invalid "phases: set when the source is created"; other fields still save.
func TestPatchSourceRefusesOtherPhases(t *testing.T) {
	dir, err := state.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	st, err := sources.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.Create(sources.Source{Name: "F3", Phases: 3, RmsA: 30, Load: sources.Load{Kind: "constant"}}, ""); err != nil {
		t.Fatal(err)
	}
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.PATCH("/sim/v1/sources/:name", (&Server{Sources: st}).patchSource)
	patch := func(body string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodPatch, "/sim/v1/sources/F3", strings.NewReader(body)))
		return w
	}
	if w := patch(`{"phases":1}`); w.Code != http.StatusUnprocessableEntity ||
		!strings.Contains(w.Body.String(), `"code":"sim_invalid"`) ||
		!strings.Contains(w.Body.String(), "phases: set when the source is created") {
		t.Fatalf("phases 3→1: %d %s", w.Code, w.Body.String())
	}
	if w := patch(`{"phases":3,"rms_a":40}`); w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"rms_a":40`) {
		t.Fatalf("same phases: %d %s", w.Code, w.Body.String())
	}
}
