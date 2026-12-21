package main

import (
	"context"
	"embed"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"math/rand/v2"
	"net"
	"net/http"
	"os"
	"os/signal"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

//go:embed static
var embeddedFS embed.FS

type Question struct {
	ID          int      `json:"id"`
	Section     string   `json:"section"`
	TicketNum   int      `json:"ticketNum"`
	Ticket      string   `json:"ticket"`
	Question    string   `json:"question"`
	Options     []string `json:"options"`
	Correct     int      `json:"correct"`
	Explanation string   `json:"explanation"`
}

type QuizQuestionDTO struct {
	ID        int      `json:"id"`
	Section   string   `json:"section"`
	TicketNum int      `json:"ticketNum"`
	Ticket    string   `json:"ticket"`
	Question  string   `json:"question"`
	Options   []string `json:"options"`
}

type SectionMeta struct {
	Key   string `json:"key"`
	Title string `json:"title"`
	Count int    `json:"count"`
}

type TicketMeta struct {
	Num     int    `json:"num"`
	Title   string `json:"title"`
	Section string `json:"section"`
	Count   int    `json:"count"`
}

type CheckRequest struct {
	ID     int    `json:"id"`
	Answer string `json:"answer"`
}

type CheckResponse struct {
	Correct       bool   `json:"correct"`
	CorrectAnswer string `json:"correctAnswer"`
	Explanation   string `json:"explanation"`
}

type App struct {
	questions  []Question
	byID       map[int]Question
	sections   []SectionMeta
	ticketList []TicketMeta
	limiter    *ipRateLimiter
}

var sectionOrder = []struct {
	Key   string
	Title string
}{
	{"magnetism", "1. Магнитное поле в вакууме и веществе (1–11)"},
	{"em", "2. Индукция, колебания и уравнения Максвелла (12–22)"},
	{"optics", "3. Волновая оптика (23–35)"},
	{"quantum_opt", "4. Квантовая оптика и волны де Бройля (36–42)"},
	{"qm", "5. Квантовая механика и атом (43–61)"},
	{"solid_nuc", "6. Твёрдое тело и ядерная физика (62–68)"},
}

// ipRateLimiter limits burst/sustained request rate per client IP to protect against DoS.
type ipRateLimiter struct {
	mu      sync.Mutex
	buckets map[string]*tokenBucket
	rate    float64
	burst   float64
}

type tokenBucket struct {
	tokens   float64
	lastSeen time.Time
}

func newIPRateLimiter(ratePerSec, burst float64) *ipRateLimiter {
	return &ipRateLimiter{
		buckets: make(map[string]*tokenBucket),
		rate:    ratePerSec,
		burst:   burst,
	}
}

func (l *ipRateLimiter) allow(ip string) bool {
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()

	if len(l.buckets) > 4096 {
		for k, b := range l.buckets {
			if now.Sub(b.lastSeen) > 5*time.Minute {
				delete(l.buckets, k)
			}
		}
	}

	b, ok := l.buckets[ip]
	if !ok {
		l.buckets[ip] = &tokenBucket{tokens: l.burst - 1, lastSeen: now}
		return true
	}

	elapsed := now.Sub(b.lastSeen).Seconds()
	b.lastSeen = now
	b.tokens += elapsed * l.rate
	if b.tokens > l.burst {
		b.tokens = l.burst
	}
	if b.tokens < 1 {
		return false
	}
	b.tokens -= 1
	return true
}

func loadApp() (*App, error) {
	raw, err := embeddedFS.ReadFile("static/questions.js")
	if err != nil {
		return nil, fmt.Errorf("read static/questions.js: %w", err)
	}

	jsonText := strings.TrimSpace(string(raw))
	jsonText = strings.TrimPrefix(jsonText, "window.PHYSICS_QUESTIONS =")
	jsonText = strings.TrimSuffix(jsonText, ";")
	jsonText = strings.TrimSpace(jsonText)

	var questions []Question
	if err := json.Unmarshal([]byte(jsonText), &questions); err != nil {
		return nil, fmt.Errorf("decode questions: %w", err)
	}

	byID := make(map[int]Question, len(questions))
	secCounts := make(map[string]int)
	ticketMap := make(map[int]*TicketMeta)

	for _, q := range questions {
		byID[q.ID] = q
		secCounts[q.Section]++
		if tm, ok := ticketMap[q.TicketNum]; ok {
			tm.Count++
		} else {
			ticketMap[q.TicketNum] = &TicketMeta{
				Num:     q.TicketNum,
				Title:   q.Ticket,
				Section: q.Section,
				Count:   1,
			}
		}
	}

	sections := make([]SectionMeta, 0, len(sectionOrder)+1)
	sections = append(sections, SectionMeta{
		Key:   "all",
		Title: "Все разделы (билеты 1–68)",
		Count: len(questions),
	})
	for _, s := range sectionOrder {
		sections = append(sections, SectionMeta{
			Key:   s.Key,
			Title: s.Title,
			Count: secCounts[s.Key],
		})
	}

	ticketList := make([]TicketMeta, 0, len(ticketMap))
	for _, tm := range ticketMap {
		ticketList = append(ticketList, *tm)
	}
	sort.Slice(ticketList, func(i, j int) bool {
		return ticketList[i].Num < ticketList[j].Num
	})

	return &App{
		questions:  questions,
		byID:       byID,
		sections:   sections,
		ticketList: ticketList,
		limiter:    newIPRateLimiter(30, 60),
	}, nil
}

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func withSecurity(next http.Handler, limiter *ipRateLimiter) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				log.Printf("panic recovered: %v", rec)
				http.Error(w, "internal server error", http.StatusInternalServerError)
			}
		}()

		w.Header().Set("Content-Security-Policy",
			"default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Permissions-Policy", "geolocation=(), microphone=(), camera=()")

		if strings.HasPrefix(r.URL.Path, "/api/") {
			w.Header().Set("Cache-Control", "no-store")
			if limiter != nil && !limiter.allow(clientIP(r)) {
				http.Error(w, "too many requests", http.StatusTooManyRequests)
				return
			}
		}

		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func (a *App) handleMeta(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"total":    len(a.questions),
		"sections": a.sections,
		"tickets":  a.ticketList,
	})
}

func (a *App) handleQuiz(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	q := r.URL.Query()
	section := q.Get("section")
	ticketStr := q.Get("ticket")
	idsStr := q.Get("ids")
	count, _ := strconv.Atoi(q.Get("count"))
	if count < 0 {
		count = 0
	}

	var pool []Question
	if idsStr != "" {
		parts := strings.Split(idsStr, ",")
		if len(parts) > 300 {
			parts = parts[:300]
		}
		wanted := make(map[int]bool, len(parts))
		for _, part := range parts {
			if id, err := strconv.Atoi(strings.TrimSpace(part)); err == nil && id > 0 {
				wanted[id] = true
			}
		}
		for _, item := range a.questions {
			if wanted[item.ID] {
				pool = append(pool, item)
			}
		}
	} else if ticketStr != "" && ticketStr != "0" {
		tNum, err := strconv.Atoi(ticketStr)
		if err != nil || tNum < 1 || tNum > 68 {
			http.Error(w, "invalid ticket", http.StatusBadRequest)
			return
		}
		for _, item := range a.questions {
			if item.TicketNum == tNum {
				pool = append(pool, item)
			}
		}
	} else {
		for _, item := range a.questions {
			if section == "" || section == "all" || item.Section == section {
				pool = append(pool, item)
			}
		}
	}

	rand.Shuffle(len(pool), func(i, j int) {
		pool[i], pool[j] = pool[j], pool[i]
	})

	if count > 0 && count < len(pool) {
		pool = pool[:count]
	}

	out := make([]QuizQuestionDTO, 0, len(pool))
	for _, item := range pool {
		opts := append([]string(nil), item.Options...)
		rand.Shuffle(len(opts), func(i, j int) {
			opts[i], opts[j] = opts[j], opts[i]
		})
		out = append(out, QuizQuestionDTO{
			ID:        item.ID,
			Section:   item.Section,
			TicketNum: item.TicketNum,
			Ticket:    item.Ticket,
			Question:  item.Question,
			Options:   opts,
		})
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"questions": out,
	})
}

func (a *App) handleCheck(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()

	var req CheckRequest
	if err := dec.Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	if err := dec.Decode(&struct{}{}); err != io.EOF {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}

	item, ok := a.byID[req.ID]
	if !ok {
		http.Error(w, "question not found", http.StatusNotFound)
		return
	}

	correctAns := item.Options[item.Correct]
	writeJSON(w, http.StatusOK, CheckResponse{
		Correct:       req.Answer == correctAns,
		CorrectAnswer: correctAns,
		Explanation:   item.Explanation,
	})
}

func main() {
	addr := flag.String("addr", ":8080", "HTTP listen address")
	flag.Parse()

	app, err := loadApp()
	if err != nil {
		log.Fatal(err)
	}

	staticFS, err := fs.Sub(embeddedFS, "static")
	if err != nil {
		log.Fatal(err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/api/meta", app.handleMeta)
	mux.HandleFunc("/api/quiz", app.handleQuiz)
	mux.HandleFunc("/api/check", app.handleCheck)
	mux.Handle("/", http.FileServer(http.FS(staticFS)))

	srv := &http.Server{
		Addr:              *addr,
		Handler:           withSecurity(mux, app.limiter),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}

	url := "http://localhost" + *addr
	if !strings.HasPrefix(*addr, ":") {
		url = "http://" + *addr
	}
	fmt.Printf("Викторина по физике (%d вопросов, 68 тем) запущена: %s\n", len(app.questions), url)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdownCtx)
	}()

	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}
