package model_test

import (
	"encoding/json/v2"
	"strings"
	"testing"

	"github.com/RJuho/jokateko/internal/model"
	"github.com/pelletier/go-toml/v2"
)

func TestMediaKindAndPlayTypeValidity(t *testing.T) {
	for _, kind := range model.ValidMediaKinds {
		if !kind.IsValid() {
			t.Errorf("expected MediaKind %q to be valid", kind)
		}
	}
	if model.MediaKind("audio").IsValid() || model.MediaKind("").IsValid() {
		t.Error("expected unsupported MediaKind values to be invalid")
	}

	for _, pt := range model.ValidVideoPlayTypes {
		if !pt.IsValid() {
			t.Errorf("expected VideoPlayType %q to be valid", pt)
		}
	}
	if model.VideoPlayType("loop").IsValid() || model.VideoPlayType("").IsValid() {
		t.Error("expected unsupported VideoPlayType values to be invalid")
	}
}

func TestMediaDescriptorSerialization(t *testing.T) {
	desc := model.MediaDescriptor{
		ID:         "261216-0123456789abcdef.png",
		Kind:       model.MediaKindImage,
		MIME:       "image/png",
		Filename:   "mock.png",
		Size:       128,
		SHA256:     "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
		Alt:        "Dashboard layout preview",
		SourcePath: "assets/mock.png",
		Available:  true,
	}

	tomlBytes, err := toml.Marshal(desc)
	if err != nil {
		t.Fatalf("marshal TOML: %v", err)
	}
	tomlText := string(tomlBytes)
	if strings.Contains(tomlText, "available") {
		t.Errorf("TOML output must omit runtime-only Available field:\n%s", tomlText)
	}
	if !strings.Contains(tomlText, `source_path = 'assets/mock.png'`) && !strings.Contains(tomlText, `source_path = "assets/mock.png"`) {
		t.Errorf("TOML output missing source_path:\n%s", tomlText)
	}

	jsonBytes, err := json.Marshal(desc)
	if err != nil {
		t.Fatalf("marshal JSON: %v", err)
	}
	if !strings.Contains(string(jsonBytes), `"available":true`) {
		t.Errorf("JSON output must include available=true: %s", jsonBytes)
	}
}
