package server

import (
	"log"
	"net/http"
)

// 后台外观设置页面的 HTTP 处理器。
func (app *App) handleThemeSettings(w http.ResponseWriter, r *http.Request) {
	u, _ := app.currentUser(r)
	theme, err := app.loadThemeSettings()
	if err != nil {
		http.Error(w, "读取外观设置失败: "+err.Error(), 500)
		return
	}
	render := func(message string) {
		app.renderPage(w, r, "theme_settings.html", map[string]any{
			"User": u, "Theme": theme, "SettingsSection": "theme", "Flash": r.URL.Query().Get("msg"), "Error": message,
		})
	}
	if r.Method == http.MethodGet {
		render("")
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
	if err := applyThemeForm(&theme, r.PostForm); err != nil {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusBadRequest)
		render(err.Error())
		return
	}
	if err := app.saveThemeSettings(theme); err != nil {
		http.Error(w, "保存外观失败: "+err.Error(), 500)
		return
	}
	if err := app.runHugo(r.Context()); err != nil {
		log.Printf("hugo build after theme settings error: %v", err)
		app.redirect(w, r, "/admin/theme?msg=外观已保存，但公开站构建失败，请看日志", http.StatusSeeOther)
		return
	}
	app.redirect(w, r, "/admin/theme?msg=外观设置已保存并重建公开站", http.StatusSeeOther)
}
