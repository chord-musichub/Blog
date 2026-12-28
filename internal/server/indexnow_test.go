package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

const indexOrigin = "https://blog.example.org"

func TestIndexNowOnlyCurrent(t *testing.T) {
	root := t.TempDir()
	current := filepath.Join(root, "current")
	stable := filepath.Join(root, "releases", "a")
	next := filepath.Join(root, "releases", "b")
	for _, d := range []string{stable, next} {
		if err := os.MkdirAll(d, 0755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink(stable, current); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		root, addr, mode string
		want             bool
	}{
		{root, ":8080", "", false}, {root, ":8080", "true", true}, {current, ":8080", "", true}, {stable, ":8080", "auto", true},
		{stable, ":8080", "false", false}, {next, ":8080", "true", false}, {current, "127.0.0.1:8081", "true", false},
	} {
		if indexNowEnabled(tc.root, tc.addr, tc.mode) != tc.want {
			t.Errorf("unexpected enabled state: %+v", tc)
		}
	}
	for _, origin := range []string{"", "/", "http://localhost", "http://127.0.0.1", "https://test.local", "https://user@example.org", "https://example.org/path"} {
		if _, err := indexNowOrigin(origin); err == nil {
			t.Errorf("accepted %q", origin)
		}
	}
}

func writeIndexFile(t *testing.T, dir, name, content string) {
	t.Helper()
	file := filepath.Join(dir, name)
	if err := os.MkdirAll(filepath.Dir(file), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(content), 0644); err != nil {
		t.Fatal(err)
	}
}

func queuedState(t *testing.T, q *indexNow) indexNowState {
	t.Helper()
	var state indexNowState
	if err := readJSONFile(q.file, &state); err != nil {
		t.Fatal(err)
	}
	return state
}

func TestIndexNowQueue(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(t.TempDir(), "indexnow.json")
	writeIndexFile(t, dir, "sitemap.xml", `<urlset><url><loc>https://blog.example.org/</loc></url><url><loc>https://blog.example.org/posts/中文/</loc></url>
 <url><loc>https://blog.example.org/tags/</loc></url><url><loc>https://blog.example.org/write/</loc></url>
 <url><loc>https://outside.example.org/</loc></url><url><loc>https://blog.example.org/%2e%2e/</loc></url></urlset>`)
	writeIndexFile(t, dir, "tags/index.html", `<meta name=robots content="noindex,follow">`)
	writeIndexFile(t, dir, "posts/中文/index.html", "one")
	writeIndexFile(t, dir, "index.html", "main?v=deadbee-0123456789abcdef")
	var delay time.Duration
	timer := func(d time.Duration, _ func()) *time.Timer { delay = d; return nil }
	requests := make(chan indexNowRequest, 10)
	status := 429
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" || r.Header.Get("Content-Type") != "application/json; charset=utf-8" {
			t.Errorf("unexpected request: %v", r.Header)
		}
		var req indexNowRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Error(err)
		}
		requests <- req
		if status == 429 {
			w.Header().Set("Retry-After", "120")
		}
		w.WriteHeader(status)
	}))
	defer api.Close()
	q := &indexNow{file: file, endpoint: api.URL, after: timer}
	publish := func() {
		t.Helper()
		if err := q.publish(dir, indexOrigin, "/write"); err != nil {
			t.Fatal(err)
		}
	}
	publish()
	state := queuedState(t, q)
	if len(state.Pages) != 2 || len(state.Pending) != 1 || !state.Pending["/"] || delay != 3*time.Second {
		t.Fatalf("bad initial queue: %+v", state)
	}
	keyPath := filepath.Join(dir, state.Key+".txt")
	if key, err := os.ReadFile(keyPath); err != nil || string(key) != state.Key {
		t.Fatal("bad verification file", err)
	}
	q.flush()
	first := <-requests
	if first.Host != "blog.example.org" || first.Key != state.Key || first.KeyLocation != indexOrigin+"/"+state.Key+".txt" || !reflect.DeepEqual(first.URLs, []string{indexOrigin + "/"}) {
		t.Fatal("incorrect payload", first)
	}
	if delay != 2*time.Minute || !queuedState(t, q).Pending["/"] {
		t.Fatal("lost retry")
	}
	status = 202
	q.flush()
	<-requests
	if q.scheduled || len(queuedState(t, q).Pending) != 0 {
		t.Fatal("accepted URLs rescheduled")
	}
	if err := os.Remove(keyPath); err != nil {
		t.Fatal(err)
	}
	writeIndexFile(t, dir, "index.html", "main?v=abcdeff-abcdef0123456789")
	publish()
	if q.scheduled {
		t.Fatal("asset token change notified")
	}
	if _, err := os.Stat(keyPath); err != nil {
		t.Fatal("key not restored")
	}
	writeIndexFile(t, dir, "posts/中文/index.html", "two")
	publish()
	writeIndexFile(t, dir, "posts/中文/index.html", "three")
	publish()
	status = 403
	q.flush()
	req := <-requests
	if len(req.URLs) != 1 || req.URLs[0] != indexOrigin+"/posts/%E4%B8%AD%E6%96%87/" || q.scheduled {
		t.Fatal("unexpected submission", req)
	}
	q = &indexNow{file: file, endpoint: api.URL, after: timer}
	publish()
	if !q.scheduled || len(queuedState(t, q).Pending) != 1 {
		t.Fatal("lost pending change on restart")
	}
	status = 200
	q.flush()
	<-requests
	writeIndexFile(t, dir, "sitemap.xml", "<urlset/>")
	if q.publish(dir, indexOrigin, "/write") == nil || len(queuedState(t, q).Pages) != 2 {
		t.Fatal("empty sitemap shouldn't erase known pages")
	}
}

func TestIndexNowRealHugo(t *testing.T) {
	if _, err := exec.LookPath("hugo"); err != nil {
		t.Skip("Hugo unavailable")
	}
	frontend, err := filepath.Abs("../../frontend")
	if err != nil {
		t.Fatal(err)
	}
	app, owner, _ := publicationFixture(t)
	if err := copyHugoWorkspaceTree(frontend, "frontend"); err != nil {
		t.Fatal(err)
	}
	app.cfg.HugoCommand = "hugo --minify"
	app.cfg.PublicSiteURL = indexOrigin
	app.cfg.HugoBuildTimeout = time.Minute
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) }))
	defer api.Close()
	q := &indexNow{file: runtimeDataPath(app.cfg.DataDir, "indexnow.json"), endpoint: api.URL, after: func(time.Duration, func()) *time.Timer { return nil }}
	app.indexNow = q
	build := func() {
		t.Helper()
		if err := app.runHugo(context.Background()); err != nil {
			t.Fatal(err)
		}
	}
	build()
	state := queuedState(t, q)
	if !state.Pending["/"] || len(state.Pages) < 3 {
		t.Fatalf("missing real pages: %d", len(state.Pages))
	}
	t.Logf("initial snapshot: %d public pages", len(state.Pages))
	checkStatus := func(label string) {
		t.Helper()
		out := httptest.NewRecorder()
		app.handleSiteSettings(out, articleRequest(app, "GET", "/admin/site", nil, owner))
		if out.Code != 200 || !strings.Contains(out.Body.String(), label) || strings.Contains(out.Body.String(), state.Key) {
			t.Fatalf("bad admin status %q", label)
		}
	}
	checkStatus("待推送网址")
	q.flush()
	checkStatus("上次接收时间")
	writeIndexFile(t, app.cfg.DataDir, "build.json", `{"asset_version":"abcdef1"}`)
	build()
	if q.scheduled {
		t.Fatalf("identical build resubmitted %v", queuedState(t, q).Pending)
	}
	form := url.Values{"home_title": {"Changed home"}, "description": {"New description"}, "share_image": {"/uploads/card.jpg"}}
	res := httptest.NewRecorder()
	app.handleSiteSettings(res, articleRequest(app, "POST", "/admin/site", form, owner))
	if res.Code != 303 || !queuedState(t, q).Pending["/"] {
		t.Fatalf("site update missed: %v", res.Header())
	}
	q.flush()
	article := Article{ID: "one", Title: "Title", Body: "Article", Slug: "one", Author: owner.Username, Status: stDraft, CreatedAt: time.Now()}
	save := func() {
		t.Helper()
		if err := app.store.SaveArticle(article); err != nil {
			t.Fatal(err)
		}
		build()
	}
	save()
	if q.scheduled {
		t.Fatalf("draft triggered submission %v", queuedState(t, q).Pending)
	}
	article.Status = stPublished
	save()
	if !queuedState(t, q).Pending["/posts/one/"] {
		t.Fatal("publish not detected")
	}
	q.flush()
	article.Body = "Updated body"
	save()
	if !queuedState(t, q).Pending["/posts/one/"] {
		t.Fatal("body change missed")
	}
	q.flush()
	if err := app.archivePublication("one"); err != nil {
		t.Fatal(err)
	}
	article.Slug = "two"
	save()
	pending := queuedState(t, q).Pending
	if !pending["/posts/one/"] || !pending["/posts/two/"] {
		t.Fatalf("rename missed: %v", pending)
	}
	q.flush()
	if err := app.archivePublication("two"); err != nil {
		t.Fatal(err)
	}
	article.Status = stDeleted
	save()
	if !queuedState(t, q).Pending["/posts/two/"] {
		t.Fatal("deletion missed")
	}
	q.flush()
	app.cfg.HugoCommand = "hugo --invalid-option"
	if app.runHugo(context.Background()) == nil || q.scheduled {
		t.Fatal("invalid build scheduled a notification")
	}
}

func TestIndexNowBatchLimit(t *testing.T) {
	state := indexNowState{Origin: indexOrigin, Key: strings.Repeat("a", 32), Pending: map[string]bool{}}
	for i := 0; i < 10001; i++ {
		state.Pending[fmt.Sprintf("/posts/%d/", i)] = true
	}
	req, err := state.batch()
	if err != nil || len(req.URLs) != 10000 {
		t.Fatal("batch limit", err)
	}
}

func TestIndexNowNewEditDuringSubmission(t *testing.T) {
	dir := t.TempDir()
	writeIndexFile(t, dir, "sitemap.xml", "<urlset><url><loc>"+indexOrigin+"/</loc></url></urlset>")
	writeIndexFile(t, dir, "index.html", "before")
	started := make(chan struct{}, 1)
	release := make(chan struct{})
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started <- struct{}{}
		<-release
		w.WriteHeader(200)
	}))
	defer api.Close()
	q := &indexNow{file: filepath.Join(t.TempDir(), "state.json"), endpoint: api.URL, after: func(time.Duration, func()) *time.Timer { return nil }}
	if err := q.publish(dir, indexOrigin, "/write"); err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() { defer close(done); q.flush() }()
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		close(release)
		t.Fatal("submission never started")
	}
	writeIndexFile(t, dir, "index.html", "after")
	err := q.publish(dir, indexOrigin, "/write")
	close(release)
	<-done
	if err != nil || !q.scheduled || !queuedState(t, q).Pending["/"] {
		t.Fatal("stale acknowledgement cleared new edit", err)
	}
	q.flush()
	if q.scheduled || len(queuedState(t, q).Pending) > 0 {
		t.Fatal("new edit not acknowledged")
	}
}
