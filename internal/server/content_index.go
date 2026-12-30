package server

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"html"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"unicode/utf8"
)

// Public URLs are a projection of persistent articles. Never rename a live
// bundle in shared/content: a candidate and the stable release can coexist.
func articleCode(id string) string {
	sum := sha256.Sum256([]byte("post:" + id))
	return fmt.Sprintf("a%x", sum[:6])
}

type contentIndex struct {
	redirects map[string]string
	viewKeys  map[string]string
	sources   map[string]string
}

func (app *App) contentIndex() (*contentIndex, error) {
	idx := &contentIndex{
		redirects: make(map[string]string), viewKeys: make(map[string]string), sources: make(map[string]string),
	}
	_, err := os.Stat(filepath.Join(app.cfg.DataDir, "content", "legacy-urls"))
	legacy := err == nil
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	articles := app.store.AllArticles()
	taken := map[string]bool{}
	for _, a := range articles {
		taken[strings.ToLower(a.Slug)] = true
	}
	for _, a := range articles {
		if a.Status != stPublished || a.Slug == "" {
			continue
		}
		original := "/posts/" + a.Slug + "/"
		idx.viewKeys[original] = original
		if utf8.RuneCountInString(a.Slug) == len(a.Slug) || a.ID == "" {
			continue
		}
		if _, err := app.articleDirectory(a.Slug); err != nil {
			return nil, err
		}
		code := articleCode(a.ID)
		if taken[code] {
			return nil, fmt.Errorf("文章短地址冲突 %s，已停止构建", code)
		}
		if _, err := os.Lstat(filepath.Join(runtimeMarkdownDir(app.cfg.DataDir), code+".md")); !errors.Is(err, os.ErrNotExist) {
			return nil, fmt.Errorf("已存在同名 Markdown 下载源或无法检查: %s", code)
		}
		taken[code] = true
		short := "/posts/" + code + "/"
		idx.viewKeys[short] = original
		idx.sources["/md-source/"+code+".md"] = slugify(a.Slug) + ".md"
		if legacy {
			idx.redirects[short] = original
		} else {
			idx.redirects[original] = short
		}
	}
	return idx, nil
}

func (idx *contentIndex) prepare(workspace string) error {
	for old, target := range idx.redirects {
		original := idx.viewKeys[old]
		short := target
		if original == target {
			short = old
		}
		for _, base := range []string{"content", "static"} {
			for _, suffix := range []string{"", ".md", ".html"} {
				p := filepath.Join(workspace, base, strings.Trim(short, "/")+suffix)
				if _, err := os.Lstat(p); !errors.Is(err, os.ErrNotExist) {
					return fmt.Errorf("短网址已被占用或无法检查: %s", p)
				}
			}
		}
		if original == old {
			file := filepath.Join(workspace, "content", strings.Trim(original, "/"), "index.md")
			body, err := os.ReadFile(file)
			if err != nil {
				return err
			}
			if !strings.HasPrefix(string(body), "---\ngenerated_by: \""+articleGenerator+"\"\n") {
				return fmt.Errorf("非托管文章不能改写网址 %s", file)
			}
			content := strings.Replace(string(body), "---\n", "---\nurl: "+target+"\n", 1)
			source := "/md-source/" + strings.TrimPrefix(strings.TrimSuffix(short, "/"), "/posts/") + ".md"
			content = strings.Replace(content, "source_md_url: "+fmt.Sprintf("%q", "/md-source/"+idx.sources[source]), "source_md_url: "+fmt.Sprintf("%q", source), 1)
			if err := os.WriteFile(file, []byte(content), 0644); err != nil {
				return err
			}
		}
		// Unmodified static hosts still resolve bookmarks, including query and fragment.
		dir := filepath.Join(workspace, "static", strings.Trim(old, "/"))
		if err := os.MkdirAll(dir, 0755); err != nil {
			return err
		}
		u := url.URL{Path: target}
		dest := html.EscapeString(u.EscapedPath())
		stub := `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="songline-post-target" content="` + dest + `"><link rel="canonical" href="` + dest + `"><script>location.replace(document.querySelector('link').href+location.search+location.hash)</script><meta http-equiv="refresh" content="0;url=` + dest + `"><a href="` + dest + `">继续阅读</a></html>`
		for name, body := range map[string]string{"index.html": stub, "songline-redirect.txt": dest} {
			file := filepath.Join(dir, name)
			if _, err := os.Lstat(file); !errors.Is(err, os.ErrNotExist) {
				return fmt.Errorf("旧网址已有静态文件 %s", file)
			}
			if err := os.WriteFile(file, []byte(body), 0644); err != nil {
				return err
			}
		}
	}
	return nil
}

func (app *App) redirectLegacyPost(w http.ResponseWriter, r *http.Request) {
	if idx := app.publicIndex.Load(); idx != nil {
		path := strings.TrimSuffix(r.URL.Path, "/") + "/"
		if target := idx.redirects[path]; target != "" {
			dest := url.URL{Path: target, RawQuery: r.URL.RawQuery}
			// Do not let clients permanently cache a reverse redirect during rollback.
			status := http.StatusMovedPermanently
			if target == idx.viewKeys[path] {
				status = http.StatusFound
			}
			w.Header().Set("Cache-Control", "no-store")
			http.Redirect(w, r, dest.String(), status)
			return
		}
	}
	http.NotFound(w, r)
}
