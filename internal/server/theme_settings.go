package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

func (app *App) themeSettingsPath() string { return runtimeDataPath(app.cfg.DataDir, "theme.json") }

// The same choices drive validation, the admin preview and public CSS.
type readingTone struct{ ID, Label, Light, Dark string }

var readingTones = []readingTone{
	{"sage", "松绿", "#547d6d", "#a9c8bc"},
	{"ocean", "海蓝", "#365f96", "#9ec9fa"},
	{"iris", "鸢紫", "#70558b", "#ceaff0"},
	{"amber", "琥珀", "#90592d", "#edc494"},
}

func (ThemeSettings) Tones() []readingTone { return readingTones }

func (t ThemeSettings) tone() readingTone {
	for _, tone := range readingTones {
		if tone.ID == t.ReaderTone {
			return tone
		}
	}
	return readingTones[0]
}

type readingOption struct{ Value, Label string }
type readingControl struct {
	Name, Label, Value, Default string
	Options                     []readingOption
}

func (t ThemeSettings) ReadingControls() []readingControl {
	sizes := []readingOption{{"15px", "15 px"}, {"16px", "16 px"}, {"17px", "17 px"}, {"18px", "18 px"}, {"19px", "19 px"}, {"20px", "20 px"}, {"21px", "21 px"}}
	return []readingControl{
		{"body_font_size", "桌面字号", t.BodyFontSize, "17px", sizes},
		{"mobile_font_size", "手机字号", t.MobileFontSize, "16px", sizes},
		{"line_height", "正文行距", t.LineHeight, "1.82", []readingOption{{"1.6", "紧凑"}, {"1.82", "标准"}, {"2", "宽松"}}},
		{"reader_width", "桌面阅读区最大宽度", t.ReaderWidth, "1120px", []readingOption{{"800px", "800 px"}, {"960px", "960 px"}, {"1120px", "1120 px"}}},
	}
}

func (c readingControl) accepts(value string) bool {
	for _, option := range c.Options {
		if option.Value == value {
			return true
		}
	}
	return false
}

func (t *ThemeSettings) setReadingValue(name, value string) {
	switch name {
	case "body_font_size":
		t.BodyFontSize = value
	case "mobile_font_size":
		t.MobileFontSize = value
	case "line_height":
		t.LineHeight = value
	case "reader_width":
		t.ReaderWidth = value
	}
}

func defaultThemeSettings() ThemeSettings {
	return ThemeSettings{
		Accent: "#0ea5e9", Accent2: "#2563eb", Background: "#fbfaf7", Panel: "#fffdfa", Text: "#15345b", Muted: "#64748b",
		Radius: "18px", Shadow: "soft", MaxWidth: "1280px",
		ReaderTone: "sage", BodyFontSize: "17px", MobileFontSize: "16px", LineHeight: "1.82", ReaderWidth: "1120px",
	}
}

func (t *ThemeSettings) normalizeReading() {
	t.ReaderTone = t.tone().ID
	for _, c := range t.ReadingControls() {
		if !c.accepts(c.Value) {
			t.setReadingValue(c.Name, c.Default)
		}
	}
}

func (app *App) loadThemeSettings() (ThemeSettings, error) {
	t := defaultThemeSettings()
	b, err := os.ReadFile(app.themeSettingsPath())
	if errors.Is(err, os.ErrNotExist) {
		return t, nil
	}
	if err != nil {
		return t, err
	}
	if len(strings.TrimSpace(string(b))) > 0 {
		if err := json.Unmarshal(b, &t); err != nil {
			return t, err
		}
	}
	t.normalizeReading()
	return t, nil
}

func applyThemeForm(t *ThemeSettings, form url.Values) error {
	// A stale preset form must not replace a newer palette or background.
	if form.Get("appearance_version") != "2" {
		return errors.New("外观设置已更新，请刷新页面后重试。")
	}
	for _, c := range t.ReadingControls() {
		value := form.Get(c.Name)
		if !c.accepts(value) {
			return errors.New("请选择有效的阅读排版选项。")
		}
		t.setReadingValue(c.Name, value)
	}
	t.ReaderTone = form.Get("reader_tone")
	if t.tone().ID != t.ReaderTone {
		return errors.New("请选择有效的阅读配色。")
	}
	var invalid error
	for _, field := range []struct {
		name string
		dest *string
	}{
		{"home_light", &t.HomeLight}, {"home_dark", &t.HomeDark},
		{"posts_light", &t.PostsLight}, {"posts_dark", &t.PostsDark},
	} {
		if !form.Has(field.name) {
			continue
		}
		value, err := settingsURL(form.Get(field.name), false)
		if err != nil {
			invalid = err
			value = form.Get(field.name)
		}
		*field.dest = value
	}
	return invalid
}

func (app *App) saveThemeSettings(t ThemeSettings) error {
	if err := os.MkdirAll(filepath.Dir(app.themeSettingsPath()), 0700); err != nil {
		return err
	}
	b, err := json.MarshalIndent(t, "", "  ")
	if err != nil {
		return err
	}
	tmp := app.themeSettingsPath() + ".tmp"
	if err := os.WriteFile(tmp, b, 0600); err != nil {
		return err
	}
	return os.Rename(tmp, app.themeSettingsPath())
}

// Older palettes still supply colors for secondary controls. Keep them intact
// without advertising them as scene-wide overrides.
var cssColorRE = regexp.MustCompile(`^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$`)
var cssSizeRE = regexp.MustCompile(`^([0-9]+(\.[0-9]+)?|\.[0-9]+)(px|rem|em|%)$`)

func safeCSSColor(v, fallback string) string {
	v = strings.TrimSpace(v)
	if cssColorRE.MatchString(v) {
		return v
	}
	return fallback
}

func safeCSSSize(v, fallback string) string {
	v = strings.TrimSpace(v)
	if cssSizeRE.MatchString(v) {
		return v
	}
	return fallback
}

func (app *App) writeThemeCSS(t ThemeSettings) error {
	if err := os.MkdirAll(buildPath("static", "css"), 0755); err != nil {
		return err
	}
	shadow := "0 18px 45px rgba(55,84,120,.08)"
	if t.Shadow == "none" {
		shadow = "none"
	} else if t.Shadow == "strong" {
		shadow = "0 24px 70px rgba(39,74,112,.16)"
	}
	t.normalizeReading()
	tone := t.tone()
	d := defaultThemeSettings()
	css := fmt.Sprintf(`:root{
  --bg:%s;
  --panel:%s;
  --text:%s;
  --muted:%s;
  --accent:%s;
  --accent-2:%s;
  --radius:%s;
  --max:%s;
  --shadow:%s;
  --reader-size:%s;
  --reader-mobile-size:%s;
  --reader-leading:%s;
  --reader-width:%s;
  --reader-light-accent:%s;
  --reader-dark-accent:%s;
}
`, safeCSSColor(t.Background, d.Background), safeCSSColor(t.Panel, d.Panel), safeCSSColor(t.Text, d.Text),
		safeCSSColor(t.Muted, d.Muted), safeCSSColor(t.Accent, d.Accent), safeCSSColor(t.Accent2, d.Accent2),
		safeCSSSize(t.Radius, d.Radius), safeCSSSize(t.MaxWidth, d.MaxWidth), shadow,
		t.BodyFontSize, t.MobileFontSize, t.LineHeight, t.ReaderWidth, tone.Light, tone.Dark)
	return os.WriteFile(buildPath("static", "css", "theme-vars.css"), []byte(css), 0644)
}

func (app *App) ensureThemeDefaults() error {
	t, err := app.loadThemeSettings()
	if err != nil {
		return err
	}
	if _, err := os.Stat(app.themeSettingsPath()); errors.Is(err, os.ErrNotExist) {
		if err := app.saveThemeSettings(t); err != nil {
			return err
		}
	}
	return app.writeThemeCSS(t)
}
