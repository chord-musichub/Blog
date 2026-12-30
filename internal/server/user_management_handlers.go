package server

import (
	"fmt"
	"log"
	"net/http"
	"os"
	"strings"
)

// 管理员用户状态、密码重置申请与用户清理处理器。

func (app *App) handleUserRoutes(w http.ResponseWriter, r *http.Request) {
	actor, _ := app.currentUser(r)
	parts := strings.Split(strings.Trim(strings.TrimPrefix(r.URL.Path, "/users/"), "/"), "/")
	if len(parts) < 2 || r.Method != http.MethodPost {
		http.NotFound(w, r)
		return
	}
	username := cleanUsername(parts[0])
	action := parts[1]
	target, ok := app.store.GetUser(username)
	if !ok {
		app.redirectAdminSection(w, r, "users", "用户不存在")
		return
	}
	if !canManageUser(actor, target) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	switch action {
	case "toggle":
		if err := app.store.ToggleUser(username); err != nil {
			app.redirectAdminSection(w, r, "users", err.Error())
			return
		}
		if err := app.runHugo(r.Context()); err != nil {
			log.Printf("hugo build after toggle user error: %v", err)
			app.redirectAdminSection(w, r, "users", "用户状态已更新，但公开站重建失败，请看日志")
			return
		}
		app.redirectAdminSection(w, r, "users", "用户状态已更新，公开站已同步")
	case "reset":
		_ = r.ParseForm()
		password := r.FormValue("password")
		if err := app.store.ResetPassword(username, password); err != nil {
			app.redirectAdminSection(w, r, "users", err.Error())
			return
		}
		app.redirectAdminSection(w, r, "users", "密码已重置")
	case "delete":
		if err := app.store.DeleteUser(username); err != nil {
			app.redirectAdminSection(w, r, "users", err.Error())
			return
		}
		mediaDir := app.userMediaDir(username)
		if err := os.RemoveAll(mediaDir); err != nil {
			log.Printf("remove user media dir after delete user error: user=%s dir=%s err=%v", username, mediaDir, err)
			app.redirectAdminSection(w, r, "users", "用户已删除，但媒体库清理失败，请看日志")
			return
		}
		if err := app.runHugo(r.Context()); err != nil {
			log.Printf("hugo build after delete user error: %v", err)
			app.redirectAdminSection(w, r, "users", "用户已删除，媒体库已清理，但公开站重建失败，请看日志")
			return
		}
		app.redirectAdminSection(w, r, "users", "用户已删除，个人媒体库已清理，公开站已同步")
	default:
		http.NotFound(w, r)
	}
}

func (app *App) handlePasswordRequestRoutes(w http.ResponseWriter, r *http.Request) {
	u, _ := app.currentUser(r)
	parts := strings.Split(strings.Trim(strings.TrimPrefix(r.URL.Path, "/admin/password-requests/"), "/"), "/")
	if r.Method != http.MethodPost || len(parts) < 1 || parts[0] == "" {
		http.NotFound(w, r)
		return
	}
	id := parts[0]
	action := "approve"
	if len(parts) > 1 {
		action = parts[1]
	}
	_ = r.ParseForm()
	if action == "clear" {
		removed, err := app.store.ClearResolvedPasswordResets()
		if err != nil {
			app.redirectAdminSection(w, r, "password-requests", err.Error())
			return
		}
		app.redirectAdminSection(w, r, "password-requests", fmt.Sprintf("已清理 %d 条已处理申请", removed))
		return
	}
	if err := app.store.ResolvePasswordReset(id, u.Username, action, r.FormValue("password")); err != nil {
		app.redirectAdminSection(w, r, "password-requests", err.Error())
		return
	}
	if action == "approve" {
		app.redirectAdminSection(w, r, "password-requests", "已批准密码修改；请把临时密码发给该用户")
		return
	}
	app.redirectAdminSection(w, r, "password-requests", "已拒绝密码修改申请")
}
