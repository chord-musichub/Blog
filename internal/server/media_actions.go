package server

import (
	"encoding/json"
	"errors"
	"image/png"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

// 媒体库的修改动作：重命名、删除与上传。
func (app *App) renameMediaFile(w http.ResponseWriter, r *http.Request, media mediaLibraryContext) {
	oldPath := strings.TrimSpace(r.FormValue("old_path"))
	newRaw := strings.TrimSpace(r.FormValue("new_name"))
	oldName, err := isMediaPathOwnedBy(media.owner, oldPath)
	if err != nil {
		app.renderMediaLibrary(w, r, media, map[string]any{"Error": "重命名失败：只能重命名你自己媒体库里的文件"})
		return
	}
	newName := safeUploadName(newRaw)
	if newName == "" {
		app.renderMediaLibrary(w, r, media, map[string]any{"Error": "重命名失败：新文件名不能为空"})
		return
	}
	oldExt := strings.ToLower(filepath.Ext(oldName))
	newExt := strings.ToLower(filepath.Ext(newName))
	if !isAllowedMediaExtension(newExt) {
		app.renderMediaLibrary(w, r, media, map[string]any{"Error": "重命名失败：只允许图片、pdf、zip、mp3、wav、txt、md"})
		return
	}
	if oldExt != "" && newExt != oldExt {
		app.renderMediaLibrary(w, r, media, map[string]any{"Error": "重命名失败：为了避免引用失效，请保持原扩展名 " + oldExt})
		return
	}
	oldFile := filepath.Join(media.dir, oldName)
	newName = filepath.Join(filepath.Dir(oldName), newName)
	if filepath.Dir(oldName) == "." {
		newName = filepath.Base(newName)
	}
	newFile := filepath.Join(media.dir, newName)
	if oldFile == newFile {
		app.redirect(w, r, mediaLibraryURL(media, "文件名没有变化："+userMediaPublicPath(media.owner, oldName)), http.StatusSeeOther)
		return
	}
	if _, err := os.Stat(newFile); err == nil {
		app.renderMediaLibrary(w, r, media, map[string]any{"Error": "重命名失败：新文件名已存在"})
		return
	}
	if err := app.removeMediaName(media, oldName, func() error {
		// Same-directory hard link + unlink cannot overwrite a concurrently
		// uploaded destination, unlike os.Rename on Unix.
		if err := os.Link(oldFile, newFile); err != nil {
			return err
		}
		if err := app.copyMediaCategory(media, oldName, newName); err != nil {
			return errors.Join(err, os.Remove(newFile))
		}
		if err := os.Remove(oldFile); err != nil {
			return errors.Join(err, os.Remove(newFile))
		}
		return nil
	}); err != nil {
		app.renderMediaLibrary(w, r, media, map[string]any{"Error": "重命名失败：" + err.Error()})
		return
	}
	if err := app.runHugo(r.Context()); err != nil {
		log.Printf("hugo build after media rename error: %v", err)
	}
	app.redirect(w, r, mediaLibraryURL(media, "已重命名为："+userMediaPublicPath(media.owner, newName)), http.StatusSeeOther)
}

func (app *App) deleteMediaFile(w http.ResponseWriter, r *http.Request, media mediaLibraryContext) {
	oldPath := strings.TrimSpace(r.FormValue("old_path"))
	oldName, err := isMediaPathOwnedBy(media.owner, oldPath)
	if err != nil {
		app.renderMediaLibrary(w, r, media, map[string]any{"Error": "删除失败：只能删除你自己媒体库里的文件"})
		return
	}
	if err := app.removeMediaName(media, oldName, func() error { return os.Remove(filepath.Join(media.dir, oldName)) }); err != nil {
		app.renderMediaLibrary(w, r, media, map[string]any{"Error": "删除失败：" + err.Error()})
		return
	}
	if err := app.runHugo(r.Context()); err != nil {
		log.Printf("hugo build after media delete error: %v", err)
	}
	app.redirect(w, r, mediaLibraryURL(media, "已删除："+userMediaPublicPath(media.owner, oldName)), http.StatusSeeOther)
}

func (app *App) uploadMediaFile(w http.ResponseWriter, r *http.Request, media mediaLibraryContext) {
	r.Body = http.MaxBytesReader(w, r.Body, app.cfg.MaxUploadBytes)
	if err := r.ParseMultipartForm(app.cfg.MaxUploadBytes); err != nil {
		// 记录原始错误，避免前端将所有失败都误报为“文件过大”。
		log.Printf("media upload multipart parse failed: limit=%d content_length=%d content_type=%q error=%v", app.cfg.MaxUploadBytes, r.ContentLength, r.Header.Get("Content-Type"), err)

		message := "上传失败：表单解析失败或上传中断，请重试"
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			message = "上传失败：文件超过服务器允许的大小"
		}
		app.renderMediaLibrary(w, r, media, map[string]any{"Error": message})
		return
	}
	file, header, err := r.FormFile("media")
	if err != nil {
		app.renderMediaLibrary(w, r, media, map[string]any{"Error": "请选择文件"})
		return
	}
	defer file.Close()

	ext := strings.ToLower(filepath.Ext(header.Filename))
	if !isAllowedMediaExtension(ext) {
		app.renderMediaLibrary(w, r, media, map[string]any{"Error": "只允许上传图片、视频（mp4/webm/mov）、音频、pdf、zip、txt、md"})
		return
	}
	categoryDir, category, name, err := mediaUploadDestination(media, header.Filename, r.FormValue("filename"), r.FormValue("category"))
	if err != nil {
		app.renderMediaLibrary(w, r, media, map[string]any{"Error": err.Error()})
		return
	}

	out, err := os.OpenFile(filepath.Join(categoryDir, name), os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0644)
	if err != nil {
		if errors.Is(err, os.ErrExist) {
			app.renderMediaLibrary(w, r, media, map[string]any{"Error": "上传失败：同名文件已存在，请换一个文件名"})
			return
		}
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	_, copyErr := io.Copy(out, file)
	closeErr := out.Close()
	if err := errors.Join(copyErr, closeErr); err != nil {
		_ = os.Remove(filepath.Join(categoryDir, name))
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if err := app.recordUpload(media, filepath.Join(category, name), header.Filename); err != nil {
		http.Error(w, "无法保存素材信息", 500)
		return
	}
	if err := app.runHugo(r.Context()); err != nil {
		log.Printf("hugo build after media upload error: %v", err)
	}
	app.redirect(w, r, mediaLibraryURL(media, "已上传："+userMediaPublicPath(media.owner, filepath.Join(category, name))), http.StatusSeeOther)
}

func mediaUploadDestination(media mediaLibraryContext, original, customName, category string) (string, string, string, error) {
	dir, category, err := mediaDirectoryForCategory(media, category)
	if err != nil {
		return "", "", "", errors.New("上传失败：无法创建素材分类")
	}
	ext := strings.ToLower(filepath.Ext(original))
	// Keep explicit filenames from pre-upgrade clients working. The current
	// uploader sends only the original display label and category.
	name := safeUploadName(customName)
	if name == "" {
		name = "f" + newID()[:12] + ext
	}
	if filepath.Ext(name) == "" {
		name += ext
	}
	if strings.ToLower(filepath.Ext(name)) != ext {
		return "", "", "", errors.New("上传失败：自定义文件名扩展名需要和原文件一致")
	}
	return dir, category, name, nil
}

// saveCoverUpload is the lightweight editor-side upload path. Unlike a general
// media-library upload it does not rebuild the public site: the file is only
// referenced when the creator later saves or publishes the article.
func (app *App) saveCoverUpload(w http.ResponseWriter, r *http.Request, media mediaLibraryContext) {
	writeError := func(status int, message string) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(map[string]any{"ok": false, "error": message})
	}

	maxBytes := app.cfg.MaxUploadBytes
	if maxBytes <= 0 || maxBytes > 16*1024*1024 {
		maxBytes = 16 * 1024 * 1024
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxBytes+1024*1024)
	if err := r.ParseMultipartForm(maxBytes + 1024*1024); err != nil {
		writeError(http.StatusBadRequest, "封面过大或表单格式错误")
		return
	}
	file, header, err := r.FormFile("cover")
	if err != nil {
		writeError(http.StatusBadRequest, "没有收到封面图片")
		return
	}
	defer file.Close()

	ext := strings.ToLower(filepath.Ext(header.Filename))
	if !isCoverImageExtension(ext) {
		writeError(http.StatusBadRequest, "封面只支持 JPG、PNG、WebP、GIF 或 SVG")
		return
	}
	categoryDir, category, err := mediaDirectoryForCategory(media, r.FormValue("category"))
	if err != nil {
		writeError(http.StatusInternalServerError, "无法创建素材分类")
		return
	}
	name := "f" + newID()[:12] + ext
	outputPath := filepath.Join(categoryDir, name)
	out, err := os.OpenFile(outputPath, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0644)
	if err != nil {
		writeError(http.StatusInternalServerError, "无法保存封面")
		return
	}
	n, copyErr := io.Copy(out, io.LimitReader(file, maxBytes+1))
	closeErr := out.Close()
	if copyErr != nil || closeErr != nil || n > maxBytes || r.Context().Err() != nil {
		_ = os.Remove(outputPath)
		writeError(http.StatusBadRequest, "封面保存失败或超过大小限制")
		return
	}

	if err := app.recordUpload(media, filepath.Join(category, name), header.Filename); err != nil {
		writeError(500, "无法保存素材信息")
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"ok":   true,
		"path": userMediaPublicPath(media.owner, filepath.Join(category, name)),
		"name": name,
	})
}

func isCoverImageExtension(ext string) bool {
	switch strings.ToLower(strings.TrimSpace(ext)) {
	case ".jpg", ".jpeg", ".png", ".webp", ".gif", ".svg":
		return true
	default:
		return false
	}
}

// importLegacyMedia is a narrow migration bridge for pictures that existed
// before the personal media library. It never accepts arbitrary filesystem
// paths: only the image-only /media/projects and /media/memories trees are
// eligible, and the result is copied into the current user's upload folder.
func (app *App) importLegacyMedia(w http.ResponseWriter, r *http.Request, media mediaLibraryContext) {
	writeError := func(status int, message string) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(map[string]any{"ok": false, "error": message})
	}
	contentType := strings.ToLower(r.Header.Get("Content-Type"))
	if strings.HasPrefix(contentType, "multipart/form-data") {
		if err := r.ParseMultipartForm(2 * 1024 * 1024); err != nil {
			writeError(http.StatusBadRequest, "迁移图片请求无效")
			return
		}
	} else if err := r.ParseForm(); err != nil {
		writeError(http.StatusBadRequest, "迁移图片请求无效")
		return
	}
	publicPath := strings.TrimSpace(r.FormValue("source"))
	if !strings.HasPrefix(publicPath, "/media/projects/") && !strings.HasPrefix(publicPath, "/media/memories/") {
		writeError(http.StatusForbidden, "只能迁移站点原有的项目或回忆图片")
		return
	}
	rel := filepath.Clean(filepath.FromSlash(strings.TrimPrefix(publicPath, "/")))
	root := filepath.Clean(filepath.Join("frontend/site/static", "media"))
	sourcePath := filepath.Join("frontend/site/static", rel)
	if _, err := os.Stat(sourcePath); os.IsNotExist(err) {
		root = filepath.Clean(filepath.Join("static", "media"))
		sourcePath = filepath.Join("static", rel)
	}
	if !strings.HasPrefix(filepath.Clean(sourcePath), root+string(os.PathSeparator)) || !isCoverImageExtension(filepath.Ext(sourcePath)) {
		writeError(http.StatusBadRequest, "旧图片路径无效")
		return
	}
	info, err := os.Stat(sourcePath)
	if err != nil || info.IsDir() {
		writeError(http.StatusNotFound, "找不到旧图片")
		return
	}
	const maxLegacyImageBytes = int64(16 * 1024 * 1024)
	if info.Size() > maxLegacyImageBytes {
		writeError(http.StatusBadRequest, "旧图片超过 16MB，请先在本地压缩后上传")
		return
	}
	in, err := os.Open(sourcePath)
	if err != nil {
		writeError(http.StatusInternalServerError, "无法读取旧图片")
		return
	}
	defer in.Close()
	category := "general"
	if strings.HasPrefix(publicPath, "/media/projects/") {
		category = "projects"
	}
	if strings.HasPrefix(publicPath, "/media/memories/") {
		category = "memories"
	}
	categoryDir, category, err := mediaDirectoryForCategory(media, category)
	if err != nil {
		writeError(http.StatusInternalServerError, "无法创建素材分类")
		return
	}
	name := "f" + newID()[:12] + strings.ToLower(filepath.Ext(sourcePath))
	out, err := os.OpenFile(filepath.Join(categoryDir, name), os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0644)
	if err != nil {
		writeError(http.StatusInternalServerError, "无法复制旧图片")
		return
	}
	_, copyErr := io.Copy(out, io.LimitReader(in, maxLegacyImageBytes+1))
	closeErr := out.Close()
	if copyErr != nil || closeErr != nil {
		_ = os.Remove(filepath.Join(categoryDir, name))
		writeError(http.StatusInternalServerError, "复制旧图片失败")
		return
	}
	if err := app.recordUpload(media, filepath.Join(category, name), filepath.Base(sourcePath)); err != nil {
		writeError(500, "无法保存素材信息")
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "path": userMediaPublicPath(media.owner, filepath.Join(category, name))})
}

// saveCoverCrop 保存由后台 Canvas 导出的 16:9 WebP 封面。
// 原文件只作为裁剪来源，始终保留在媒体库内，避免不可逆覆盖。
func (app *App) saveCoverCrop(w http.ResponseWriter, r *http.Request, media mediaLibraryContext) {
	const maxCropBytes int64 = 16 * 1024 * 1024
	writeError := func(status int, message string) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(status)
		_, _ = w.Write([]byte(`{"ok":false,"error":"` + strings.ReplaceAll(message, `"`, `'`) + `"}`))
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxCropBytes+1024*1024)
	if err := r.ParseMultipartForm(maxCropBytes + 1024*1024); err != nil {
		writeError(http.StatusBadRequest, "裁剪图过大或表单格式错误")
		return
	}
	source := strings.TrimSpace(r.FormValue("source"))
	// Creator forms upload site assets to admin, but can also reference the
	// owner's personal media. Resolve only those authorized libraries from the
	// source, rather than mistaking the form's upload destination for ownership.
	if media.user.Username != "" {
		for _, owner := range []string{mediaOwner(media.user.Username), siteMediaOwner} {
			if owner == siteMediaOwner && !isOwner(media.user) && mediaOwner(media.user.Username) != siteMediaOwner {
				continue
			}
			if _, err := isMediaPathOwnedBy(owner, source); err == nil {
				media.owner, media.dir = owner, app.userMediaDir(owner)
				break
			}
		}
	}
	sourceName, err := isMediaPathOwnedBy(media.owner, source)
	if err != nil {
		writeError(http.StatusForbidden, "只能裁剪自己媒体库中的图片")
		return
	}
	app.mediaMu.Lock()
	defer app.mediaMu.Unlock()
	if info, err := os.Lstat(filepath.Join(media.dir, sourceName)); err != nil || !info.Mode().IsRegular() {
		writeError(http.StatusNotFound, "找不到用于裁剪的原图")
		return
	}
	switch strings.ToLower(filepath.Ext(sourceName)) {
	case ".jpg", ".jpeg", ".png", ".webp":
	default:
		writeError(http.StatusBadRequest, "目前仅支持 JPG、PNG、WebP 图片裁剪")
		return
	}

	file, _, err := r.FormFile("crop")
	if err != nil {
		writeError(http.StatusBadRequest, "没有收到裁剪后的封面")
		return
	}
	defer file.Close()

	// Icons preserve transparency in PNG. Browsers without a WebP encoder
	// can also produce PNG for the 1200 x 630 search preview.
	variant := normalizeCropVariant(r.FormValue("variant"))
	ext, err := cropExtension(file, variant)
	if err != nil {
		writeError(http.StatusBadRequest, "裁剪结果格式无效，请重新生成")
		return
	}
	sourceDir := filepath.Dir(sourceName)
	base := "f" + newID()[:12]
	targetDir := filepath.Join(media.dir, sourceDir)
	if err := os.MkdirAll(targetDir, 0755); err != nil {
		writeError(http.StatusInternalServerError, "无法创建素材目录")
		return
	}
	name := uniqueUploadName(targetDir, safeUploadName(base+"-"+variant+ext))
	name = filepath.Join(sourceDir, name)
	outputPath := filepath.Join(media.dir, name)
	out, err := os.OpenFile(outputPath, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0644)
	if err != nil {
		writeError(http.StatusInternalServerError, "无法保存裁剪封面")
		return
	}
	n, copyErr := io.Copy(out, io.LimitReader(file, maxCropBytes+1))
	closeErr := out.Close()
	if copyErr != nil || closeErr != nil || n > maxCropBytes {
		_ = os.Remove(outputPath)
		writeError(http.StatusBadRequest, "裁剪封面超过 16MB 或保存失败")
		return
	}
	if err := app.copyMediaCategory(media, sourceName, name); err != nil {
		_ = os.Remove(outputPath)
		writeError(http.StatusInternalServerError, "无法保留原图分类，请重试")
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_, _ = w.Write([]byte(`{"ok":true,"path":"` + userMediaPublicPath(media.owner, name) + `"}`))
}

func cropExtension(file io.ReadSeeker, variant string) (string, error) {
	var header [12]byte
	if _, err := io.ReadFull(file, header[:]); err != nil {
		return "", err
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return "", err
	}
	if string(header[:4]) == "RIFF" && string(header[8:]) == "WEBP" {
		return ".webp", nil
	}
	cfg, err := png.DecodeConfig(file)
	if err != nil {
		return "", err
	}
	icon := variant == "1x1" && cfg.Width == 512 && cfg.Height == 512
	share := variant == "40x21" && cfg.Width == 1200 && cfg.Height == 630
	if !icon && !share {
		return "", errors.New("invalid PNG crop size")
	}
	_, err = file.Seek(0, io.SeekStart)
	return ".png", err
}

func normalizeCropVariant(raw string) string {
	switch strings.TrimSpace(raw) {
	case "1x1", "3x2", "4x3", "16x9", "40x21":
		return strings.TrimSpace(raw)
	default:
		return "16x9"
	}
}
