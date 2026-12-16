package server

import (
	"net/http"

	"github.com/RJuho/jokateko/internal/model"
	"github.com/RJuho/jokateko/internal/service"
)

func (s *Server) handleListDecisions(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	filter := model.DecisionFilter{
		Status:    model.DecisionStatus(q.Get("status")),
		Task:      q.Get("task"),
		Milestone: q.Get("milestone"),
		Strategy:  q.Get("strategy"),
		Glossary:  q.Get("glossary"),
		Decision:  q.Get("decision"),
		Tag:       q.Get("tag"),
		Priority:  model.Priority(q.Get("priority")),
	}

	decisions, err := s.svc.ListDecisions(r.Context(), filter)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list decisions: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, decisions)
}

func (s *Server) handleGetDecision(w http.ResponseWriter, r *http.Request) {
	dec, err := s.svc.GetDecision(r.Context(), r.PathValue("id"))
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, dec)
}

func (s *Server) handleCreateDecision(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID              string                  `json:"id"`
		Title           string                  `json:"title"`
		Status          model.DecisionStatus    `json:"status"`
		Priority        model.Priority          `json:"priority"`
		Summary         string                  `json:"summary"`
		SelectionMode   model.SelectionMode     `json:"selection_mode"`
		AskedBy         string                  `json:"asked_by"`
		AnsweredBy      string                  `json:"answered_by"`
		SelectedOptions []string                `json:"selected_options"`
		Options         []model.DecisionOption  `json:"options"`
		Tasks           []string                `json:"tasks"`
		Milestones      []string                `json:"milestones"`
		Strategies      []string                `json:"strategies"`
		Glossary        []string                `json:"glossary"`
		Decisions       []string                `json:"decisions"`
		Tags            []string                `json:"tags"`
		QuestionMedia   []model.MediaDescriptor `json:"question_media"`
		Question        string                  `json:"question"`
		Answer          string                  `json:"answer"`
	}
	if !decodeJSON(w, r, &req) {
		return
	}

	dec, err := s.svc.CreateDecision(r.Context(), service.NewDecision{
		ID:              req.ID,
		Title:           req.Title,
		Status:          req.Status,
		Priority:        req.Priority,
		Summary:         req.Summary,
		SelectionMode:   req.SelectionMode,
		AskedBy:         req.AskedBy,
		AnsweredBy:      req.AnsweredBy,
		SelectedOptions: req.SelectedOptions,
		Options:         req.Options,
		Tasks:           req.Tasks,
		Milestones:      req.Milestones,
		Strategies:      req.Strategies,
		Glossary:        req.Glossary,
		Decisions:       req.Decisions,
		Tags:            req.Tags,
		QuestionMedia:   req.QuestionMedia,
		Question:        req.Question,
		Answer:          req.Answer,
	})
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, dec)
}

func (s *Server) handleUpdateDecision(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Title           *string                  `json:"title"`
		Status          *model.DecisionStatus    `json:"status"`
		Priority        *model.Priority          `json:"priority"`
		Summary         *string                  `json:"summary"`
		SelectionMode   *model.SelectionMode     `json:"selection_mode"`
		AskedBy         *string                  `json:"asked_by"`
		AnsweredBy      *string                  `json:"answered_by"`
		SelectedOptions *[]string                `json:"selected_options"`
		Options         *[]model.DecisionOption  `json:"options"`
		Tasks           *[]string                `json:"tasks"`
		Milestones      *[]string                `json:"milestones"`
		Strategies      *[]string                `json:"strategies"`
		Glossary        *[]string                `json:"glossary"`
		Decisions       *[]string                `json:"decisions"`
		Tags            *[]string                `json:"tags"`
		QuestionMedia   *[]model.MediaDescriptor `json:"question_media"`
		Question        *string                  `json:"question"`
		Answer          *string                  `json:"answer"`
	}
	if !decodeJSON(w, r, &req) {
		return
	}

	dec, err := s.svc.UpdateDecision(r.Context(), r.PathValue("id"), service.DecisionPatch{
		Title:           req.Title,
		Status:          req.Status,
		Priority:        req.Priority,
		Summary:         req.Summary,
		SelectionMode:   req.SelectionMode,
		AskedBy:         req.AskedBy,
		AnsweredBy:      req.AnsweredBy,
		SelectedOptions: req.SelectedOptions,
		Options:         req.Options,
		Tasks:           req.Tasks,
		Milestones:      req.Milestones,
		Strategies:      req.Strategies,
		Glossary:        req.Glossary,
		Decisions:       req.Decisions,
		Tags:            req.Tags,
		QuestionMedia:   req.QuestionMedia,
		Question:        req.Question,
		Answer:          req.Answer,
	})
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, dec)
}

func (s *Server) handleAnswerDecision(w http.ResponseWriter, r *http.Request) {
	var req struct {
		SelectedOptions []string `json:"selected_options"`
		Answer          string   `json:"answer"`
		AnsweredBy      string   `json:"answered_by"`
	}
	if !decodeJSON(w, r, &req) {
		return
	}

	dec, err := s.svc.AnswerDecision(r.Context(), r.PathValue("id"), service.AnswerDecisionInput{
		SelectedOptions: req.SelectedOptions,
		Answer:          req.Answer,
		AnsweredBy:      req.AnsweredBy,
	})
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, dec)
}

func (s *Server) handleUpdateDecisionStatus(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Status model.DecisionStatus `json:"status"`
		Note   string               `json:"note"`
	}
	if !decodeJSON(w, r, &req) {
		return
	}

	dec, err := s.svc.UpdateDecisionStatus(r.Context(), r.PathValue("id"), req.Status, req.Note, true)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, dec)
}

func (s *Server) handleDeleteDecision(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	force := r.URL.Query().Get("force") == "true"
	if err := s.svc.DeleteDecision(r.Context(), id, force); err != nil {
		writeServiceError(w, err)
		return
	}
	writeDeleted(w, id)
}
