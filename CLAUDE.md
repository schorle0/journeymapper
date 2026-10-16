# journeymapper

A decision-making tool for people and AI agents, built on a living service blueprint. Early stage: planning is done, nothing is built yet.

Read [docs/PLANNING.md](docs/PLANNING.md) first for the vision, decisions and roadmap. Read [docs/MVP-BUILD-SPEC.md](docs/MVP-BUILD-SPEC.md) in full before any build work.

## Source of truth

- Decisions are made in Claude Code conversations with Sebastian in this repo. Record each one in the docs in the same session: the decisions table, open questions and change log in `docs/PLANNING.md`, and build detail in `docs/MVP-BUILD-SPEC.md`.
- The Claude Doc these docs were copied from on 16 Oct 2026 is no longer updated. Don't re-sync from it.

## How we build

For any multi-task implementation work in this repo, follow the sebastians-orchestrator skill.

- **Orchestrator:** the main session, on Opus 5.5 at xhigh effort (pinned in `.claude/settings.json`). It plans, writes briefs, routes, reviews and integrates. It doesn't write production code except in the two cases the skill allows.
- **Builders:** `.claude/agents/builder-opus.md`, `builder-sonnet.md` and `builder-haiku.md`, copied from the skill with full model IDs and xhigh effort. Don't pass a model or effort on spawn calls.
- **Milestones are gates.** Build the spec's milestones M0 to M6 in order, and don't start the next until its acceptance criteria pass. Waves run inside a milestone.
- **Review gates:** each brief's acceptance criteria plus the spec's definition of done: tests pass, types are strict, lint is clean, no new outbound network calls, `tasks.md` updated, and `DECISIONS.md` updated when a choice was made.
- **Escalate to Sebastian, never decide in a brief:** a dependency without a permissive or weak-copyleft licence, any outbound network call, or any change to the shape of the data model.
- **Ledger:** `tasks.md` at the repo root, in the orchestrator's format with a Milestone column, because the spec asks for each task's status and milestone:

  ```
  | ID | Milestone | Task | Wave | Tier | Scope (files) | State | Redos | Notes |
  ```

  After a compaction or a new session, re-read `tasks.md` before doing anything else.

## Git

Work locally. Commit and merge into local `main` when Sebastian asks for it. Push to GitHub only on Sebastian's request.
