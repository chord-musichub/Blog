package server

import (
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSaveCoverCropStoresDerivedWebPWithoutReplacingSource(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "source.png"), []byte("original"), 0644); err != nil {
		t.Fatal(err)
	}

	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	if err := writer.WriteField("source", "/uploads/alice/source.png"); err != nil {
		t.Fatal(err)
	}
	if err := writer.WriteField("variant", "1x1"); err != nil {
		t.Fatal(err)
	}
	part, err := writer.CreateFormFile("crop", "source-16x9.webp")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write([]byte("RIFF\x04\x00\x00\x00WEBP")); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}

	req := httptest.NewRequest(http.MethodPost, "/admin/media?action=cover-crop", &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	res := httptest.NewRecorder()
	app := &App{}
	app.saveCoverCrop(res, req, mediaLibraryContext{owner: "alice", dir: dir})
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", res.Code, res.Body.String())
	}
	var response struct {
		OK   bool   `json:"ok"`
		Path string `json:"path"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	if !response.OK || response.Path == "/uploads/alice/source.png" || filepath.Ext(response.Path) != ".webp" || !strings.Contains(response.Path, "-1x1.webp") {
		t.Fatalf("unexpected crop response: %+v", response)
	}
	if _, err := os.Stat(filepath.Join(dir, filepath.Base(response.Path))); err != nil {
		t.Fatalf("derived cover was not saved: %v", err)
	}
	original, err := os.ReadFile(filepath.Join(dir, "source.png"))
	if err != nil || string(original) != "original" {
		t.Fatalf("source image was changed: %q, %v", original, err)
	}
}

func TestSaveCoverUploadStoresOwnedImage(t *testing.T) {
	dir := t.TempDir()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	part, err := writer.CreateFormFile("cover", "my-cover.png")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write([]byte("image-bytes")); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}

	req := httptest.NewRequest(http.MethodPost, "/admin/media?action=cover-upload", &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	res := httptest.NewRecorder()
	app := &App{cfg: Config{DataDir: t.TempDir(), MaxUploadBytes: 1024 * 1024}}
	app.saveCoverUpload(res, req, mediaLibraryContext{owner: "alice", dir: dir})
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", res.Code, res.Body.String())
	}
	var response struct {
		OK   bool   `json:"ok"`
		Path string `json:"path"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	if !response.OK || response.Path == "" || filepath.Ext(response.Path) != ".png" {
		t.Fatalf("unexpected upload response: %+v", response)
	}
	stored, err := os.ReadFile(filepath.Join(dir, "general", filepath.Base(response.Path)))
	if err != nil || string(stored) != "image-bytes" {
		t.Fatalf("cover was not stored correctly: %q, %v", stored, err)
	}
}

func TestImportLegacyMediaCopiesOnlyKnownStaticImage(t *testing.T) {
	root := t.TempDir()
	previousDir, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chdir(root); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chdir(previousDir) })
	if err := os.MkdirAll(filepath.Join("frontend/site/static", "media", "projects"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join("frontend/site/static", "media", "projects", "legacy.png"), []byte("old-image"), 0644); err != nil {
		t.Fatal(err)
	}
	mediaDir := filepath.Join(root, "uploads", "alice")
	if err := os.MkdirAll(mediaDir, 0755); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/admin/media?action=media-import", strings.NewReader("source=%2Fmedia%2Fprojects%2Flegacy.png"))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res := httptest.NewRecorder()
	(&App{}).importLegacyMedia(res, req, mediaLibraryContext{owner: "alice", dir: mediaDir})
	if res.Code != http.StatusOK || !strings.Contains(res.Body.String(), "/uploads/alice/projects/f") || strings.Contains(res.Body.String(), "legacy.png") {
		t.Fatalf("legacy import failed: status=%d body=%s", res.Code, res.Body.String())
	}
	entries, err := os.ReadDir(mediaDir)
	if err != nil || len(entries) != 1 {
		t.Fatalf("expected one copied media file, entries=%v err=%v", entries, err)
	}
}

func TestImportLegacyMediaAcceptsBrowserFormDataForMemoryImage(t *testing.T) {
	root := t.TempDir()
	previousDir, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chdir(root); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chdir(previousDir) })
	if err := os.MkdirAll(filepath.Join("frontend/site/static", "media", "memories"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join("frontend/site/static", "media", "memories", "11.png"), []byte("old-memory"), 0644); err != nil {
		t.Fatal(err)
	}
	mediaDir := filepath.Join(root, "uploads", "songline")
	if err := os.MkdirAll(mediaDir, 0755); err != nil {
		t.Fatal(err)
	}

	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	if err := writer.WriteField("source", "/media/memories/11.png"); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/admin/media?action=media-import", &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	res := httptest.NewRecorder()
	(&App{}).importLegacyMedia(res, req, mediaLibraryContext{owner: "songline", dir: mediaDir})
	if res.Code != http.StatusOK || !strings.Contains(res.Body.String(), `"ok":true`) {
		t.Fatalf("multipart memory import failed: status=%d body=%s", res.Code, res.Body.String())
	}
}

func TestSiteCropPNGDimensions(t *testing.T) {
	for _, tc := range []struct {
		variant       string
		width, height int
		allowed       bool
	}{
		{"1x1", 512, 512, true},
		{"40x21", 1200, 630, true},
		{"40x21", 512, 512, false},
		{"1x1", 512, 513, false},
		{"16x9", 1200, 630, false},
	} {
		var buf bytes.Buffer
		if err := png.Encode(&buf, image.NewNRGBA(image.Rect(0, 0, tc.width, tc.height))); err != nil {
			t.Fatal(err)
		}
		file := bytes.NewReader(buf.Bytes())
		ext, err := cropExtension(file, normalizeCropVariant(tc.variant))
		if (err == nil) != tc.allowed || (tc.allowed && (ext != ".png" || file.Len() != buf.Len())) {
			t.Errorf("crop %s %dx%d: %q %v", tc.variant, tc.width, tc.height, ext, err)
		}
	}
	if _, err := cropExtension(bytes.NewReader([]byte("not a real image")), "1x1"); err == nil {
		t.Fatal("invalid icon accepted")
	}
}
