package server

import (
	"slices"
	"time"
)

const noticeTagSlug = "site-notice"

// Article 是后台保存、审核和发布的文章实体。
type Article struct {
	ID          string     `json:"id"`
	Title       string     `json:"title"`
	Slug        string     `json:"slug"`
	Author      string     `json:"author"`
	Tags        []string   `json:"tags"`
	Summary     string     `json:"summary"`
	Cover       string     `json:"cover,omitempty"`
	CoverMode   string     `json:"cover_mode,omitempty"`
	Body        string     `json:"body"`
	SourceMD    string     `json:"source_md,omitempty"`
	Status      string     `json:"status"`
	CreatedAt   time.Time  `json:"created_at"`
	UpdatedAt   time.Time  `json:"updated_at"`
	PublishedAt *time.Time `json:"published_at,omitempty"`
	RejectedAt  *time.Time `json:"rejected_at,omitempty"`
	RejectNote  string     `json:"reject_note,omitempty"`
}

func (a Article) sourceCreatedAt() time.Time {
	fields, _ := parseFrontMatter(a.SourceMD)
	for _, key := range []string{"created_at", "created", "createdat"} {
		raw := fields[key]
		if raw == "" {
			continue
		}
		for _, layout := range []string{time.RFC3339, "2006-01-02 15:04:05", "2006-01-02 15:04", "2006-01-02"} {
			t, err := time.ParseInLocation(layout, raw, a.UpdatedAt.Location())
			if err == nil && !t.IsZero() && (a.UpdatedAt.IsZero() || !t.After(a.UpdatedAt)) {
				return t
			}
		}
	}
	return time.Time{}
}

// Resolve legacy dates before editing can replace the original UpdatedAt.
// Never use a build timestamp or file mtime as evidence of creation.
func (a Article) withDates() Article {
	if a.CreatedAt.IsZero() {
		a.CreatedAt = a.sourceCreatedAt()
	}
	if a.UpdatedAt.IsZero() {
		a.UpdatedAt = a.CreatedAt
		if a.PublishedAt != nil && a.PublishedAt.After(a.UpdatedAt) {
			a.UpdatedAt = *a.PublishedAt
		}
	}
	if a.CreatedAt.IsZero() {
		a.CreatedAt = a.UpdatedAt
	}
	return a
}

// A review, a repeated publish or an unchanged save isn't an edit.
func (a Article) sameContent(b Article) bool {
	return a.Title == b.Title && a.Slug == b.Slug && a.Summary == b.Summary &&
		a.Cover == b.Cover && normalizeCoverMode(a.CoverMode) == normalizeCoverMode(b.CoverMode) && slices.Equal(a.Tags, b.Tags) &&
		a.Body == b.Body && (a.Body != "" || a.SourceMD == b.SourceMD)
}
