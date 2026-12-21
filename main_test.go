package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func checkBalancedDollar(t *testing.T, id int, field, s string) {
	t.Helper()
	if strings.Count(s, "$")%2 != 0 {
		t.Fatalf("question %d (%s) has unbalanced $ delimiters: %q", id, field, s)
	}
}

func TestQuestionsDataset(t *testing.T) {
	app, err := loadApp()
	if err != nil {
		t.Fatalf("loadApp failed: %v", err)
	}
	if len(app.questions) != 125 {
		t.Fatalf("expected 125 questions, got %d", len(app.questions))
	}
	if len(app.ticketList) != 68 {
		t.Fatalf("expected 68 tickets, got %d", len(app.ticketList))
	}
	for _, q := range app.questions {
		if len(q.Options) != 4 {
			t.Fatalf("question %d has %d options, want 4", q.ID, len(q.Options))
		}
		if q.Correct < 0 || q.Correct >= 4 {
			t.Fatalf("question %d has invalid correct index %d", q.ID, q.Correct)
		}
		checkBalancedDollar(t, q.ID, "question", q.Question)
		checkBalancedDollar(t, q.ID, "explanation", q.Explanation)
		seen := make(map[string]bool)
		for i, opt := range q.Options {
			checkBalancedDollar(t, q.ID, "option", opt)
			if seen[opt] {
				t.Fatalf("question %d has duplicate option[%d] %q", q.ID, i, opt)
			}
			seen[opt] = true
		}
	}
}

func TestHandlersAndSecurity(t *testing.T) {
	app, err := loadApp()
	if err != nil {
		t.Fatalf("loadApp failed: %v", err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/api/meta", app.handleMeta)
	mux.HandleFunc("/api/quiz", app.handleQuiz)
	mux.HandleFunc("/api/check", app.handleCheck)
	handler := withSecurity(mux, newIPRateLimiter(100, 100))

	req := httptest.NewRequest(http.MethodGet, "/api/quiz?section=magnetism&count=5", nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("handleQuiz status = %d", rec.Code)
	}
	if rec.Header().Get("Content-Security-Policy") == "" {
		t.Fatal("missing Content-Security-Policy header")
	}
	if rec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatal("missing X-Content-Type-Options header")
	}
	if rec.Header().Get("X-Frame-Options") != "DENY" {
		t.Fatal("missing X-Frame-Options header")
	}

	var quizResp struct {
		Questions []QuizQuestionDTO `json:"questions"`
	}
	if err := json.NewDecoder(rec.Body).Decode(&quizResp); err != nil {
		t.Fatalf("decode quiz response: %v", err)
	}
	if len(quizResp.Questions) != 5 {
		t.Fatalf("expected 5 questions, got %d", len(quizResp.Questions))
	}

	first := app.byID[quizResp.Questions[0].ID]
	body, _ := json.Marshal(CheckRequest{
		ID:     first.ID,
		Answer: first.Options[first.Correct],
	})
	checkReq := httptest.NewRequest(http.MethodPost, "/api/check", bytes.NewReader(body))
	checkRec := httptest.NewRecorder()
	handler.ServeHTTP(checkRec, checkReq)
	if checkRec.Code != http.StatusOK {
		t.Fatalf("handleCheck status = %d", checkRec.Code)
	}
	var checkResp CheckResponse
	if err := json.NewDecoder(checkRec.Body).Decode(&checkResp); err != nil {
		t.Fatalf("decode check response: %v", err)
	}
	if !checkResp.Correct {
		t.Fatalf("expected correct=true for question %d", first.ID)
	}

	// Reject unknown fields in JSON
	badBody := strings.NewReader(`{"id":1,"answer":"x","extra":123}`)
	badReq := httptest.NewRequest(http.MethodPost, "/api/check", badBody)
	badRec := httptest.NewRecorder()
	handler.ServeHTTP(badRec, badReq)
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for unknown field, got %d", badRec.Code)
	}

	// Reject invalid ticket number
	badTicketReq := httptest.NewRequest(http.MethodGet, "/api/quiz?ticket=999", nil)
	badTicketRec := httptest.NewRecorder()
	handler.ServeHTTP(badTicketRec, badTicketReq)
	if badTicketRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid ticket, got %d", badTicketRec.Code)
	}

	// Rate limit check
	rlHandler := withSecurity(mux, newIPRateLimiter(1, 2))
	for i := 0; i < 2; i++ {
		r := httptest.NewRequest(http.MethodGet, "/api/meta", nil)
		r.RemoteAddr = "10.0.0.1:1234"
		w := httptest.NewRecorder()
		rlHandler.ServeHTTP(w, r)
		if w.Code != http.StatusOK {
			t.Fatalf("request %d expected 200, got %d", i, w.Code)
		}
	}
	r3 := httptest.NewRequest(http.MethodGet, "/api/meta", nil)
	r3.RemoteAddr = "10.0.0.1:1234"
	w3 := httptest.NewRecorder()
	rlHandler.ServeHTTP(w3, r3)
	if w3.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 on 3rd request, got %d", w3.Code)
	}

	// Panic recovery check
	panicMux := http.NewServeMux()
	panicMux.HandleFunc("/boom", func(w http.ResponseWriter, r *http.Request) {
		panic("boom")
	})
	panicRec := httptest.NewRecorder()
	withSecurity(panicMux, nil).ServeHTTP(panicRec, httptest.NewRequest(http.MethodGet, "/boom", nil))
	if panicRec.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500 on panic, got %d", panicRec.Code)
	}
}
