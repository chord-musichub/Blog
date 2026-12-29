package server

import (
	"net/http/httptest"
	"testing"
)

func TestStartupHealthSeparatesInitialBuildFromLiveness(t *testing.T) {
	for _, tc := range []struct {
		failed bool
		url    string
		status int
	}{
		{false, "/healthz?startup=1", 200},
		{true, "/healthz?startup=1", 503},
		{true, "/healthz", 200},
	} {
		app := &App{initialBuildFailed: tc.failed}
		w := httptest.NewRecorder()
		app.handleHealth(w, httptest.NewRequest("GET", tc.url, nil))
		if w.Code != tc.status {
			t.Fatalf("failed=%t %s: got %d, want %d", tc.failed, tc.url, w.Code, tc.status)
		}
	}
}
