package server

import (
	"fmt"
	"log"
	"net/http"
	"os"
	"sort"
)

// 后台审核、用户管理、文章上传删除与清理路由。

type articleAuthorGroup struct {
	Username    string
	DisplayName string
	Articles    []Article
}

// The normal browser follows the fragment, but a fetch-based music session
// receives a fragment-free response URL. Keep the same server-selected tab in
// the query string for both navigation modes.
func (app *App) redirectAdminSection(w http.ResponseWriter, r *http.Request, section, message string) {
	app.redirect(w, r, "/admin?msg="+urlMsg(message)+"&section="+section+"#"+section, http.StatusSeeOther)
}

func articleGroupsByAuthor(articles []Article, users []User, include func(User) bool) []articleAuthorGroup {
	byName := make(map[string]User, len(users))
	for _, user := range users {
		byName[user.Username] = user
	}
	groups := make(map[string][]Article)
	for _, article := range articles {
		user, ok := byName[article.Author]
		if ok && !include(user) {
			continue
		}
		groups[article.Author] = append(groups[article.Author], article)
	}
	result := make([]articleAuthorGroup, 0, len(groups))
	for username, grouped := range groups {
		user := byName[username]
		displayName := user.DisplayName
		if displayName == "" {
			displayName = username
		}
		result = append(result, articleAuthorGroup{Username: username, DisplayName: displayName, Articles: grouped})
	}
	sort.Slice(result, func(i, j int) bool { return result[i].DisplayName < result[j].DisplayName })
	return result
}

func (app *App) handleAdmin(w http.ResponseWriter, r *http.Request) {
	u, _ := app.currentUser(r)
	users := app.store.Users()
	articles := app.store.AllArticles()
	include := func(User) bool { return true }
	if isOwner(u) {
		// 自己的创作留在首页，成员和管理员的稿件均可代管。
		include = func(user User) bool { return user.Username != u.Username }
	}
	app.renderPage(w, r, "admin.html", map[string]any{
		"User":           u,
		"ArticleGroups":  articleGroupsByAuthor(articles, users, include),
		"Users":          users,
		"Messages":       app.adminMessages(),
		"PasswordResets": app.store.PasswordResetRequests(),
		"Flash":          r.URL.Query().Get("msg"),
		"Workspace":      "admin",
	})
}

func (app *App) handleNewUser(w http.ResponseWriter, r *http.Request) {
	u, _ := app.currentUser(r)
	if r.Method == http.MethodGet {
		app.renderPage(w, r, "new_user.html", map[string]any{"User": u})
		return
	}
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", 405)
		return
	}
	if err := r.ParseForm(); err != nil {
		http.Error(w, "bad request", 400)
		return
	}
	err := app.store.CreateUser(r.FormValue("username"), r.FormValue("display"), r.FormValue("role"), r.FormValue("account_type"), r.FormValue("password"))
	if err != nil {
		app.renderPage(w, r, "new_user.html", map[string]any{"User": u, "Error": err.Error()})
		return
	}
	if err := app.runHugo(r.Context()); err != nil {
		log.Printf("hugo build after create user error: %v", err)
		app.redirectAdminSection(w, r, "users", "作者已创建，但公开站重建失败，请看日志")
		return
	}
	app.redirectAdminSection(w, r, "users", "作者已创建，公开站已同步")
}

func (app *App) handleCleanup(w http.ResponseWriter, r *http.Request) {
	app.articleMu.Lock()
	defer app.articleMu.Unlock()
	if r.Method != http.MethodPost {
		http.NotFound(w, r)
		return
	}
	_ = r.ParseForm()
	mode := r.FormValue("mode")
	if mode == "drafts" {
		removed, err := app.store.DeleteArticlesByStatus(stDraft, stRejected)
		if err != nil {
			http.Error(w, err.Error(), 500)
			return
		}
		app.redirectAdminSection(w, r, "reviews", fmt.Sprintf("已清理 %d 篇草稿/退回文章", removed))
		return
	}
	if mode == "all" {
		if err := app.store.DeleteAllArticles(); err != nil {
			http.Error(w, err.Error(), 500)
			return
		}
		_ = os.RemoveAll(app.cfg.HugoContentDir)
		_ = os.MkdirAll(app.cfg.HugoContentDir, 0755)
		_ = app.runHugo(r.Context())
		app.redirectAdminSection(w, r, "reviews", "已清空所有文章")
		return
	}
	app.redirectAdminSection(w, r, "reviews", "未知清理操作")
}

func (app *App) canAccessArticle(u User, a Article) bool {
	return a.Author == u.Username || canManageArticles(u)
}
