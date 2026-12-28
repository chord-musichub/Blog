package server

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/xml"
	"errors"
	"log"
	"net"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Production and the candidate share DATA_DIR. Only current may update the queue.
func indexNowEnabled(root, addr, mode string) bool {
	if _, port, _ := net.SplitHostPort(addr); port == "8081" {
		return false
	}
	mode = strings.ToLower(strings.TrimSpace(mode))
	if mode != "" && mode != "auto" && mode != "true" && mode != "1" {
		return false
	}
	resolved, err := filepath.EvalSymlinks(root)
	if err != nil {
		return false
	}
	root = resolved
	if filepath.Base(filepath.Dir(root)) != "releases" {
		return mode == "true" || mode == "1"
	}
	current, err := os.Stat(filepath.Join(filepath.Dir(root), "..", "current"))
	here, hereErr := os.Stat(root)
	return err == nil && hereErr == nil && os.SameFile(current, here)
}

type indexNow struct {
	mu            sync.Mutex
	file          string
	scheduled     bool
	prepareFailed bool
	failures      int
	endpoint      string
	after         func(time.Duration, func()) *time.Timer
}

// A missing path in Pages with a pending notification represents a removal.
type indexNowState struct {
	Origin   string            `json:"origin"`
	Key      string            `json:"key"`
	Pages    map[string]string `json:"pages"`
	Pending  map[string]bool   `json:"pending"`
	Accepted time.Time         `json:"accepted"`
}

var (
	indexNowKey   = regexp.MustCompile("^[a-f0-9]{32}$")
	assetStamp    = regexp.MustCompile(`[?]v=(dev|[0-9a-f]{7,64})-[0-9a-f]{16}`)
	robotsNoIndex = regexp.MustCompile(`(?i)<meta\s+[^>]*name=["']?robots\b[^>]*\bnoindex\b`)
)

func indexNowOrigin(raw string) (string, error) {
	origin, err := settingsURL(raw, true)
	if err != nil || origin == "" {
		return "", errors.New("missing or invalid public origin")
	}
	u, _ := url.Parse(origin)
	host := strings.ToLower(u.Hostname())
	if !strings.Contains(host, ".") || net.ParseIP(host) != nil || u.Port() != "" ||
		strings.HasSuffix(host, ".localhost") || strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".internal") {
		return "", errors.New("IndexNow requires a public domain")
	}
	return origin, nil
}

// Read only rendered pages in Hugo's public sitemap, never drafts or runtime files.
func indexNowPages(dir, origin, admin string) (map[string]string, error) {
	data, err := os.ReadFile(filepath.Join(dir, "sitemap.xml"))
	if err != nil {
		return nil, err
	}
	var sitemap struct {
		XMLName xml.Name `xml:"urlset"`
		URLs    []string `xml:"url>loc"`
	}
	if err = xml.Unmarshal(data, &sitemap); err != nil {
		return nil, err
	}
	pages := make(map[string]string, len(sitemap.URLs))
	for _, raw := range sitemap.URLs {
		u, err := url.Parse(strings.TrimSpace(raw))
		if err != nil || u.User != nil || u.Scheme+"://"+u.Host != origin || u.RawQuery != "" || u.Fragment != "" ||
			(u.Path != "/" && path.Clean(u.Path)+"/" != u.Path) || strings.Contains(u.Path, "\\") {
			continue
		}
		if (admin != "" && strings.HasPrefix(u.Path, admin+"/")) || strings.HasPrefix(u.Path, "/api/") || strings.HasPrefix(u.Path, "/write/") {
			continue
		}
		html, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(u.Path), "index.html"))
		if err != nil {
			return nil, err
		}
		head, _, _ := bytes.Cut(html, []byte("</head>"))
		if robotsNoIndex.Match(head) {
			continue
		}
		// A deploy changes the cache token even when no page content changed.
		if stamp := assetStamp.Find(head); stamp != nil {
			html = bytes.ReplaceAll(html, stamp, []byte("?v="))
		}
		digest := sha256.Sum256(html)
		pages[(&url.URL{Path: u.Path}).EscapedPath()] = hex.EncodeToString(digest[:])
	}
	if pages["/"] == "" {
		return nil, errors.New("public homepage missing from sitemap")
	}
	return pages, nil
}

func (q *indexNow) publish(dir, rawOrigin, admin string) error {
	origin, err := indexNowOrigin(rawOrigin)
	if err != nil {
		return err
	}
	pages, err := indexNowPages(dir, origin, admin)
	if err != nil {
		return err
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	var state indexNowState
	if err := readJSONFile(q.file, &state); err != nil {
		return err
	}
	first := state.Origin != origin
	if first {
		key := make([]byte, 16)
		if _, err := rand.Read(key); err != nil {
			return err
		}
		// Establish a baseline without broadcasting the entire archive on install.
		state = indexNowState{Origin: origin, Key: hex.EncodeToString(key), Pending: map[string]bool{"/": true}}
	}
	if !indexNowKey.MatchString(state.Key) || state.Pending == nil {
		return errors.New("invalid IndexNow state")
	}
	// Hugo --cleanDestinationDir can remove this file on every build.
	keyPath := filepath.Join(dir, state.Key+".txt")
	if current, err := os.ReadFile(keyPath); err != nil || string(current) != state.Key {
		if err := os.WriteFile(keyPath, []byte(state.Key), 0644); err != nil {
			return err
		}
	}
	changed := first
	if !first {
		for p, h := range pages {
			if state.Pages[p] != h {
				state.Pending[p] = true
				changed = true
			}
		}
		for p := range state.Pages {
			if _, ok := pages[p]; !ok {
				state.Pending[p] = true
				changed = true
			}
		}
	}
	if changed {
		state.Pages = pages
		if err := writeJSONFile(q.file, state, 0600); err != nil {
			return err
		}
	}
	if len(state.Pending) > 0 && !q.scheduled {
		q.scheduled = true
		q.failures = 0
		q.after(3*time.Second, q.flush)
	}
	return nil
}

func (app *App) notifyIndexNow(origin string) {
	if app.indexNow == nil {
		return
	}
	dir, err := app.absolutePublicDir()
	if err == nil {
		err = app.indexNow.publish(dir, origin, app.cfg.AdminBasePath)
	}
	app.indexNow.mu.Lock()
	app.indexNow.prepareFailed = err != nil
	app.indexNow.mu.Unlock()
	if err != nil {
		log.Printf("IndexNow: cannot prepare public URLs: %v", err)
	}
}

// Only expose a summary to the owner. Never embed the verification key or URL list.
type indexNowStatus struct{ Label, Detail string }

func (q *indexNow) status() *indexNowStatus {
	if q == nil {
		return nil
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	var s indexNowState
	if q.prepareFailed || readJSONFile(q.file, &s) != nil || s.Key == "" {
		return &indexNowStatus{Label: "推送未就绪，请检查域名和构建日志"}
	}
	if len(s.Pending) > 0 {
		label := "待推送网址"
		if !q.scheduled {
			label = "等待下次构建重试"
		}
		return &indexNowStatus{Label: label, Detail: strconv.Itoa(len(s.Pending))}
	}
	return &indexNowStatus{Label: "上次接收时间", Detail: s.Accepted.Local().Format("2006-01-02 15:04 MST")}
}
