package server

import (
	"context"
	"log"
	"time"
)

// Run starts the blog service from the repository or release root.
func Run() {
	loadDotEnv(".env")
	cfg := loadConfig()
	mustMkdir(cfg.DataDir, 0700)
	mustMkdir(cfg.HugoContentDir, 0755)
	mustMkdir(cfg.PublicDir, 0755)

	store, err := NewStore(cfg.DataDir)
	if err != nil {
		log.Fatal(err)
	}
	if err := store.EnsureAdmin(cfg.AdminUser, cfg.AdminPass); err != nil {
		log.Fatal(err)
	}

	app := newApp(cfg, store)
	app.sweepPendingMedia()
	go func() {
		ticker := time.NewTicker(time.Hour)
		defer ticker.Stop()
		for range ticker.C {
			app.mediaUploads.mu.Lock()
			app.sweepPendingMedia()
			app.mediaUploads.mu.Unlock()
		}
	}()
	if err := app.runHugo(context.Background()); err != nil {
		log.Printf("initial site build error: %v", err)
	}
	srv := newHTTPServer(cfg, app)
	log.Printf("blog admin v20.18.5 listening on %s base=%q", cfg.Addr, cfg.AdminBasePath)
	log.Fatal(srv.ListenAndServe())
}
