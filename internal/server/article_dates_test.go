package server

import (
	"context"
	"html"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestArticleLegacyDates(t *testing.T) {
	created := time.Date(2022, 2, 3, 4, 5, 0, 0, time.UTC)
	updated := created.AddDate(1, 0, 0)
	source := "---\ncreated_at: 2022-02-03 04:05\n---\nHello"
	for _, tt := range []struct {
		name    string
		article Article
		want    time.Time
	}{
		{"stored", Article{CreatedAt: created, UpdatedAt: updated, SourceMD: "---\ncreated: 2020-01-01\n---"}, created},
		{"source", Article{UpdatedAt: updated, SourceMD: source}, created},
		{"conflicting", Article{UpdatedAt: updated, SourceMD: "---\ncreated: 2025-01-01\n---"}, updated},
		{"date is not evidence of creation", Article{UpdatedAt: updated, SourceMD: "---\ndate: 2020-01-01\n---"}, updated},
		{"only publication", Article{PublishedAt: &updated}, updated},
	} {
		t.Run(tt.name, func(t *testing.T) {
			got := tt.article.withDates()
			if !got.CreatedAt.Equal(tt.want) || !got.UpdatedAt.Equal(updated) {
				t.Fatalf("created %v, updated %v", got.CreatedAt, got.UpdatedAt)
			}
		})
	}
}

func TestArticleDatesSurviveEditAndReload(t *testing.T) {
	dir := t.TempDir()
	old := time.Date(2021, 1, 1, 0, 0, 0, 0, time.UTC)
	articles := map[string]Article{
		"older": {ID: "older", Body: "first", UpdatedAt: old},
		"newer": {ID: "newer", CreatedAt: old.Add(time.Hour)},
	}
	if err := writeJSONFile(runtimeDataPath(dir, "articles.json"), articles, 0600); err != nil {
		t.Fatal(err)
	}
	s, err := NewStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	a, _ := s.GetArticle("older")
	a.Body = "edited"
	a.CreatedAt = time.Now() // The editor must not replace a legacy article's fallback date.
	if err := s.SaveArticle(a); err != nil {
		t.Fatal(err)
	}
	a, _ = s.GetArticle("older")
	if !a.UpdatedAt.After(old) {
		t.Fatal("editing did not advance UpdatedAt")
	}
	a.Status = stPublished
	a.CoverMode = "cover"
	if err := s.SaveArticle(a); err != nil {
		t.Fatal(err)
	}
	s, err = NewStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	got := s.AllArticles()
	if len(got) != 2 || got[1].ID != "older" || !got[1].CreatedAt.Equal(old) || !got[1].UpdatedAt.Equal(a.UpdatedAt) {
		t.Fatalf("unexpected dates or order after publish and reload: %+v", got)
	}
}

func TestArticleDatesPublicBuild(t *testing.T) {
	if _, err := exec.LookPath("hugo"); err != nil {
		t.Skip("Hugo unavailable")
	}
	frontend, err := filepath.Abs("../../frontend")
	if err != nil {
		t.Fatal(err)
	}
	app, owner, _ := publicationFixture(t)
	if err := copyHugoWorkspaceTree(frontend, "frontend"); err != nil {
		t.Fatal(err)
	}
	app.cfg.HugoCommand = "hugo --quiet"
	app.cfg.PublicSiteURL = "https://example.test"
	app.cfg.HugoBuildTimeout = time.Minute
	early := time.Date(2023, 1, 2, 3, 4, 0, 0, time.UTC)
	later := early.AddDate(1, 0, 0)
	pub := later.AddDate(0, 1, 0)
	for _, a := range []Article{
		{ID: "old", Title: "DistinctOldTitle", Slug: "older", CreatedAt: early, UpdatedAt: pub, PublishedAt: &pub},
		{ID: "new", Title: "DistinctNewTitle", Slug: "newer", CreatedAt: later, UpdatedAt: later, PublishedAt: &later},
	} {
		a.Author = owner.Username
		a.Status = stPublished
		a.Body = "article"
		if err := app.store.SaveArticle(a); err != nil {
			t.Fatal(err)
		}
	}
	a, _ := app.store.GetArticle("old")
	a.Body = "edited"
	if err := app.store.SaveArticle(a); err != nil {
		t.Fatal(err)
	}
	a, _ = app.store.GetArticle("old")
	if err := app.runHugo(context.Background()); err != nil {
		t.Fatal(err)
	}
	read := func(name string) string {
		t.Helper()
		b, err := os.ReadFile(filepath.Join(app.cfg.PublicDir, name))
		if err != nil {
			t.Fatal(err)
		}
		return html.UnescapeString(string(b))
	}
	index := read("posts/index.html")
	if newer, older := strings.Index(index, `data-title="DistinctNewTitle"`), strings.Index(index, `data-title="DistinctOldTitle"`); newer < 0 || older <= newer {
		t.Fatalf("creation order incorrect: newer=%d older=%d", newer, older)
	}
	for name, html := range map[string]string{"index": index, "reading": read("posts/older/index.html")} {
		for key, d := range map[string]time.Time{"created": early, "updated": a.UpdatedAt} {
			if !strings.Contains(html, `data-article-`+key+` datetime="`+d.Format(time.RFC3339)+`"`) {
				t.Errorf("%s missing %s time %v", name, key, d)
			}
		}
	}
	rss := read("index.xml")
	if older, newer := strings.Index(rss, "DistinctOldTitle"), strings.Index(rss, "DistinctNewTitle"); older < 0 || newer <= older || !strings.Contains(rss, pub.Format(time.RFC1123Z)) {
		t.Errorf("RSS must use publication dates: %s", rss)
	}
}
