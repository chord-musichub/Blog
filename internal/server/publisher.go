package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// 本文件负责将后台运行时数据转换为 Hugo 的公开站输入，并串行执行构建。

func (app *App) syncPublishedArticles() error {
	if err := app.reconcileManagedPublications(); err != nil {
		return err
	}
	seen := map[string]bool{}
	articles := app.store.AllArticles()
	catalog := publishedTags(articles)
	for _, a := range articles {
		if a.Status != stPublished {
			continue
		}
		if strings.TrimSpace(a.Slug) == "" {
			continue
		}
		if seen[a.Slug] {
			return fmt.Errorf("多篇后台文章共用网址 %q，请先修改为不同网址", a.Slug)
		}
		seen[a.Slug] = true
		a.Tags = catalog.normalize(strings.Join(a.Tags, ","))
		if err := app.writeHugoArticle(a); err != nil {
			return err
		}
	}
	return nil
}

func (app *App) ensureNoticePage() error {
	contentRoot := filepath.Dir(app.cfg.HugoContentDir)

	noticeRoot := filepath.Join(contentRoot, "tags", "site-notice")
	if err := os.MkdirAll(noticeRoot, 0755); err != nil {
		return err
	}
	noticeIndex := "---\ntitle: \"站点公告\"\nlayout: \"site-notice\"\ngenerated_by: \"songline-notice-fallback\"\ndraft: false\n---\n\n"
	if _, err := os.Stat(filepath.Join(noticeRoot, "_index.md")); errors.Is(err, os.ErrNotExist) {
		if err := os.WriteFile(filepath.Join(noticeRoot, "_index.md"), []byte(noticeIndex), 0644); err != nil {
			return err
		}
	}
	return nil
}

// syncHugoPublicData creates Hugo's dedicated data namespace from the small
// public subset of runtime state. DATA_DIR also contains accounts, messages and
// downloadable Markdown files, none of which may be parsed by Hugo or copied
// into the public build.
func (app *App) syncHugoPublicData() error {
	// Do not use a dot-prefixed directory here: Hugo may ignore it as a hidden
	// source path. This directory is excluded from Git but remains visible to
	// Hugo's configured dataDir during a release build.
	targetDir := buildPath("data")
	if err := os.MkdirAll(targetDir, 0755); err != nil {
		return err
	}
	// Only retire the generated Hugo snapshot; preserve the legacy runtime
	// registry and content aliases so existing tag bookmarks can still migrate.
	if err := os.Remove(filepath.Join(targetDir, "tag_urls.json")); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}

	for _, name := range []string{"site.json", "theme.json", "projects.json", "memories.json", "friends.json", "build.json"} {
		source := runtimeDataPath(app.cfg.DataDir, name)
		target := filepath.Join(targetDir, name)
		data, err := os.ReadFile(source)
		if errors.Is(err, os.ErrNotExist) {
			if removeErr := os.Remove(target); removeErr != nil && !errors.Is(removeErr, os.ErrNotExist) {
				return removeErr
			}
			continue
		}
		if err != nil {
			return err
		}
		if name == "site.json" {
			data, err = app.publicSiteComments(data)
			if err != nil {
				return err
			}
		}
		if err := os.WriteFile(target, data, 0644); err != nil {
			return err
		}
	}

	// RSS only needs the published slug list. Draft bodies, review state and
	// private editor fields must never become Hugo data.
	type publicArticleRoute struct {
		Slug   string `json:"slug"`
		Status string `json:"status"`
	}
	routes := make([]publicArticleRoute, 0)
	for _, article := range app.store.AllArticles() {
		if article.Status == stPublished && strings.TrimSpace(article.Slug) != "" {
			routes = append(routes, publicArticleRoute{Slug: article.Slug, Status: stPublished})
		}
	}
	data, err := json.Marshal(routes)
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(targetDir, "articles.json"), data, 0644)
}

func (app *App) runHugo(ctx context.Context) error {
	app.buildMu.Lock()
	defer app.buildMu.Unlock()

	if err := app.ensurePublicSnapshotData(); err != nil {
		return err
	}
	if err := app.ensureSiteDefaults(); err != nil {
		return err
	}
	if err := app.ensureThemeDefaults(); err != nil {
		return err
	}
	// 旧版项目/回忆存在 assets/data；首次运行时迁入持久 data 卷，
	// 让后台编辑和 Hugo 公共页始终读取同一份数据。
	if err := app.ensureCreatorContentData(); err != nil {
		return err
	}
	if err := app.ensureCanonicalMediaLayout(); err != nil {
		return err
	}
	idx, err := app.contentIndex()
	if err != nil {
		return err
	}
	if err := app.syncPublishedArticles(); err != nil {
		return err
	}
	// 朋友页以 data/friends.json 为唯一名单来源。每次构建只规范 URL 并重建
	// 自动生成的资料页，不再由 users.json 自动重写名单，避免朋友数量被缩减。
	if err := app.syncFriendContentPages(); err != nil {
		return err
	}
	if err := app.ensureNoticePage(); err != nil {
		return err
	}
	if err := app.writeRuntimeConfig(); err != nil {
		return err
	}
	if err := app.syncHugoPublicData(); err != nil {
		return err
	}
	if strings.TrimSpace(app.cfg.HugoCommand) == "" {
		app.publicIndex.Store(idx)
		return nil
	}
	cctx, cancel := context.WithTimeout(ctx, app.cfg.HugoBuildTimeout)
	defer cancel()
	parts := strings.Fields(app.cfg.HugoCommand)
	if len(parts) == 0 {
		return nil
	}
	if strings.EqualFold(filepath.Base(parts[0]), "hugo") {
		// Hugo 0.92 (the version on the production server) always inspects a
		// source-root data/ directory.  The application's runtime data directory
		// deliberately contains private JSON and Markdown source files, so giving
		// Hugo the release root would make it try to decode data/md-source/*.md as
		// Hugo data and abort the entire build.  Build from a small, isolated source
		// tree instead: it links the public site inputs plus a data/ link that points
		// only at the filtered hugo-data snapshot.
		workspace, err := app.prepareHugoBuildWorkspace()
		if err != nil {
			return err
		}
		if err := idx.prepare(workspace); err != nil {
			return err
		}
		publicDir, err := app.absolutePublicDir()
		if err != nil {
			return err
		}
		parts = withoutHugoSourceAndDestination(parts)
		parts = append(parts,
			"--source", workspace,
			"--destination", publicDir,
		)
	}
	origin := app.cfg.publicOrigin()
	if strings.EqualFold(filepath.Base(parts[0]), "hugo") && !hasHugoFlag(parts, "--baseURL") && !hasHugoFlag(parts, "-b") {
		if origin == "" {
			settings, err := app.loadSiteSettings()
			if err != nil {
				return err
			}
			origin, err = settingsURL(settings.Site.PublicOrigin, true)
			if err != nil {
				return err
			}
		}
		if origin != "" {
			parts = append(parts, "--baseURL", origin)
		}
	}
	if strings.EqualFold(filepath.Base(parts[0]), "hugo") && !hasHugoFlag(parts, "--cleanDestinationDir") {
		// Hugo 默认保留上一轮已经不再生成的文件；发布时清掉这些陈旧输出，
		// 才能让 slug 修复或文章删除真正同步到公开站。
		parts = append(parts, "--cleanDestinationDir")
	}
	cmd := exec.CommandContext(cctx, parts[0], parts[1:]...)
	cmd.Dir = app.hugoRootDir()
	out, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("%v\n%s", err, string(out))
	}
	if strings.EqualFold(filepath.Base(parts[0]), "hugo") {
		app.publicIndex.Store(idx)
		app.notifyIndexNow(origin)
	}
	return nil
}

// prepareHugoBuildWorkspace gives Hugo a source tree that contains no backend
// runtime data. Its data/ directory is copied from the filtered public snapshot
// written by syncHugoPublicData. Hugo 0.166 deliberately does not follow source
// directory symlinks, so all Hugo inputs here must be real workspace files.
func (app *App) prepareHugoBuildWorkspace() (string, error) {
	root, err := filepath.Abs(app.hugoRootDir())
	if err != nil {
		return "", err
	}
	workspace := filepath.Join(root, "build", "hugo", "workspace")
	if err := os.RemoveAll(workspace); err != nil {
		return "", fmt.Errorf("reset Hugo build workspace: %w", err)
	}
	if err := os.MkdirAll(workspace, 0755); err != nil {
		return "", fmt.Errorf("create Hugo build workspace: %w", err)
	}

	// Hugo 0.92 only probes the legacy config.toml name, and its Ubuntu package
	// panics if --config is passed. Keep a real config.toml in the workspace so
	// both old and current Hugo versions discover it without command overrides.
	configSource := filepath.Join(root, sitePath("hugo.toml"))
	config, err := os.ReadFile(configSource)
	if err != nil {
		return "", fmt.Errorf("read Hugo config: %w", err)
	}
	if err := os.WriteFile(filepath.Join(workspace, "config.toml"), config, 0644); err != nil {
		return "", fmt.Errorf("write Hugo workspace config: %w", err)
	}

	for _, name := range []string{"assets", "content", "layouts", "static"} {
		source := filepath.Join(root, sitePath(name))
		if _, err := os.Lstat(source); err != nil {
			if errors.Is(err, os.ErrNotExist) {
				continue
			}
			return "", fmt.Errorf("prepare Hugo input %s: %w", name, err)
		}
		if err := copyHugoWorkspaceTree(source, filepath.Join(workspace, name)); err != nil {
			return "", fmt.Errorf("copy Hugo input %s: %w", name, err)
		}
	}

	dynamicContent := filepath.Dir(app.cfg.HugoContentDir)
	for _, section := range []string{"posts", "friends", "tags"} {
		source := filepath.Join(dynamicContent, section)
		if _, err := os.Stat(source); os.IsNotExist(err) {
			continue
		} else if err != nil {
			return "", err
		}
		if err := copyHugoWorkspaceTree(source, filepath.Join(workspace, "content", section)); err != nil {
			return "", err
		}
	}
	if err := copyHugoWorkspaceTree(buildPath("static"), filepath.Join(workspace, "static")); err != nil {
		return "", err
	}

	publicData := filepath.Join(root, buildPath("data"))
	if _, err := os.Stat(publicData); err != nil {
		return "", fmt.Errorf("Hugo public data snapshot is unavailable: %w", err)
	}
	if err := copyHugoWorkspaceTree(publicData, filepath.Join(workspace, "data")); err != nil {
		return "", fmt.Errorf("copy Hugo public data: %w", err)
	}
	if _, err := os.Stat("frontend/shared"); err == nil {
		if err := copyHugoWorkspaceTree("frontend/shared", filepath.Join(workspace, "static")); err != nil {
			return "", err
		}
	} else if !os.IsNotExist(err) {
		return "", err
	}
	return workspace, nil
}

// copyHugoWorkspaceTree follows the repository's content symlinks while
// materializing a standalone Hugo source tree. It is intentionally separate
// from copyMissingTree: each build starts with a fresh workspace and therefore
// must replace every file, not merely fill missing paths.
func copyHugoWorkspaceTree(source, target string) error {
	info, err := os.Stat(source)
	if err != nil {
		return err
	}
	if !info.IsDir() {
		return copyHugoWorkspaceFile(source, target)
	}
	if err := os.MkdirAll(target, 0755); err != nil {
		return err
	}
	entries, err := os.ReadDir(source)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if err := copyHugoWorkspaceTree(filepath.Join(source, entry.Name()), filepath.Join(target, entry.Name())); err != nil {
			return err
		}
	}
	return nil
}

func copyHugoWorkspaceFile(source, target string) error {
	data, err := os.ReadFile(source)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(target), 0755); err != nil {
		return err
	}
	return os.WriteFile(target, data, 0644)
}

func (app *App) absolutePublicDir() (string, error) {
	if filepath.IsAbs(app.cfg.PublicDir) {
		return filepath.Clean(app.cfg.PublicDir), nil
	}
	root, err := filepath.Abs(app.hugoRootDir())
	if err != nil {
		return "", err
	}
	return filepath.Join(root, app.cfg.PublicDir), nil
}

func withoutHugoSourceAndDestination(parts []string) []string {
	filtered := make([]string, 0, len(parts))
	for i := 0; i < len(parts); i++ {
		part := parts[i]
		switch part {
		case "--source", "-s", "--destination", "-d":
			i++ // These flags consume exactly one path argument.
			continue
		}
		if strings.HasPrefix(part, "--source=") || strings.HasPrefix(part, "--destination=") {
			continue
		}
		filtered = append(filtered, part)
	}
	return filtered
}

// Use the same deployment URL for the settings preview and the published links.
func (cfg Config) publicOrigin() string {
	parts := strings.Fields(cfg.HugoCommand)
	for i, part := range parts {
		flag, value, hasValue := strings.Cut(part, "=")
		if flag != "--baseURL" && flag != "-b" {
			continue
		}
		if !hasValue && i+1 < len(parts) {
			value = parts[i+1]
		}
		return value
	}
	return cfg.PublicSiteURL
}

func hasHugoFlag(parts []string, flag string) bool {
	for _, part := range parts {
		if part == flag || strings.HasPrefix(part, flag+"=") {
			return true
		}
	}
	return false
}

func (app *App) writeRuntimeConfig() error {
	if err := os.MkdirAll(buildPath("static"), 0755); err != nil {
		return err
	}
	payload, err := json.Marshal(struct {
		PublicAPIURL string `json:"publicApiUrl"`
	}{PublicAPIURL: app.cfg.PublicAPIURL})
	if err != nil {
		return err
	}
	return os.WriteFile(buildPath("static", "runtime-config.js"), append([]byte("window.BlogRuntimeConfig = Object.freeze("), append(payload, []byte(");\n")...)...), 0644)
}
