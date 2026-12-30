package server

import (
	"net/http"
	"time"
)

// 登录、退出和密码重置申请的公开入口。
func (app *App) handleLogin(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		app.renderPage(w, r, "login.html", map[string]any{"Flash": r.URL.Query().Get("msg")})
		return
	}
	if !sameSiteForm(w, r) {
		return
	}
	app.withRate("login", 10, time.Minute, app.loginWithPassword)(w, r)
}

func (app *App) loginWithPassword(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 32*1024)
	if err := r.ParseForm(); err != nil {
		http.Error(w, "bad request", 400)
		return
	}
	username := cleanUsername(r.PostFormValue("username"))
	u, ok := app.store.GetUser(username)
	if !ok || !VerifyPassword(r.PostFormValue("password"), u.PasswordHash) {
		app.renderPage(w, r, "login.html", map[string]any{"Error": "账号或密码不对"})
		return
	}
	if u.Disabled {
		app.renderPage(w, r, "login.html", map[string]any{"Error": "账号已被禁用，请联系管理员"})
		return
	}
	app.parkAccount(w, r, u.Username)
	app.setSession(w, u.Username, r.PostFormValue("remember") == "on")
	app.afterLogin(w, r, u)
}

func (app *App) afterLogin(w http.ResponseWriter, r *http.Request, u User) {
	if u.PasswordMustChange {
		app.redirect(w, r, "/account?msg=请先修改初始/临时密码", http.StatusSeeOther)
		return
	}
	app.redirect(w, r, "/?msg=登录成功", http.StatusSeeOther)
}

func (app *App) handlePasswordResetRequest(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		app.renderPage(w, r, "request_password.html", map[string]any{"Flash": r.URL.Query().Get("msg")})
		return
	}
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", 405)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 32*1024)
	if err := r.ParseForm(); err != nil {
		http.Error(w, "bad request", 400)
		return
	}
	if err := app.store.CreatePasswordReset(r.PostFormValue("username"), r.PostFormValue("note")); err != nil {
		app.renderPage(w, r, "request_password.html", map[string]any{"Error": err.Error()})
		return
	}
	app.redirect(w, r, "/login?msg=密码修改申请已提交，等管理员处理后再登录", http.StatusSeeOther)
}
