package server

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	pendingMediaLifetime = 30 * time.Minute
	pendingMediaPerUser  = 2
	pendingMediaTotal    = 6
)

type pendingMediaUploads struct {
	mu        sync.Mutex
	entries   map[string]*pendingMediaUpload
	lastSweep time.Time
}

type pendingMediaUpload struct {
	user, owner, session string
	name, path, location string
	file                 *os.File
	ready                bool
	timer                *time.Timer
}

func (uploads *pendingMediaUploads) discard(id string, upload *pendingMediaUpload) {
	// Called while holding mu. Unlinking a canceled transfer also ensures that
	// a writer finishing later cannot make it available for confirmation.
	upload.timer.Stop()
	delete(uploads.entries, id)
	if upload.file != nil {
		_ = upload.file.Close()
	}
	if upload.path != "" {
		if err := os.Remove(upload.path); err != nil && !errors.Is(err, os.ErrNotExist) {
			log.Printf("remove temporary media: %v", err)
		}
	}
}

func (uploads *pendingMediaUploads) expire(id string, upload *pendingMediaUpload) {
	upload.timer = time.AfterFunc(pendingMediaLifetime, func() {
		uploads.mu.Lock()
		defer uploads.mu.Unlock()
		if uploads.entries[id] == upload {
			uploads.discard(id, upload)
		}
	})
}

func (app *App) pendingMediaDir() string {
	// Keep the staging file on the same filesystem for atomic publication.
	// Public media routing rejects hidden path components.
	return filepath.Join(app.mediaRootDir(), ".pending-uploads")
}

func (app *App) handlePendingMediaUpload(w http.ResponseWriter, r *http.Request, media mediaLibraryContext) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	reply := func(status int, fields map[string]any) {
		fields["ok"] = status < 400
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(fields)
	}
	fail := func(status int, message string) { reply(status, map[string]any{"error": message}) }
	session, err := r.Cookie("session")
	if err != nil || media.user.Username == "" {
		fail(http.StatusUnauthorized, "登录已失效，请刷新后重试")
		return
	}
	if r.Method != http.MethodPost || r.Header.Get("X-Songline-Upload") != "1" {
		fail(http.StatusBadRequest, "无效的上传请求")
		return
	}

	uploads := &app.mediaUploads
	action := r.URL.Query().Get("action")
	if action == "upload-start" || action == "upload-confirm" {
		r.Body = http.MaxBytesReader(w, r.Body, 8*1024)
		if err := r.ParseForm(); err != nil {
			fail(http.StatusBadRequest, "无效的上传表单")
			return
		}
	}
	if action == "upload-start" {
		name := r.PostForm.Get("name")
		if len(name) > 1024 || !isAllowedMediaExtension(strings.ToLower(filepath.Ext(name))) {
			fail(http.StatusBadRequest, "不支持此文件类型")
			return
		}
		uploads.mu.Lock()
		defer uploads.mu.Unlock()
		userPending, total := 0, 0
		for _, entry := range uploads.entries {
			if entry.location != "" {
				continue
			}
			total++
			if entry.user == media.user.Username {
				userPending++
			}
		}
		if userPending >= pendingMediaPerUser || total >= pendingMediaTotal || len(uploads.entries) >= 256 {
			fail(http.StatusTooManyRequests, "待确认的上传过多，请先取消或完成已有上传")
			return
		}
		var token [16]byte
		if _, err := rand.Read(token[:]); err != nil {
			fail(http.StatusInternalServerError, "无法开始预上传")
			return
		}
		id := hex.EncodeToString(token[:])
		upload := &pendingMediaUpload{user: media.user.Username, owner: media.owner, session: app.sign(session.Value), name: name}
		if uploads.entries == nil {
			uploads.entries = make(map[string]*pendingMediaUpload)
		}
		app.sweepPendingMedia()
		uploads.entries[id] = upload
		uploads.expire(id, upload)
		reply(http.StatusOK, map[string]any{"id": id})
		return
	}

	id := r.URL.Query().Get("id")
	uploads.mu.Lock()
	upload := uploads.entries[id]
	if upload == nil || upload.user != media.user.Username || upload.owner != media.owner || upload.session != app.sign(session.Value) {
		uploads.mu.Unlock()
		fail(http.StatusGone, "预上传已失效，请重新选择文件")
		return
	}
	switch action {
	case "upload-cancel":
		if upload.location == "" {
			uploads.discard(id, upload)
		}
		uploads.mu.Unlock()
		reply(http.StatusOK, map[string]any{})
	case "upload-content":
		if upload.file != nil || upload.ready || upload.location != "" {
			uploads.mu.Unlock()
			fail(http.StatusConflict, "此文件已在传输或已上传")
			return
		}
		limit := app.cfg.MaxUploadBytes
		if limit <= 0 {
			limit = 512 * 1024 * 1024
		}
		if r.ContentLength > limit || r.ContentLength == 0 {
			uploads.discard(id, upload)
			uploads.mu.Unlock()
			fail(http.StatusRequestEntityTooLarge, "文件为空或超过服务器允许的大小")
			return
		}
		dir := app.pendingMediaDir()
		var file *os.File
		err := os.MkdirAll(dir, 0700)
		if err == nil {
			file, err = os.OpenFile(filepath.Join(dir, id), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		}
		if err != nil {
			uploads.discard(id, upload)
			uploads.mu.Unlock()
			fail(http.StatusInternalServerError, "无法创建临时文件")
			return
		}
		upload.path, upload.file = file.Name(), file
		uploads.mu.Unlock()
		r.Body = http.MaxBytesReader(w, r.Body, limit)
		n, copyErr := io.Copy(file, r.Body)
		closeErr := file.Close()
		uploads.mu.Lock()
		defer uploads.mu.Unlock()
		if uploads.entries[id] != upload {
			fail(http.StatusGone, "预上传已取消或过期")
			return
		}
		upload.file = nil
		if copyErr != nil || closeErr != nil || n == 0 || r.Context().Err() != nil {
			uploads.discard(id, upload)
			var limitErr *http.MaxBytesError
			if errors.As(copyErr, &limitErr) {
				fail(http.StatusRequestEntityTooLarge, "文件超过服务器允许的大小")
			} else {
				fail(http.StatusBadRequest, "预上传中断或文件为空，请重试")
			}
			return
		}
		upload.ready = true
		upload.timer.Reset(pendingMediaLifetime)
		reply(http.StatusOK, map[string]any{})
	case "upload-confirm":
		defer uploads.mu.Unlock()
		if upload.location == "" {
			if !upload.ready {
				fail(http.StatusConflict, "文件仍在传输，请稍候")
				return
			}
			dir, category, name, err := mediaUploadDestination(media, upload.name, r.PostForm.Get("filename"), r.PostForm.Get("category"))
			if err != nil {
				fail(http.StatusBadRequest, err.Error())
				return
			}
			if err = os.Chmod(upload.path, 0644); err == nil {
				// An exclusive hard link publishes complete bytes without a
				// second copy or overwriting an existing media file.
				err = os.Link(upload.path, filepath.Join(dir, name))
			}
			if err != nil {
				if errors.Is(err, os.ErrExist) {
					fail(http.StatusConflict, "同名文件已存在，请换一个文件名")
				} else {
					fail(http.StatusInternalServerError, "无法保存素材，请重试")
				}
				return
			}
			if err := app.recordUpload(media, filepath.Join(category, name), upload.name); err != nil {
				fail(http.StatusInternalServerError, "无法保存素材信息，请重试")
				return
			}
			publicPath := userMediaPublicPath(media.owner, filepath.Join(category, name))
			upload.location = app.adminURL(mediaLibraryURL(media, "已上传："+publicPath))
			if err := os.Remove(upload.path); err == nil {
				upload.path = ""
			}
			upload.timer.Reset(pendingMediaLifetime)
		}
		reply(http.StatusOK, map[string]any{"location": upload.location})
	default:
		uploads.mu.Unlock()
		fail(http.StatusBadRequest, "无效的上传请求")
	}
}

// A process crash can leave a staging file behind. Sweep only expired
// temporary files, leaving another running process's recent transfers alone.
// Caller holds mediaUploads.mu.
func (app *App) sweepPendingMedia() {
	now := time.Now()
	if now.Sub(app.mediaUploads.lastSweep) < time.Hour {
		return
	}
	app.mediaUploads.lastSweep = now
	dir := app.pendingMediaDir()
	files, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, file := range files {
		id := file.Name()
		if _, err := hex.DecodeString(id); len(id) != 32 || err != nil || app.mediaUploads.entries[id] != nil {
			continue
		}
		if info, err := file.Info(); err == nil && info.Mode().IsRegular() && now.Sub(info.ModTime()) > 24*time.Hour {
			_ = os.Remove(filepath.Join(dir, id))
		}
	}
}
