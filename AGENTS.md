CLAUDE.md

## Compound Engineering

This repo uses the compound-engineering (`ce-*`) skills (installed under `.opencode/skills/`). Run `ce-setup` to diagnose the environment, bootstrap `.compound-engineering/config.local.yaml`, and install missing CLI tools.

### Primary workflows

Use these as the primary entry points for work:

- `ce-work` — execute a plan or feature description systematically, shipping complete features.
- `ce-plan` — produce a sequenced plan doc for a feature or change before implementation.
- `ce-brainstorm` — explore a problem/solution space and capture requirements before planning.
- `ce-debug` — systematic debugging workflow.
- `ce-code-review` — review changes in report-only mode; never edit files during review.
- `ce-compound` / `ce-compound-refresh` — record learnings to prevent drift across sessions.

### Knowledge store

`docs/solutions/` holds documented solutions to past problems (bugs, patterns, architecture decisions, workflow learnings) with YAML frontmatter (`module`, `tags`, `problem_type`, `category`). Search it before implementing features, debugging, or making decisions in documented areas.

Knowledge output naming convention:
```
docs/solutions/[module]/[slug]-[date].md
```

Frontmatter required:
```yaml
module: <module>
tags: [list what patterns this covers]
problem_type: bug | pattern | architecture
category: <category>
```

Before starting a task in a documented area, read the most recent 2-3 files:
```
ls docs/solutions/<module>/ | tail -5
```

This is how knowledge compounds across sessions.

### Config

- `.compound-engineering/config.local.example.yaml` — committed template (teammates see available settings).
- `.compound-engineering/config.local.yaml` — gitignored local overrides; enable only what you need.

### Other conventions

- Follow existing patterns exactly (grep for the closest analog before new work).
- All file references in plans/docs must be repo-relative.
- Run lint and tests after changes.
