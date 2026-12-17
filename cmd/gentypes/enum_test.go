package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestGenerateDefinedTypes(t *testing.T) {
	tests := []struct {
		name     string
		files    map[string]string
		want     []string
		absent   []string
		warnings []string
	}{
		{
			name: "closed string enum with declaration order raw strings and dedup",
			files: map[string]string{
				"model.go": `package model

type Color string

const (
	ColorRed     Color = "red"
	ColorRaw     Color = ` + "`raw-value`" + `
	ColorEscaped Color = "a\"b"
	ColorConcat  Color = "pre-" + "post"
	ColorDup     Color = ColorRed
	colorHidden  Color = "secret"
)
`,
			},
			want: []string{
				`export type Color = "red" | "raw-value" | "a\"b" | "pre-post";`,
			},
			absent: []string{"secret"},
		},
		{
			name: "closed int enums with explicit negative and unary literals",
			files: map[string]string{
				"model.go": `package model

type Offset int8
type Code uint64

const (
	OffsetNeg  Offset = -2
	OffsetZero Offset = 0
	OffsetPos  Offset = +3
	OffsetHex  Offset = 0x10
)

const (
	CodeA Code = 10
	CodeB Code = 20
)
`,
			},
			want: []string{
				`export type Code = 10 | 20;`,
				`export type Offset = -2 | 0 | 3 | 16;`,
			},
		},
		{
			name: "iota blocks with skip expressions bitmask and reset",
			files: map[string]string{
				"model.go": `package model

type Step int32
type Mask uint16
type Neg int

const (
	_ Step = iota
	StepFirst
	StepSecond
	_ = iota
	StepFourth Step = iota
)

const (
	MaskRead Mask = 1 << iota
	MaskWrite
	MaskExec
)

const (
	NegA Neg = -(iota + 1)
	NegB
)
`,
			},
			want: []string{
				`export type Mask = 1 | 2 | 4;`,
				`export type Neg = -1 | -2;`,
				`export type Step = 1 | 2 | 4;`,
			},
		},
		{
			name: "iota multi-name spec and conversions and const refs",
			files: map[string]string{
				"model.go": `package model

type Pair uint8
type Conv string

const base = 10

const (
	PairA, PairB Pair = iota, iota + base
	PairC, PairD
)

const (
	ConvOne = Conv("one")
	ConvTwo = Conv("two")
)
`,
			},
			want: []string{
				`export type Conv = "one" | "two";`,
				`export type Pair = 0 | 10 | 1 | 11;`,
			},
		},
		{
			name: "gentypes:open on standalone and grouped declarations",
			files: map[string]string{
				"model.go": `package model

// OpenStr allows custom values from config.
//
//gentypes:open
type OpenStr string

const (
	OpenStrA OpenStr = "a"
	OpenStrB OpenStr = "b"
)

type (
	//gentypes:open custom ids allowed
	OpenNum int

	// ClosedNum mentions gentypes:open in prose only and stays closed.
	ClosedNum int
)

const (
	OpenNumOne   OpenNum   = 1
	ClosedNumOne ClosedNum = 1
	ClosedNumTwo ClosedNum = 2
)

//gentypes:open
type (
	GroupOpenA string
	GroupOpenB uint32
)

const (
	GroupOpenAVal GroupOpenA = "x"
	GroupOpenBVal GroupOpenB = 7
)
`,
			},
			want: []string{
				`export type ClosedNum = 1 | 2;`,
				`export type GroupOpenA = string;`,
				`export type GroupOpenB = number;`,
				`export type OpenNum = number;`,
				`export type OpenStr = string;`,
			},
		},
		{
			name: "defined types without consts emit base types and non-candidates are skipped",
			files: map[string]string{
				"model.go": `package model

type EmptyStr string
type EmptyInt int64
type AliasStr = string
type unexportedStr string
type Flag bool
type Ratio float64
type GenericStr[T any] string

const unexportedVal unexportedStr = "u"
`,
			},
			want: []string{
				`export type EmptyInt = number;`,
				`export type EmptyStr = string;`,
			},
			absent: []string{
				"AliasStr",
				"unexportedStr",
				"Flag",
				"Ratio",
				"GenericStr",
			},
			warnings: []string{
				"GenericStr: generic defined types are not supported; skipped",
			},
		},
		{
			name: "consts in earlier-sorted file than type declaration",
			files: map[string]string{
				"a_consts.go": `package model

const (
	PhaseInit Phase = "init"
	PhaseDone Phase = "done"
)
`,
				"z_types.go": `package model

type Phase string
`,
			},
			want: []string{
				`export type Phase = "init" | "done";`,
			},
		},
		{
			name: "unsupported const expressions warn and are skipped",
			files: map[string]string{
				"model.go": `package model

import "math"

type BadInt int
type BadStr string

const (
	BadIntOK  BadInt = 1
	BadIntBad BadInt = math.MaxInt8
)

const (
	BadStrOK  BadStr = "ok"
	BadStrBad BadStr = unknownRef
)
`,
			},
			want: []string{
				`export type BadInt = 1;`,
				`export type BadStr = "ok";`,
			},
			warnings: []string{
				"BadInt.BadIntBad: unsupported integer const expression; skipped",
				"BadStr.BadStrBad: unsupported string const expression; skipped",
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			dir := t.TempDir()
			for name, content := range tt.files {
				if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o644); err != nil {
					t.Fatal(err)
				}
			}

			var warn bytes.Buffer
			out, err := generate(dir, &warn)
			if err != nil {
				t.Fatal(err)
			}
			got := string(out)

			for _, want := range tt.want {
				if !strings.Contains(got, want) {
					t.Errorf("output missing %q\ngot:\n%s", want, got)
				}
			}
			for _, absent := range tt.absent {
				if strings.Contains(got, absent) {
					t.Errorf("output should not contain %q\ngot:\n%s", absent, got)
				}
			}

			var wantWarn string
			for _, w := range tt.warnings {
				wantWarn += "gentypes: warning: " + w + "\n"
			}
			if warn.String() != wantWarn {
				t.Errorf("warnings:\n%s\nwant:\n%s", warn.String(), wantWarn)
			}
		})
	}
}

func TestDefinedTypesAlphabeticalOrder(t *testing.T) {
	dir := t.TempDir()
	src := `package model

type Zeta string
type Alpha int
type Middle string

const (
	ZetaOne Zeta = "one"
	AlphaOne Alpha = 1
)
`
	if err := os.WriteFile(filepath.Join(dir, "model.go"), []byte(src), 0o644); err != nil {
		t.Fatal(err)
	}

	out, err := generate(dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	got := string(out)

	iAlpha := strings.Index(got, "export type Alpha = 1;")
	iMiddle := strings.Index(got, "export type Middle = string;")
	iZeta := strings.Index(got, `export type Zeta = "one";`)
	if iAlpha < 0 || iMiddle < 0 || iZeta < 0 || !(iAlpha < iMiddle && iMiddle < iZeta) {
		t.Errorf("expected Alpha < Middle < Zeta ordering, got indices %d, %d, %d\n%s", iAlpha, iMiddle, iZeta, got)
	}
}
