package server

import (
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
)

func TestThemeCSSValueValidation(t *testing.T) {
	if got := safeCSSColor("#0ea5e9", "#000000"); got != "#0ea5e9" {
		t.Fatalf("safeCSSColor = %q", got)
	}
	if got := safeCSSColor("url(javascript:bad)", "#000000"); got != "#000000" {
		t.Fatalf("unsafe color = %q", got)
	}
	if got := safeCSSSize("1.5rem", "18px"); got != "1.5rem" {
		t.Fatalf("safeCSSSize = %q", got)
	}
	if got := safeCSSSize("calc(1px)", "18px"); got != "18px" {
		t.Fatalf("unsafe size = %q", got)
	}
	if safeCSSColor("#abcde", "") != "" || safeCSSSize("1..5px", "") != "" {
		t.Fatal("malformed legacy CSS")
	}
}

func themeFormFixture() url.Values {
	return url.Values{
		"appearance_version": {"2"}, "body_font_size": {"20px"}, "mobile_font_size": {"19px"},
		"line_height": {"2"}, "reader_width": {"800px"}, "reader_tone": {"iris"},
		"home_light":  {"/uploads/admin/backgrounds/home-day.webp"},
		"home_dark":   {"/uploads/admin/backgrounds/home-night.webp"},
		"posts_light": {"/uploads/admin/backgrounds/posts-day.webp"},
		"posts_dark":  {"/uploads/admin/backgrounds/posts-night.webp"},
	}
}

func TestThemeSettingsPublication(t *testing.T) {
	app, owner, _ := publicationFixture(t)
	old := defaultThemeSettings()
	old.Accent = "#123456"
	old.ContentWidth = "880px"
	old.Preset = "winter"
	if err := app.saveThemeSettings(old); err != nil {
		t.Fatal(err)
	}
	res := httptest.NewRecorder()
	app.handleThemeSettings(res, articleRequest(app, "POST", "/admin/theme", themeFormFixture(), owner))
	if res.Code != 303 || !strings.HasPrefix(res.Header().Get("Location"), "/write/admin/theme?") {
		t.Fatal(res.Code, res.Header())
	}
	got, err := app.loadThemeSettings()
	if err != nil || got.Accent != old.Accent || got.ContentWidth != old.ContentWidth || got.Preset != old.Preset || got.MobileFontSize != "19px" || got.ReaderTone != "iris" {
		t.Fatalf("theme: %+v %v", got, err)
	}
	css, err := os.ReadFile(buildPath("static", "css", "theme-vars.css"))
	if err != nil {
		t.Fatal(err)
	}
	for _, rule := range []string{"--reader-size:20px", "--reader-mobile-size:19px", "--reader-leading:2;", "--reader-width:800px", "--reader-light-accent:#70558b", "--reader-dark-accent:#ceaff0", "--accent:#123456"} {
		if !strings.Contains(string(css), rule) {
			t.Errorf("missing %s", rule)
		}
	}
	data, err := os.ReadFile(buildPath("data", "theme.json"))
	if err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"home_light", "home_dark", "posts_light", "posts_dark"} {
		if !strings.Contains(string(data), themeFormFixture().Get(field)) {
			t.Error("missing public image", field)
		}
	}
	res = httptest.NewRecorder()
	app.handleThemeSettings(res, articleRequest(app, "GET", "/admin/theme", nil, owner))
	html := res.Body.String()
	if !strings.Contains(html, "posts-night.webp") || !strings.Contains(html, `value="19px" selected`) {
		t.Fatal("saved appearance not restored")
	}
	for _, key := range []string{"preset", "use_custom", "accent", "panel", "shadow", "radius", "background", "hero_height", "watercolor", "max_width", "content_width"} {
		if strings.Contains(html, `name="`+key+`"`) {
			t.Error("obsolete control", key)
		}
	}
	f := themeFormFixture()
	f.Set("home_light", "")
	if err := applyThemeForm(&got, f); err != nil || got.HomeLight != "" || got.HomeDark != f.Get("home_dark") {
		t.Fatal("reset one background", err)
	}
}

func TestThemeInvalidAndStaleFormsPreserveSavedSettings(t *testing.T) {
	app, owner, _ := publicationFixture(t)
	if err := app.saveThemeSettings(defaultThemeSettings()); err != nil {
		t.Fatal(err)
	}
	before, _ := os.ReadFile(app.themeSettingsPath())
	for key, bad := range map[string]string{"appearance_version": "", "reader_tone": "other", "body_font_size": "100vw", "mobile_font_size": "1px", "reader_width": "9000px", "line_height": "1;color:red", "home_dark": "javascript:bad", "posts_light": "//example.com/assets"} {
		form := themeFormFixture()
		form.Set(key, bad)
		res := httptest.NewRecorder()
		app.handleThemeSettings(res, articleRequest(app, "POST", "/admin/theme", form, owner))
		if res.Code != 400 {
			t.Errorf("accepted %s: %d", key, res.Code)
		}
		after, _ := os.ReadFile(app.themeSettingsPath())
		if string(after) != string(before) {
			t.Fatal("invalid form persisted")
		}
	}
}
