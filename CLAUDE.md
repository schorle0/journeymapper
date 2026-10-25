# journeymapper

A decision-making tool for people and AI agents, built on a living service blueprint. Early stage: the MVP's milestones M0 to M6 are built (the model package, the SQLite command log, the seed, the local server, the working grid, the MCP server with suggestions, branches with My step, the overlay and gaps, decisions with proposals, versions, investigations and the board page, and zoom level 4 with stage briefs and SKILL.md and delivery manual exports, and local packaging: `pnpm start`, the JSON backup and restore, Mermaid, the network check and the README). The live checks with Claude (M2, M3 and M4's optional steps, `docs/LIVE-CHECK.md`) and an end-to-end run in Edge wait until the MVP is done (D35). M4 Decisions passed its gate on 21 Oct 2026 (contract in `docs/DECISION-CONTRACT.md`), and so did M5 Depth and agent context on its automated criteria (contract in `docs/DEPTH-CONTRACT.md`; the brief test's write-up waits for Sebastian's run, D36). M6 Local packaging passed its gate on 21 Oct 2026 (D37; contract in `docs/PACKAGING-CONTRACT.md`). M7 Context, four ideas from Uno Blueprint (D38; contract in `docs/CONTEXT-CONTRACT.md`), passed its gate on 23 Oct 2026. M8 Visual design, a more visual blueprint on Sebastian's design system with pictures drawn from recipes, feelings, touchpoints, step status and a phone view (D39 to D45; contract in `docs/VISUAL-CONTRACT.md`), passed its gate on 25 Oct 2026. Next are Sebastian's end-of-MVP sitting (D35): the live checks, the brief test and a fresh clone in Edge, now covering M7 and M8; and M9 Lived journeys and personas (D42, D44), which starts with its design and contract and needs D43 (consent) settled. Progress is in `tasks.md` and the roadmap tracker.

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

## Roadmap tracker

[journeymapper Roadmap](https://claude.ai/artifact/K5VbC8GZFZaPumosYKGQXu) is a claude.ai artifact that shows what's built and what's still to come (D20). The page draws everything from its own small database, so update it with the `ArtifactData` tool (load it with ToolSearch). The page itself never needs republishing for a data change.

- **Update it in the same turn** as any of these: the last task of a wave passes review, a milestone gate criterion is met, a milestone gate passes, a decision is settled, opened or changed, or the roadmap itself changes. Task-level state changes stay in `tasks.md` only.
- **One `batch` per update**, touching what changed:
  - `stages/<id>`: `status` (`done`, `active`, `next`, `planned`, `blocked`), the gate's `met` flags, `tasks` as `{passed, total}` from `tasks.md`, `started` and `finished` dates, and `evidence` (what proved the gate, such as the test run or commit). Stage ids: `planning`, `m0` to `m7`, `demo`, `orgs`, `pilot`, `phase3`, `phase4`.
  - `decisions/D<nn>` with two digits (`D07`, `D20`): `status` and `settledOn`, or a new row with `num`, `code`, `title`, `choice`, `settleBefore`.
  - `meta/roadmap`: `focus` (a stage code such as `M1`), `focusNote`, `updatedAt` (ISO time), `updatedBy`.
  - One new `log/<YYYY-MM-DD>-<nn>` entry: `{at, seq, kind, stage, title, detail}`, where `kind` is `wave`, `milestone`, `decision`, `planning`, `setup` or `other`.
- **When a gate passes:** set that stage to `done` with `finished` and `evidence`, set the next stage to `active`, and point `meta/roadmap.focus` at it. Then show Sebastian the tracker: open it with the `Artifact` tool (`action: "open"`) in the same turn (asked for on 21 Oct 2026).
- **A hook reminds you.** `scripts/hooks/roadmap-reminder.mjs`, registered in `.claude/settings.json`, adds a reminder after any edit to `tasks.md` or `docs/PLANNING.md`. It only prompts the update; the update is still yours to make.
- If you're unsure of a field, `list` the collection first and match what's there.

## Git

Work locally. Push to GitHub only on Sebastian's request. Merging into local `main` doesn't need asking (D23):

- **Merge when work is finished and verified:** a milestone gate passes, or a self-contained change (docs, a decision record) is done and `pnpm check` is green. Commit on the session's branch first. Work in progress doesn't go to `main`.
- **Check the main folder first.** It must be on `main` with a clean working tree (`git -C "<main folder>" status`). If Sebastian has uncommitted work there, stop and tell him instead of merging.
- **Fast-forward only:** `git -C "<main folder>" merge --ff-only <branch>`, which works from a worktree session. If `main` has moved since the branch was cut, first merge `main` into the branch in the session's own worktree, resolve any conflicts there and run `pnpm check`, then fast-forward. Never resolve conflicts in the main folder.
- **Tell Sebastian what landed**, in one line: the commit and how far `main` is ahead of GitHub.
- Build sessions keep their own worktrees, so several can run side by side.
