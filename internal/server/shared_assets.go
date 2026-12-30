package server

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

// Shared source files are served before Hugo's first build. The public build
// copies the same files into /js and /css; no second source copy is maintained.
var sharedFiles = map[string]string{
	"/static/music-player.css":       "frontend/site/static/css/music-player.css",
	"/static/music-player.js":        "frontend/site/static/js/pages/home/music-player.js",
	"/static/audio-metadata.js":      "frontend/site/static/js/tools/audio-metadata.js",
	"/static/i18n.js":                "frontend/shared/js/i18n.js",
	"/static/i18n-catalog.json":      "frontend/shared/js/i18n-catalog.json",
	"/static/i18n.css":               "frontend/shared/css/i18n.css",
	"/static/markdown-renderer.js":   "frontend/shared/js/markdown-renderer.js",
	"/static/resource-readiness.js":  "frontend/shared/js/resource-readiness.js",
	"/static/music-navigation.js":    "frontend/shared/js/music-navigation.js",
	"/static/document-transition.js": "frontend/shared/js/document-transition.js",
}

func registerSharedAssets(mux *http.ServeMux) {
	for route, file := range sharedFiles {
		mux.HandleFunc(route, func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodGet && r.Method != http.MethodHead {
				http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
				return
			}
			w.Header().Set("Cache-Control", "public, no-cache")
			http.ServeFile(w, r, file)
		})
	}
}

// Keep the exact bytes used for the fingerprint for this release. Unversioned
// URLs (including imports from older pages) keep their normal revalidation.
type adminAsset struct {
	url  string
	body []byte
}

type adminAssets map[string]adminAsset

func loadAdminAssets() adminAssets {
	assets := adminAssets{}
	add := func(route, file string) {
		body, err := os.ReadFile(file)
		if err != nil {
			return
		}
		digest := sha256.Sum256(body)
		assets[route] = adminAsset{fmt.Sprintf("%s?v=%x", route, digest[:12]), body}
	}
	for route, file := range sharedFiles {
		add(route, file)
	}
	files, _ := filepath.Glob("frontend/admin/static/*")
	for _, file := range files {
		if ext := filepath.Ext(file); ext == ".css" || ext == ".js" {
			add("/static/"+filepath.Base(file), file)
		}
	}
	return assets
}

func (assets adminAssets) url(route string) string {
	if a, ok := assets[route]; ok {
		return a.url
	}
	return route
}

func (assets adminAssets) handler(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if a, ok := assets[r.URL.Path]; ok && (r.Method == http.MethodGet || r.Method == http.MethodHead) && r.URL.RequestURI() == a.url {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			http.ServeContent(w, r, r.URL.Path, time.Time{}, bytes.NewReader(a.body))
			return
		}
		next.ServeHTTP(w, r)
	})
}
