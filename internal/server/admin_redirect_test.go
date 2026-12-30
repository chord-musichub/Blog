package server

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestAdminActionReturnsToItsSection(t *testing.T) {
	app, owner, admin := publicationFixture(t)
	handler := app.router()
	post := func(actor User, endpoint string, form url.Values, section, expected string) {
		t.Helper()
		r := articleRequest(app, http.MethodPost, endpoint+"?section=wrong&return=https://example.invalid/", form, actor)
		r.Header.Set("Referer", "https://example.invalid/")
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		target, err := w.Result().Location()
		if err != nil || w.Code != http.StatusSeeOther {
			t.Fatalf("%s: %v, status %d, %s", endpoint, err, w.Code, w.Body)
		}
		path := "/write/admin"
		if section == "" {
			path = "/write/"
		}
		if target.Host != "" || target.Path != path || target.Fragment != section || target.Query().Get("section") != section ||
			!strings.Contains(target.Query().Get("msg"), expected) {
			t.Fatalf("%s: unexpected redirect %q", endpoint, target)
		}
	}
	post(admin, "/users/new", url.Values{"username": {"alice"}, "password": {"test-secret"}}, "users", "作者已创建")
	post(admin, "/users/alice/reset", url.Values{"password": {"x"}}, "users", "密码至少")
	post(admin, "/users/alice/toggle", nil, "users", "用户状态已更新")
	post(admin, "/users/unknown/reset", nil, "users", "用户不存在")
	app.store.resets["request"] = PasswordResetRequest{ID: "request", Username: "alice", Status: "pending"}
	post(admin, "/admin/password-requests/request/reject", nil, "password-requests", "已拒绝")
	post(admin, "/admin/password-requests/request/approve", nil, "password-requests", "申请已处理")
	post(admin, "/admin/messages/unknown/delete", nil, "messages", "留言")
	a := Article{ID: "article", Slug: "article", Title: "test", Body: "body", Author: owner.Username, Status: stDraft}
	if err := app.store.SaveArticle(a); err != nil {
		t.Fatal(err)
	}
	post(owner, "/articles/article/submit", nil, "", "已提交审核")
	post(admin, "/articles/article/reject", nil, "reviews", "已退回")
	post(owner, "/articles/article/delete", nil, "", "文章已删除")
	a.Author = admin.Username
	if err := app.store.SaveArticle(a); err != nil {
		t.Fatal(err)
	}
	post(owner, "/articles/article/delete", nil, "reviews", "文章已删除")
	for _, section := range []string{"", "reviews"} {
		if err := app.store.SaveArticle(a); err != nil {
			t.Fatal(err)
		}
		post(admin, "/articles/article/delete", url.Values{"from": {section}}, section, "文章已删除")
	}
}

func TestEditorPreservesChangesAndOrigin(t *testing.T) {
	app, _, admin := publicationFixture(t)
	for _, id := range []string{"first", "other"} {
		if err := app.store.SaveArticle(Article{ID: id, Slug: id, Author: admin.Username, Title: "Original", Body: "Before", Status: stPending}); err != nil {
			t.Fatal(err)
		}
	}
	handler := app.router()
	request := func(method, path string, fields url.Values) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, articleRequest(app, method, path, fields, admin))
		return w
	}
	const path = "/articles/first/edit"
	form := url.Values{"title": {"New title"}, "body": {"Keep this text"}, "slug": {"other"}, "from": {"reviews"}}
	failed := request("POST", path, form)
	for _, text := range []string{`data-validation-error="slug"`, "New title", "Keep this text", `href="/write/admin#reviews"`, `name="from" value="reviews"`} {
		if !strings.Contains(failed.Body.String(), text) {
			t.Fatalf("missing %q on validation error, status %d", text, failed.Code)
		}
	}
	if a, _ := app.store.GetArticle("first"); a.Title != "Original" || a.Status != stPending {
		t.Fatal("invalid submission modified stored article")
	}
	form.Set("slug", "unique")
	for from, back := range map[string]string{"reviews": "/write/admin#reviews", "": "/write/#manuscripts"} {
		form.Set("from", from)
		saved := request("POST", path, form)
		url, err := saved.Result().Location()
		if err != nil || url.Path != "/write"+path || url.Query().Get("from") != from {
			t.Fatalf("save lost origin: %v %v", url, err)
		}
		editor := request("GET", path+"?"+url.RawQuery, nil)
		if !strings.Contains(editor.Body.String(), `href="`+back+`"`) {
			t.Fatalf("expected return to %s", back)
		}
	}
}
