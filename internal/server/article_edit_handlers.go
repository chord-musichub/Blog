package server

import (
	"log"
	"net/http"
	"strings"
	"time"
)

// 后台文章编辑器的展示、校验与保存流程。
func (app *App) showEditor(w http.ResponseWriter, r *http.Request, id string, u User) {
	a, ok := app.store.GetArticle(id)
	if !ok {
		http.NotFound(w, r)
		return
	}
	if !app.canAccessArticle(u, a) {
		http.Error(w, "forbidden", 403)
		return
	}
	app.renderArticleEditor(w, r, u, a, "", "")
}

func (app *App) renderArticleEditor(w http.ResponseWriter, r *http.Request, u User, a Article, field, problem string) {
	mode := "edit"
	if a.ID == "" {
		mode = "new"
	}
	flash := ""
	if r.Method == http.MethodGet {
		flash = r.URL.Query().Get("msg")
	}
	catalog := publishedTags(app.store.AllArticles())
	a.Tags = catalog.normalize(strings.Join(a.Tags, ","))
	app.renderPage(w, r, "editor.html", map[string]any{
		"TagChoices": catalog.popular,
		"User":       u, "Article": a, "Mode": mode, "Flash": flash, "Error": problem, "ErrorField": field,
		"FromReviews": r.FormValue("from") == "reviews",
		"CoverFiles":  app.categorizedMediaFiles(u.Username),
		"Workspace":   "editor", "WorkspacePage": "article",
	})
}

func (app *App) createOrUpdateArticle(w http.ResponseWriter, r *http.Request, id string, u User) {
	app.articleMu.Lock()
	defer app.articleMu.Unlock()
	r.Body = http.MaxBytesReader(w, r.Body, 600*1024)
	if err := r.ParseForm(); err != nil {
		http.Error(w, "表单太大或格式错误", 400)
		return
	}

	intent := strings.TrimSpace(r.FormValue("intent"))
	if intent == "" {
		intent = "save"
	}
	if intent != "save" && intent != "submit" && intent != "publish" {
		intent = "save"
	}
	if intent == "publish" && !isAdmin(u) {
		intent = "submit"
	}

	var a, oldPublished Article
	if id == "" {
		a = Article{Author: u.Username, Status: stDraft}
	} else {
		old, ok := app.store.GetArticle(id)
		if !ok {
			http.NotFound(w, r)
			return
		}
		if !app.canAccessArticle(u, old) {
			http.Error(w, "forbidden", 403)
			return
		}
		a = old
		if old.Status == stPublished {
			oldPublished = old
		}
	}

	body := stripUnsafeHTML(r.FormValue("body"))
	title := strings.TrimSpace(r.FormValue("title"))
	// Legacy clients may still send explicit slugs. The current editor never
	// derives the URL from the title, including when importing Markdown.
	slug := a.Slug
	if requested := slugify(r.PostFormValue("slug")); requested != "" && (id == "" || a.Slug != articleCode(id)) {
		slug = requested
	}
	if slug == "" {
		if a.ID == "" {
			a.ID = newID()
		}
		slug = articleCode(a.ID)
	}
	summary := strings.TrimSpace(r.FormValue("summary"))
	cover := cleanAssetPath(r.FormValue("cover"))
	coverMode := normalizeCoverMode(r.FormValue("cover_mode"))
	tags := publishedTags(app.store.AllArticles()).normalize(r.FormValue("tags"))

	// 校验失败时回显本次输入，保留已保存稿件的 ID 和发布状态。
	a.Title, a.Summary, a.Cover, a.CoverMode, a.Tags, a.Body = title, summary, cover, coverMode, tags, body
	input := a
	input.ID = id
	switch {
	case checkArticleTags(tags) != "":
		app.renderArticleEditor(w, r, u, input, "tags", checkArticleTags(tags))
		return
	case title == "":
		app.renderArticleEditor(w, r, u, input, "title", "标题不能为空")
		return
	case slug == "":
		app.renderArticleEditor(w, r, u, input, "slug", "请填写有效的网址短名，例如 my-first-post")
		return
	case len(body) == 0:
		app.renderArticleEditor(w, r, u, input, "body", "正文不能为空")
		return
	case len(body) > 200*1024:
		app.renderArticleEditor(w, r, u, input, "body", "正文不能超过 200 KB")
		return
	case app.store.SlugExists(slug, a.ID):
		app.renderArticleEditor(w, r, u, input, "slug", "网址短名已被其他文章使用，请更换")
		return
	}

	// 新文章在保存前先生成 ID；否则 Store.SaveArticle 内部生成的 ID 不会回写到当前变量，
	// 保存后重定向会变成 /articles//edit，导致 404。
	if id == "" {
		if a.ID == "" {
			a.ID = newID()
		}
		a.CreatedAt = time.Now()
	}

	wasPublished := a.Status == stPublished
	if wasPublished && !isAdmin(u) {
		a.Status = stDraft
		a.PublishedAt = nil
	}
	if a.Status == stPending && intent == "save" {
		a.Status = stDraft
	}
	a.Slug = slug
	// v20.0.8: 编辑器保存/发布后，同步更新 Markdown 源文本。
	// 公开文章页会用 source_md_url/source_md_b64 重新渲染正文；如果这里保留旧的上传源文件，
	// 浏览器会先看到新 .Content，随后又被旧 source_md 覆盖，看起来就像“发布后内容没变”。
	a.SourceMD = body
	a.RejectNote = ""

	// 管理员自己的文章在工作台和审核列表都有入口，保存后保留来源。
	redirectEditor := func(message string) {
		target := "/articles/" + a.ID + "/edit?msg=" + urlMsg(message)
		if canManageArticles(u) && r.PostFormValue("from") == "reviews" {
			target += "&from=reviews"
		}
		app.redirect(w, r, target, http.StatusSeeOther)
	}

	shouldWritePublic := wasPublished && isAdmin(u) && intent == "save"
	if intent == "submit" {
		a.Status = stPending
		a.PublishedAt = nil
	} else if intent == "publish" && isAdmin(u) {
		now := time.Now()
		a.Status = stPublished
		a.PublishedAt = &now
		shouldWritePublic = true
	}

	if shouldWritePublic {
		if err := app.validatePublicationTarget(a); err != nil {
			app.renderArticleEditor(w, r, u, input, "", err.Error())
			return
		}
	}
	if err := app.store.SaveArticle(a); err != nil {
		http.Error(w, "保存失败: "+err.Error(), 500)
		return
	}

	if shouldWritePublic {
		if oldPublished.Slug != "" && oldPublished.Slug != a.Slug {
			if err := app.removeHugoArticle(oldPublished); err != nil {
				http.Error(w, "已保存，但旧发布文件移入备份失败: "+err.Error(), 500)
				return
			}
		}
		if err := app.runHugo(r.Context()); err != nil {
			log.Printf("hugo build after article save error: %v", err)
			redirectEditor("已保存，但公开站重建失败，请看服务器日志")
			return
		}
		if intent == "publish" {
			redirectEditor("已发布到公开站，首页已同步")
		} else {
			redirectEditor("已保存修改，并同步到公开站")
		}
		return
	}
	if wasPublished {
		if err := app.removeHugoArticle(oldPublished); err != nil {
			http.Error(w, "已保存，但撤下旧发布文件失败: "+err.Error(), 500)
			return
		}
		if err := app.runHugo(r.Context()); err != nil {
			log.Printf("hugo build after article withdrawal: %v", err)
			redirectEditor("已保存，但公开站重建失败，旧页面可能仍可见，请重试或查看日志")
			return
		}
	}

	if intent == "submit" {
		if canModerate(u) {
			redirectEditor("已放入审核队列（测试用），可到审核后台发布")
		} else {
			redirectEditor("已提交给管理员审核，公开站暂不会更新")
		}
		return
	}
	redirectEditor("已保存到草稿箱，未提交审核")
}
