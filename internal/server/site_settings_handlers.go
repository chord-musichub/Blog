package server

import (
	"errors"
	"log"
	"net/http"
	"net/url"
	"strings"
)

// 后台站点与稿件设置页面的 HTTP 处理器。
func (app *App) handleManuscriptSettings(w http.ResponseWriter, r *http.Request) {
	u, _ := app.currentUser(r)
	settings, err := app.loadSiteSettings()
	if err != nil {
		http.Error(w, "读取稿件设置失败: "+err.Error(), 500)
		return
	}
	if r.Method == http.MethodGet {
		app.renderPage(w, r, "manuscript_settings.html", map[string]any{
			"User":            u,
			"Settings":        settings,
			"Flash":           r.URL.Query().Get("msg"),
			"SettingsSection": "manuscript",
		})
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
	settings.Manuscript.DefaultSummary = strings.TrimSpace(r.FormValue("default_summary"))
	if err := app.saveSiteSettings(settings); err != nil {
		http.Error(w, "保存稿件设置失败: "+err.Error(), 500)
		return
	}
	if err := app.runHugo(r.Context()); err != nil {
		log.Printf("hugo build after manuscript settings error: %v", err)
		app.redirect(w, r, "/admin/manuscript?msg=稿件设置已保存，但公开站构建失败，请看日志", http.StatusSeeOther)
		return
	}
	app.redirect(w, r, "/settings?msg=稿件设置已保存并重建公开站", http.StatusSeeOther)
}

// Accept site paths and HTTP(S) images, never credentials or executable URLs.
func settingsURL(raw string, origin bool) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", nil
	}
	u, err := url.Parse(raw)
	if err == nil && !strings.ContainsAny(raw, "\\\r\n\t") && u.User == nil {
		if !origin && !u.IsAbs() && u.Host == "" && u.Path != "" && !strings.HasPrefix(u.Path, "//") {
			return cleanPublicPath(raw), nil
		}
		if (u.Scheme == "http" || u.Scheme == "https") && u.Hostname() != "" {
			if !origin {
				return u.String(), nil
			}
			if (u.Path == "" || u.Path == "/") && u.RawQuery == "" && !u.ForceQuery && u.Fragment == "" {
				return u.Scheme + "://" + u.Host, nil
			}
		}
	}
	if origin {
		return "", errors.New("请填写完整的公开站域名，例如 https://blog.example.com，不含路径或参数。")
	}
	return "", errors.New("图片请使用站内路径或完整的 HTTP(S) 地址。")
}

// Only update fields sent by this form. Older tabs and retired fields keep their values.
func applySiteForm(settings *SiteSettings, form url.Values, fixedOrigin bool) error {
	text := func(name string, dest *string) {
		if form.Has(name) {
			*dest = strings.TrimSpace(form.Get(name))
		}
	}
	site := &settings.Site
	text("site_title", &site.Title)
	text("home_title", &site.HomeTitle)
	text("description", &site.Description)
	text("share_image_alt", &site.ShareImageAlt)
	text("display_name", &site.DisplayName)
	text("footer_text", &site.FooterText)
	text("icp", &site.ICP)
	text("github", &settings.Social.GitHub)
	text("bilibili", &settings.Social.Bilibili)
	if form.Has("email") {
		settings.Social.Email = normalizeContactHref(form.Get("email"), "mailto")
	}
	legacySocial := form.Has("github") && form.Has("email") && form.Has("bilibili")
	if form.Has("social_present") || legacySocial {
		settings.Social.ShowGitHub = form.Get("show_github") == "on"
		settings.Social.ShowEmail = form.Get("show_email") == "on"
		settings.Social.ShowBilibili = form.Get("show_bilibili") == "on"
	}
	if form.Get("comments_present") == "1" {
		settings.Comments.Enabled = form.Get("comments_enabled") == "on"
		text("comments_repo", &settings.Comments.Repo)
		text("comments_repo_id", &settings.Comments.RepoID)
		text("comments_category", &settings.Comments.Category)
		text("comments_category_id", &settings.Comments.CategoryID)
	}
	fields := []struct {
		name string
		dest *string
	}{
		{"share_image", &site.ShareImage}, {"logo_icon", &site.LogoIcon}, {"favicon", &site.Favicon},
		{"article_default_cover", &settings.Pages.ArticleDefaultCover}, {"friend_default_cover", &settings.Pages.FriendDefaultCover},
		{"public_origin", &site.PublicOrigin},
	}
	var invalid error
	for _, f := range fields {
		origin := f.name == "public_origin"
		if !form.Has(f.name) || (origin && fixedOrigin) {
			continue
		}
		value, err := settingsURL(form.Get(f.name), origin)
		if err != nil {
			invalid = err
			value = form.Get(f.name)
		}
		*f.dest = value
	}
	if invalid != nil {
		return invalid
	}
	if form.Has("site_title") && site.Title == "" {
		return errors.New("请填写站点名称。")
	}
	if form.Get("comments_present") == "1" {
		comments, err := normalizeCommentSettings(settings.Comments)
		if err != nil {
			return err
		}
		settings.Comments = comments
	}
	return nil
}

func (app *App) handleSiteSettings(w http.ResponseWriter, r *http.Request) {
	u, _ := app.currentUser(r)
	settings, err := app.loadSiteSettings()
	if err != nil {
		http.Error(w, "读取站点设置失败: "+err.Error(), 500)
		return
	}
	origin := app.cfg.publicOrigin()
	render := func(message string) {
		app.renderPage(w, r, "site_settings.html", map[string]any{
			"User": u, "Settings": settings, "SettingsSection": "site", "PublicOrigin": origin,
			"IndexNow": app.indexNow.status(),
			"Flash":    r.URL.Query().Get("msg"), "Error": message,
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
	if err := applySiteForm(&settings, r.PostForm, origin != ""); err != nil {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusBadRequest)
		render(err.Error())
		return
	}

	if err := app.saveSiteSettings(settings); err != nil {
		http.Error(w, "保存站点设置失败: "+err.Error(), 500)
		return
	}
	if err := app.runHugo(r.Context()); err != nil {
		log.Printf("hugo build after site settings error: %v", err)
		app.redirect(w, r, "/admin/site?msg=设置已保存，但公开站构建失败，请看日志", http.StatusSeeOther)
		return
	}
	app.redirect(w, r, "/admin/site?msg=站点设置已保存并重建公开站", http.StatusSeeOther)
}
