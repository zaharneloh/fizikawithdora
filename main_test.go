package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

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
		seen := make(map[string]bool)
		for _, opt := range q.Options {
			if seen[opt] {
				t.Fatalf("question %d has duplicate option %q", q.ID, opt)
			}
			seen[opt] = true
		}
	}
}

func TestHandlers(t *testing.T) {
	app, err := loadApp()
	if err != nil {
		t.Fatalf("loadApp failed: %v", err)
	}

	req := httptest.NewRequest(http.MethodGet, "/api/quiz?section=magnetism&count=5", nil)
	rec := httptest.NewRecorder()
	app.handleQuiz(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("handleQuiz status = %d", rec.Code)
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
	app.handleCheck(checkRec, checkReq)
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
}
