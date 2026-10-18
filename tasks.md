| IN-FLIGHT || IN-FLIGHT || IN-FLIGHT || IN-FLIGHT |# Task ledger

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

## M1 Grid and zoom

Gate (spec): no edit can place an element outside a cell; zooming from service to element keeps the focused element in place; undo restores the exact previous state; a command sent to the API from outside appears on the grid within a second.

Started 17 Oct 2026 on `claude/m1-grid-zoom-cdc0f5`, cut from M0's fd806b1. Baseline: `pnpm check` green, 28 files, 1,115 tests.

**Gate passed 18 Oct 2026** (M1-16), all four criteria proven in Edge by `pnpm test:e2e` (25 tests, green twice in a row) and the definition of done met:

- No edit can place an element outside a cell: 37 drags (23 released outside every cell) and 21 Alt + arrow moves, after each of which every card sat inside its cell, the DOM matched the layout within 0.0001 px and the draft passed `checkInvariants`; plus layout and drop-target property tests.
- Zooming from service to element keeps the focused element in place: Ctrl + wheel from level 0 to 3 kept the pointer's place in the anchored entity within 0.0001 px at every level change; Enter and Esc kept the centre within 0.0001 px; plus anchor property tests over every level change.
- Undo restores the exact previous state: a drag, an add, a title edit and a delete, each undone to a draft strictly equal to the one before, and redone.
- A command sent from outside appears within a second: five commands posted from the test process showed on the grid in 47 to 93 ms.
- Also: axe finds no violations (WCAG 2.2 AA tags) on levels 0 to 3, the side panel and the dialog; a keyboard-only run through grid editing; SVG and PNG export; deep links; the page asks only its own server, under a CSP with no exceptions. `pnpm check`: 96 files, 2,624 tests. Licences all on B31.

Carried to M2: `pnpm check` doesn't run the browser tests, so every gate runs `pnpm test:e2e` too. Pointer zoom over a journey row anchors on the row and can leave the top of the grid off screen (Enter fits instead). In a narrow window the level 3 card can spill past the canvas, since its centre stays put. After zooming in from level 0 the journey stays selected, which level 1 has no node for, so focus waits on the canvas until the next arrow. axe lists colour contrast on 44 to 63 nodes as "review by hand" (not violations; the tokens measure 4.86:1 or better). If `scripts/dev.mjs` itself is killed without a signal, its children keep running.

Contract for every M1 task: [docs/APP-CONTRACT.md](docs/APP-CONTRACT.md). Choices: B18 to B34 in [DECISIONS.md](DECISIONS.md). Connectors use our own gutter router, not elkjs (B19). `packages/model/src/index.ts` stays the orchestrator's; exports are added at review.

| ID | Milestone | Task | Wave | Tier | Scope (files) | State | Redos | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M1-01 | M1 | App contract and M1 build decisions | 1 | Orch | `docs/APP-CONTRACT.md`, `DECISIONS.md`, `tasks.md` | PASS | 0 | B18 to B33; elkjs replaced by our own router (B19) |
| M1-02 | M1 | Local HTTP API, live updates, static files, CLI; store errors carry the index | 1 | Opus | `apps/server/src/http/*`, `apps/server/src/main.ts`, `apps/server/src/index.ts`, `index.test.ts`, `apps/server/src/store/store.ts`, `store.test.ts`, `apps/server/package.json` | PASS | 0 | 172 server tests; orchestrator ran the built CLI: seed, outside write and undo announced over SSE, foreign Host and Origin 403. Trivial fixes: [::1] origin allowed, test helpers kept out of dist. Two store tests gained the index field (unavoidable) |
| M1-03 | M1 | Layout: grid and service geometry, connector routing, hit testing, drop target, level metrics | 1 | Opus | `packages/model/src/layout/*` | PASS | 0 | 77 tests incl. 5 properties (200 runs; 2,000-run stress reached every routing case); orchestrator moved the last-slot drop line under the last card (trivial fix, contract 4.7 reworded); exported from index.ts |
| M1-04 | M1 | Web scaffold: Vite, React, tooling, tokens, fonts, labels, format, test helpers | 1 | Opus | `apps/web/*` (scaffold files only), root `package.json`, `eslint.config.js`, `vitest.config.ts`, `tsconfig.base.json`, `pnpm-lock.yaml` | PASS | 0 | First run stopped correctly at the licence check (jsdom needs two MIT-0 packages); MIT-0 added to B31; relaunched with jsdom ^29. pnpm check green (44 files, 1,457 tests); build has only XML namespaces and React's error-text link (never fetched). Orchestrator added fast-check to web devDeps for wave 2 |
| M1-05 | M1 | Health from metric targets; freshness helpers | 1 | Sonnet | `packages/model/src/health.ts`, `health.test.ts`, `freshness.ts`, `freshness.test.ts` | PASS | 0 | 103 tests incl. lint-agreement property (500 runs) and the seed's four metrics; 9 mutations caught; exported from index.ts |
| M1-06 | M1 | Web data layer: API client, live connection, workspace store | 2 | Sonnet | `apps/web/src/api/*`, `apps/web/src/state/*` | PASS | 0 | 102 tests, 15 mutations caught. Orchestrator fixes (gaps in the contract, now in 6.4): a hello with a lower seq takes the next state (server log reset); a non-JSON 5xx from a proxy reads as NETWORK |
| M1-07 | M1 | Editing logic: command builders, selection moves, element moves, removal text | 2 | Sonnet | `apps/web/src/editing/*` | PASS | 0 | 200 tests incl. 9 properties (300 runs) with an independent oracle; 4 mutations caught. Readings accepted and written into contract 8.2 (null = no change; non-empty cell sits before its first card). Stage and lane builders don't trim names: the side panel must |
| M1-08 | M1 | View model: view state, camera, level transitions with the anchor rule, URL | 2 | Opus | `apps/web/src/view/*` | PASS | 0 | 95 tests; 4 properties x 300 runs with an independent oracle, every level change counted (lowest 62); 4 of 5 mutations caught (the 5th is an unreachable branch). 15 readings accepted; two written into contract 7.4 |
| M1-09 | M1 | Detail components and the expanded card body | 2 | Sonnet | `apps/web/src/details/*` | PASS | 0 | 175 tests; 37 history labels compiler-checked; contrast computed. Accepted readings: singular '1 more change', 'nothing yet' text tied to description/evidence/metrics. en-GB writes September as 'Sept' (browsers too): warn e2e |
| M1-10 | M1 | SVG and PNG export | 2 | Sonnet | `apps/web/src/export/*` | PASS | 0 | 105 tests, 14 mutations caught; real-browser PNG at exactly 2x bounds. Orchestrator folded accents in exportFilename (Danish names). For the shell: cache loadFontCss; the seed journey's file is frailty-pathway-end-to-end-demo.svg |
| M1-11 | M1 | Level renderers 0 to 3 and the connector layer | 2 | Sonnet | `apps/web/src/canvas/dom-ids.ts`, `apps/web/src/canvas/levels/*` | PASS | 0 | 156 tests, 26 of 27 mutations caught; real-browser boxes 0 px off the layout. Orchestrator fixes: unknown-health colour darkened to #5e5e59 (was 4.48:1 on muted), 'Demo CSV feed feed' wording, health words shared from details. Expanded card is a group, not a button (accepted) |
| M1-12 | M1 | Interactive canvas: viewport, zoom and pan input, cross-fade, keyboard, drag and drop, adding | 3 | Opus | `apps/web/src/canvas/*` | PASS | 0 | 268 canvas tests, 15 of 16 mutations caught; real-browser check: every level change 0.000 px off, real drag lands in a cell, drop outside sends nothing. Level 1 decision diamond added. 10 readings accepted (pan from any non-draggable press; expanded body scrolls natively) |
| M1-13 | M1 | Side panel and confirmation dialog | 3 | Sonnet | `apps/web/src/panel/*` | PASS | 0 | 139 tests (+23 dialog), 26 of 27 mutations caught, real-browser check. ARIA dialog with own focus trap (jsdom lacks showModal). For the shell: send to panelJourneyId(selection, journeyId); bump editRequest while the element is selected |
| M1-14 | M1 | App shell and integration; `pnpm dev` and `pnpm start` | 4 | Opus | `apps/web/src/App.tsx`, `main.tsx`, `apps/web/src/shell/*`, `scripts/dev.mjs`, root `package.json` | PASS | 0 | 69 shell tests, 9 mutations caught; pnpm check 2,610 tests; built app in a real browser (outside curl on the grid in ~120 ms, exports, URL reload); pnpm dev stops cleanly on Windows. Orchestrator changed keyboard zooms to land at the fitted scale (B24 dated line, contract 7.4): Enter had opened level 3 at ~7 px text |
| M1-15 | M1 | End-to-end and gate tests with Playwright and axe | 5 | Opus | `apps/web/e2e/*`, `apps/web/playwright.config.ts`, `apps/web/package.json`, `apps/web/tsconfig*.json`, root `package.json`, `pnpm-lock.yaml` | PASS | 0 | 25 tests in 9 specs, green with the CSP guard strict: anchor <=0.0001 px per level change, DOM vs layout <=0.0001 px, live 47-75 ms, undo exact, axe zero violations. Found the CSP and label-in-name bugs (fixed in M1-17 and B34) |
| M1-17 | M1 | Accessible names contain the visible text (axe label-content-name-mismatch, WCAG 2.5.3), found by M1-15 | 5 | Sonnet | `apps/web/src/canvas/levels/*`, name-based queries in `apps/web/src/canvas/*.test.tsx`, `apps/web/src/App.test.tsx`, `apps/web/src/shell/*.test.tsx`, `apps/web/e2e/*.spec.ts` | PASS | 0 | Cells unnamed under named headers, level 2-3 cards named by their content, level 0 name block is the button. axe: zero violations on all six views. Orchestrator re-did the CSP fix as the side-effect module @journeymapper/model/csp (Zod probes while building schemas) and made one keyboard assertion poll |
| M1-16 | M1 | M1 gate run | 6 | Orch | none | PASS | 0 | 18 Oct: frozen install; pnpm check exit 0 (96 files, 2,624 tests); pnpm test:e2e 25/25 on two consecutive runs with the CSP guard strict; licences all on B31; no outbound calls in source; orchestrator walked the built app in the browser pane and fixed Enter on a journey row to open level 1 fitted |

## M2 MCP and suggestions

Gate (spec): from both Claude Code and Claude Desktop, "map this document into a journey" produces a valid suggestion; accepting some lines applies only those; invalid commands return errors Claude can fix. Plus the server rule that arrives here: nothing written through MCP changes the draft until a person accepts it in the app.

Started 18 Oct 2026 on `claude/m2-mcp-suggestions-e64fca`, cut from local main at 83ff128. Baseline: typecheck, lint and format green; `pnpm test` 2,624 tests green apart from property-test timeouts while the machine was loaded (the three files pass alone, 12 tests in 46 s); `pnpm test:e2e` 25/25.

Contract for every M2 task: [docs/MCP-CONTRACT.md](docs/MCP-CONTRACT.md), on top of the model and app contracts. Choices: B35 to B45 in [DECISIONS.md](DECISIONS.md); D24 (new-journey suggestions) and D25 (log source) settled by Sebastian on 18 Oct 2026, who also chose to build the MCP server from scratch rather than port UXMap's. `packages/model/src/index.ts` and the new `packages/model/src/suggestions/index.ts` and `context/index.ts` are the orchestrator's; exports are added at review.

| ID | Milestone | Task | Wave | Tier | Scope (files) | State | Redos | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M2-01 | M2 | MCP contract, M2 build decisions, ledger | 1 | Orch | `docs/MCP-CONTRACT.md`, `DECISIONS.md`, `tasks.md` | PASS | 0 | B35 to B45; D24 and D25 settled by Sebastian; contract in docs/MCP-CONTRACT.md |
| M2-02 | M2 | Draft commands and `resolveDraft`: placeholders, defaults, four-pass issues | 1 | Opus | `packages/model/src/suggestions/draft.ts`, `draft.test.ts`, `draft.property.test.ts` | IN-FLIGHT | 0 |  |
| M2-03 | M2 | Summary lines: `describeCommands` | 1 | Sonnet | `packages/model/src/suggestions/describe.ts`, `describe.test.ts` | IN-FLIGHT | 0 |  |
| M2-04 | M2 | Preview, clamping and line dependencies | 1 | Sonnet | `packages/model/src/suggestions/preview.ts`, `preview.test.ts`, `preview.property.test.ts` | IN-FLIGHT | 0 |  |
| M2-05 | M2 | Context projection: `blueprintContext`, `elementDetail`, `journeyList` | 1 | Sonnet | `packages/model/src/context/context.ts`, `context.test.ts` | IN-FLIGHT | 0 |  |
| M2-06 | M2 | MCP package scaffold: SDK, config, API client, client name, server factory, `lint_blueprint`, test harness, stdio entry | 1 | Opus | `apps/mcp/*` (scaffold, `src/index.ts`, `config.ts`, `api.ts`, `client-name.ts`, `server.ts`, `format.ts`, `testing.ts`, `tools/index.ts`, `tools/lint-blueprint.ts`, `prompts/index.ts`, `resources/index.ts`), `pnpm-lock.yaml` | IN-FLIGHT | 0 | Sebastian chose to build from scratch on SDK v2 |
| M2-07 | M2 | D24 types and schemas; new error codes; `SuggestionIssue` | 1 | Haiku | `packages/model/src/types.ts`, `types.test.ts`, `schemas/workflow.ts`, `schemas/workflow.test.ts`, `schemas/log.ts`, `schemas/log.test.ts` | IN-FLIGHT | 0 | D24 and D25 settled 18 Oct |
| M2-08 | M2 | Canvas read-only mode and marks | 1 | Opus | `apps/web/src/canvas/*` | IN-FLIGHT | 0 | |
| M2-09 | M2 | Store: schema version 2, suggestion methods, accept transaction, log source | 2 | Opus | `apps/server/src/store/*` | QUEUED | 0 | Needs M2-04, M2-07 |
| M2-10 | M2 | Web data layer for suggestions; history names the source | 2 | Sonnet | `apps/web/src/api/*`, `apps/web/src/state/*`, `apps/web/src/details/helpers.ts`, `HistoryList.tsx` and their tests | QUEUED | 0 | Needs M2-07 |
| M2-11 | M2 | MCP read tools: `list_journeys`, `get_blueprint_context`, `get_element_detail` | 2 | Sonnet | `apps/mcp/src/tools/*` except `lint-blueprint.ts` and the suggestion tools | QUEUED | 0 | Needs M2-05, M2-06 |
| M2-12 | M2 | MCP prompts, the modelling guide, versions, fixtures, snapshot and hash tests | 2 | Sonnet | `apps/mcp/src/prompts/*`, `resources/*`, `content/*`, `apps/mcp/fixtures/*` | QUEUED | 0 | Needs M2-02, M2-06 |
| M2-13 | M2 | Review model and the Suggestions panel | 3 | Sonnet | `apps/web/src/suggestions/*` | QUEUED | 0 | Needs M2-04, M2-08, M2-10 |
| M2-14 | M2 | HTTP suggestion routes, `suggestion` events, the Origin rule, the MCP-rule server tests | 3 | Opus | `apps/server/src/http/*` | QUEUED | 0 | Needs M2-02, M2-03, M2-09 |
| M2-15 | M2 | MCP suggest tools: `suggest_changes`, `list_suggestions`; contract tests with fixtures and stdio | 4 | Opus | `apps/mcp/src/tools/suggest-changes.ts`, `list-suggestions.ts`, `tools/index.ts`, their tests, `apps/mcp/src/contract.test.ts` | QUEUED | 0 | Needs M2-14 |
| M2-16 | M2 | Shell: Suggestions button, review mode, URL | 4 | Opus | `apps/web/src/shell/*`, `apps/web/src/view/url.ts`, `url.test.ts` | QUEUED | 0 | Needs M2-08, M2-10, M2-13 |
| M2-17 | M2 | End-to-end: MCP over stdio, inbox, preview, partial accept, reject, axe, keyboard | 5 | Opus | `apps/web/e2e/*`, `apps/web/package.json`, `pnpm-lock.yaml` | QUEUED | 0 | |
| M2-18 | M2 | Connection steps and the live gate check with Sebastian | 6 | Orch | `README.md` (Connect Claude section) | QUEUED | 0 | |
| M2-19 | M2 | M2 gate run | 6 | Orch | none | QUEUED | 0 | |
