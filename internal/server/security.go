package server

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// 会话签名、会话 Cookie 与路由权限包装器。

func (app *App) requireLogin(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if _, ok := app.currentUser(r); !ok {
			app.redirect(w, r, "/login", http.StatusSeeOther)
			return
		}
		next(w, r)
	}
}
func (app *App) requireAdmin(next http.HandlerFunc) http.HandlerFunc {
	return app.requireLogin(func(w http.ResponseWriter, r *http.Request) {
		u, _ := app.currentUser(r)
		if !isAdmin(u) {
			http.Error(w, "forbidden", 403)
			return
		}
		next(w, r)
	})
}

// requireArticleManager is shared by the review workspace: the administrator
// reviews/publishes, while the owner can inspect, edit and delete all articles.
func (app *App) requireArticleManager(next http.HandlerFunc) http.HandlerFunc {
	return app.requireLogin(func(w http.ResponseWriter, r *http.Request) {
		u, _ := app.currentUser(r)
		if !canManageArticles(u) {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		next(w, r)
	})
}

func (app *App) requireOwner(next http.HandlerFunc) http.HandlerFunc {
	return app.requireLogin(func(w http.ResponseWriter, r *http.Request) {
		u, _ := app.currentUser(r)
		if !isOwner(u) {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		next(w, r)
	})
}

type loginSession struct {
	user     User
	expires  int64
	remember bool
}

const savedPrefix = "songline_saved_"

func (app *App) currentUser(r *http.Request) (User, bool) {
	session, ok := app.activeSession(r)
	return session.user, ok
}

func (app *App) activeSession(r *http.Request) (loginSession, bool) {
	cookie, err := r.Cookie("session")
	if err != nil {
		return loginSession{}, false
	}
	return app.readSession(cookie)
}

func (app *App) setSession(w http.ResponseWriter, username string, remember bool) {
	u, ok := app.store.GetUser(username)
	if !ok || u.Disabled {
		return
	}
	duration := 12 * time.Hour
	if remember {
		duration = 30 * 24 * time.Hour
	}
	app.writeSession(w, "session", loginSession{u, time.Now().Add(duration).Unix(), remember})
}

// The cookie name is part of the signature. An inactive account cookie cannot
// be replayed as the active session, and password changes invalidate both.
func (app *App) sessionMAC(name, payload string, u User) string {
	return app.sign("login/v2:" + name + ":" + payload + ":" + u.PasswordHash)
}

func (app *App) sessionCookie(name string) *http.Cookie {
	path := "/"
	if name != "session" {
		path = app.adminURL("/")
	}
	return &http.Cookie{Name: name, Path: path, HttpOnly: true, SameSite: http.SameSiteLaxMode,
		Secure: strings.HasPrefix(app.cfg.PublicSiteURL, "https://")}
}

func (app *App) clearSession(w http.ResponseWriter, name string) {
	cookie := app.sessionCookie(name)
	cookie.MaxAge = -1
	http.SetCookie(w, cookie)
}

func (app *App) writeSession(w http.ResponseWriter, name string, s loginSession) {
	cookie := app.sessionCookie(name)
	if s.remember {
		remaining := s.expires - time.Now().Unix()
		if remaining <= 0 {
			app.clearSession(w, name)
			return
		}
		cookie.MaxAge = int(remaining)
	}
	payload := fmt.Sprintf("%s:%d:%t", s.user.Username, s.expires, s.remember)
	cookie.Value = base64.RawURLEncoding.EncodeToString([]byte(payload + ":" + app.sessionMAC(name, payload, s.user)))
	http.SetCookie(w, cookie)
}

func (app *App) readSession(c *http.Cookie) (loginSession, bool) {
	b, err := base64.RawURLEncoding.DecodeString(c.Value)
	if err != nil {
		return loginSession{}, false
	}
	parts := strings.Split(string(b), ":")
	if len(parts) != 4 && !(len(parts) == 3 && c.Name == "session") {
		return loginSession{}, false
	}
	exp, err := strconv.ParseInt(parts[1], 10, 64)
	if err != nil || exp <= time.Now().Unix() {
		return loginSession{}, false
	}
	u, ok := app.store.GetUser(parts[0])
	if !ok || u.Disabled {
		return loginSession{}, false
	}
	payload := strings.Join(parts[:len(parts)-1], ":")
	expected := app.sessionMAC(c.Name, payload, u)
	remember := parts[2] == "true"
	if len(parts) == 3 {
		// Legacy cookies have no persistence bit. Never extend their lifetime.
		expected = app.sign(payload)
		remember = exp > time.Now().Add(12*time.Hour).Unix()
	}
	if subtle.ConstantTimeCompare([]byte(expected), []byte(parts[len(parts)-1])) != 1 {
		return loginSession{}, false
	}
	return loginSession{u, exp, remember}, true
}

func (app *App) sign(s string) string {
	mac := hmac.New(sha256.New, []byte(app.cfg.SessionSecret))
	mac.Write([]byte(s))
	return hex.EncodeToString(mac.Sum(nil))
}
