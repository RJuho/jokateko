+++
title = 'Validation rules and parse output'
tier = 3
tags = ['backend', 'testing']
summary = 'What `jokateko parse` (alias `lint`) checks, in which order, every rule ID with its severity, and the exit-code and diagnostic format that humans, CI and agents rely on.'
+++

# Validation rules and parse output

`jokateko parse [-dir <path>]` (alias `lint`) is a read-only dry run over the whole workspace. It starts no server and changes no files. CI runs it on this repository, and agents should run it after bulk changes.

## Exit codes

| Code | Meaning |
|---|---|
| `0` | No **errors**. Warnings may still be printed |
| `1` | At least one error, or `-dir` missing / not a directory |

## Order of checks (`internal/validator`)

1. **Config.** Uses `<dir>/config.toml` if present, else `<dir>/.jokateko/config.toml`, else the compiled-in defaults. Load errors → `CFG-001` (multi-errors from `config.Validate` are unwrapped into their exact `CFG-*`/`TAG-*` rule IDs).
2. Pre-scan all Task, Milestone, Strategy, Glossary, and Decision IDs for reference checks.
3. Tasks, building the dependency graph.
4. Cycle detection over the whole task graph (`DAG-001`).
5. Milestones. 6. Strategies. 7. Glossary terms, including the cross-file title uniqueness check. 8. Decisions.

All diagnostics are collected before anything is printed. One run reports everything.

## Rules

### Configuration (`config.toml`)

| ID | Severity | Check |
|---|---|---|
| `CFG-000` | error | `version` is a supported schema version (`"0"`) |
| `CFG-001` | error | File loads: valid TOML, known structure |
| `CFG-002` | error | At least two `[[board.columns]]` |
| `CFG-003` | error | Column IDs non-empty and unique |
| `CFG-004` | error | `server.port` in 1024–65535 |
| `CFG-005` | error | `[paths]` (`tasks`, `milestones`, `strategies`, `glossary`, `decisions`, `export`, and non-empty `media`) stay inside the workspace |
| `CFG-006` / `CFG-007` | error | At least one `[[priorities]]`; priority IDs non-empty and unique |
| `CFG-008` / `CFG-009` | error | At least one `[[strategies.tiers]]`; tier IDs non-empty and unique |
| `CFG-010` | error | Every `[translations]` key is a known UI key (see *UI translations and project locale*) |
| `CFG-011` | error | `project.locale` looks like a BCP 47 tag |
| `CFG-012` | error | `[media]` limits (`max_image_bytes`, `max_video_bytes` > 0), `missing_media_severity` (`ignore`/`warning`/`error`), non-empty deduplicated safe `allowed_mime_types` (blocking SVG/HTML), and non-empty `allowed_source_dirs` entries |
| `TAG-001` | error | With `enforce_allowed`, `tags.allowed` is non-empty and every tag is kebab-case `^[a-z0-9]+(-[a-z0-9]+)*$` |
| `TAG-002` | error | No duplicates in `tags.allowed` |

Unknown keys are ignored when loading, so a key removed from the schema does not break an existing config.

### Entities

| ID | Severity | Check |
|---|---|---|
| `TSK-001` / `MLS-001` / `DEC-001` | warning | File name is `YYMMDD-slug.md` |
| `TSK-002` / `MLS-002` / `STR-001` / `GLS-001` / `DEC-002` | error | File starts with `+++` TOML frontmatter that closes and decodes |
| `TSK-003` / `MLS-003` / `STR-002` / `GLS-002` / `DEC-003` | error | Required fields: `title` + `summary` (strategies also need `tier`) |
| `TSK-004` | error | `status` is a configured column ID |
| `TSK-005` / `DEC-005` | warning | `priority`, if set, is a configured `[[priorities]]` ID |
| `TSK-006` | error | `milestone`, if set, exists |
| `TSK-007` | error | Every `dependencies` entry exists |
| `TSK-008` | error | No self-dependency |
| `MLS-004` | warning | `target_date` is `YYYY-MM-DD` |
| `STR-003` | error | `tier` is a configured tier |
| `GLS-003` | error | Glossary titles are unique (case-insensitive) |
| `TSK-009` / `MLS-005` / `STR-004` / `GLS-004` / `DEC-007` | error | With `enforce_allowed`, every tag is in `tags.allowed` |
| `DEC-004` | error | Decision `status` is `pending`, `answered`, `resolved`, or `dismissed` |
| `DEC-006` | error | Every linked ID in `tasks`, `milestones`, `strategies`, `glossary`, and `decisions` exists and is not self-referencing |
| `DEC-008` | error | Valid `selection_mode` (`none`/`single`/`multi`), unique non-empty `options[*].id` & `label`, valid `selected_options` |
| `DEC-009` | error (missing file configurable) | Valid media ID, safe `source_path`, safe `mime`, non-negative `size`, and valid `play_type` (`normal`/`autoplay-loop` on video only) across `question_media` and `options[*].media`. Missing local files follow `[media] missing_media_severity` (`ignore` by default, or `warning`/`error`) |
| `DEC-010` | warning | `answered`/`resolved` decision has non-empty `selected_options` or `## Answer` comment |
| `DEC-011` | warning | Every media entry in `question_media` and `options[*].media` has non-empty `alt` text |
| `DAG-001` | error | Task dependencies form a DAG. Three-colour DFS; the message prints the full cycle path |

### Matching write-path guards

`internal/service` rejects the same problems before writing, for REST and MCP alike. On update only changed fields are checked, so legacy files stay editable. Forced deletes remove the references they would otherwise leave dangling (including Decision cross-links). Files edited outside Jokateko are not guarded; `parse` is the check for those.

## Output format

On success:

```text
[OK] Validation successful:
  ✓ Configuration: .jokateko/config.toml (5 columns defined)
  ✓ Tasks: 78 files parsed (0 errors, 0 cycle conflicts)
  ✓ Milestones: 3 files parsed
  ✓ Strategies: 13 guidelines validated
  ✓ Glossary: 12 terms validated (0 errors)
  ✓ Decisions: 0 files parsed

Project is healthy. Exiting with code 0.
```

## Rules for contributors

1. Every new check gets a **new, never reused** rule ID in the right family, with a `Fix` hint when the fix is mechanical.
2. Write paths and `parse` must agree: nothing written through the service may fail `parse`. A new entity rule needs the matching guard in `internal/service` (and a service test that runs `validator.ValidateWorkspace` after the write). Treat any mismatch as a bug.
3. Add a validator test for each rule ID, including its severity.
