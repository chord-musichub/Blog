package server

import (
	"encoding/json"
	"log"
	"net/http"
	"net/url"
	"strings"
)

// viewAPIResponse 是公开阅读量接口的响应结构。
type viewAPIResponse struct {
	Path  string `json:"path"`
	Views int    `json:"views"`
}

func (app *App) viewsPath() string {
	return runtimeDataPath(app.cfg.DataDir, "views.json")
}

func cleanViewPath(raw string) string {
	v := strings.TrimSpace(raw)
	if v == "" {
		return ""
	}
	if strings.HasPrefix(v, "http://") || strings.HasPrefix(v, "https://") {
		if u, err := url.Parse(v); err == nil {
			v = u.Path
		}
	}
	if !strings.HasPrefix(v, "/") {
		v = "/" + v
	}
	if strings.Contains(v, "..") || strings.Contains(v, "\\") {
		return ""
	}
	if len(v) > 768 {
		return ""
	}
	return v
}

// Keep the old path as the counter key so a release rollback also sees
// new visits. Group encoded, decoded and short links without a bulk rewrite.
func (app *App) viewKey(path string) string {
	if idx := app.publicIndex.Load(); idx != nil && strings.HasPrefix(path, "/posts/") {
		decoded, err := url.PathUnescape(path)
		if err == nil {
			if key := idx.viewKeys[strings.TrimSuffix(decoded, "/")+"/"]; key != "" {
				return key
			}
		}
	}
	return path
}

func (app *App) saveViews(v map[string]int) error {
	return writeJSONFile(app.viewsPath(), v, 0600)
}

func (app *App) handleViewsAPI(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	path := cleanViewPath(r.URL.Query().Get("path"))
	if path == "" {
		http.Error(w, `{"error":"bad path"}`, http.StatusBadRequest)
		return
	}
	app.viewsMu.Lock()
	defer app.viewsMu.Unlock()

	views := map[string]int{}
	if err := readJSONFile(app.viewsPath(), &views); err != nil || views == nil {
		http.Error(w, `{"error":"read failed"}`, http.StatusInternalServerError)
		return
	}
	key := app.viewKey(path)
	total := views[key]
	if strings.HasPrefix(key, "/posts/") {
		for k, n := range views {
			if k != key && app.viewKey(k) == key {
				total += n
			}
		}
	}
	switch r.Method {
	case http.MethodGet:
		_ = json.NewEncoder(w).Encode(viewAPIResponse{Path: path, Views: total})
	case http.MethodPost:
		views[key]++
		total++
		if err := app.saveViews(views); err != nil {
			log.Printf("save views error: %v", err)
			http.Error(w, `{"error":"save failed"}`, http.StatusInternalServerError)
			return
		}
		_ = json.NewEncoder(w).Encode(viewAPIResponse{Path: path, Views: total})
	default:
		http.Error(w, `{"error":"method not allowed"}`, http.StatusMethodNotAllowed)
	}
}
