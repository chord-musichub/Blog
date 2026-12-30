package server

import (
	"encoding/json"
	"encoding/xml"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestSiteFormRetainsLegacySettingsAndNewMetadata(t *testing.T) {
	app, owner, _ := publicationFixture(t)
	original := defaultSiteSettings()
	original.Home.RecommendedCount = 9
	original.Background.Image = "/uploads/old.jpg"
	original.Site.Logo = "legacy"
	if err := app.saveSiteSettings(original); err != nil {
		t.Fatal(err)
	}
	form := url.Values{"site_title": {" Demo "}, "home_title": {" Page "}, "description": {"A & B"}, "favicon": {"uploads/icon.png"}, "share_image": {"uploads/p.jpg"}, "share_image_alt": {" Demo photo "}, "public_origin": {"https://example.test/"}, "logo": {"retired"}, "social_present": {"1"}, "show_github": {"on"}}
	for _, fields := range []url.Values{form, {"site_title": {"Demo"}}} {
		response := httptest.NewRecorder()
		app.handleSiteSettings(response, articleRequest(app, "POST", "/admin/site", fields, owner))
		if response.Code != 303 || !strings.HasPrefix(response.Header().Get("Location"), "/write/admin/site?") {
			t.Fatal(response.Code, response.Header())
		}
		got, err := app.loadSiteSettings()
		if err != nil {
			t.Fatal(err)
		}
		if got.Site.Title != "Demo" || got.Site.HomeTitle != "Page" || got.Site.Description != "A & B" || got.Site.Favicon != "/uploads/icon.png" || got.Site.LogoIcon != original.Site.LogoIcon || got.Site.ShareImage != "/uploads/p.jpg" || got.Site.ShareImageAlt != "Demo photo" || got.Site.PublicOrigin != "https://example.test" {
			t.Fatalf("metadata: %+v", got.Site)
		}
		if got.Home != original.Home || got.Background != original.Background || got.Boot != original.Boot || got.Site.Logo != "legacy" || got.Comments != original.Comments || got.Pages != original.Pages || got.Social.ShowEmail || !got.Social.ShowGitHub {
			t.Fatal("unrelated settings changed")
		}
	}
	app.cfg.PublicSiteURL = "https://deployment.test"
	response := httptest.NewRecorder()
	app.handleSiteSettings(response, articleRequest(app, "GET", "/admin/site", nil, owner))
	html := response.Body.String()
	if !strings.Contains(html, `data-origin="https://deployment.test"`) || !strings.Contains(html, `name="share_image"`) {
		t.Fatal("missing deployment URL or share settings")
	}
	_, settings, found := strings.Cut(html, `class="card site-discovery"`)
	discovery, _, _ := strings.Cut(settings, "<details")
	if !found {
		t.Fatal("missing search and sharing section")
	}
	for _, field := range []string{"favicon", "share_image"} {
		if strings.Count(html, `name="`+field+`"`) != 1 || !strings.Contains(discovery, `name="`+field+`"`) {
			t.Fatalf("expected a single visible %s field", field)
		}
	}
	for _, key := range []string{"logo", "boot_welcome_text", "hero_image", "founded_at", "recommended_count", "background_image", "friends_hero_title", "friends_hero_image", "bilibili_icon", "public_origin"} {
		if strings.Contains(html, `name="`+key+`"`) {
			t.Fatal("unexpected field", key)
		}
	}
	if err := applySiteForm(&original, url.Values{"public_origin": {"https://override.test"}}, true); err != nil || original.Site.PublicOrigin != "" {
		t.Fatal("deployment URL override")
	}
}

func TestSiteFormRejectsInvalidMetadataWithoutSaving(t *testing.T) {
	app, owner, _ := publicationFixture(t)
	if err := app.saveSiteSettings(defaultSiteSettings()); err != nil {
		t.Fatal(err)
	}
	before, _ := os.ReadFile(app.siteSettingsPath())
	for _, form := range []url.Values{
		{"site_title": {" "}}, {"favicon": {"javascript:bad"}}, {"share_image": {"javascript:bad"}}, {"share_image": {"//other.test/img"}},
		{"logo_icon": {"https://name:secret@example.test/logo"}}, {"public_origin": {"https://example.test/subpath"}},
		{"public_origin": {"example.test"}}, {"public_origin": {"https://example.test?tracking=1"}},
	} {
		form.Set("description", "preview text")
		res := httptest.NewRecorder()
		app.handleSiteSettings(res, articleRequest(app, "POST", "/admin/site", form, owner))
		if res.Code != 400 || !strings.Contains(res.Body.String(), "preview text") {
			t.Fatalf("did not reject or keep draft: %v", form)
		}
		after, _ := os.ReadFile(app.siteSettingsPath())
		if string(before) != string(after) {
			t.Fatal("invalid settings persisted")
		}
	}
}

func TestSiteOriginFromHugoFlags(t *testing.T) {
	for _, command := range []string{"hugo --baseURL https://example.test", "hugo --baseURL=https://example.test", "hugo -b https://example.test"} {
		cfg := Config{HugoCommand: command}
		if got := cfg.publicOrigin(); got != "https://example.test" {
			t.Fatalf("origin from %q: %q", command, got)
		}
	}
}

func TestSiteMetadataHugo(t *testing.T) {
	if _, err := exec.LookPath("hugo"); err != nil {
		t.Skip("Hugo unavailable")
	}
	source, err := filepath.Abs("../../frontend/site/layouts")
	if err != nil {
		t.Fatal(err)
	}
	app, owner, _ := publicationFixture(t)
	app.cfg.HugoCommand = "hugo --quiet"
	app.cfg.HugoBuildTimeout = 30 * time.Second
	if err := os.MkdirAll("frontend/site/layouts/partials", 0755); err != nil {
		t.Fatal(err)
	}
	for _, file := range []string{"partials/page-metadata.html", "partials/media-preview-url.html", "index.rss.xml"} {
		if err := copyHugoWorkspaceFile(filepath.Join(source, file), filepath.Join("frontend/site/layouts", file)); err != nil {
			t.Fatal(err)
		}
	}
	for file, body := range map[string]string{
		"frontend/site/hugo.toml":          "baseURL = '/'\n[params]\ndescription='fallback'\n",
		"frontend/site/layouts/index.html": `<head>{{ partial "page-metadata.html" . }}</head>`,
	} {
		if err := os.WriteFile(file, []byte(body), 0644); err != nil {
			t.Fatal(err)
		}
	}
	for _, origin := range []string{"https://owner.test", "https://deploy.test"} {
		if origin == "https://deploy.test" {
			app.cfg.PublicSiteURL = origin
		}
		form := url.Values{"site_title": {"Site"}, "home_title": {"Home"}, "description": {"A & B </script>"}, "favicon": {"/uploads/icon.png"}, "share_image": {"/uploads/card.jpg"}, "share_image_alt": {"Photo"}, "public_origin": {"https://owner.test"}}
		res := httptest.NewRecorder()
		app.handleSiteSettings(res, articleRequest(app, "POST", "/admin/site", form, owner))
		if res.Code != 303 || strings.Contains(res.Header().Get("Location"), "失败") {
			t.Fatalf("build failed: %v", res.Header())
		}
		html, err := os.ReadFile(filepath.Join(app.cfg.PublicDir, "index.html"))
		if err != nil {
			t.Fatal(err)
		}
		for _, want := range []string{
			"<title>Home</title>",
			`name="description" content="A &amp; B &lt;/script&gt;"`,
			`rel="canonical" href="` + origin + "/",
			`rel="icon" href="/uploads/icon.png"`,
			`name="twitter:image" content="` + origin + `/uploads/card.jpg"`,
			`name="robots" content="max-image-preview:large"`,
			`property="og:image" content="` + origin + "/uploads/card.jpg",
			`name="twitter:image:alt" content="Photo"`,
		} {
			if !strings.Contains(string(html), want) {
				t.Fatalf("missing %q in %s", want, html)
			}
		}
		_, data, ok := strings.Cut(string(html), `type="application/ld+json" data-page-meta>`)
		object, _, _ := strings.Cut(data, "</script>")
		var schema map[string]any
		if !ok || json.Unmarshal([]byte(object), &schema) != nil || schema["image"] != origin+"/uploads/card.jpg" || schema["name"] != "Site" || schema["url"] != origin+"/" || schema["description"] != "A & B </script>" {
			t.Fatalf("invalid WebSite JSON: %s", data)
		}
		rss, err := os.ReadFile(filepath.Join(app.cfg.PublicDir, "index.xml"))
		var feed struct {
			Description string `xml:"channel>description"`
		}
		if err != nil || xml.Unmarshal(rss, &feed) != nil || feed.Description != "A & B </script>" {
			t.Fatalf("RSS: %s %v", rss, err)
		}
	}
	// Clearing either setting must not change the purpose of the other image.
	for _, tc := range []struct {
		form        url.Values
		icon, image string
	}{
		{url.Values{"favicon": {""}}, "/uploads/admin/logo/main_logo.png?preview=160", "/uploads/card.jpg"},
		{url.Values{"favicon": {"/uploads/new.png"}, "share_image": {""}}, "/uploads/new.png", ""},
		{url.Values{"article_default_cover": {"/uploads/fallback.jpg"}}, "/uploads/new.png", "/uploads/fallback.jpg"},
	} {
		res := httptest.NewRecorder()
		app.handleSiteSettings(res, articleRequest(app, "POST", "/admin/site", tc.form, owner))
		html, err := os.ReadFile(filepath.Join(app.cfg.PublicDir, "index.html"))
		if err != nil || res.Code != 303 || !strings.Contains(string(html), `rel="icon" href="`+tc.icon+`"`) {
			t.Fatalf("icon mismatch for %v: %v", tc.form, err)
		}
		if tc.image == "" {
			for _, mark := range []string{"og:image", "twitter:image", `"image":`, "max-image-preview"} {
				if strings.Contains(string(html), mark) {
					t.Fatalf("unexpected image fallback: %s", mark)
				}
			}
		} else if !strings.Contains(string(html), `property="og:image" content="https://deploy.test`+tc.image+`"`) {
			t.Fatalf("missing display image %q", tc.image)
		}
	}
}
