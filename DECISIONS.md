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

17 Oct 2026. M0 seeds the service, the journey with its purpose, stages, lanes, elements, links, outcomes, metrics, evidence and detail, and the child journey for medication reconciliation. The three branches, the proposal, the past decision and the investigation need storage that M3 and M4 build, so they're seeded then. The seed produces exactly three lint warnings, each one a small demo story: one element not verified for 120 days, one decision backed only by an anecdote, and one handoff without a link. Since M7 (23 Oct 2026) the seed also gives seven steps' sources, one stale, so it produces four lint warnings: the fourth is `source-stale` on the discharge policy.

### B16. Test helpers ship as a subpath, for tests only

17 Oct 2026. The model's fast-check arbitraries and fixtures are exported as `@journeymapper/model/testing`, so the server's store tests can generate the same random command sequences as the model's own. They import fast-check, which is a dev dependency, so nothing at runtime may import this subpath.

### B17. The store keeps SQLite's default journal and notices other writers

17 Oct 2026. The spec's backup is "copy the SQLite file", so the store keeps SQLite's default rollback journal: with WAL, recent commits can sit in a separate `-wal` file that a copy would miss. Only the replay property test switches its temporary files to WAL, for speed. The store waits up to 5 seconds for a lock, and reloads its cached state when another connection has committed (for example `pnpm seed` while the server runs), so it never writes from stale state.

## M1 Grid and zoom

The contract for M1 is [docs/APP-CONTRACT.md](docs/APP-CONTRACT.md).

### B18. The web app arrives, and layout lives in the model

17 Oct 2026. M1 adds `apps/web` (React and Vite). Grid geometry, connector routing and hit testing are pure functions in `packages/model/src/layout/`, as the spec's repo layout puts "layout" in the model. They take the snapshot and fixed metrics and return boxes in pixels, so the web app, the export and the tests all use one layout. `packages/exports` still waits for M5.

### B19. Connectors use our own router, not elkjs

17 Oct 2026. The spec names elkjs for orthogonal routing. ELK's layered algorithm can't route edges between nodes whose positions are fixed: it always places the nodes itself. ELK's own answer to that, its libavoid module, is Java-only, ships separately and isn't in elkjs ([ELK blog, Nov 2022](https://eclipse.dev/elk/blog/posts/2022/22-11-17-libavoid.html)). Our positions must come from stage, lane and slot, so ELK would either move the cards or not route at all.

The grid makes routing simple instead: every column and row has a gutter beside it that no card sits in. Connectors leave a card's side, run along the gutters with one track each, and enter the other card's side (contract 4.6). It's a small, deterministic, property-tested function that reruns after every change. Dropping elkjs also removes the only EPL-2.0 dependency the licence decision (D10) would have had to check. If the router ever falls short, a router for fixed nodes is a local swap behind `routeConnectors`.

### B20. The local server is plain `node:http`, locked to loopback

17 Oct 2026. No web framework: eight routes don't need one, and it keeps the dependency list empty. The server binds to `127.0.0.1` only and refuses requests whose `Host` isn't loopback (DNS rebinding) and writes whose `Origin` isn't the app or the Vite dev server (pages on other sites). It sends no CORS headers, needs JSON bodies, and serves the app with a Content Security Policy whose `connect-src 'self'` stops the page from calling out.

### B21. The HTTP API acts as the local user

17 Oct 2026. Requests carry no actor; the server writes every command as `LOCAL_USER` and stamps the time itself. So a command sent from outside (curl, a script) lands on the same undo stack as the user's own edits. In M2 the MCP server writes suggestions through its own endpoints, never through this one, so Claude never edits the draft directly.

### B22. Live updates are a nudge, and the client refetches

17 Oct 2026. Server-sent events carry only the new entry's seq, journey and kind. The web app refetches `/api/state` when it sees a newer seq, coalescing bursts into one extra fetch. The state is small and local, so this is simpler and harder to get wrong than patching. The server tails its own log: it announces new entries right after each write it makes, and every 250 ms it looks for entries another process wrote, such as `pnpm seed` while the app runs.

### B23. Fixed card sizes per zoom level

17 Oct 2026. Every card at a zoom level has the same size, so the layout is a pure function of stage order, lane order and slot, and the DOM can't drift from it. Text that doesn't fit is clipped with an ellipsis. The cells are a CSS grid whose track sizes come from the computed layout, as the spec asks, and the end-to-end tests check the DOM boxes against the layout to the pixel.

### B24. Semantic zoom: one camera per level and an anchor rule

17 Oct 2026. Each level has its own layout and a scale range. Zooming past the top of the range enters the next level for whatever is under the pointer; past the bottom, the level above. It moves one level at a time. The entity under the pointer, or its nearest ancestor that both levels show, keeps the pointer at the same relative place inside it, so what you zoomed into stays under the cursor (contract 7.3). Keyboard zooms keep the entity's centre still. The breadcrumb and links fit the level to the window instead. The URL holds the level and the focus as a query string.

18 Oct 2026: keyboard zooms now land at the new level's fitted scale (the breadcrumb's), not at the scale that keeps the entity's width. Keeping the width made Enter on a card in the fitted overview open level 3 at its smallest scale, with text about 7 px high, and Enter then Esc twice left level 1 zoomed in at 1.74 instead of back at the overview. The centre still stays put; pointer zooms are unchanged.

### B25. Enter zooms, then edits

17 Oct 2026. The spec gives Enter two jobs: "Enter edits" in the working grid and "Enter zooms into the selection" in zoom. Enter zooms in, straight to level 3 for a card; at level 3, where the card is open, Enter edits. Esc zooms out. Alt + arrows move the selected element one slot or cell, which is the keyboard alternative to dragging that WCAG 2.2 asks for. N adds, Delete asks first, Ctrl + Z and Ctrl + Shift + Z undo and redo.

### B26. A metric's threshold is its target

17 Oct 2026. `{ op: '<', value: 3 }` means "below 3 is on target", which is how the seed's metrics read. A metric is on target, off target, or unknown (no threshold or no data), judged by its latest point. A stage takes the worst of its outcomes' metrics, and a journey the worst of its stages. Level 0 shows it now; the board page's traffic lights in M4 will use the same rule.

### B27. Export happens in the browser

17 Oct 2026. The SVG is built from the computed layout at level 1, as a self-contained file with the fonts inline. The PNG draws that SVG onto a canvas at twice the size. Nothing needs a server-side rasteriser, and the fonts come from the app's own files, so export makes no outbound call.

### B28. Fonts are bundled

17 Oct 2026. IBM Plex Sans and Mono come from `@fontsource` packages and are served with the app, never from a font CDN. The font files are under the SIL Open Font License 1.1, which is weak copyleft for the fonts themselves and lets them ship with any software. M8 changed the fonts to Libre Franklin, Lora and Geist Mono (B91); the rule stands.

### B29. End-to-end tests run on the installed Edge

17 Oct 2026. Playwright drives the Microsoft Edge that Windows already has (`channel: 'msedge'`), so no browser is downloaded and `playwright install` is never run. Each test starts its own server on a free port with an in-memory store and the seed, so tests never share state. They fail on a console error, a CSP violation or a request to any other host. `pnpm check` stays fast and browser-free; `pnpm test:e2e` builds and runs the browser tests, and every milestone gate runs both.

### B30. Store errors say which command failed

17 Oct 2026. Carried from M0. A failed write's result now has an optional `index`, the 0-based position of the command that failed, from validation or from `applyToWorkspace`. The HTTP API passes it on, so a client sending several commands knows which one to fix.

### B31. Licences we accept without asking

17 Oct 2026. Permissive: MIT, MIT-0, ISC, BSD-2-Clause, BSD-3-Clause, Apache-2.0, 0BSD, Zlib, Unlicense, CC0-1.0, CC-BY-4.0, BlueOak-1.0.0. Weak copyleft: MPL-2.0, EPL-2.0, LGPL-2.1, LGPL-3.0, OFL-1.1. Anything else goes to Sebastian first, as the spec says. Each task that installs packages lists the licences `pnpm licenses list` reports.

17 Oct 2026: added MIT-0, which is MIT without the attribution clause, so more permissive than MIT. Every current jsdom release needs two `@csstools` packages under it, used only in tests.

### B32. What the M1 grid leaves for later

17 Oct 2026. The official line needs released versions (M4). The overlay toggles (branch overlay, evidence strength, freshness, investigations, agent authority) arrive with the branch overlay in M3, with investigations added in M4. M1 cards already show freshness at every level and agent authority at level 2. Level 0 shows gaps and decisions waiting as "none yet" until M3 and M4 bring them.

### B33. Ports and the dev command

17 Oct 2026. The server listens on `127.0.0.1:4280` (4317 would clash with OpenTelemetry) and Vite's dev server on `127.0.0.1:5173`, proxying `/api`. `pnpm dev` builds the model, seed and server, then runs the server and Vite together. `pnpm start` builds everything and runs the server alone, serving the built app. Both start Node with `--disable-warning=ExperimentalWarning`, which hides the `node:sqlite` warning carried from M0.

### B34. Zod parses without compiled parsers in the browser

18 Oct 2026. Zod 4 calls `Function('')` the first time it parses an object, to see whether it may compile faster parsers. The app's Content Security Policy has no `'unsafe-eval'` (B20), so the browser reported a violation on every page load; the end-to-end guards caught it. The web app's entry imports `@journeymapper/model/csp` before anything else, which sets Zod's `jitless` flag before the model builds its schemas (Zod probes while it builds each object schema, so calling it later is too late). The server and the tests keep the compiled parsers. The CSP stays as strict as it was.

## M2 MCP and suggestions

The contract for M2 is [docs/MCP-CONTRACT.md](docs/MCP-CONTRACT.md). D24 (a suggestion can propose a new journey) and D25 (accepted lines record their suggestion) are in [docs/PLANNING.md](docs/PLANNING.md#decisions).

### B35. Suggestions live in their own table, outside the command log

18 Oct 2026. A suggestion is something Claude asked for, not a change, so it isn't a log entry. The store keeps them in a `suggestions` table (schema version 2) with a rev that bumps on every write, and live updates announce them as `suggestion` events. Only accepting writes the log: one `do` entry from the person, so the log stays the history of what changed and replaying it still rebuilds the state.

### B36. Claude writes draft commands, and the server resolves them

18 Oct 2026. Commands carry ids and timestamps, and the commands in one suggestion refer to each other. Claude shouldn't invent ULIDs or clocks, so `suggest_changes` takes draft commands: the model's own commands, except that any id may be a placeholder such as `"$assess"`, a created entity's id may be left out, positions may be left out (the end of the list or cell), freshness may be left out (Claude, now), and four fields have defaults. The server turns them into real commands with fresh ids and returns the placeholder map. No stored type changes: a stored suggestion holds ordinary commands.

Problems come back in four passes (the list, each command's shape, placeholders, applying in order), each pass reporting everything it finds, with placeholders named as Claude wrote them and a note when a command failed only because an earlier one did. So one answer is enough to fix everything of one kind.

19 Oct 2026: `suggest_changes` shows Claude the full draft-command schema, so it writes the right shape, but checks only the envelope itself (the target, the list's length, the source text) and leaves the commands to the server. A first version checked them in the MCP process too, so Claude got Zod's wording instead of the `Command N (type "label")` lines the modelling guide teaches.

### B37. The server writes the summary lines

18 Oct 2026. The spec gives every command "one readable line". If Claude wrote them, a line could say something the command doesn't do, and the person accepts what the line says. So the model's `describeCommands` writes each line from the command itself, naming things as they are at that point.

### B38. Accepting some lines

18 Oct 2026. Lines are applied in order on the current draft, through one preview function that the panel and the server share, so what the person sees is what they get. Positions clamp to the end when earlier lines are left out or the draft has moved on. Unticking a line unticks the lines that need what it creates; ticking one ticks what it needs. A ticked line that can't apply blocks the accept with its reason, rather than being dropped silently.

### B39. Only the app accepts

18 Oct 2026. Accepting and rejecting a suggestion need an `Origin` header from the app's own origins. A browser always sends one; the MCP server's client never does. It doesn't stop a determined local program, which could send any header, but it makes "a person accepts it in the app" a rule the server checks rather than a habit. Every other write keeps the M1 rules (B20, B21).

### B40. The MCP server: SDK v2, stdio, loopback only

18 Oct 2026. The spec says to port UXMap's MCP code if it works; Sebastian chose to build from scratch on the official SDK instead. `apps/mcp` uses the official TypeScript SDK's v2 packages: `@modelcontextprotocol/server` at runtime, `@modelcontextprotocol/client` in tests, both Apache-2.0, with `@modelcontextprotocol/core` and Zod underneath. The v1 package is MIT but pulls in Express, Hono and a JSON schema validator that a stdio server never uses. The process is thin: it holds no state, never opens the SQLite file, and asks the local server for everything through one API client that knows four requests. It talks only to a loopback address and refuses any other at start. It reads which app is talking from MCP's `clientInfo`: `claude-code`, or `claude-ai`, recorded as `claude-desktop`.

### B41. The tools in M2

18 Oct 2026. The milestone is "read and suggest tools", so M2 builds `list_journeys`, `get_blueprint_context`, `get_element_detail`, `lint_blueprint` and `suggest_changes`, plus one the spec doesn't list: `list_suggestions`, so Claude can see whether what it suggested was accepted before it suggests again. `get_blueprint_context` reads the draft at depths 0 to 4; the stage brief comes with M5 and released versions with M4. `add_evidence` writes records rather than suggesting, so it waits for M3 with the other tools that need branches, gaps, proposals and the board.

### B42. `structure_account` files a suggestion until branches exist

18 Oct 2026. The spec puts both prompts in M2, but accounts become draft branches, which arrive in M3. Version 1 of `structure_account` turns an account into a suggestion on the draft, with the account as its source text, which a person still reviews line by line. M3 moves it to `record_branch` and bumps its version.

### B43. Prompts and the guide are versioned and hashed

18 Oct 2026. The spec asks for the modelling rules to be versioned with fixtures and snapshot tests. Each prompt and the modelling guide has a version number, and a fixture records the hash of its text. A test fails when the text changes without a new version, so Claude Code and Claude Desktop always get rules that someone meant to change. Snapshot tests keep the rendered text, and sample documents with their draft commands are filed through `suggest_changes` in the contract tests, which also proves the guide's worked example is valid.

### B44. The grid previews a suggestion, read only, with marks

18 Oct 2026. Reviewing a suggestion draws the journey as it would be with the ticked lines, using the normal renderers, with added items outlined, changed ones marked and the hovered line's items ringed. The canvas is read only while it does. Removed items don't appear in the preview; their lines say what goes. The full diff overlay, with ghosts for removed and moved items and side by side, is M3's.

### B45. Context for Claude is a projection in the model

18 Oct 2026. `get_blueprint_context`, `get_element_detail` and `list_journeys` return projections of the workspace that live in `packages/model/src/context/`, next to lint and health, so they're pure and tested once. The MCP server only fetches the state and calls them. M5's stage brief builds on the same projection.

## M3 Branches

The contract is [docs/BRANCH-CONTRACT.md](docs/BRANCH-CONTRACT.md). Product decisions D27 to D29 are in PLANNING.

### B46. M3 runs in the orchestrator session

20 Oct 2026. The app refused to start a separate M3 session while Sebastian worked over Remote Control, so the orchestrator session that built M0 runs M3 on the branch `claude/m3-branches`. Nothing else changes: the same skill, ledger, contract and review gates.

### B47. The official version is derived, and releasing is a logged workspace command

20 Oct 2026. `releaseVersion` is a workspace command, logged and replayed, so versions are part of the state and replay rebuilds them. The official version is the journey's highest-numbered version, worked out when needed. `Journey.officialVersionId` stays absent, so releasing never changes the draft and version compare shows no noise from it. Versions are insert-only.

### B48. Branches live in their own table, outside the log

20 Oct 2026. Like suggestions (B35), a branch is a row that changes as its author works on it: commands are appended, the last one can be undone, and the status moves on. None of that touches the draft, so none of it belongs in the command log. There is no redo inside a branch in M3.

### B49. Claude records branches with draft commands, against the official version

20 Oct 2026. `record_branch` takes the same draft commands as `suggest_changes` (B36) and the server resolves them against the branch's base version, not the draft. Claude can record a branch but never save, share or discard one: those routes need the app's Origin, as accepting a suggestion does (B39). `get_blueprint_context` gains `version: 'official'` so Claude reads what it writes against.

### B50. Gaps are computed, not stored

20 Oct 2026. Gaps come from the shared branches and the official version each time, by a pure function, so they can't drift from the branches behind them. Their ids are derived from their key, so they stay stable. In M3 only elements and links make gaps; stages, outcomes and purpose wait. `label_gaps` waits for M4, where gaps feed proposals and a label field can be decided with them.

### B51. The overlay draws ghosts as ordinary elements

20 Oct 2026. Removed items keep their own ids and go back into the display at their base position; a moved element's ghost gets an id derived from the element's, so the canvas draws the overlay with its usual renderers and layout, and marks say what each item is.

### B52. My step is its own route

20 Oct 2026. `/my-step` is a separate, mobile-first page rather than a mode of the grid, because frontline staff meet it on a phone and need none of the grid's tools. The grid and My step link to each other.

### B53. The derived-id hash

20 Oct 2026. `derivedId` uses a pure 128-bit FNV-1a hash rather than SHA-256, because the model runs in the browser without Node's crypto and only needs stable, well-spread ids, not secrecy.

### B54. A prompt's hash covers its own text, not the guide inside it

20 Oct 2026. Each MCP prompt embeds the modelling guide, so hashing the whole rendering made every guide change look like a prompt change. A prompt's recorded hash now covers its own rules and material, rendered for every combination of arguments that changes its wording; the guide keeps its own version and hash. `map_document` stays at version 1 because its own text is byte-identical.


## M4 Decisions

The contract is [docs/DECISION-CONTRACT.md](docs/DECISION-CONTRACT.md). Product decisions D31 to D34 are in PLANNING.

### B55. M4 runs in a cloud session, and the browser tests can use Chromium

20 Oct 2026. M4 is built in a Claude Code cloud session on the branch `claude/m3-code-review-vt0gkx`, which is pushed after each reviewed wave because the container is deleted when it idles (D31). The container has no Microsoft Edge, only the Chromium that Playwright ships, already installed. `playwright.config.ts` keeps Edge as its default (B29) and reads one environment variable, `JOURNEYMAPPER_E2E_CHROMIUM`: when it names a Chromium executable, the tests run on that instead. Nothing is downloaded either way. Gate runs say which browser they used.

### B56. The decision flow lives in its own tables, with one rev and one live event

20 Oct 2026. Proposals, decisions, investigations, board summaries and gap labels are rows outside the command log, like suggestions (B35) and branches (B48). Only a merge writes the log. The five tables share one rev counter, kept in `meta`, so a removal also moves it forward, and live updates send one `flow` event when it moves. The app then refetches the whole flow, which is small and local (B22).

### B57. Proposals are written against the official version and replayed on the draft

20 Oct 2026. Claude writes a proposal's commands against the official version, as it does a branch's (B49), so they can be checked against what the branches were based on. At merge they're replayed on the current draft, and `computeImpact` with the base flags what no longer fits as conflicts (B12). In the app, a person edits a proposal by changing its title and rationale and removing lines, with the lines that need them. A conflict is resolved by removing its line and, where the change is still wanted, making it on the draft directly: the draft's unreleased changes are released with the proposal anyway. The panel and the server use one review function, so what the person sees is what merging does.

### B58. A merge is two log entries, the version and the decision, in one transaction

20 Oct 2026. Merging appends a `do` entry with the proposal's commands and a workspace entry that releases the next version with the decision's id, both tagged with the decision (D32), inserts the decision, closes the proposal and marks its branches merged, all in one SQLite transaction. `releaseVersion` now takes the journey's next number: version 1 never has a decision (D27), and every later one must. Replaying the log rebuilds every version with its decision's id.

### B59. A person's proposal releases the draft

20 Oct 2026. The spec's third proposal source is "coordinators releasing their own draft changes". Such a proposal carries no commands: what it releases is whatever the draft holds that the official version doesn't. Every proposal's review shows the next version against the official one, and lists the draft's unreleased changes as the lines that go out with it.

### B60. The suggested loop

20 Oct 2026. From the spec: triple when the purpose or a hard limit changes, double when any element changes (an agent binding is part of an element), single otherwise. The change compared is the official version against the next version, so it includes unreleased draft changes.

### B61. Gaps count proposed branches and stay on the official version

20 Oct 2026. A gap stays while its branches are in a proposal, and shows which proposal; it goes when they're merged or declined. Gaps still compare only branches on the official version (B50), so once a new version is released, branches on the old one stop counting until their authors branch again. Rebasing branches onto a new version is left for later.

### B62. The board is one projection, in the model

20 Oct 2026. `boardData` builds everything the board page shows, and `get_board_data` returns the same thing, so the page and Claude never disagree. Metrics come from the official version's outcomes: the first three person and the first three business metrics in stage order. Traffic lights use the health rule (B26).

### B63. What Claude may write directly

20 Oct 2026. Claude writes three things without a person accepting them first, each marked as Claude's: evidence (D22, at most `quantitative`, as the spec says), gap labels and the board summary (D33). Everything else it writes is a suggestion, a branch or a proposal. Editing and deciding proposals, opening and moving investigations, and removing the board summary need the app's `Origin`, like accepting a suggestion (B39).

### B64. The seed's past decision is on the medicines journey

20 Oct 2026. The spec's seed history needs one past decision with its version. Putting it on the frailty journey would make version 2 official there, and the three shared branches of M3, on version 1, would stop counting as gaps (B61). So the past decision releases version 2 of the medicines reconciliation journey, from a coordinator's draft changes (B59). The open proposal and the open investigation are on the frailty journey.

### B65. The board is its own page and prints on A4

20 Oct 2026. `/board` is a page of its own, like My step (B52), because leaders meet it on its own and print it. Its print styles fit one A4 page, and the end-to-end tests count the pages of Chromium's PDF. The page fits one A4 page with five of everything and a summary of the 150 words the prompt asks for (checked in Chromium). Two cases beyond that can spill onto a second page: a summary near its 4,000-character limit, and every top gap both labelled and in a proposal. Neither is clamped, because a printed board shouldn't silently drop text.

### B66. Decisions, versions and investigations share one panel

20 Oct 2026. The top bar already holds Suggestions and Branches, so the Decisions panel has four tabs: waiting proposals, decided ones, versions and investigations. A proposal, a decision and a version compare are modes of the grid, like a branch's overlay, and reuse its overlay and side by side. The official line is a strip above the grid that says which version is official and what the draft holds that isn't released yet.

### B67. How the decision modes behave in the shell

21 Oct 2026. Readings made while wiring M4 into the app (M4-17). The URL's mode keys come after the level keys in the order suggestion, branch, proposal, decision, then `from` and `to`, and `compare=side` works in every mode that draws an overlay; parsing takes the first mode in that order. Proposal mode exists only for open proposals; a decision to decline or investigate draws nothing on the grid. A merge closes the panel and moves focus to the Decisions button, as accepting a suggestion does; a decline goes back to Waiting. Every compare opens the Versions tab beside the grid, so no editable form sits beside a read-only canvas. The official line counts the draft's unreleased changes as the proposal review does, one per command `diffToCommands` would write. While a decision is in flight the proposal and the workspace are held still, so the grid doesn't redraw under the person and their own decision isn't reported as made elsewhere.

### B68. Links open their mode in a layout effect, never while rendering

21 Oct 2026. Found by M4-18 and fixed in M4-21. A bare link such as `/?proposal=<id>`, the link Claude gives after `propose_change`, sometimes opened its mode with the grid left at level 0, and M2's `/?suggestion=` and M3's `/?branch=` links had the same flaw (21 of 160 runs failed before the fix). The canvas's first resize sends a view update that changes nothing; React holds it back without rendering, and when the data then arrives through the store, React later rebuilds the view from its state before that held-back update, dropping any change made while rendering. So the shell's "the data is here, open the link" and "this can't be shown any more" steps now run in a layout effect, once, before paint: updates made there are queued like any other and survive the rebase. The bare-link end-to-end spec opens each kind 40 times over four workers without a failure.

## M5 Depth and agent context

The contract is [docs/DEPTH-CONTRACT.md](docs/DEPTH-CONTRACT.md). Product decision D36 is in PLANNING.

### B69. M5 changes no stored type, and the exports package arrives

21 Oct 2026. Level 4, the stage brief and the exports are all projections of what is already stored: detail pages and child journeys (D21), purpose and hard limits, released versions. `packages/exports` arrives now, as B4 planned, as a pure package beside the model: the server writes its files, and Claude and the app read the same output.

### B70. Each version's exports are written once, beside the database

21 Oct 2026. A released version never changes (B47), so its exports never need rewriting: the server writes `data/exports/<journey>/version-<n>/` once, through a temporary folder renamed into place, at start and in every live-updates sync. That covers versions released by another process, such as `pnpm seed`, without a hook in the store. The app and tests read the same files through `GET /api/versions/:id/exports`, computed on demand, so an in-memory server needs no folder.

### B71. Our own Markdown renderer

21 Oct 2026. Detail pages are Markdown. A small renderer of a safe subset (headings, paragraphs, lists, bold, italic, code, http links) builds React elements directly, never an HTML string, so nothing in a page can run or style the app and no dependency is needed. Anything outside the subset shows as the text it is.

### B72. Level 4 is read-only, and anchored by its frame

21 Oct 2026. Level 4 shows a step's detail pages and its child journey; nothing there edits, since detail changes through commands (suggestions from Claude) and the child journey has its own levels 1 to 3, one button away. Its layout uses fixed page boxes whose bodies scroll, as level 3's expanded card does (B23), so the layout stays a pure function and the anchor rule holds from 3 to 4 with the whole frame standing for the step, as the grid stands for a journey row from 0 to 1.

### B73. The brief test compares a plain prompt with the brief

21 Oct 2026. The spec's "with and without the brief" is read as phase 3's question in small: does a stage's compiled brief make Claude act better than the same question with nothing from journeymapper? So condition A is the scenario alone and B is the scenario after the stage's SKILL.md, each in a fresh conversation, scored against points written down beforehand from the blueprint.

### B74. The brief test's result

Waiting for Sebastian's run when the MVP is done (D35, D36), following `docs/BRIEF-TEST.md`. The scores, what the brief changed and the verdict go here.


### B75. Keyboard moves between levels 3 and 4 fit

21 Oct 2026. Opening a step's detail with the keyboard or the Open detail button (`zoomInto` from 3 to 4) fits level 4 as `goTo` does, and leaving it with Esc (`zoomOut` from 4 to 3) fits level 3 as `goTo` does. A frame with two pages is 1,248 px tall, so keeping its centre where the card's centre was would put the header off screen, and after panning down to the child journey, keeping the frame's centre would put the card off screen on the way back. This is the journey row's exception (APP-CONTRACT 7.4) applied both ways. Pointer zooms keep the anchor rule (B72).

### B76. SKILL.md files load in a strict skill loader

21 Oct 2026. The contract's description sentence holds `): `, which a strict YAML parser reads as a mapping, and a stage or journey name could hold `: ` or ` #` too. So `description` is written as a single-quoted YAML scalar with every `'` doubled, which any name survives. The Agent Skills format also wants a skill's `name` to match its folder, so each file is `skills/<name>/SKILL.md` (`<journey slug>-<stage slug>`), not `skills/<stage slug>/SKILL.md`, and names are made unique within an export. A folder can then be copied as it is into a skills directory, and skills from two journeys never collide there.

### B77. Export folders follow the database and keep their journey

21 Oct 2026. Export folders are named by journey slug and version number, and a folder that exists is never written again (B70). Two things could then leave the wrong files in place. If two journeys share a slug and the one with the lower id releases first after the other, a rule by journey id alone would hand it the other's folder; so folders go to journeys in the order of their first release under that slug, then by id, and a newcomer always gets the next free suffix. And `pnpm seed --reset` makes a new database whose version 1 would find the old database's folder; so the reset deletes the exports folder beside the database too.

### B78. The backup is every row, restored only into a new file

21 Oct 2026. The JSON backup (D37) holds every row of every table, with JSON columns parsed so a person can read it, rather than a tidier view of the state: only the rows themselves restore to the same database, flow revs and discarded branches included. A restore builds the database beside its target, checks that replaying its log gives the state it holds, and only then renames it into place; it never overwrites a database, and it clears the exports folder beside the target, which belongs to whatever database was there before (as B77 does for `seed --reset`). A backup from an older schema restores and migrates, as opening an older file does.

### B79. The Mermaid diagram draws the grid as nested groups

21 Oct 2026. Mermaid has no grid, so each stage is a group with its lanes as groups inside it, in order, and each element's shape says its type. Link kinds keep their meaning in words on the arrow. Labels escape Mermaid's own characters as numeric codes, and no model id appears, so the file reads the same in any Mermaid renderer and says nothing an export elsewhere doesn't.

### B80. The network check watches every Node process from inside

21 Oct 2026. A packet capture needs administrator rights and a quiet machine, so the automated check loads a small hook into each of journeymapper's Node processes (the server, the MCP server, the restore command) that logs every connection, UDP send and DNS lookup they try, and blocks anything not on this computer. The browser's side is the end-to-end guards, which already fail any request off the app's own origin. The README still says how to watch connections with Windows' own tools. The hook can't see worker threads (Node doesn't preload into them), native addons or non-Node child processes; journeymapper's own code uses none of them, which is why the operating system's tools remain the last word.

### B81. `pnpm start` seeds only an empty database

21 Oct 2026. On a fresh clone `pnpm start` loads the demo journey so there is something to see (D37); on any database that holds a service it changes nothing and says nothing about seeding, so starting never touches your data.

### B82. The exports share one Export menu

21 Oct 2026. With Mermaid and the backup beside SVG and PNG, four export buttons pushed the top bar past a 1280 px window, cutting off the Board link (and three items at 1024 px). So they sit behind one `Export` button that opens a small panel, a disclosure with plain buttons rather than an ARIA menu, which keeps keyboard use simple and screen readers predictable.

### B83. Clearing exports removes only what journeymapper wrote

21 Oct 2026. `pnpm restore --db <path>` cleared the `exports` folder beside any database it was given, so a database in Documents would have taken an unrelated `Documents/exports` folder with it. Restore and `seed --reset` now remove only what the writer makes there: inside the exports folder, each journey folder's `version-<n>` and `version-<n>.partial-<pid>` folders, then any folder left empty. Any other file or folder stays, and so does the exports folder if anything is left in it. From outside, a folder holding a `version-1` folder looks like a journey's, so an unrelated `exports/photos/version-1/` would still go; that is the one case it can't tell apart.

### B84. The ideas from Uno Blueprint are built as M7, a milestone after the MVP

23 Oct 2026. D38's four ideas touch the model, the MCP server, the app and the packaging, so they run as one more gated milestone with its own contract ([CONTEXT-CONTRACT.md](docs/CONTEXT-CONTRACT.md)), after M6 and before Sebastian's end-of-MVP sitting, which then covers them too. Sources live on the step as an ordered list with their own freshness, like hard limits on the purpose, so older snapshots stay valid and undo restores them with their step. The audit ranks lint's warnings rather than adding a second checker, so the app, Claude and `lint_blueprint` never disagree about what is wrong.

### B85. One bundled server file serves both installs

23 Oct 2026. A Claude Code plugin installed from GitHub is copied without anything outside its folder, and a Claude Desktop extension must carry its own dependencies, so both use one file: the MCP server bundled with everything it needs, which `pnpm build` writes into the plugin folder. The plugin is installed from the local clone, which Claude Code loads in place, so it never needs the bundle committed; the Desktop extension is a plain zip of that file and its manifest, written with Node's own `zlib`, and checked with the official `mcpb validate`. The manual config routes stay as the fallback.

### B86. A change to sources alone suggests a single loop

23 Oct 2026. Like a renewed freshness, a step's sources only say where it is written down, not how it works, so a proposal that changes nothing but sources suggests a `single` loop; any other change to the step still suggests `double` (B60).

### B87. Lint runs with a 4 GB heap

23 Oct 2026. Type-aware linting loads every package's TypeScript program at once, and with M7's model tests the whole-repo `pnpm lint` passed Node's default heap here (about 2 GB) and stopped. The script now starts ESLint with `--max-old-space-size=4096`, through `node` itself so it works the same on Windows.

### B88. Claude adds sources; a person marks them checked

23 Oct 2026. Claude can add, change and remove a step's sources through suggestions, branches and proposals, and a source it adds is checked now, by Claude, as a step it verifies is. But marking an existing source as checked needs a time and a checker given in full, and Claude has no reliable clock, so the guide tells it to ask the person instead; in the app it is one click. The audit tool lists findings with the target's name, and with no `journeyId` it audits the only journey, or asks which one.

### B89. The Audit panel sits beside the other panels and leads to the fix

23 Oct 2026. `Audit` sits after `Decisions` at every level, as Decisions does, with a badge counting only the first two tiers, so it signals what is urgent rather than everything. It audits the focus journey, or the selected one at level 0, against the real draft even during a preview, and opening it closes any other panel and its mode, as Decisions does. Choosing a step or stage keeps the panel open and moves the grid there; choosing a hard limit goes to the journey panel's Purpose section. The journey panel reaches the opener through a React context, the first in the app, because the side panel between them is a plain pass-through.

### B90. Pictures live in the database, drawings are a cache

25 Oct 2026. D39 said an image "stored locally beside the database". It is stored inside it instead, in a `pictures` table keyed by the SHA-256 of its bytes, so the JSON backup carries images and a restore brings them back without a folder to keep in step. Drawings of scene recipes go in a `renders` table keyed by a hash of everything that changes the drawing; they are derived, so the backup leaves them out and a restore starts with none. Images are never deleted in M8, because older versions may show them (VISUAL-CONTRACT 4).

### B91. Libre Franklin stands in for Tablet Gothic

25 Oct 2026. The design system sets Tablet Gothic for headings and the interface, Lora for prose and Geist Mono for code. Tablet Gothic is commercial and licensed for Sebastian's portfolio, not for journeymapper (D46), so Libre Franklin (SIL OFL), which the approved mock-ups used, stands in for it. All three come from `@fontsource` and are served with the app (B28); exports embed them. IBM Plex goes.

### B92. Touchpoints belong to a journey for now

25 Oct 2026. Uno Blueprint keeps one touchpoint registry for a whole installation. In M8 a journey's snapshot holds its own registry, so touchpoints version, branch and merge with the journey like everything else. A registry shared across journeys, and lived journeys (M9) placing the same touchpoints, need a service-level home and are M9's question.

### B93. The kit owns the recipe vocabulary

25 Oct 2026. The model checks a recipe's shape, its size and that the people it names are in the cast; `packages/scenes` checks the vocabulary (settings, props, poses) and draws. The kit can then grow without a model change, the MCP server refuses an undrawable recipe before it reaches a person, and the app shows a recipe the kit can't draw as `Can't draw this scene` instead of failing.

### B94. Lanes are not coloured

25 Oct 2026. D39 coloured lanes by kind. Round 4 of the mock-up, which Sebastian approved ("Much better"), took the tints out: the design system allows one accent per composition, and the pictures now carry the colour. Lanes are told apart by name, kind and the lines between them. A small colour marker per lane was offered as an option and isn't built.

### B95. A feeling may sit on any step

25 Oct 2026. The model accepts a feeling on any step rather than refusing one outside a person lane, which would have made moving a step fail for a reason far from the move. The app shows the feeling row and the Feeling section for person lanes only, which is what D41 asks for; staff feelings can come later without a model change.

### B96. The seed ships its drawings

25 Oct 2026. Drawing a scene takes seconds in software rendering, so the demo and the end-to-end tests would wait for eleven drawings on first open. The seed carries them as files, keyed like any drawing, loads them into the cache, and a test fails when the kit's version moves on without them being drawn again (`pnpm seed:renders`).

### B97. The design system's grey and red, darkened to pass on the canvas

25 Oct 2026. The design system's muted text (`#737373`) and destructive red (`#DC2626`) are built for white. On journeymapper's `#F5F5F5` canvas they fall just short of WCAG AA for text (4.35:1 and 4.43:1), and the grid puts a lot of both there. They become `#6B6B6B` (4.89:1) and `#C81E1E` (5.26:1), close enough to read as the same colours. Form fields get a `#8F8F8F` border so their boundary meets 3:1; the `#E5E5E5` hairline stays on cards and panels, whose content identifies them. Raised by the builder of M8-14.

### B98. Status and touchpoints make a branch differ; pictures and feelings don't

25 Oct 2026. A staff account that says a step is retired in practice, or runs through a different channel, describes the service differently from its design, so a change to a step's `status` or `touchpointIds` in a branch counts towards a `differs` gap. A picture is illustration, and a feeling belongs to the people the service is for, whose lived journeys are M9's, so neither makes a gap; nor does `plannedFor`. The branch overlay also brings back a removed touchpoint or cast member when a step that comes back names it, marked as removed (BRANCH-CONTRACT 2.5).

### B99. Most of M8's fields suggest a single loop

25 Oct 2026. As with sources (B86), a change that only touches a step's picture, feeling, planned date or touchpoints, or the touchpoint registry or the cast, documents the service rather than changing how it works, so the decision flow suggests a single loop. A change to a step's status changes what is in use and suggests a double loop. Mixed with other changes, the existing rules decide.

### B100. Status and touchpoints get their own sections in the brief

25 Oct 2026. VISUAL-CONTRACT 2.5 first put a step's status and touchpoints as suffixes on its line, but the stage brief has no line per step: `## Who does what` joins a role's steps with commas, so a touchpoint list and a step list would run together. Raised by the builder of M8-24. Instead the brief gains three sections after `## Sources`, each one line per step: `## Status`, `## Touchpoints` (names joined with `; `, since a name may hold a comma) and `## Feelings`. No existing line changes, and an agent finds each kind of fact under its own heading.

### B101. M8's sizes live in the level metrics

25 Oct 2026. The thumbnail's size and the heights of the feeling and touchpoint rows join `GridMetrics`, set per level in `LEVEL_METRICS` (level 1: 32, 56 and 32 px; levels 2 and 3: 48, 96 and 44 px), so the layout and the app's CSS keep one source for every size, as `metrics.ts` promises. The picture frame's height stays derived from the column width (VISUAL-CONTRACT 5.2). Proposed by the builder of M8-11, instead of guessing the level from a card's height.

### B102. A drawing not made yet is `204`, not `404`

25 Oct 2026. Every scene's first showing asks `GET /api/renders/:key` for a drawing that doesn't exist yet, which is the normal path, not a fault. Answered with `404`, the browser logs each one as a console error, which a person reading the console takes for a bug and which the end-to-end console guard counts as a failure. Raised by the builder of M8-21. Instead, a well-formed key with no drawing answers `204 No Content` with `Cache-Control: no-store`, and the app reads it as "none yet". A key that isn't 64 lowercase hex characters still answers `404 NOT_FOUND`, and the app treats that as a failure, since its keys are always well formed. A missing image under `/api/pictures/:id` stays `404`: an image is never expected to be absent. The end-to-end guard stays strict.

### B103. How the phone reads the blueprint

25 Oct 2026. VISUAL-CONTRACT 7 left some of the phone view open. The builder of M8-30 settled these, and they're kept:

- A step's sheet is level 3 of that step. The URL keeps it, so a reload reopens the sheet, a wider window shows the card expanded, and Back closes it.
- At level 0 the phone lists the service's journeys to choose from. At level 1 it shows the selection's stage, else the first. Only choosing a tab moves the stage focus, which is level 2 in the URL.
- The breadcrumb stops at the journey, since the stage is the chosen tab and the step is its sheet.
- The phone shows every step and ignores the grid's status filter, since it has no control to change it.
- Person cards also show a status and findings when they have them, as the grid does. A lane reads `Kind · Name`, the mock-up's order, with the kind left out when it repeats the name (as on the grid).
- A sheet takes focus to its heading when it opens, because the button that opened it closed with the menu. Closing a step's sheet returns focus to its card.
- The switch asks `(min-width: 768px)`, and the phone is the answer no. A browser without `matchMedia` gets the grid.
- The frame keeps the drawing's 12:7 shape rather than the mock-up's shorter crop, so nothing in the scene is cut.

### B104. Tests that add M8 content start from a bare seed

25 Oct 2026. Since M8-23 the demo carries a cast, pictures, feelings, statuses, eight touchpoints and a planned step. Fifteen web test files written in waves 2 and 3 add M8 content of their own to the seed, so they now clash with it (two touchpoints with one name), or assume a person step without a feeling. Raised by the builder of M8-23. Instead of rewriting their fixtures, those tests start from `bareSeedWorkspace()` in `apps/web/src/test/seed-state.ts`. It is the seed with M8's content taken out through the model's own commands, so it can't drift from the seed's structure. Anything about the demo as shipped (counts, the audit, the board, exports, MCP answers) still tests the real seed.

### B105. The kit's browser test runs on demand and at each gate

25 Oct 2026. M8-12b made the kit draw the same pixels for the same input whatever was drawn before: its geometry cache now starts empty for every scene, as its materials did. The proof is a Chromium test that draws pairs of the demo's scenes on one canvas in both orders, and it takes 5 to 8 minutes in software WebGL. Run in every `pnpm check`, it would make the check unusable. So it runs only with `JOURNEYMAPPER_BROWSER_TESTS=1`, through `pnpm test:browser`, and each milestone's gate run includes it. In every check, Node tests guard the same property: each pair is built in both orders from fresh module instances and compared vertex by vertex, with the material order. Both kinds of leak (geometry or materials kept across scenes) fail them. The browser test has a tsconfig of its own, so Node's types never reach the browser-only render code.

### B106. The kit gains a baby, a cot and night light

27 Oct 2026. The LinkedIn demo's example is a parent calling the night helpline about a feverish baby, and the kit could draw neither a baby nor a room at night. The kit owns its vocabulary (B93), so it grows there. It gains a swaddled `baby` that a person can hold in one arm, against the chest, leaving the other hand free for a phone; a `cot` that can stand in a room with a baby asleep in it; and a `night` light: dark, with the room lit by its lamps. The additions are additive: every recipe that drew before draws exactly the same pixels. Whether `KIT_VERSION` moves to 1.3.0 is decided by what the version means in the kit (it's part of every render key): if it moves, the seed's drawings are redrawn under their new keys, byte for byte the same.

Built by LI-01. **The version stays 1.2.0:** it marks a change in how things are drawn, so an old drawing is never mistaken for a new one, and nothing that drew before draws differently (the seed's 11 and the 34 reference drawings are byte-identical; M8-12 set the same precedent). **The cot brings its own surface,** `cot.top`, so the baby stays one prop whether held, on a bed or in a cot. **At night people get a lift:** a soft light from the camera's side that only people, the baby and speech bubbles receive, so a face keeps at least 90% of its daytime contrast for the lightest and the darkest skin in the kit. The room stays dark. A Chromium check in `pnpm test:browser` holds it there. A time never gives night: night is asked for with `light: 'night'`, so old recipes with a late `time` still draw evening.

### B107. The feeling curve uses its whole height

27 Oct 2026. Sebastian, on the LinkedIn demo: the feeling curve stays almost flat, even where the parent is scared. It was: a face moved `(rowHeight/2 − faceSize/2 − 2) / 2` per point of score, which is 7 px a point in the 56 px row at level 1 (±14 px from Scared to Relieved) and 15 px at levels 2 and 3. Feelings are the point of the row (D41), so it now uses its whole height. The row grows: about 120 px at level 1 and about 176 px at levels 2 and 3 (the build settles the numbers in `LEVEL_METRICS`, replacing B101's 56 and 96). A score of +2 puts the face's top near the row's top and −2 its bottom near the row's bottom, so the swing from Scared to Relieved spans at least 80% of the row. The grid, the SVG and PNG exports and the video follow it; the phone view and the expanded card show one face each and don't change. Built by FC-01: 120 and 176 px; a face is at most a fifth of the row (24 px at level 1, 32 at levels 2 and 3) and moves 24 or 36 px a point, so Scared to Relieved spans 80% and 82% of the row. To keep every word clear, the curve runs level behind each face and its word and turns between them with a cubic that can't overshoot; a word on a face's left (at the grid's right edge) sits just above or below the curve. The frailty seed fits at 54% and the demo at 59% at 1366 × 768.
