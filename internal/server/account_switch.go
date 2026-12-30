package server

import (
	"net/http"
	"net/url"
	"strings"
)

type accountChoice struct {
	Username, DisplayName, Avatar, Proof string
}

// Validate the browser's origin as well as the per-session switch proof.
// The reverse proxy forwards the public Host even when the upstream is HTTP.
func sameSiteForm(w http.ResponseWriter, r *http.Request) bool {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return false
	}
	source := r.Header.Get("Sec-Fetch-Site")
	origin := r.Header.Get("Origin")
	parsed, err := url.Parse(origin)
	if (source != "" && source != "same-origin" && source != "none") ||
		(origin != "" && (err != nil || !strings.EqualFold(parsed.Host, r.Host))) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return false
	}
	return true
}

func (app *App) accountProof(r *http.Request, action string) string {
	current := ""
	if c, err := r.Cookie("session"); err == nil {
		current = c.Value
	}
	return app.sign("account-action:" + current + ":" + action)
}

func (app *App) renderPage(w http.ResponseWriter, r *http.Request, name string, data map[string]any) {
	w.Header().Set("Cache-Control", "private, no-store")
	if name == "login.html" {
		if user, ok := app.currentUser(r); ok {
			data["User"] = user
		}
		data["LoginPage"] = true
	}
	user, _ := data["User"].(User)
	var choices []accountChoice
	for _, c := range r.Cookies() {
		if !strings.HasPrefix(c.Name, savedPrefix) {
			continue
		}
		s, ok := app.readSession(c)
		if !ok || c.Name != savedPrefix+s.user.Username || s.user.Username == user.Username {
			continue
		}
		choices = append(choices, accountChoice{s.user.Username, s.user.DisplayName, s.user.Avatar, app.accountProof(r, c.Value)})
	}
	data["OtherAccounts"] = choices
	data["LogoutProof"] = app.accountProof(r, "logout")
	data["AccountState"] = app.accountProof(r, "state")[:16]
	app.render(w, name, data)
}

// Move only the previously authenticated account to a separate HttpOnly
// cookie. Preserve each account's original expiry and "remember me" choice.
func (app *App) parkAccount(w http.ResponseWriter, r *http.Request, target string) {
	if active, ok := app.activeSession(r); ok && active.user.Username != target {
		app.writeSession(w, savedPrefix+active.user.Username, active)
	}
	if _, err := r.Cookie(savedPrefix + target); err == nil {
		app.clearSession(w, savedPrefix+target)
	}
}

func (app *App) handleSwitchAccount(w http.ResponseWriter, r *http.Request) {
	if !sameSiteForm(w, r) {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 8192)
	target := r.PostFormValue("account")
	c, err := r.Cookie(savedPrefix + target)
	if err == nil && target != "" && r.PostFormValue("proof") == app.accountProof(r, c.Value) {
		if s, ok := app.readSession(c); ok && s.user.Username == target {
			app.parkAccount(w, r, target)
			app.writeSession(w, "session", s)
			app.afterLogin(w, r, s.user)
			return
		}
	}
	app.redirect(w, r, "/login?msg=账号登录状态已变化，请重新选择或登录", http.StatusSeeOther)
}

func (app *App) handleLogout(w http.ResponseWriter, r *http.Request) {
	if !sameSiteForm(w, r) {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 8192)
	if r.PostFormValue("proof") != app.accountProof(r, "logout") {
		http.Error(w, "登录状态已变化，请刷新页面", http.StatusForbidden)
		return
	}
	app.clearSession(w, "session")
	if r.PostFormValue("all") == "1" {
		for _, c := range r.Cookies() {
			if strings.HasPrefix(c.Name, savedPrefix) {
				app.clearSession(w, c.Name)
			}
		}
	}
	app.redirect(w, r, "/login?msg=已退出", http.StatusSeeOther)
}
