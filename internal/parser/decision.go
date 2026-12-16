package parser

import (
	"cmp"
	"errors"
	"strings"
	"time"

	"github.com/RJuho/jokateko/internal/model"
)

// ParseDecision parses a Decision Markdown document with TOML frontmatter into a model.Decision.
func ParseDecision(content []byte, id string) (*model.Decision, error) {
	var fm model.DecisionFrontmatter
	body, _, _, err := ParseFrontmatter(content, &fm)
	if err != nil {
		return nil, err
	}

	title := strings.TrimSpace(fm.Title)
	if title == "" {
		return nil, errors.New("decision frontmatter missing required field: title")
	}
	summary := strings.TrimSpace(fm.Summary)
	if summary == "" {
		return nil, errors.New("decision frontmatter missing required field: summary")
	}

	status := model.DecisionStatus(strings.TrimSpace(string(fm.Status)))
	if status == "" {
		status = model.DecisionStatusPending
	}

	priority := model.Priority(strings.TrimSpace(string(fm.Priority)))
	if priority == "" {
		priority = model.PriorityMedium
	}

	options := make([]model.DecisionOption, len(fm.Options))
	for i, opt := range fm.Options {
		desc := strings.TrimSpace(opt.Description)
		descHTML, _ := RenderHTML([]byte(desc))
		options[i] = model.DecisionOption{
			ID:              strings.TrimSpace(opt.ID),
			Label:           strings.TrimSpace(opt.Label),
			Recommended:     opt.Recommended,
			Current:         opt.Current,
			Description:     desc,
			DescriptionHTML: descHTML,
			Media:           normalizeMediaDescriptors(opt.Media),
		}
	}

	selectionMode := model.SelectionMode(strings.TrimSpace(string(fm.SelectionMode)))
	if selectionMode == "" {
		if len(options) > 0 {
			selectionMode = model.SelectionModeSingle
		} else {
			selectionMode = model.SelectionModeNone
		}
	}

	tags := fm.Tags
	if tags == nil {
		tags = []string{}
	}

	createdAt := normalizeDecisionTimestamp(fm.CreatedAt)
	if createdAt == "" {
		createdAt = DeriveFallbackCreatedAt(id, time.Time{})
	}
	changedAt := normalizeDecisionTimestamp(fm.ChangedAt)
	if changedAt == "" {
		changedAt = DeriveFallbackChangedAt(time.Time{}, createdAt)
	}
	answeredAt := normalizeDecisionTimestamp(fm.AnsweredAt)
	resolvedAt := normalizeDecisionTimestamp(fm.ResolvedAt)

	question, answer := SplitDecisionSections(string(body))
	questionHTML, _ := RenderHTML([]byte(question))
	answerHTML, _ := RenderHTML([]byte(answer))

	return &model.Decision{
		ID:              id,
		Title:           title,
		Status:          status,
		Priority:        priority,
		Summary:         summary,
		SelectionMode:   selectionMode,
		AskedBy:         strings.TrimSpace(fm.AskedBy),
		AnsweredBy:      strings.TrimSpace(fm.AnsweredBy),
		SelectedOptions: trimStringSlice(fm.SelectedOptions),
		Options:         options,
		Tasks:           trimStringSlice(fm.Tasks),
		Milestones:      trimStringSlice(fm.Milestones),
		Strategies:      trimStringSlice(fm.Strategies),
		Glossary:        trimStringSlice(fm.Glossary),
		Decisions:       trimStringSlice(fm.Decisions),
		Tags:            tags,
		QuestionMedia:   normalizeMediaDescriptors(fm.QuestionMedia),
		Question:        question,
		QuestionHTML:    questionHTML,
		Answer:          answer,
		AnswerHTML:      answerHTML,
		CreatedAt:       createdAt,
		ChangedAt:       changedAt,
		AnsweredAt:      answeredAt,
		ResolvedAt:      resolvedAt,
	}, nil
}

// FormatDecision serializes a Decision into TOML frontmatter plus managed
// "## Question" and "## Answer" Markdown sections.
func FormatDecision(d model.Decision) ([]byte, error) {
	fm := d.Frontmatter()
	fm.Title = strings.TrimSpace(fm.Title)
	fm.Summary = strings.TrimSpace(fm.Summary)
	fm.Status = cmp.Or(model.DecisionStatus(strings.TrimSpace(string(fm.Status))), model.DecisionStatusPending)
	fm.Priority = cmp.Or(model.Priority(strings.TrimSpace(string(fm.Priority))), model.PriorityMedium)
	fm.AskedBy = strings.TrimSpace(fm.AskedBy)
	fm.AnsweredBy = strings.TrimSpace(fm.AnsweredBy)
	fm.QuestionMedia = normalizeMediaDescriptors(fm.QuestionMedia)
	if len(fm.Options) > 0 {
		opts := make([]model.DecisionOption, len(fm.Options))
		for i, opt := range fm.Options {
			opts[i] = model.DecisionOption{
				ID:          strings.TrimSpace(opt.ID),
				Label:       strings.TrimSpace(opt.Label),
				Recommended: opt.Recommended,
				Current:     opt.Current,
				Description: strings.TrimSpace(opt.Description),
				Media:       normalizeMediaDescriptors(opt.Media),
			}
		}
		fm.Options = opts
	}

	var body strings.Builder
	q := strings.TrimSpace(d.Question)
	a := strings.TrimSpace(d.Answer)
	if q != "" {
		body.WriteString("## Question\n\n")
		body.WriteString(q)
	}
	if a != "" {
		if body.Len() > 0 {
			body.WriteString("\n\n")
		}
		body.WriteString("## Answer\n\n")
		body.WriteString(a)
	}

	return Format(fm, body.String())
}

// SplitDecisionSections splits a Decision Markdown body on top-level
// "## Question" and "## Answer" H2 headings while ignoring headings inside
// fenced code blocks (``` or ~~~). Content before "## Answer" when "## Question"
// is omitted is returned as the question section.
func SplitDecisionSections(body string) (question, answer string) {
	normalized := strings.ReplaceAll(body, "\r\n", "\n")
	lines := strings.Split(normalized, "\n")

	var (
		qLines    []string
		aLines    []string
		inAnswer  bool
		inFence   bool
		fenceChar byte
		fenceLen  int
	)

	for _, line := range lines {
		if inFence {
			if isClosingFence(line, fenceChar, fenceLen) {
				inFence = false
				fenceChar = 0
				fenceLen = 0
			}
			if inAnswer {
				aLines = append(aLines, line)
			} else {
				qLines = append(qLines, line)
			}
			continue
		}

		if ch, n, ok := parseOpeningFence(line); ok {
			inFence = true
			fenceChar = ch
			fenceLen = n
			if inAnswer {
				aLines = append(aLines, line)
			} else {
				qLines = append(qLines, line)
			}
			continue
		}

		if heading, ok := parseH2Heading(line); ok {
			switch {
			case strings.EqualFold(heading, "Question"):
				inAnswer = false
				continue
			case strings.EqualFold(heading, "Answer"):
				inAnswer = true
				continue
			}
		}

		if inAnswer {
			aLines = append(aLines, line)
		} else {
			qLines = append(qLines, line)
		}
	}

	return strings.TrimSpace(strings.Join(qLines, "\n")), strings.TrimSpace(strings.Join(aLines, "\n"))
}

// HasDecisionSectionHeading reports whether markdown contains an un-fenced
// top-level "## Question" or "## Answer" H2 heading. Headings inside fenced
// code blocks (``` or ~~~) are ignored, matching SplitDecisionSections.
func HasDecisionSectionHeading(markdown string) bool {
	normalized := strings.ReplaceAll(markdown, "\r\n", "\n")
	var (
		inFence   bool
		fenceChar byte
		fenceLen  int
	)
	for line := range strings.SplitSeq(normalized, "\n") {
		if inFence {
			if isClosingFence(line, fenceChar, fenceLen) {
				inFence = false
				fenceChar = 0
				fenceLen = 0
			}
			continue
		}
		if ch, n, ok := parseOpeningFence(line); ok {
			inFence = true
			fenceChar = ch
			fenceLen = n
			continue
		}
		if heading, ok := parseH2Heading(line); ok {
			if strings.EqualFold(heading, "Question") || strings.EqualFold(heading, "Answer") {
				return true
			}
		}
	}
	return false
}

// countLeadingSpaces returns the count of leading space characters (up to 4).
func countLeadingSpaces(line string) int {
	n := 0
	for n < len(line) && n < 4 && line[n] == ' ' {
		n++
	}
	return n
}

func parseOpeningFence(line string) (byte, int, bool) {
	indent := countLeadingSpaces(line)
	if indent > 3 || indent >= len(line) {
		return 0, 0, false
	}
	rest := line[indent:]
	ch := rest[0]
	if ch != '`' && ch != '~' {
		return 0, 0, false
	}
	n := 0
	for n < len(rest) && rest[n] == ch {
		n++
	}
	if n < 3 {
		return 0, 0, false
	}
	info := rest[n:]
	if ch == '`' && strings.ContainsRune(info, '`') {
		return 0, 0, false
	}
	return ch, n, true
}

func isClosingFence(line string, fenceChar byte, fenceLen int) bool {
	indent := countLeadingSpaces(line)
	if indent > 3 || indent >= len(line) {
		return false
	}
	rest := line[indent:]
	n := 0
	for n < len(rest) && rest[n] == fenceChar {
		n++
	}
	if n < fenceLen {
		return false
	}
	return strings.Trim(rest[n:], " \t") == ""
}

func parseH2Heading(line string) (string, bool) {
	indent := countLeadingSpaces(line)
	if indent > 3 || indent >= len(line) {
		return "", false
	}
	rest := line[indent:]
	if !strings.HasPrefix(rest, "##") {
		return "", false
	}
	after := rest[2:]
	if after == "" || (after[0] != ' ' && after[0] != '\t') {
		return "", false
	}
	heading := strings.Trim(after, " \t")
	// Strip optional CommonMark closing hashes (e.g. "## Answer ##").
	trimmedHashes := strings.TrimRight(heading, "#")
	if len(trimmedHashes) < len(heading) {
		if trimmedHashes == "" || trimmedHashes[len(trimmedHashes)-1] == ' ' || trimmedHashes[len(trimmedHashes)-1] == '\t' {
			heading = strings.TrimRight(trimmedHashes, " \t")
		}
	}
	return heading, true
}

func normalizeDecisionTimestamp(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	if normalized, err := NormalizeTimestamp(trimmed); err == nil {
		return normalized
	}
	return trimmed
}

func trimStringSlice(in []string) []string {
	if len(in) == 0 {
		return nil
	}
	out := make([]string, 0, len(in))
	for _, s := range in {
		if trimmed := strings.TrimSpace(s); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func normalizeMediaDescriptors(in []model.MediaDescriptor) []model.MediaDescriptor {
	if len(in) == 0 {
		return nil
	}
	out := make([]model.MediaDescriptor, len(in))
	for i, m := range in {
		out[i] = model.MediaDescriptor{
			ID:         strings.TrimSpace(m.ID),
			Kind:       model.MediaKind(strings.TrimSpace(string(m.Kind))),
			MIME:       strings.TrimSpace(m.MIME),
			Filename:   strings.TrimSpace(m.Filename),
			Size:       m.Size,
			SHA256:     strings.TrimSpace(m.SHA256),
			Alt:        strings.TrimSpace(m.Alt),
			PlayType:   model.VideoPlayType(strings.TrimSpace(string(m.PlayType))),
			SourcePath: strings.TrimSpace(m.SourcePath),
			Available:  m.Available,
		}
	}
	return out
}
