package server

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// 文章发布文件与供前端阅读的 Markdown 源文件生成。

func (app *App) hugoRootDir() string {
	// Hugo is executed with cmd.Dir = "." in runHugo. The content directory may
	// deliberately point into the shared runtime volume on a server, so deriving
	// the Hugo root from HugoContentDir would write build files outside the release
	// that Hugo actually builds.
	workingDir, err := os.Getwd()
	if err != nil {
		return "."
	}
	return workingDir
}

func (app *App) writeArticleSourceMarkdown(a Article, source string) (string, error) {
	if strings.TrimSpace(a.Slug) == "" {
		return "", nil
	}
	dir := runtimeMarkdownDir(app.cfg.DataDir)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return "", err
	}
	name := slugify(a.Slug)
	if name == "" {
		name = a.ID
	}
	fileName := name + ".md"
	if err := os.WriteFile(filepath.Join(dir, fileName), []byte(source), 0644); err != nil {
		return "", err
	}
	return "/md-source/" + fileName, nil
}

func (app *App) effectiveArticleSummary(a Article) string {
	if s := strings.TrimSpace(a.Summary); s != "" {
		return s
	}
	settings, err := app.loadSiteSettings()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(settings.Manuscript.DefaultSummary)
}

func (app *App) validatePublicationTarget(a Article) error {
	dir, err := app.articleDirectory(a.Slug)
	if err != nil {
		return err
	}
	if _, statErr := os.Lstat(filepath.Join(dir, "index.md")); statErr == nil {
		entry, generated, readErr := readPublication(dir)
		if readErr != nil {
			return readErr
		}
		if !generated || (entry.Managed && entry.ArticleID != a.ID) || entry.Author != a.Author {
			return fmt.Errorf("网址目录 %q 已有其他来源的内容，请先检查发布残留或更换网址", a.Slug)
		}
	} else if !os.IsNotExist(statErr) {
		return statErr
	}
	return nil
}

func (app *App) writeHugoArticle(a Article) error {
	if err := app.validatePublicationTarget(a); err != nil {
		return err
	}
	dir, err := app.articleDirectory(a.Slug)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	a = a.withDates()
	var dates strings.Builder
	if !a.CreatedAt.IsZero() {
		fmt.Fprintf(&dates, "date: %q\nlastmod: %q\n", a.CreatedAt.Format(time.RFC3339Nano), a.UpdatedAt.Format(time.RFC3339Nano))
	}
	if a.PublishedAt != nil && !a.PublishedAt.IsZero() {
		fmt.Fprintf(&dates, "publishDate: %q\n", a.PublishedAt.Format(time.RFC3339Nano))
	}
	authorDisplay := a.Author
	accountType := accountFriend
	authorBio := ""
	authorHomepage := ""
	authorAvatar := defaultUserAvatar
	authorCover := ""
	if u, ok := app.store.GetUser(a.Author); ok {
		authorDisplay = firstNonEmpty(u.DisplayName, u.Username)
		accountType = normalizeAccountType(u.Role, u.AccountType)
		authorBio = u.Bio
		authorHomepage = u.Homepage
		authorAvatar = normalizeUserAvatar(u.Avatar)
		authorCover = u.Cover
	}
	// 朋友主页从账号资料生成，不再依赖文章 taxonomy。
	friendsList := []string{}
	friends, _ := json.Marshal(friendsList)
	isNotice := accountType == accountSystem
	displayTags := filterProtectedNoticeTags(append([]string{}, a.Tags...))
	if isNotice {
		displayTags = appendUniqueTag(displayTags, noticeTagSlug)
	}
	tags, _ := json.Marshal(displayTags)
	coverLine := ""
	if strings.TrimSpace(a.Cover) != "" {
		coverLine = fmt.Sprintf("cover: %q\ncover_mode: %q\n", a.Cover, normalizeCoverMode(a.CoverMode))
	}
	// v20.0.8: 公开页的客户端渲染源以最新编辑正文为准，避免旧上传源文件覆盖新内容。
	sourceMD := a.Body
	if strings.TrimSpace(sourceMD) == "" {
		sourceMD = a.SourceMD
	}
	sourceURL, err := app.writeArticleSourceMarkdown(a, sourceMD)
	if err != nil {
		return err
	}
	sourceB64 := base64.StdEncoding.EncodeToString([]byte(sourceMD))
	renderBody := normalizeArticleBodyForHugo(a.Body)
	summary := app.effectiveArticleSummary(a)
	md := fmt.Sprintf("---\ntitle: %q\n%sauthor: %q\nauthor_username: %q\nauthor_display: %q\naccount_type: %q\nis_notice: %t\nfriends: %s\ntags: %s\nsummary: %q\n%sauthor_bio: %q\nauthor_homepage: %q\nauthor_avatar: %q\nauthor_cover: %q\nsource_md_url: %q\nsource_md_b64: %q\ndraft: false\n---\n\n%s\n", a.Title, dates.String(), authorDisplay, a.Author, authorDisplay, accountType, isNotice, friends, tags, summary, coverLine, authorBio, authorHomepage, authorAvatar, authorCover, sourceURL, sourceB64, renderBody)
	md = strings.Replace(md, "---\n", fmt.Sprintf("---\ngenerated_by: %q\narticle_id: %q\n", articleGenerator, a.ID), 1)
	return os.WriteFile(filepath.Join(dir, "index.md"), []byte(md), 0644)
}

func (app *App) removeHugoArticle(a Article) error {
	app.buildMu.Lock()
	defer app.buildMu.Unlock()
	if a.Slug == "" {
		return nil
	}
	dir, err := app.articleDirectory(a.Slug)
	if err != nil {
		return err
	}
	if _, err := os.Stat(dir); os.IsNotExist(err) {
		return nil
	}
	entry, generated, err := readPublication(dir)
	if err != nil {
		return err
	}
	if !generated || (entry.Managed && entry.ArticleID != a.ID) || entry.Author != a.Author {
		return fmt.Errorf("目录 %q 无法确认属于此文章，未移除", a.Slug)
	}
	return app.archivePublication(a.Slug)
}

func (app *App) removeArticleSourceMarkdown(a Article) error {
	if strings.TrimSpace(a.Slug) == "" {
		return nil
	}
	name := slugify(a.Slug)
	if name == "" {
		name = a.ID
	}
	err := os.Remove(filepath.Join(runtimeMarkdownDir(app.cfg.DataDir), name+".md"))
	if os.IsNotExist(err) {
		return nil
	}
	return err
}
