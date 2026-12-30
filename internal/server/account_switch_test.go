package server

import (
	"encoding/base64"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestSwitchAccountsAndLogout(t *testing.T) {
	app, owner, admin := publicationFixture(t)
	for _, u := range []User{owner, admin} {
		var err error
		u.PasswordHash, err = HashPassword("test-password")
		if err != nil {
			t.Fatal(err)
		}
		app.store.users[u.Username] = u
	}
	handler := app.router()
	cookies := map[string]*http.Cookie{}
	request := func(path string, fields url.Values) *httptest.ResponseRecorder {
		method := "GET"
		if fields != nil {
			method = "POST"
		}
		req := httptest.NewRequest(method, path, strings.NewReader(fields.Encode()))
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		for _, c := range cookies {
			req.AddCookie(c)
		}
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		for _, c := range rec.Result().Cookies() {
			if !c.HttpOnly || c.SameSite != http.SameSiteLaxMode {
				t.Fatal("missing session cookie protections")
			}
			if c.MaxAge < 0 {
				delete(cookies, c.Name)
			} else {
				cookies[c.Name] = c
			}
		}
		return rec
	}
	login := func(user, remember string) {
		t.Helper()
		w := request("/login", url.Values{"username": {user}, "password": {"test-password"}, "remember": {remember}})
		if w.Code != 303 {
			t.Fatalf("login: %d", w.Code)
		}
	}
	proof := func(action string) string {
		req := httptest.NewRequest("GET", "/", nil)
		if c := cookies["session"]; c != nil {
			req.AddCookie(c)
		}
		return app.accountProof(req, action)
	}
	login("owner", "on")
	original := cookies["session"].Value
	if request("/login", url.Values{"username": {"admin"}, "password": {"bad"}}).Code != 200 || len(cookies) != 1 || cookies["session"].Value != original {
		t.Fatal("failed login replaced active session")
	}
	login("admin", "")
	saved := cookies[savedPrefix+"owner"]
	if saved == nil || saved.Path != "/write/" || saved.MaxAge <= 0 || cookies["session"].MaxAge != 0 {
		t.Fatal("wrong persistence or path")
	}
	if _, ok := app.readSession(&http.Cookie{Name: "session", Value: saved.Value}); ok {
		t.Fatal("saved cookie used as active login")
	}
	for _, path := range []string{"/", "/login?add=1"} {
		page := request(path, nil)
		if page.Code != 200 || page.Header().Get("Cache-Control") != "private, no-store" || !strings.Contains(page.Body.String(), proof(saved.Value)) || strings.Contains(page.Body.String(), saved.Value) {
			t.Fatalf("invalid account menu on %s", path)
		}
	}
	request("/account/switch", url.Values{"account": {"owner"}, "proof": {"invalid"}})
	if s, ok := app.readSession(cookies["session"]); !ok || s.user.Username != "admin" {
		t.Fatal("switched without proof")
	}
	request("/account/switch", url.Values{"account": {"owner"}, "proof": {proof(saved.Value)}})
	if cookies["session"].Value != original || cookies[savedPrefix+"owner"] != nil || cookies[savedPrefix+"admin"].MaxAge != 0 {
		t.Fatal("switch changed session lifetime or persistence")
	}
	if request("/users/new", nil).Code != 403 {
		t.Fatal("retained previous admin privileges")
	}
	request("/logout", url.Values{"proof": {proof("logout")}})
	if cookies["session"] != nil || len(cookies) != 1 {
		t.Fatal("sign out should only clear active account")
	}
	saved = cookies[savedPrefix+"admin"]
	if !strings.Contains(request("/login", nil).Body.String(), proof(saved.Value)) {
		t.Fatal("missing login page switcher")
	}
	request("/account/switch", url.Values{"account": {"admin"}, "proof": {proof(saved.Value)}})
	if request("/users/new", nil).Code != 200 {
		t.Fatal("could not switch from login page")
	}
	login("owner", "on")
	request("/logout", url.Values{"proof": {proof("logout")}, "all": {"1"}})
	if len(cookies) != 0 {
		t.Fatal("sign out all left a session")
	}
}

func TestSavedSessionValidity(t *testing.T) {
	app, user, _ := publicationFixture(t)
	saved := func(exp int64) *http.Cookie {
		w := httptest.NewRecorder()
		app.writeSession(w, savedPrefix+user.Username, loginSession{user, exp, false})
		return w.Result().Cookies()[0]
	}
	now := time.Now().Unix()
	valid := saved(now + 300)
	if _, ok := app.readSession(valid); !ok {
		t.Fatal("expected valid saved login")
	}
	if _, ok := app.readSession(saved(now - 60)); ok {
		t.Fatal("expired login")
	}
	for _, change := range []func(*User){
		func(u *User) { u.Disabled = true },
		func(u *User) { u.PasswordHash = "changed" },
	} {
		changed := user
		change(&changed)
		app.store.users[user.Username] = changed
		if _, ok := app.readSession(valid); ok {
			t.Fatal("inactive or changed login still usable")
		}
	}
	app.store.users[user.Username] = user
	payload := fmt.Sprintf("%s:%d", user.Username, now+300)
	legacy := base64.RawURLEncoding.EncodeToString([]byte(payload + ":" + app.sign(payload)))
	if s, ok := app.readSession(&http.Cookie{Name: "session", Value: legacy}); !ok || s.remember || s.expires != now+300 {
		t.Fatal("legacy session migration")
	}
	if _, ok := app.readSession(&http.Cookie{Name: valid.Name, Value: legacy}); ok {
		t.Fatal("legacy cookie accepted in switcher")
	}
	for _, path := range []string{"/login", "/account/switch", "/logout"} {
		r := httptest.NewRequest(http.MethodPost, path, nil)
		r.Header.Set("Origin", "https://other.invalid")
		w := httptest.NewRecorder()
		app.router().ServeHTTP(w, r)
		if w.Code != 403 || len(w.Result().Cookies()) != 0 {
			t.Fatalf("cross-origin action: %s %d", path, w.Code)
		}
	}
}
