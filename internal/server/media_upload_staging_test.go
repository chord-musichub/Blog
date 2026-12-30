package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPendingMediaUploadPublishAndCancel(t *testing.T) {
	app := mediaWorkflowApp(t)
	app.store.users["other"] = User{Username: "other", Role: roleUser}
	sessionFor := func(username string) *http.Cookie {
		rec := httptest.NewRecorder()
		app.setSession(rec, username, false)
		return rec.Result().Cookies()[0]
	}
	owner, other := sessionFor("songline"), sessionFor("other")
	t.Cleanup(func() {
		app.mediaUploads.mu.Lock()
		defer app.mediaUploads.mu.Unlock()
		for id, upload := range app.mediaUploads.entries {
			app.mediaUploads.discard(id, upload)
		}
	})
	request := func(action, id, library string, body io.Reader, cookie *http.Cookie) *httptest.ResponseRecorder {
		params := url.Values{"action": {action}, "id": {id}, "library": {library}}
		req := httptest.NewRequest(http.MethodPost, "/admin/media?"+params.Encode(), body)
		req.AddCookie(cookie)
		req.Header.Set("X-Songline-Upload", "1")
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		res := httptest.NewRecorder()
		app.handleMediaLibrary(res, req)
		return res
	}
	start := func() string {
		t.Helper()
		res := request("upload-start", "", "admin", strings.NewReader("name=original.txt"), owner)
		var result struct{ ID string }
		if err := json.Unmarshal(res.Body.Bytes(), &result); res.Code != 200 || err != nil || len(result.ID) != 32 {
			t.Fatalf("start: %d %s %v", res.Code, res.Body.String(), err)
		}
		return result.ID
	}
	wantStatus := func(want int, res *httptest.ResponseRecorder) {
		t.Helper()
		if res.Code != want {
			t.Fatalf("want %d, got %d: %s", want, res.Code, res.Body.String())
		}
	}
	public := func(path string) *httptest.ResponseRecorder {
		res := httptest.NewRecorder()
		app.handlePublicMedia(res, httptest.NewRequest(http.MethodGet, path, nil))
		return res
	}

	id := start()
	wantStatus(409, request("upload-confirm", id, "admin", nil, owner))
	wantStatus(200, request("upload-content", id, "admin", strings.NewReader("original contents"), owner))
	wantStatus(404, public("/uploads/.pending-uploads/"+id))
	wantStatus(404, public("/uploads/admin/articles/confirmed.txt"))
	wantStatus(410, request("upload-confirm", id, "admin", nil, other))
	wantStatus(410, request("upload-confirm", id, "", nil, owner))
	existing := filepath.Join(app.userMediaDir("admin"), "articles", "confirmed.txt")
	writeMediaFixture(t, existing, "do not overwrite")
	wantStatus(409, request("upload-confirm", id, "admin", strings.NewReader("filename=confirmed&category=articles"), owner))
	got := public("/uploads/admin/articles/confirmed.txt")
	if got.Body.String() != "do not overwrite" {
		t.Fatalf("name conflict overwrote %q", got.Body.String())
	}
	first := request("upload-confirm", id, "admin", strings.NewReader("filename=renamed&category=articles"), owner)
	wantStatus(200, first)
	if !strings.Contains(first.Body.String(), "/write/admin/media?") {
		t.Fatalf("unexpected confirmation redirect: %s", first.Body.String())
	}
	if second := request("upload-confirm", id, "admin", strings.NewReader("filename=duplicate"), owner); second.Body.String() != first.Body.String() {
		t.Fatalf("confirmation must be idempotent: %d %s", second.Code, second.Body.String())
	}
	wantStatus(200, request("upload-cancel", id, "admin", nil, owner))
	if res := public("/uploads/admin/articles/renamed.txt"); res.Code != 200 || res.Body.String() != "original contents" {
		t.Fatalf("unexpected public media: %d %s", res.Code, res.Body.String())
	}
	if _, err := os.Stat(filepath.Join(app.pendingMediaDir(), id)); !os.IsNotExist(err) {
		t.Fatalf("temporary file remained after publication: %v", err)
	}

	// Current clients never pass a filename override. Equal original names
	// must get independent paths without losing the searchable label.
	for _, data := range []string{"one", "two"} {
		auto := start()
		wantStatus(200, request("upload-content", auto, "admin", strings.NewReader(data), owner))
		wantStatus(200, request("upload-confirm", auto, "admin", strings.NewReader("category=articles"), owner))
	}
	stored := map[string]bool{}
	for _, f := range app.categorizedMediaFiles("admin") {
		if f.DisplayName() == "original.txt" && strings.HasPrefix(f.Name, "articles/f") {
			stored[public(f.Path).Body.String()] = true
		}
	}
	if !stored["one"] || !stored["two"] {
		t.Fatalf("independent names or bytes lost: %+v", stored)
	}
	canceled := start()
	pr, pw := io.Pipe()
	finished := make(chan *httptest.ResponseRecorder, 1)
	go func() { finished <- request("upload-content", canceled, "admin", pr, owner) }()
	_, _ = pw.Write([]byte("first bytes"))
	wantStatus(200, request("upload-cancel", canceled, "admin", nil, owner))
	_ = pw.Close()
	wantStatus(410, <-finished)
	wantStatus(410, request("upload-confirm", canceled, "admin", nil, owner))
	if _, err := os.Stat(filepath.Join(app.pendingMediaDir(), canceled)); !os.IsNotExist(err) {
		t.Fatalf("temporary file remained after cancel: %v", err)
	}

	oversized := start()
	wantStatus(413, request("upload-content", oversized, "admin", strings.NewReader(strings.Repeat("x", 4097)), owner))
	wantStatus(410, request("upload-confirm", oversized, "admin", nil, owner))
}
