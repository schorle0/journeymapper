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

17 Oct 2026. IBM Plex Sans and Mono come from `@fontsource` packages and are served with the app, never from a font CDN. The font files are under the SIL Open Font License 1.1, which is weak copyleft for the fonts themselves and lets them ship with any software.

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
