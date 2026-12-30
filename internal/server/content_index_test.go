package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestFixedArticleAndTags(t *testing.T) {
	app, owner, admin := publicationFixture(t)
	for _, a := range []Article{
		{ID: "one", Slug: "one", Status: stPublished, Tags: []string{"Linux", "Linux", "系统 设计", "C++"}},
		{ID: "two", Slug: "two", Status: stPublished, Tags: []string{"Linux", "C#", "site-notice"}},
		{ID: "hidden", Slug: "hidden", Status: stDraft, Tags: []string{"隐私信息"}},
	} {
		if err := app.store.SaveArticle(a); err != nil {
			t.Fatal(err)
		}
	}
	catalog := publishedTags(app.store.AllArticles())
	if len(catalog.popular) != 4 || catalog.popular[0] != "Linux" {
		t.Fatalf("private or protected tag leaked: %q", catalog.popular)
	}
	form := url.Values{"title": {"你好，世界"}, "body": {"hello"}, "tags": {"linux，LINUX；系统设计、C++,C#,站点公告,site-notice"}}
	w := httptest.NewRecorder()
	app.handleNewArticle(w, articleRequest(app, "POST", "/articles/new", form, owner))
	if w.Code != 303 {
		t.Fatalf("new article failed %d", w.Code)
	}
	a := app.store.ArticlesByAuthor(owner.Username)[0]
	if !slices.Equal(a.Tags, []string{"Linux", "系统 设计", "C++", "C#"}) || a.Slug != articleCode(a.ID) {
		t.Fatalf("unexpected article %+v", a)
	}
	form.Set("title", "完全不同的名字")
	form.Set("slug", "来自旧客户端")
	app.createOrUpdateArticle(httptest.NewRecorder(), articleRequest(app, "POST", "/articles/"+a.ID+"/edit", form, admin), a.ID, admin)
	after, _ := app.store.GetArticle(a.ID)
	if after.Slug != a.Slug || after.Title != form.Get("title") {
		t.Fatalf("unstable URL %+v", after)
	}
}

func TestArticleIndexRollbackAndStats(t *testing.T) {
	app, owner, _ := publicationFixture(t)
	a := Article{ID: "stable", Status: stPublished, Slug: "旧中文", Author: owner.Username, Title: "Hello", Body: "world"}
	if err := app.store.SaveArticle(a); err != nil {
		t.Fatal(err)
	}
	code := articleCode(a.ID)
	old := "/posts/旧中文/"
	short := "/posts/" + code + "/"
	encoded := (&url.URL{Path: old}).EscapedPath()
	if err := app.saveViews(map[string]int{old: 4, encoded: 7, short: 2}); err != nil {
		t.Fatal(err)
	}
	if err := app.runHugo(context.Background()); err != nil {
		t.Fatal(err)
	}
	handler := app.router()
	call := func(method, path string, status int) *httptest.ResponseRecorder {
		t.Helper()
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest(method, path, nil))
		if w.Code != status {
			t.Fatalf("%s %d %s", path, w.Code, w.Body)
		}
		return w
	}
	if loc := call("GET", encoded+"?from=old", 301).Header().Get("Location"); loc != short+"?from=old" {
		t.Fatal(loc)
	}
	call("GET", "/posts/no-such-post/", 404)
	for _, name := range []string{code, a.Slug} {
		if got := call("GET", "/md-source/"+name+".md", 200).Body.String(); got != "world" {
			t.Fatal(got)
		}
	}
	checkViews := func(method, path string, want int) {
		t.Helper()
		res := call(method, "/api/views?path="+url.QueryEscape(path), 200)
		var got viewAPIResponse
		if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil || got.Views != want {
			t.Fatalf("views %s want %d got %s", path, want, res.Body)
		}
	}
	checkViews("GET", short, 13)
	checkViews("POST", encoded, 14)
	checkViews("GET", old, 14)
	if err := os.WriteFile(filepath.Join(app.cfg.DataDir, "content", "legacy-urls"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	if err := app.runHugo(context.Background()); err != nil {
		t.Fatal(err)
	}
	if got := call(http.MethodHead, short, 302).Header().Get("Location"); got != encoded {
		t.Fatal(got)
	}
	checkViews("GET", short, 14)
	if err := app.store.SaveArticle(Article{ID: "occupied", Slug: code, Status: stPublished}); err != nil {
		t.Fatal(err)
	}
	if _, err := app.contentIndex(); err == nil {
		t.Fatal("short link collision accepted")
	}
}

func TestChineseArticleRealHugo(t *testing.T) {
	if os.Getenv("ARTICLE_REAL_HUGO") != "1" {
		t.Skip("opt-in Hugo integration")
	}
	repo, err := filepath.Abs("../..")
	if err != nil {
		t.Fatal(err)
	}
	app, owner, _ := publicationFixture(t)
	if err := os.Symlink(filepath.Join(repo, "frontend"), "frontend"); err != nil {
		t.Fatal(err)
	}
	app.cfg.HugoCommand = "hugo --minify --baseURL https://example.test/"
	app.cfg.HugoBuildTimeout = time.Minute
	a := Article{ID: "stable-test-id", Slug: "旧中文标题", Author: owner.Username, Title: "旧文章", Body: "旧正文", Status: stPublished, Tags: []string{"Linux", "linux", "系统设计"}, CreatedAt: time.Date(2025, 1, 1, 0, 0, 0, 0, time.UTC)}
	if err := app.store.SaveArticle(a); err != nil {
		t.Fatal(err)
	}
	original, err := os.ReadFile(runtimeDataPath(app.cfg.DataDir, "articles.json"))
	if err != nil {
		t.Fatal(err)
	}
	build := func() {
		t.Helper()
		if err := app.runHugo(context.Background()); err != nil {
			t.Fatal(err)
		}
	}
	build()
	code := articleCode(a.ID)
	read := func(path string) string {
		t.Helper()
		b, err := os.ReadFile(filepath.Join(app.cfg.PublicDir, path))
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	short := "/posts/" + code + "/"
	old := "/posts/" + a.Slug + "/"
	for _, path := range []string{old + "index.html", "posts/index.html", "index.xml", "sitemap.xml"} {
		if !strings.Contains(read(path), short) {
			t.Errorf("%s missing short link", path)
		}
	}
	html := read(short + "index.html")
	for _, expected := range []string{"songline:article:" + a.ID, "/md-source/" + code + ".md", "旧文章"} {
		if !strings.Contains(html, expected) {
			t.Errorf("missing %s", expected)
		}
	}
	if !regexp.MustCompile(`/posts/\?tag=t[a-f0-9]{12}`).MatchString(html) {
		t.Error("missing tag id")
	}
	if strings.Contains(read("sitemap.xml"), "旧中文标题") {
		t.Error("duplicate sitemap entry")
	}
	if data, err := os.ReadFile(runtimeDataPath(app.cfg.DataDir, "articles.json")); err != nil || string(data) != string(original) {
		t.Fatal("build altered stored article")
	}
	if err := os.WriteFile(filepath.Join(app.cfg.DataDir, "content", "legacy-urls"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	build()
	if !strings.Contains(read(old+"index.html"), "songline:article:"+a.ID) || !strings.Contains(read(short+"index.html"), "noindex") {
		t.Fatal("rollback failed")
	}
}
