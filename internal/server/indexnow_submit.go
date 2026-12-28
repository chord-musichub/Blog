package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"
)

type indexNowRequest struct {
	Host        string   `json:"host"`
	Key         string   `json:"key"`
	KeyLocation string   `json:"keyLocation"`
	URLs        []string `json:"urlList"`
}

func (q *indexNow) send(batch indexNowRequest) (int, time.Duration, error) {
	body, err := json.Marshal(batch)
	if err != nil {
		return 0, 0, err
	}
	client := http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Post(q.endpoint, "application/json; charset=utf-8", bytes.NewReader(body))
	if err != nil {
		return 0, 0, err
	}
	defer res.Body.Close()
	return res.StatusCode, indexNowRetryAfter(res.Header.Get("Retry-After")), nil
}

func indexNowRetryAfter(header string) time.Duration {
	if seconds, err := strconv.ParseUint(header, 10, 32); err == nil {
		return time.Duration(seconds) * time.Second
	}
	if date, err := http.ParseTime(header); err == nil {
		return time.Until(date)
	}
	return 0
}

func (s indexNowState) batch() (indexNowRequest, error) {
	origin, err := indexNowOrigin(s.Origin)
	if err != nil || !indexNowKey.MatchString(s.Key) {
		return indexNowRequest{}, errors.New("invalid origin or key")
	}
	u, _ := url.Parse(origin)
	req := indexNowRequest{Host: u.Host, Key: s.Key, KeyLocation: origin + "/" + s.Key + ".txt"}
	for p := range s.Pending {
		if !strings.HasPrefix(p, "/") || strings.HasPrefix(p, "//") {
			return indexNowRequest{}, errors.New("invalid queued path")
		}
		req.URLs = append(req.URLs, origin+p)
	}
	sort.Strings(req.URLs)
	if len(req.URLs) > 10000 {
		req.URLs = req.URLs[:10000]
	}
	return req, nil
}

// A single timer exists only while work is pending. Never hold either the
// publication lock or the queue lock during the external request.
func (q *indexNow) flush() {
	q.mu.Lock()
	var sent indexNowState
	err := readJSONFile(q.file, &sent)
	var req indexNowRequest
	if err == nil {
		req, err = sent.batch()
	}
	if err != nil || len(req.URLs) == 0 {
		q.scheduled = false
		q.mu.Unlock()
		if err != nil {
			log.Printf("IndexNow: cannot load pending URLs: %v", err)
		}
		return
	}
	q.mu.Unlock()
	status, wait, err := q.send(req)
	q.mu.Lock()
	defer q.mu.Unlock()
	q.scheduled = false
	var current indexNowState
	if readErr := readJSONFile(q.file, &current); readErr != nil {
		log.Printf("IndexNow: cannot read queue: %v", readErr)
		return
	}
	if current.Key != sent.Key {
		q.failures = 0 // The public domain changed while this request was in flight.
	} else if err == nil && (status == http.StatusOK || status == http.StatusAccepted) {
		for _, raw := range req.URLs {
			p := strings.TrimPrefix(raw, sent.Origin)
			if sent.Pages[p] == current.Pages[p] {
				delete(current.Pending, p)
			}
		}
		current.Accepted = time.Now().UTC()
		if err := writeJSONFile(q.file, current, 0600); err != nil {
			log.Printf("IndexNow: cannot save acknowledgement: %v", err)
			return
		}
		log.Printf("IndexNow: HTTP %d, submitted %d URL(s), %d pending", status, len(req.URLs), len(current.Pending))
		q.failures = 0
	} else {
		log.Printf("IndexNow: HTTP %d, error=%v, kept %d pending URL(s)", status, err, len(current.Pending))
		delays := [...]time.Duration{time.Minute, 5 * time.Minute, 30 * time.Minute}
		if q.failures >= len(delays) || (err == nil && status != 408 && status != 429 && status < 500) {
			return
		}
		wait = max(wait, delays[q.failures])
		q.failures++
	}
	if len(current.Pending) > 0 {
		q.scheduled = true
		q.after(max(wait, 3*time.Second), q.flush)
	}
}
