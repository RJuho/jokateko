package parser

import (
	"testing"
)

func FuzzParseTaskWithCriteria(f *testing.F) {
	f.Add([]byte("---\ntitle: Seed Task\nstatus: backlog\n---\n# Test\n- [ ] test"), "fuzz-id")
	f.Add([]byte("garbage string without frontmatter"), "garbage-id")
	f.Add([]byte("---\nmalformed yaml\n---\nbody"), "malformed-id")

	f.Fuzz(func(t *testing.T, content []byte, id string) {
		ParseTaskWithCriteria(content, id)
		ParseStrategy(content, id)
		ParseMilestone(content, id)
		ParseGlossaryTerm(content, id)
	})
}

func FuzzParseDecision(f *testing.F) {
	f.Add([]byte("+++\ntitle = \"Pick DB\"\nsummary = \"Choose store\"\nstatus = \"pending\"\nselection_mode = \"single\"\n[[options]]\nid = \"sqlite\"\nlabel = \"SQLite\"\nrecommended = true\ncurrent = true\n+++\n\n## Question\n\nPick one.\n\n```markdown\n## Answer\nfake\n```\n\n## Answer\n\nUse SQLite.\n"), "261216-pick-db")
	f.Add([]byte("garbage without frontmatter"), "bad-id")
	f.Add([]byte("+++\ninvalid = [toml\n+++\nbody"), "broken-toml")

	f.Fuzz(func(t *testing.T, content []byte, id string) {
		dec, err := ParseDecision(content, id)
		if err != nil || dec == nil {
			return
		}
		_, _ = FormatDecision(*dec)
	})
}
