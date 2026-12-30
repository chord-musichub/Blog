package server

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestSharedAssetsAreAvailableBeforeHugoBuild(t *testing.T) {
	previous, _ := os.Getwd()
	if err := os.Chdir(filepath.Join("..", "..")); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chdir(previous) })
	mux := http.NewServeMux()
	registerSharedAssets(mux)
	for route, file := range map[string]string{
		"/static/i18n.js":                "frontend/shared/js/i18n.js",
		"/static/i18n-catalog.json":      "frontend/shared/js/i18n-catalog.json",
		"/static/i18n.css":               "frontend/shared/css/i18n.css",
		"/static/markdown-renderer.js":   "frontend/shared/js/markdown-renderer.js",
		"/static/resource-readiness.js":  "frontend/shared/js/resource-readiness.js",
		"/static/document-transition.js": "frontend/shared/js/document-transition.js",
		"/static/music-navigation.js":    "frontend/shared/js/music-navigation.js",
		"/static/music-player.css":       "frontend/site/static/css/music-player.css",
		"/static/music-player.js":        "frontend/site/static/js/pages/home/music-player.js",
		"/static/audio-metadata.js":      "frontend/site/static/js/tools/audio-metadata.js",
	} {
		want, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(http.MethodGet, route, nil))
		if w.Code != 200 || !bytes.Equal(w.Body.Bytes(), want) {
			t.Fatalf("%s differs from shared source: %d", route, w.Code)
		}
		if w.Header().Get("Cache-Control") != "public, no-cache" {
			t.Fatal("shared assets must revalidate")
		}
		w = httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(http.MethodHead, route, nil))
		if w.Code != 200 || w.Body.Len() != 0 {
			t.Fatalf("HEAD %s", route)
		}
		w = httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(http.MethodPost, route, nil))
		if w.Code != 405 {
			t.Fatalf("POST %s = %d", route, w.Code)
		}
	}
}

func TestAdminAssetsCacheOnlyExactContentVersions(t *testing.T) {
	app, _, _ := publicationFixture(t)
	handler := app.router()
	for _, path := range []string{"/static/creator-center.css", "/static/admin-nav.js", "/static/i18n.js"} {
		versioned := app.assets.url(path)
		if path == versioned {
			t.Fatalf("unversioned asset %s", path)
		}
		for _, target := range []string{versioned, path, path + "?v=old"} {
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, httptest.NewRequest(http.MethodGet, target, nil))
			cached := w.Header().Get("Cache-Control") == "public, max-age=31536000, immutable"
			if cached != (target == versioned) || (cached && (w.Code != 200 || w.Body.Len() == 0)) {
				t.Fatalf("wrong cache policy for %s", target)
			}
		}
	}
}
