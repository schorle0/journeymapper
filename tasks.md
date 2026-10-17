# Task ledger

The orchestrator's ledger for the MVP build (see [CLAUDE.md](CLAUDE.md)). Updated on every state change. After a compaction or a new session, re-read this file before doing anything else.

States: `QUEUED → IN-FLIGHT → REVIEW → PASS`, looping through `REDO(n)` and `ESCALATED(tier)`. Tiers: `Haiku`, `Sonnet`, `Opus`, `Orch`.

## M0 Foundations

Gate (spec): `pnpm test` passes; property tests show no command sequence breaks an invariant; replaying the command log rebuilds the same state; the seed loads with only the expected lint warnings.

**Gate passed 17 Oct 2026.** All four criteria and the definition of done are met (M0-14).

Carried to M1: the store's errors don't say which command in a write failed (the HTTP layer may want the index); `canRedo` can be true while the redo itself fails, so the UI must show the error; Node 22 prints an experimental warning for `node:sqlite`.

Contract for every M0 task: [docs/MODEL-CONTRACT.md](docs/MODEL-CONTRACT.md). Choices: [DECISIONS.md](DECISIONS.md). From wave 3, `packages/model/src/index.ts` is the orchestrator's: builders don't touch it, and exports are added at review.

| ID | Milestone | Task | Wave | Tier | Scope (files) | State | Redos | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M0-01 | M0 | Monorepo scaffold: pnpm workspace, strict TypeScript, ESLint, Prettier, Vitest, package skeletons | 1 | Opus | root configs, `LICENSE`, `packages/model/*`, `apps/server/*`, `seed/*` skeletons | PASS | 0 | Builder stopped on argparse (Python-2.0) via ESLint 9; orchestrator moved to ESLint 10.12 (trivial fix). `pnpm check` green, all licences allowed |
| M0-02 | M0 | Model contract and decision records | 1 | Orch | `docs/MODEL-CONTRACT.md`, `DECISIONS.md` | PASS | 0 | Sebastian approved D21 and D22; B1 to B15 recorded |
| M0-03 | M0 | Entity types and Zod schemas, command schemas | 2 | Sonnet | `packages/model/src/types.ts`, `types.test.ts`, `packages/model/src/schemas/*`, `packages/model/src/index.ts` | PASS | 0 | 37 commands, strict type equality for every type; orchestrator exported ids and made `ULID_PATTERN` reuse `ULID_REGEX` |
| M0-04 | M0 | ULID ids and deterministic id factory | 2 | Sonnet | `packages/model/src/ids.ts`, `ids.test.ts` | PASS | 0 | 22 tests incl. spec vector and round trip; export from `index.ts` pending M0-03 |
| M0-05 | M0 | `apply` core: dispatcher, structure and element commands, invariants, inverses, records, workspace reducer, first property test | 3 | Opus | `packages/model/src/apply/*`, `errors.ts`, `invariants.ts`, `snapshot.ts`, `workspace.ts`, `testing/*`, model `package.json` | PASS | 0 | 19 invariant codes; property run ~16k commands, ~60% ok, every reject code hit; 868 tests repo-wide. Left a test shim and one placeholder test for M0-09 |
| M0-06 | M0 | Blueprint lint rules | 3 | Sonnet | `packages/model/src/lint.ts`, `lint.test.ts` | PASS | 0 | 60 tests; mutation checks bite; exported from `index.ts` |
| M0-07 | M0 | Diff engine | 3 | Opus | `packages/model/src/diff.ts`, `diff.test.ts`, `diff.property.test.ts` | PASS | 0 | 105 tests incl. 9 properties; added hard limits carry no position (contract 7 notes it; M0-12 reads `after`) |
| M0-08 | M0 | Frailty pathway seed content | 3 | Sonnet | `seed/src/*` | PASS | 0 | 27 elements, 6 outcomes, 4 synthetic metrics, 10 evidence, child journey of 8; real `lint` gives exactly the 3 expected warnings; first load through `apply` is M0-13 |
| M0-09 | M0 | Meaning, purpose and detail commands | 4 | Sonnet | `packages/model/src/apply/*`, `testing/*`, `workspace.test.ts` | PASS | 0 | All 30 commands under property tests (~23k commands, ~60% ok, every type succeeds and fails); handler table now total; shim removed. Warned: store replay property slower with 30 intent types |
| M0-10 | M0 | SQLite command log, replay, undo and redo | 4 | Opus | `apps/server/src/store/*`, server `package.json`, `pnpm-lock.yaml` | PASS | 0 | 32 tests incl. replay and undo properties (100 runs each, file-backed reopen); built `./store` export resolves. For M1: store errors drop the failing command's index |
| M0-11 | M0 | Impact summary and merge conflicts | 4 | Sonnet | `packages/model/src/impact.ts`, `impact.test.ts` | PASS | 0 | 48 tests incl. 5 properties; base checked first, missing target before slot check; 12 mutations caught |
| M0-12 | M0 | Diff to commands, round-trip property test | 5 | Opus | `packages/model/src/diff-to-commands.ts`, `.test.ts`, `.property.test.ts` | PASS | 0 | Round trip both ways over 1,200 random branches; single-command branches give 1 command; lane name or kind change throws (contract 8 updated) |
| M0-13 | M0 | Seed loader, `pnpm seed`, seed lint test | 5 | Sonnet | `apps/server/src/seed/*`, root `package.json` script | PASS | 0 | 125 log entries; lint gives exactly the 3 expected warnings, child none; replay equals tables; `pnpm seed` refuses without `--reset`. No seed content changed |
| M0-14 | M0 | M0 gate run | 6 | Orch | none | PASS | 0 | Frozen install; `pnpm check` exit 0 (28 files, 1,115 tests), second full run green; `pnpm build` clean; `pnpm seed --reset` loads 125 entries with exactly the 3 expected warnings; no network code in sources |
