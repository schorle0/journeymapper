# Build decisions

Choices made while building, where the [MVP build spec](docs/MVP-BUILD-SPEC.md) was silent. The spec asks for this file: "When the spec is silent, choose the simplest option that keeps the invariants, and record it in `DECISIONS.md`."

Product and data-model decisions (D1 to D22) live in [docs/PLANNING.md](docs/PLANNING.md#decisions). Build decisions here are numbered B1, B2 and so on. The full command and invariant contract is in [docs/MODEL-CONTRACT.md](docs/MODEL-CONTRACT.md).

To change one, edit it and add a dated line under it.

## M0 Foundations

### B1. Tooling: pnpm workspaces, strict TypeScript, Vitest, ESLint, Prettier

17 Oct 2026. One pnpm workspace (`apps/*`, `packages/*`, `seed`), ESM only, TypeScript with NodeNext modules. On top of `strict`: `noUncheckedIndexedAccess`, `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `verbatimModuleSyntax`. `exactOptionalPropertyTypes` stays off because it fights Zod's inferred types. ESLint uses typescript-eslint's `strictTypeChecked` with zero warnings allowed. Prettier formats code but not Markdown, so the hand-formatted docs keep their shape. `pnpm check` runs typecheck, lint, format check and tests.

Workspace packages export their TypeScript source under a custom condition, `@journeymapper/source`, and their built `dist` otherwise. Typecheck and tests read the source with no build step; Node at runtime reads `dist`.

Versions at the start: TypeScript 6.0 (7.0 is out, but typescript-eslint supports only up to 6.0), ESLint 10.12, typescript-eslint 8.71, Vitest 5.0, Zod 4.6, fast-check 4.10, Prettier 3.9. ESLint 9 was dropped because it is end-of-life and pulls in `argparse` under the Python-2.0 licence. pnpm's minimum release age stays on with no exclusions, so a version published in the last day isn't installed. ESLint and Prettier ignore `.claude/` and `scripts/hooks/`, which are Claude Code tooling rather than product code.

### B2. Node 22.13 or newer

17 Oct 2026. The spec says "current Node LTS". Node 22 (maintenance LTS) and 24 (active LTS) both work. 22.13 is the floor because it's the first 22.x release where `node:sqlite` needs no flag (B3). Sebastian's machine runs 22.14.

### B3. SQLite through Node's built-in `node:sqlite`

17 Oct 2026. No dependency, no native build, no binary download at install. It prints an experimental warning on Node 22. The store is one module in `apps/server/src/store/`, so moving to `better-sqlite3` (MIT) later is a local change.

### B4. Only M0's packages exist

17 Oct 2026. M0 creates `packages/model`, `apps/server` and `seed`. `apps/web`, `apps/mcp` and `packages/exports` arrive with the milestones that need them (M1, M2, M5), so nothing sits empty.

### B5. Our own ULID encoder

17 Oct 2026. ULIDs take about 30 lines to encode, so no `ulid` dependency. Callers make ids and timestamps and put them in the command. `apply` never reads the clock or makes randomness, so replaying the log always gives the same state.

### B6. `apply` returns its inverse, and the command set is completed for undo

17 Oct 2026. Undo needs every command's inverse to be a command too, and the spec's list can't express some of them. Added: `removeOutcome`, `detachMetric`, `clearPurpose`, `removeHardLimit`. `apply`'s result gains an `inverse` field next to `snapshot` and `events`; the spec's signature is otherwise unchanged.

The spec also has no way to create a service or a journey, so there are two workspace commands, `createService` and `createJourney`, which can't be undone.

### B7. Evidence and metrics are records with their own commands

17 Oct 2026. Follows D22. `addEvidence`, `removeEvidence`, `addMetric`, `removeMetric` and `setMetricSeries` change a journey's records through `applyRecord`. `attachMetric` stays a blueprint command, because it changes an outcome. A CSV import becomes `addMetric` or `setMetricSeries`.

### B8. Positions are insertion points, and slots reflow

17 Oct 2026. Stage order, lane order, element slots and the order of hard limits, detail pages and metric ids are 0-based positions with no gaps. Adding at a position shifts the rest down; removing closes the gap. That's the simplest reading of "slots are unique per cell and reflow automatically", and it makes every inverse exact.

### B9. Stricter than the spec in four places

17 Oct 2026. Each keeps the model tidy at no cost to what people can express:

- Ids are unique across the whole snapshot, not only within one kind of entity.
- Every agent binding names an accountable role, not only those on `agentTask` elements.
- Two links can't share the same from, to and kind.
- Objects in schemas and commands are strict: unknown keys are rejected, so a typo from Claude fails with a clear error.

### B10. Some references may go stale, on purpose

17 Oct 2026. Hard limit `appliesTo`, outcome `metricIds` and evidence `attachedTo` aren't checked by commands or cleaned up by removals. Readers skip ids they can't resolve. This keeps undo exact: removing an element and undoing it gives back a hard limit that still applies to it.

### B11. Lint readings

17 Oct 2026. A `decision` element with no evidence at all counts as "backed only by assumption or anecdote". A hard limit that applies to a stage counts as attached, since the spec lets hard limits apply to stages. A handoff needs an outgoing link of kind `handoff` or `flow`.

### B12. What counts as moved, changed or a conflict

17 Oct 2026. An element is moved when its stage or lane changes, or when its order among the elements that share its cell in both versions changes. A slot that only shifts because something was added nearby is not a move, so the overlay doesn't fill with ghosts. The diff also covers lanes, purpose, hard limits, detail pages and the journey's own fields, so a branch can be rebuilt from its diff.

A merge conflict on a slot means the element at the target position in the current draft isn't the one the proposal saw in its base version.

### B13. Undo is per person, per journey, and the log is append-only

17 Oct 2026. Undo walks one actor's entries in one journey and appends the inverse as a new `undo` entry; redo appends a `redo` entry. Nothing is ever deleted from the log. If an inverse no longer applies because something else changed, undo fails with a plain error.

### B14. The store keeps current state in tables and history in the log

17 Oct 2026. Every write is one SQLite transaction: apply, append to the log, update the state rows. Opening the file reads the tables. Replaying the log from nothing must give exactly the same state, and the M0 gate tests that.

### B15. The M0 seed covers the blueprint only

17 Oct 2026. M0 seeds the service, the journey with its purpose, stages, lanes, elements, links, outcomes, metrics, evidence and detail, and the child journey for medication reconciliation. The three branches, the proposal, the past decision and the investigation need storage that M3 and M4 build, so they're seeded then. The seed produces exactly three lint warnings, each one a small demo story: one element not verified for 120 days, one decision backed only by an anecdote, and one handoff without a link.

### B16. Test helpers ship as a subpath, for tests only

17 Oct 2026. The model's fast-check arbitraries and fixtures are exported as `@journeymapper/model/testing`, so the server's store tests can generate the same random command sequences as the model's own. They import fast-check, which is a dev dependency, so nothing at runtime may import this subpath.

### B17. The store keeps SQLite's default journal and notices other writers

17 Oct 2026. The spec's backup is "copy the SQLite file", so the store keeps SQLite's default rollback journal: with WAL, recent commits can sit in a separate `-wal` file that a copy would miss. Only the replay property test switches its temporary files to WAL, for speed. The store waits up to 5 seconds for a lock, and reloads its cached state when another connection has committed (for example `pnpm seed` while the server runs), so it never writes from stale state.
