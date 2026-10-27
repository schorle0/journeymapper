# App contract

The exact contract for M1 Grid and zoom: the local server's HTTP API and live updates, the layout and connector routing in `packages/model`, and the web app's modules, zoom rules and interaction. It fills in where the [MVP build spec](MVP-BUILD-SPEC.md) is silent, the way [MODEL-CONTRACT.md](MODEL-CONTRACT.md) does for the model. Builders implement against this file. The spec still wins on anything this file doesn't cover. The choices behind it are B18 to B34 in [DECISIONS.md](../DECISIONS.md).

Changes to this contract are orchestrator decisions. Changes to the shape of the data model need Sebastian.

**Contents:** [1 Code map](#1-code-map) · [2 Dependencies](#2-dependencies) · [3 Server](#3-server) · [4 Layout](#4-layout) · [5 Health and freshness](#5-health-and-freshness) · [6 Web app](#6-web-app) · [7 Zoom](#7-zoom) · [8 Interaction](#8-interaction) · [9 Views](#9-views) · [10 Export](#10-export) · [11 Testing](#11-testing)

## 1. Code map

```
packages/model/src/
  layout/           types.ts, metrics.ts, grid.ts, service.ts, route.ts, hit.ts, index.ts   (section 4)
  health.ts         metric, stage and journey health                                      (section 5)
  freshness.ts      days since verified, stale                                            (section 5)
apps/server/src/
  http/             server.ts, routes, sse, static files, security                        (section 3)
  main.ts           the CLI that starts the server
  index.ts          public API: startServer, loadSeed, BlueprintStore
apps/web/
  index.html, vite.config.ts, playwright.config.ts, e2e/
  src/
    main.tsx, App.tsx           entry and shell
    labels.ts, format.ts        UI words for enums; dates and relative days
    styles/                     tokens.css, base.css
    test/                       setup.ts, seed-state.ts (test helpers)
    api/                        client.ts, live.ts, types.ts
    state/                      workspace.ts (the workspace store), use-workspace.ts
    editing/                    commands.ts, navigation.ts, moves.ts, removal.ts
    view/                       view-state.ts, camera.ts, levels.ts, url.ts
    details/                    read-only detail components and the expanded card body
    export/                     svg.ts, png.ts, fonts.ts, download.ts
    canvas/                     dom-ids.ts, levels/ (renderers), Canvas.tsx and interaction
    panel/                      SidePanel.tsx and its parts, ConfirmDialog.tsx
    shell/                      TopBar, Breadcrumb, status
scripts/dev.mjs                 `pnpm dev`
```

`packages/model/src/index.ts` stays the orchestrator's: builders don't edit it, and exports are added at review. Inside the model, import from relative paths.

## 2. Dependencies

- **Licences.** Allowed without asking: MIT, MIT-0, ISC, BSD-2-Clause, BSD-3-Clause, Apache-2.0, 0BSD, Zlib, Unlicense, CC0-1.0, CC-BY-4.0, BlueOak-1.0.0 (permissive), and MPL-2.0, EPL-2.0, LGPL-2.1, LGPL-3.0, OFL-1.1 (weak copyleft). Anything else, including a package with no licence or a dual licence where one side isn't on this list, stops the task: report it, don't install it. Check with `pnpm licenses list --long` after installing, and list every licence that appears in the report.
- **No outbound network calls** from any code we ship or run in tests: no CDNs, no font services, no analytics, no update checks. The server binds to loopback only. `pnpm install` from the registry is the only network use, as in M0.
- **No browser downloads.** Playwright drives the installed Microsoft Edge through `channel: 'msedge'`. Never run `playwright install`.
- **Versions:** the current stable release of each package that pnpm's minimum release age allows. Pin with `^` like the rest of the repo.

Expected new packages in M1. Anything not here needs the orchestrator's agreement in the brief.

| Package | Where | Licence |
| --- | --- | --- |
| `react`, `react-dom` | web | MIT |
| `@fontsource/libre-franklin`, `@fontsource/lora`, `@fontsource/geist-mono` (from M8, replacing `@fontsource/ibm-plex-sans` and `@fontsource/ibm-plex-mono`, B91) | web | OFL-1.1 (fonts), MIT (code) |
| `vite`, `@vitejs/plugin-react` | web (dev) | MIT |
| `@types/react`, `@types/react-dom` | web (dev) | MIT |
| `jsdom` (^29: jsdom 30 needs a newer Node 22 than our 22.13 floor), `@testing-library/react`, `@testing-library/dom`, `@testing-library/user-event`, `@testing-library/jest-dom` | web (dev) | MIT; jsdom pulls in two MIT-0 packages |
| `eslint-plugin-react-hooks` | root (dev) | MIT |
| `@playwright/test`, `@axe-core/playwright` | web (dev) | Apache-2.0, MPL-2.0 |

No elkjs (B19).

## 3. Server

### 3.1 Process

One Node process: `node --disable-warning=ExperimentalWarning apps/server/dist/main.js`, built with `tsc`. It uses only `node:http` and the store; no web framework.

```
main.js [--db <path>] [--port <n>] [--seed] [--web <dir>]
  --db    the SQLite file (default <repo>/data/blueprint.sqlite)
  --port  default 4280; 0 picks a free port
  --seed  load the frailty demo with loadSeed when the store holds no service
  --web   the built web app (default <repo>/apps/web/dist)
```

It prints `journeymapper is running at http://127.0.0.1:<port>` and closes the server and the store on SIGINT and SIGTERM. The repo root is found from the file's own location, like `apps/server/src/seed/cli.ts` does.

### 3.2 Module API

```ts
// apps/server/src/index.ts exports these, plus loadSeed, BlueprintStore and their types.
export interface ServerOptions {
  store: BlueprintStore;
  port: number;                 // 0 picks a free port
  host?: string;                // default '127.0.0.1'; only '127.0.0.1', '::1' or 'localhost', else it throws
  webDir?: string | null;       // the built web app; null or missing serves the "not built" page
  extraOrigins?: string[];      // more allowed Origins, for the Vite dev server
  now?: () => string;           // ISO datetime clock, for tests; default new Date().toISOString()
  pollMs?: number;              // how often to look for log entries written elsewhere; default 250
}
export interface RunningServer { url: string; port: number; close(): Promise<void> }
export function startServer(options: ServerOptions): Promise<RunningServer>;
```

`main.js` passes `extraOrigins: ['http://localhost:5173', 'http://127.0.0.1:5173']`.

### 3.3 Security

- **Bind** to the given loopback host only.
- **Host check** on every request: the `Host` header must be `127.0.0.1:<port>`, `localhost:<port>` or `[::1]:<port>`, else `403 FORBIDDEN`. This blocks DNS rebinding.
- **Origin check** on every request that isn't GET or HEAD: if an `Origin` header is present it must be `http://127.0.0.1:<port>`, `http://localhost:<port>`, `http://[::1]:<port>` or one of `extraOrigins`, else `403 FORBIDDEN`. No CORS headers are ever sent.
- **Body:** POST bodies must have `Content-Type: application/json` (`415 UNSUPPORTED_MEDIA_TYPE`) and be at most 1 MiB (`413 PAYLOAD_TOO_LARGE`).
- **Headers on every response:** `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`. API responses add `Cache-Control: no-store`.
- **On HTML responses**, this Content Security Policy, which also enforces "no outbound calls" in the browser:
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`

### 3.4 Routes

Every API response is JSON. Every error is `{ "error": { "code": string, "message": string, "index"?: number } }` with a plain-words message.

| Route | Does | Success |
| --- | --- | --- |
| `GET /api/health` | Liveness | `200 { ok: true, seq }` |
| `GET /api/state` | The whole workspace | `200 StateResponse` |
| `POST /api/commands` | Body `{ journeyId: Id \| null, commands: AnyCommand[] }`: one log entry of kind `do` | `200 WriteResponse` |
| `POST /api/journeys/:journeyId/undo` | Undo the local user's latest change in the journey | `200 WriteResponse` |
| `POST /api/journeys/:journeyId/redo` | Redo the local user's latest undo | `200 WriteResponse` |
| `GET /api/journeys/:journeyId/undo-state` | Whether undo and redo have something to act on | `200 UndoState` |
| `GET /api/journeys/:journeyId/history?elementId=&limit=` | The journey's log entries, newest first; with `elementId`, only entries whose `commands` or `inverse` hold that id as a string value anywhere. `limit` default 50, at most 200 | `200 { entries: LogEntry[] }` |
| `GET /api/events` | Server-sent events (3.5) | `200 text/event-stream` |
| `GET` anything else not under `/api/` | The web app (3.6) | file or `index.html` |

```ts
interface StateResponse { seq: number; state: WorkspaceState }      // seq: the last log seq, 0 when empty
interface UndoState { canUndo: boolean; canRedo: boolean }
interface WriteResponse {
  seq: number;                       // the new entry's seq
  journeyId: Id | null;
  kind: 'do' | 'undo' | 'redo';
  events: DomainEvent[];
  undo: UndoState | null;            // for the journey after the write; null for workspace writes
}
```

- **Who and when.** The server writes as `LOCAL_USER` and stamps `at` with its clock. Requests carry no actor (B21).
- **Status codes.** Any rejection by the store or the model is `422` with the model's code (`INVALID_COMMAND`, `NOT_FOUND`, and so on) and message, plus `index` (0-based) when the store knows which command failed. A body that isn't JSON, or isn't `{ journeyId, commands }` with an array, is `400 BAD_REQUEST`. Unknown `/api/` route: `404 NO_ROUTE`. Wrong method: `405 METHOD_NOT_ALLOWED`. Anything thrown: `500 INTERNAL`, logged to stderr.
- **Details.** HEAD works on every GET route. The commands body must have exactly the keys `journeyId` and `commands` (others are `400`). Undo and redo need no body. A `limit` that isn't a whole number from 1 is `400`; above 200 it counts as 200. History and undo state for an unknown journey are empty and false; undo and redo there are `422 NOT_FOUND`.
- **The store's errors carry the index** (B30): `StoreResult` failures become `{ ok: false; error: CommandError; index?: number }`. `execute` fills `index` from command validation and from `applyToWorkspace`; undo and redo fill it when the failing inverse command is known.

### 3.5 Live updates

`GET /api/events` keeps the connection open and writes:

```
retry: 1000

event: hello
data: {"seq":125}

event: change
id: 126
data: {"seq":126,"journeyId":"01J…","kind":"do"}

: ping
```

- `hello` once on connect, with the current last seq.
- One `change` per new log entry, in seq order, with `journeyId` (null for workspace entries) and `kind`.
- A `: ping` comment every 15 seconds.
- **The server tails its own log.** It remembers the last seq it announced. Right after every successful write through the API it reads `store.readLog(last + 1)` and announces what it finds, before sending the HTTP response. Every `pollMs` it does the same, which picks up entries written by another process, such as `pnpm seed`. Timers are `unref`ed and stop on `close()`.
- Headers: `Content-Type: text/event-stream`, `Cache-Control: no-cache`, `Connection: keep-alive`. No compression.

The web app refetches `/api/state` on `change` (6.3). Events carry no state.

### 3.6 Static files

GET and HEAD outside `/api/` serve files from `webDir`. A path that resolves outside `webDir` is `404`. A path with no file extension that matches no file serves `index.html`, so links into the app work. Types by extension: `.html .js .css .svg .png .ico .json .map .woff .woff2 .txt`. `index.html` gets `Cache-Control: no-cache`; files under `/assets/` get `Cache-Control: public, max-age=31536000, immutable`. If `webDir` is null or has no `index.html`, `GET /` returns a small HTML page that says the web app isn't built and to run `pnpm build` or `pnpm dev`.

## 4. Layout

Pure functions in `packages/model/src/layout/`. No DOM, no clock, deterministic. Every number in a metric is an integer pixel count, so every box edge is an integer.

### 4.1 Types

```ts
export interface Point { x: number; y: number }
export interface Rect { x: number; y: number; width: number; height: number }

/** Anything the views can point at, select or zoom into. */
export type LayoutEntity =
  | { kind: 'journey'; journeyId: Id }
  | { kind: 'segment'; journeyId: Id; stageId: Id }   // a stage in a journey's row at level 0
  | { kind: 'stage'; stageId: Id }
  | { kind: 'lane'; laneId: Id }
  | { kind: 'cell'; stageId: Id; laneId: Id }
  | { kind: 'element'; elementId: Id };

export interface GridMetrics {
  laneHeaderWidth: number;    // the left column with lane names
  stageHeaderHeight: number;  // the top row with stage names
  columnWidth: number;        // each stage column
  gutter: number;             // between columns, between rows, and after the last of each
  cellPadding: number;        // inside a cell, around its cards
  cardHeight: number;
  cardGap: number;            // between cards in a cell
  expandedCardHeight: number; // the expanded card at level 3
}

export interface ServiceMetrics {
  padding: number;      // around everything
  nameWidth: number;    // the journey's name block
  segmentWidth: number; // one stage in the strip
  summaryWidth: number; // health, gaps, decisions
  rowHeight: number;
  rowGap: number;
}

export interface StageColumn { stageId: Id; index: number; header: Rect; column: Rect }
export interface LaneRow { laneId: Id; index: number; header: Rect; row: Rect }
export interface CellBox { stageId: Id; laneId: Id; rect: Rect }
export interface CardBox { elementId: Id; stageId: Id; laneId: Id; slot: number; rect: Rect; expanded: boolean }
export interface Gutter { index: number; start: number; size: number } // x and width, or y and height

export interface GridLayout {
  journeyId: Id;
  metrics: GridMetrics;
  bounds: Rect;                 // always x 0, y 0
  stages: StageColumn[];        // the visible stages, in journey order
  lanes: LaneRow[];             // every lane, in journey order
  cells: CellBox[];             // stage by stage, then lane by lane
  cards: CardBox[];             // stage, then lane, then slot
  verticalGutters: Gutter[];    // gutter i sits left of visible column i; the last sits right of the last column
  horizontalGutters: Gutter[];  // gutter j sits above lane row j; the last sits below the last row
}

export interface GridLayoutOptions {
  metrics: GridMetrics;
  stageIds?: Id[];              // show only these stages (levels 2 and 3); default every stage
  expandedElementId?: Id;       // level 3: this card is expandedCardHeight tall
}

export interface ServiceRow {
  journeyId: Id; index: number;
  row: Rect; name: Rect; strip: Rect; summary: Rect;
  segments: { stageId: Id; index: number; rect: Rect }[];
}
export interface ServiceLayout { metrics: ServiceMetrics; bounds: Rect; rows: ServiceRow[] }

export interface Connector { linkId: Id; kind: Link['kind']; from: Id; to: Id; points: Point[] }
export interface DropTarget { stageId: Id; laneId: Id; slot: number }
```

### 4.2 Functions

```ts
export function layoutGrid(snapshot: JourneySnapshot, options: GridLayoutOptions): GridLayout;
export function layoutService(journeys: readonly Journey[], metrics: ServiceMetrics): ServiceLayout;
export function routeConnectors(layout: GridLayout, links: readonly Link[]): Connector[];
export function hitTestGrid(layout: GridLayout, point: Point): LayoutEntity | null;
export function hitTestService(layout: ServiceLayout, point: Point): LayoutEntity | null;
export function gridEntityRect(layout: GridLayout, entity: LayoutEntity): Rect | null;
export function serviceEntityRect(layout: ServiceLayout, entity: LayoutEntity): Rect | null;
export function dropTarget(layout: GridLayout, point: Point, elementId: Id): DropTarget | null;
export function dropIndicator(layout: GridLayout, target: DropTarget, elementId: Id): { x: number; y: number; width: number } | null;
export function rectContains(outer: Rect, inner: Rect): boolean;   // edges may touch
export function unionRect(a: Rect, b: Rect): Rect;
export const LEVEL_METRICS: { 0: ServiceMetrics; 1: GridMetrics; 2: GridMetrics; 3: GridMetrics };
```

### 4.3 Grid geometry

Let `m` be the metrics, `n` the number of visible stages and the lanes `0 … L−1`.

- **Columns.** The lane header column is `x ∈ [0, m.laneHeaderWidth)`. Visible column `i` starts at `x = m.laneHeaderWidth + m.gutter + i × (m.columnWidth + m.gutter)` and is `m.columnWidth` wide. Vertical gutter `i` (for `i` from 0 to `n`) starts at `m.laneHeaderWidth + i × (m.columnWidth + m.gutter)` and is `m.gutter` wide. `bounds.width = m.laneHeaderWidth + m.gutter + n × (m.columnWidth + m.gutter)`.
- **Rows.** The stage header row is `y ∈ [0, m.stageHeaderHeight)`. Lane row `j` starts at `y = m.stageHeaderHeight + m.gutter + Σ_{k<j} (rowHeight_k + m.gutter)`. Horizontal gutter `j` (0 to `L`) is the `m.gutter` band just above row `j`, and gutter `L` is the band below the last row. `bounds.height = m.stageHeaderHeight + m.gutter + Σ (rowHeight + m.gutter)`.
- **Row height.** For lane `j`: the largest content height over the visible stages' cells in that lane, and at least `2 × m.cellPadding + m.cardHeight`, so an empty lane has room for one card. A cell's content height is `2 × m.cellPadding + Σ card heights + (count − 1) × m.cardGap`.
- **Headers.** Stage header: `{ x: column x, y: 0, width: m.columnWidth, height: m.stageHeaderHeight }`. Lane header: `{ x: 0, y: row y, width: m.laneHeaderWidth, height: rowHeight }`. `StageColumn.column` spans from the top of row 0 to the bottom of row `L−1` (zero height when there are no lanes). `LaneRow.row` spans from the left of column 0 to the right of column `n−1`.
- **Cells:** column x, row y, `m.columnWidth`, rowHeight. Every visible stage × every lane has a cell, empty or not.
- **Cards.** Card `k` in a cell sits at `x = cell.x + m.cellPadding`, `y = cell.y + m.cellPadding + Σ_{i<k} (height_i + m.cardGap)`, `width = m.columnWidth − 2 × m.cellPadding`, `height = m.expandedCardHeight` for the expanded element, else `m.cardHeight`. Elements in stages that aren't visible get no card.
- **Stage filter.** `stageIds` keeps journey order whatever order it's given in, and ignores ids that aren't stages.

So every card lies inside its cell, every cell inside the bounds, and no two cards overlap. Property tests prove it for random snapshots.

**Since M8** (VISUAL-CONTRACT 5.2, B101), at levels 1 to 3:

- **Pictures.** A non-expanded card in a `person` lane whose step has a picture is taller by its frame, `round((m.columnWidth − 2 × m.cellPadding) × 7 / 12)`, and `CardBox.picture` is `{ kind: 'frame', rect }` (the card's top part); a card elsewhere whose step has a picture gets `{ kind: 'thumb', rect }`, an `m.thumbSize` square at the card's left (inset by `m.cellPadding`), centred in the card's normal height.
- **The feeling row** (`m.feelingRowHeight`, with its own gutter) follows the last `person` lane when any shown step there has a feeling; **the touchpoint row** (`m.touchpointRowHeight`, its own gutter) follows the last `frontstage` lane, or the person lanes and the feeling row when there is none, or sits on top when there are neither, whenever a shown step places a touchpoint. Gutters between a lane and its own rows aren't in `horizontalGutters`, so connectors never run there. Stage columns run through every row.
- **Lines** sit on the centre of the gutter just above their lower lane, across the bounds' width: interaction after the last `person` lane, visibility after the last `frontstage` lane, internal after the last `backstage` lane, automation before the first `agent` lane, each only with lanes on both sides; lines sharing a gutter are listed in that order.
- **The filter** `hide` leaves those steps out before layout; a card's `slot` stays the step's real slot.

### 4.4 Service geometry (level 0)

`journeys` come in the service's `journeyIds` order. Let `S` be the most stages any of them has (at least 1). Row `i` is at `y = p + i × (rowHeight + rowGap)`, `x = p`, `width = nameWidth + S × segmentWidth + summaryWidth`, `height = rowHeight`, with `p = padding`. Inside it, from left to right: `name` (`nameWidth`), `strip` (`S × segmentWidth`), `summary` (`summaryWidth`), each the row's full height. Segment `k` of the journey's stages is at `strip.x + k × segmentWidth`, `segmentWidth` wide, full height. A journey with fewer stages leaves the rest of its strip empty. `bounds = { 0, 0, 2p + row width, 2p + n × rowHeight + (n − 1) × rowGap }`, and `2p` tall with no journeys.

### 4.5 Level metrics

`LEVEL_METRICS`, the one source for card sizes. The web app's CSS sizes come from these numbers.

| | laneHeaderWidth | stageHeaderHeight | columnWidth | gutter | cellPadding | cardHeight | cardGap | expandedCardHeight |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Level 1 | 160 | 64 | 200 | 24 | 8 | 48 | 8 | 48 |
| Level 2 | 200 | 168 | 400 | 32 | 12 | 136 | 12 | 136 |
| Level 3 | 200 | 168 | 680 | 32 | 12 | 136 | 12 | 560 |

Since M8 (B101, B107): `thumbSize`, `feelingRowHeight` and `touchpointRowHeight` are 32, 120 and 32 at level 1, and 48, 176 and 44 at levels 2 and 3.

Level 0: `padding 32, nameWidth 280, segmentWidth 104, summaryWidth 280, rowHeight 72, rowGap 16`.

### 4.6 Connector routing

Our own router (B19). Connectors run in the gutters and in the padding strip beside the cards, never through a card. For a link from card A to card B, with visible column indices `cA`, `cB`, lane row indices `rA`, `rB`, and `gx(i)` the centre x of vertical gutter `i`, `gy(j)` the centre y of horizontal gutter `j`:

1. **Same cell.** Leave A's right side, run down or up the cell's right padding strip at `x = A.right + m.cellPadding / 2`, enter B's right side.
2. **Same column, other lane.** Leave A's right side, run in vertical gutter `cA + 1`, enter B's right side.
3. **Forward** (`cB > cA`). Leave A's right side into vertical gutter `cA + 1`. If `cB = cA + 1`, run straight in that gutter to B's height and enter B's left side. Otherwise run to horizontal gutter `j`, along it to vertical gutter `cB`, then to B's height, and enter B's left side. `j` is the gutter that minimises `|gy(j) − A's port y| + |gy(j) − B's port y|`; on a tie, the smaller `j`.
4. **Backward** (`cB < cA`). The mirror: leave A's left side into gutter `cA`, enter B's right side from gutter `cB + 1`, through a horizontal gutter when the columns aren't adjacent.

**Ports.** Each side of each card spreads its connectors evenly: the `k`-th of `count` connectors on a side sits at `y = card.y + card.height × (k + 1) / (count + 1)`, ordered by the other end's port y, then by link id.

**Tracks.** Connectors sharing a gutter (or a padding strip) get distinct offsets from its centre line, in link id order: with `count` connectors and `size` the gutter's width or height, `spacing = min(6, (size − 4) / count)` and track `t` sits at `centre + (t − (count − 1) / 2) × spacing`. A padding strip uses `min(3, (m.cellPadding − 2) / count)`. Every track stays strictly inside its gutter or strip. Since M8, a horizontal gutter that holds a line puts its tracks in the band below the lowest line (the gutter's lower half), by the same formula, so no run lies within 2 px of a line; one connector runs a quarter of the gutter below the centre.

**Output.** Points run from A's port to B's port. Every segment is horizontal or vertical, with no zero-length segments and no three collinear points in a row. Links whose ends don't both have a card in the layout get no connector. Connectors come out sorted by link id.

**Properties** (fast-check, over random snapshots from `@journeymapper/model/testing`, at all three grid levels): every segment is axis-aligned; the first point is on A's border and the last on B's; no segment crosses the inside of any card; every point is inside `bounds`; the same input gives the same output; every link with both ends visible gets exactly one connector.

### 4.7 Hit testing and dropping

- `hitTestGrid`: a card (the card wins over its cell), else a cell, else a stage header (`stage`), else a lane header (`lane`), else `null`. Points on an edge count as inside. Since M8, the feeling and touchpoint rows hit nothing: the app gives faces and chips their own targets.
- `hitTestService`: a segment (`segment`), else anywhere else in a row (`journey`), else `null`.
- `gridEntityRect`: element → its card; cell → the cell; stage → the union of its header and column; lane → the union of its header and row; journey → `bounds` when it's the layout's journey. Anything else, or anything not in the layout: `null`.
- `serviceEntityRect`: journey → its row; segment → its segment rect; otherwise `null`.
- `dropTarget(layout, point, elementId)`: the cell containing the point (edges inclusive), or `null` when the point is in no cell. The slot is the number of the cell's cards, not counting the dragged one, whose vertical centre is above `point.y`. So the slot is always from 0 to the cell's count without the dragged card, which is exactly what `moveElement` accepts. Under the M8 filter, a drop lands right after the last visible card above the point, so hidden steps keep their place; dropped where it already shows, a card keeps its slot.
- `dropIndicator`: the horizontal line where the card would land: `x` and `width` of the cell's card column, `y` halfway between the cards on either side, `cellPadding / 2` inside the cell's top edge for the first slot, and `cellPadding / 2` below the last card for the last slot, ignoring the dragged card. `null` if the target isn't in the layout or the slot is out of range.

## 5. Health and freshness

Pure functions in `packages/model/src/health.ts` and `freshness.ts`.

```ts
export type HealthStatus = 'on-target' | 'off-target' | 'unknown';
export interface MetricHealth { metricId: Id; status: HealthStatus; latest?: { at: string; value: number } }
export interface StageHealth { stageId: Id; status: HealthStatus; metrics: MetricHealth[] }
export interface JourneyHealth { status: HealthStatus; stages: Record<Id, StageHealth> }

export function metricHealth(metric: Metric): MetricHealth;
export function stageHealth(snapshot: JourneySnapshot, records: JourneyRecords, stageId: Id): StageHealth;
export function journeyHealth(snapshot: JourneySnapshot, records: JourneyRecords): JourneyHealth;

export function daysSinceVerified(freshness: Freshness, now: string): number;  // whole days, rounded down, at least 0
export function isStale(freshness: Freshness, now: string, notVerifiedDays?: number): boolean; // default 90
```

- **A threshold is the target** (B26). `{ op: '<', value: 3 }` means "below 3 is on target". The latest point is the one with the greatest `at`; on a tie, the later one in the series. On target when `latest.value op threshold.value` holds, off target otherwise (equal is off target). No threshold or an empty series: `unknown`.
- **A stage's metrics** are the metrics of its outcomes (`metricIds`, in outcome id order, then list order), each once, skipping ids that aren't in the records. Stage status: `off-target` if any metric is, else `on-target` if any is, else `unknown`. The journey's status is the same rule over all its stages' metrics. `stages` has an entry for every stage.
- **Stale** matches the lint rule `element-not-verified` exactly: more than `notVerifiedDays × 24` hours between `verifiedAt` and `now`.

## 6. Web app

### 6.1 Tooling

- React 19 and Vite, TypeScript strict on the repo's base config with `jsx: react-jsx`, `lib` with DOM, `module: ESNext`, `moduleResolution: Bundler`, and the `@journeymapper/source` condition, so the app compiles the model's TypeScript directly. Vite's `resolve.conditions` puts `@journeymapper/source` before its defaults.
- Vite dev server on `127.0.0.1:5173` with `strictPort`, proxying `/api` to `http://127.0.0.1:4280` with `changeOrigin: true` (so the server's Host check passes), streaming server-sent events unbuffered.
- `pnpm build` in `apps/web` type-checks and writes `apps/web/dist`.
- Component tests run in Vitest with jsdom: the root config becomes Vitest projects, with the existing node tests unchanged and a `web` project for `apps/web/src/**/*.test.{ts,tsx}`.
- ESLint covers `.tsx` with the same strict type-checked rules, plus `eslint-plugin-react-hooks` recommended.
- `pnpm check` stays what it is (typecheck, lint, format, unit and component tests). `pnpm test:e2e` builds and runs Playwright separately (B29).

### 6.2 Look and feel

> **Since M8:** the type and the colours below are how M1 started. The current values are in VISUAL-CONTRACT 5.1: Libre Franklin for the interface and headings, Lora for prose, Geist Mono for ids (B91), and the neutral tokens with B97's darker grey and red. Everything else here still holds.

Plain CSS files next to their components, class names prefixed `jm-`, and design tokens as custom properties in `src/styles/tokens.css`. Calm and grid-first: greys plus one accent, used for decisions (and later the official line). Status colours are only for health and errors, and never carry meaning alone: always add a word or an icon. IBM Plex Sans and Mono, bundled from `@fontsource` (weights 400 and 600, latin subset), never from a CDN. Text contrast meets WCAG 2.2 AA (4.5:1, 3:1 for large text and UI parts), with a visible focus ring on everything focusable. `prefers-reduced-motion: reduce` turns off the cross-fade and any transition.

| Token | Value | Use |
| --- | --- | --- |
| `--jm-font-sans` | `'IBM Plex Sans', system-ui, sans-serif` | everything |
| `--jm-font-mono` | `'IBM Plex Mono', ui-monospace, monospace` | ids, numbers in tables |
| `--jm-color-bg` | `#f4f4f2` | page and canvas |
| `--jm-color-surface` | `#ffffff` | cards, panels |
| `--jm-color-surface-muted` | `#ebebe8` | cells, headers |
| `--jm-color-border` | `#cfcfca` | borders |
| `--jm-color-border-strong` | `#8a8a84` | card borders, inputs |
| `--jm-color-text` | `#1d1d1b` | text |
| `--jm-color-text-muted` | `#55554f` | secondary text |
| `--jm-color-accent` | `#0e6b62` | decisions, primary buttons, selection |
| `--jm-color-accent-soft` | `#d9ecea` | selected backgrounds |
| `--jm-color-on-accent` | `#ffffff` | text on the accent |
| `--jm-color-focus` | `#0e6b62` | focus ring, 2px |
| `--jm-color-connector` | `#6b6b66` | connectors |
| `--jm-color-on-target` | `#2e6b2e` | health: on target |
| `--jm-color-off-target` | `#a3301f` | health: off target, errors |
| `--jm-color-unknown` | `#5e5e59` | health: unknown (5.3:1 or better on every background) |
| `--jm-color-warning` | `#8a5a00` | stale freshness |
| `--jm-space-1` … `--jm-space-6` | 4, 8, 12, 16, 24, 32 px | spacing |
| `--jm-radius-1`, `--jm-radius-2` | 4, 8 px | corners |
| `--jm-text-xs` … `--jm-text-xl` | 12, 13, 14, 16, 20 px | type scale |
| `--jm-fade` | `160ms` | the level cross-fade |

**Words.** Plain English, sentence case, short. UK spelling. No exclamation marks, no "Oops". Errors say what happened and what to do, and show the server's message as it is. Buttons say what they do ("Delete element", not "OK").

### 6.3 Shared modules

**`src/labels.ts`** (exact):

```ts
import type { ElementType, EvidenceStrength, LaneKind, Link, Outcome, AgentBinding } from '@journeymapper/model';

export const ELEMENT_TYPE_LABELS: Record<ElementType, string> = {
  action: 'Action', touchpoint: 'Touchpoint', handoff: 'Handoff',
  decision: 'Decision', system: 'System', agentTask: 'Agent task',
};
export const LANE_KIND_LABELS: Record<LaneKind, string> = {
  person: 'Person', frontstage: 'Frontstage', backstage: 'Backstage',
  support: 'Support', data: 'Data', agent: 'Agent',
};
export const LINK_KIND_LABELS: Record<Link['kind'], string> = {
  flow: 'Flow', handoff: 'Handoff', escalation: 'Escalation',
};
export const AUTHORITY_LABELS: Record<AgentBinding['authority'], string> = {
  assistive: 'Assistive', collaborative: 'Collaborative', delegated: 'Delegated', autonomous: 'Autonomous',
};
export const STRENGTH_LABELS: Record<EvidenceStrength, string> = {
  assumption: 'Assumption', anecdote: 'Anecdote', qualitative: 'Qualitative',
  quantitative: 'Quantitative', tested: 'Tested',
};
export const OUTCOME_LEVEL_LABELS: Record<Outcome['level'], string> = {
  person: 'Person', business: 'Business', operations: 'Operations',
};
```

**`src/format.ts`**:

```ts
export function formatDateTime(iso: string, timeZone?: string): string; // en-GB, e.g. "17 Oct 2026, 19:30"
export function formatDate(iso: string, timeZone?: string): string;     // "17 Oct 2026"
export function daysAgoText(days: number): string;                       // "today", "yesterday", "12 days ago"
export function verifiedByText(by: Freshness['verifiedBy']): string;
// person LOCAL_USER → "you"; other person → "a person"; assistant → "Claude (<client>)";
// agent → "an agent"; feed → "the <source> feed"; branch → "a branch"
export function freshnessText(freshness: Freshness, now: string): string; // "Verified 12 days ago by you"
```

**`src/test/seed-state.ts`**: `seedWorkspace(now?: string): WorkspaceState` builds the frailty demo in memory with `buildFrailtySeed(createSeedContext(now))` and `applyToWorkspace`, in the same order as `loadSeed` (service, journeys, then each journey's records and commands), throwing on any failure. `SEED_NOW = '2026-10-17T12:00:00.000Z'` is the default. Tests only.

**`src/canvas/dom-ids.ts`** (exact):

```ts
import type { LayoutEntity } from '@journeymapper/model';

/** The DOM id of the element that shows an entity; unique on the page. */
export function entityDomId(entity: LayoutEntity): string {
  switch (entity.kind) {
    case 'journey': return `jm-journey-${entity.journeyId}`;
    case 'segment': return `jm-segment-${entity.journeyId}-${entity.stageId}`;
    case 'stage': return `jm-stage-${entity.stageId}`;
    case 'lane': return `jm-lane-${entity.laneId}`;
    case 'cell': return `jm-cell-${entity.stageId}-${entity.laneId}`;
    case 'element': return `jm-element-${entity.elementId}`;
  }
}

/** Whether two entities are the same. */
export function sameEntity(a: LayoutEntity | null, b: LayoutEntity | null): boolean;
```

Every focusable item a level renders carries `id={entityDomId(entity)}` and `data-entity={entity.kind}`. Only one level layer is interactive at a time, so ids stay unique: the fading layer of a cross-fade gets `inert` and `aria-hidden`, and renders its ids with the suffix `-out`.

### 6.4 Data layer

```ts
// src/api/types.ts: StateResponse, WriteResponse, UndoState as in 3.4, and:
export interface ApiError { status: number; code: string; message: string; index?: number } // status 0: no response
export type ApiResult<T> = { ok: true; value: T } | { ok: false; error: ApiError };
export interface ChangeEvent { seq: number; journeyId: Id | null; kind: 'do' | 'undo' | 'redo' }

// src/api/client.ts: relative URLs (same origin), JSON in and out, never throws.
export function fetchState(): Promise<ApiResult<StateResponse>>;
export function postCommands(journeyId: Id | null, commands: AnyCommand[]): Promise<ApiResult<WriteResponse>>;
export function postUndo(journeyId: Id): Promise<ApiResult<WriteResponse>>;
export function postRedo(journeyId: Id): Promise<ApiResult<WriteResponse>>;
export function fetchUndoState(journeyId: Id): Promise<ApiResult<UndoState>>;
export function fetchHistory(journeyId: Id, elementId?: Id, limit?: number): Promise<ApiResult<LogEntry[]>>;

// src/api/live.ts: one EventSource on /api/events; reconnects on its own.
export type LiveStatus = 'connecting' | 'open' | 'closed';
export function subscribeLive(handlers: {
  onHello(seq: number): void; onChange(event: ChangeEvent): void; onStatus(status: LiveStatus): void;
}, source?: (url: string) => EventSource): () => void;

// src/state/workspace.ts
export interface WorkspaceView {
  status: 'loading' | 'ready' | 'error';
  live: LiveStatus;
  seq: number;
  state: WorkspaceState | null;
  undo: Record<Id, UndoState>;          // per journey, from write responses and fetchUndoState
  lastError: ApiError | null;           // the latest failed request; cleared by the next success
  pending: number;                      // writes in flight
}
export interface WorkspaceStore {
  get(): WorkspaceView;                 // a new object only when something changed
  subscribe(listener: () => void): () => void;
  start(): void; stop(): void;
  refresh(): Promise<void>;
  send(journeyId: Id | null, commands: AnyCommand[]): Promise<ApiResult<WriteResponse>>;
  undo(journeyId: Id): Promise<ApiResult<WriteResponse>>;
  redo(journeyId: Id): Promise<ApiResult<WriteResponse>>;
  loadUndoState(journeyId: Id): Promise<void>;
  clearError(): void;
}
export function createWorkspaceStore(deps?: Partial<ApiDeps>): WorkspaceStore; // ApiDeps: the client and live functions, for tests
// src/state/use-workspace.ts
export function useWorkspace(store: WorkspaceStore): WorkspaceView; // useSyncExternalStore
```

- `start()` fetches the state and opens the live connection. `status` is `ready` after the first successful fetch, `error` if it fails before any success.
- **Refetching.** A `change` with a seq above the current one, or a `hello` whose seq differs, triggers `refresh()`. Refreshes coalesce: while one is in flight, further triggers make exactly one more after it. A response older than the current seq is dropped, except right after a `hello` with a lower seq: the server's log was reset (for example `pnpm seed --reset`), so its next state is taken whatever its seq.
- **Errors.** No response, or a 5xx whose body isn't JSON (a proxy such as Vite's while the server is down; the server itself always answers in JSON), is `NETWORK` with "Can't reach the local server. Start it with pnpm start." Any other body the app can't read is `BAD_RESPONSE`. A server error body is passed on as it is.
- `send`, `undo` and `redo` resolve after the refresh that follows a success, so the caller can act on the new state (for example select what it just added).
- `send`, `undo` and `redo` count in `pending`, store `undo` state from the response, refresh on success, and set `lastError` on failure. They return the result either way, so the caller can show the message where it happened.
- A journey's undo state is fetched the first time it's needed (`loadUndoState`) and refreshed after every write and every `change` for that journey.

## 7. Zoom

### 7.1 View state

Pure functions in `src/view/`. No React, no DOM.

```ts
export type Level = 0 | 1 | 2 | 3;
export interface Camera { scale: number; x: number; y: number }   // screen = world × scale + (x, y)
export interface Focus { serviceId: Id | null; journeyId: Id | null; stageId: Id | null; elementId: Id | null }
export interface ViewState {
  level: Level;
  focus: Focus;
  selection: LayoutEntity | null;
  camera: Camera;
  viewport: { width: number; height: number };
  transition: { id: number; from: { level: Level; focus: Focus; camera: Camera } } | null;
}
export const SCALE_RANGE: Record<Level, { min: number; max: number }> =
  { 0: { min: 0.5, max: 2 }, 1: { min: 0.4, max: 2 }, 2: { min: 0.5, max: 2 }, 3: { min: 0.5, max: 2 } };
export const FIT_MARGIN = 32;

export type LevelLayout =
  | { level: 0; serviceId: Id; layout: ServiceLayout }
  | { level: 1 | 2 | 3; journeyId: Id; layout: GridLayout };
export function levelLayout(state: WorkspaceState, level: Level, focus: Focus): LevelLayout | null;
```

`levelLayout` uses `LEVEL_METRICS`: level 0 lays out the service's journeys; level 1 the whole journey; level 2 the focus stage only; level 3 the focus stage with the focus element expanded. It caches by the snapshot's identity, level and focus.

```ts
export function initialView(state: WorkspaceState | null, url: UrlView, viewport: { width: number; height: number }): ViewState;
export function setViewport(view: ViewState, size: { width: number; height: number }): ViewState;
export function panBy(view: ViewState, dx: number, dy: number): ViewState;
export function zoomAt(view: ViewState, state: WorkspaceState, factor: number, point: Point): ViewState;
export function zoomInto(view: ViewState, state: WorkspaceState, entity?: LayoutEntity | null): ViewState;
export function zoomOut(view: ViewState, state: WorkspaceState): ViewState;
export function goTo(view: ViewState, state: WorkspaceState, level: Level, focus: Partial<Focus>): ViewState;
export function select(view: ViewState, state: WorkspaceState, entity: LayoutEntity | null): ViewState;
export function endTransition(view: ViewState, id: number): ViewState;
export function reconcile(view: ViewState, state: WorkspaceState, previous: WorkspaceState | null): ViewState;
export function screenToWorld(camera: Camera, point: Point): Point;
export function worldToScreen(camera: Camera, point: Point): Point;
export function worldRectToScreen(camera: Camera, rect: Rect): Rect;
```

Every function returns the same object when nothing changes. Every level change sets `transition` with a new `id` and the old level, focus and camera; nothing else does.

### 7.2 Continuous zoom

`zoomAt(view, state, factor, point)`, with `point` in screen pixels relative to the viewport:

- `s' = camera.scale × factor`. If `s'` is within the level's range, zoom around the point: the world point under `point` stays under it.
- **Past the top of the range**, go one level deeper if the thing under the pointer allows it, else clamp at the top:
  - level 0: a segment or a journey row → level 1 of that journey;
  - level 1: an element, cell or stage → level 2 of its stage (a lane header or empty space clamps);
  - level 2: an element → level 3 of that element (anything else clamps);
  - level 3: clamp.
- **Past the bottom of the range**, go one level out: 3 → 2, 2 → 1, 1 → 0. Level 0 clamps.
- Zooming is one level at a time. The new level's scale is `clamp(s' × oldRect.width / newRect.width)` to the new level's range, where the rects are the anchor's (7.3).

### 7.3 The anchor rule

This is what the gate "zooming from service to element keeps the focused element in place" tests.

1. **The anchor** is the deepest entity under the pointer (hit testing in the old level's layout). When nothing is under the pointer on the way out, it's the focus: the focus element at level 3, the focus stage at level 2, the focus journey at level 1.
2. **Resolve it** to the deepest entity that exists in both levels: an element stays an element if the new layout has its card, else becomes its cell; a cell becomes its stage when the new layout has no such cell; at level 0 an element, cell or stage becomes the segment of its stage, and a lane becomes the journey; going from level 0, a segment becomes its stage and a journey row becomes the journey (whose rect at level 1 is the grid's bounds).
3. **Keep the pointer's place inside it.** With the resolved entity's screen rect in the old level, `u = (p.x − r.x) / r.width` and `v = (p.y − r.y) / r.height`. In the new level, set the camera so the entity's new screen rect `r'` has `r'.x + u × r'.width = p.x` and `r'.y + v × r'.height = p.y`.

Within 0.5 px, for every transition. For keyboard zooms (`zoomInto`, `zoomOut`) the point is the centre of the resolved entity's old screen rect (`u = v = 0.5`), so its centre stays put.

### 7.4 Keyboard and breadcrumb zooms

- `zoomInto(entity = selection)`: a journey or segment at level 0 → level 1; a stage or cell at level 1 → level 2; an element at level 1 or 2 → level 3 directly. A journey row opens level 1 fitted, as `goTo` fits it: the row is far smaller than the grid it opens, so keeping its centre still would push half the grid off screen. At level 3, or for a lane, nothing changes (at level 3 Enter edits instead, 8.1). The selection becomes the entity (a segment becomes its stage).
- `zoomOut`: 3 → 2 with the focus element selected; 2 → 1 keeping the selection; 1 → 0 with the journey selected. Level 0: nothing. It anchors on the focus (the element at 3, the stage at 2, the journey at 1).
- Keyboard zooms land at the scale `goTo` would fit the new level at (levels 0 and 1 fit the content to the window, levels 2 and 3 use 1), still keeping the entity's centre in place. So Enter always opens something readable, and Esc always gives the overview back. Pointer zooms stay continuous (7.2).
- `goTo(level, focus)` (the breadcrumb, the URL, opening the app) fits instead of anchoring. Levels 0 and 1: `scale = clamp(min((vw − 2·FIT_MARGIN) / bounds.width, (vh − FIT_MARGIN − FIT_MARGIN_BOTTOM) / bounds.height))`, centred on each axis where the content fits, else `FIT_MARGIN` from the top or left. Level 2: `scale = clamp(1)`, centred horizontally if it fits, `FIT_MARGIN` from the top. Level 3: `scale = clamp(1)`, with the expanded card centred in the same space. Since M8, `FIT_MARGIN_BOTTOM` is 86 px (`TOOLBAR_ROOM`, the floating toolbar's 54 px and its 16 px gap, plus 16), so a fit never puts the toolbar over the content (VISUAL-CONTRACT 5.3). The side-by-side panes, which have no toolbar, use the same space.
- `select(entity)`: at level 2, an entity in another stage makes that stage the focus (camera unchanged, with a transition). At level 3, another element in the focus stage becomes the expanded one (camera unchanged, with a transition); anything else in the stage just selects.
- `reconcile` after every state change: a focus journey that's gone → level 0; a focus stage that's gone → level 1 (fitted); a focus element that's gone → level 2 with its old cell selected (from `previous`). A selection that's gone becomes its old cell, else its stage, else `null`.
- `initialView`: the URL's level and focus as far as they exist in the state (a missing element falls back to level 2, and so on), fitted with `goTo`. No services: level 0 with no focus.

### 7.5 URL

`src/view/url.ts`:

```ts
export interface UrlView { level: Level; serviceId?: Id; journeyId?: Id; stageId?: Id; elementId?: Id }
export function parseUrl(search: string): UrlView;    // bad or missing values fall back to level 0
export function formatUrl(view: ViewState): string;   // "?level=2&service=…&journey=…&stage=…"
```

Keys in this order: `level`, `service`, `journey`, `stage`, `element`, and only those the level uses (level 0: service; 1: + journey; 2: + stage; 3: + element). Ids must be ULIDs or they're dropped. The shell pushes a history entry when the level or focus changes, replaces it otherwise, and applies `goTo` on `popstate`.

### 7.6 Transitions

A level change cross-fades: the old level's layer, with its old camera, fades out while the new one fades in, over `--jm-fade` (160 ms). Then the canvas calls `endTransition`. With `prefers-reduced-motion: reduce` it calls it at once and nothing animates.

## 8. Interaction

### 8.1 Keyboard

When focus is inside the canvas:

| Key | Does |
| --- | --- |
| Arrows | Move the selection (8.2). At level 0, up and down move between journeys |
| Alt + arrows | Move the selected element one slot or cell (8.3): the keyboard way to do what dragging does |
| Enter | Zoom into the selection (7.4). At level 3, edit: focus the title field in the side panel |
| Esc | Cancel a drag or a new-element input if one is open, else zoom out one level |
| `+` / `=`, `-` | Zoom by 1.25 or 0.8 around the selection's centre, or the viewport's centre |
| N | New element in the selected cell, or after the selected element, at levels 1 and 2 (8.4) |
| Delete, Backspace | Ask to delete the selected element, stage or lane (8.5) |

Anywhere except inside a text field: Ctrl/Cmd + Z undoes, Ctrl/Cmd + Shift + Z and Ctrl + Y redo.

The canvas uses a roving tabindex: exactly one item is in the tab order (the selection, or the first stage header when nothing is selected), and arrows move DOM focus with the selection. Every focusable item has a role and an accessible name; a card's name includes its type and title, for example "Decision: Ready to go home?".

### 8.2 Selection moves

`moveSelection(snapshot, selection, direction)` in `src/editing/navigation.ts`, the same at levels 1 to 3 (at levels 2 and 3, moving into another stage changes the focus stage through `select`). A cell's **items** are its elements in slot order, or the cell itself when it's empty.

- **The answer** is the new selection, or `null` when it stays where it is ("no change" below, and when there is nothing to select at all). The caller keeps the current selection on `null`.
- **Nothing selected, the selection no longer exists, or a journey or segment:** the first stage header, else the first lane header, else nothing.
- **A cell that holds cards** (selected by clicking its padding) sits just before its first card: down goes to that card, up to the last item of the cell above, left and right to the first item of the neighbouring stage's cell.
- **An element or a cell** (index `i` among its cell's items): up → item `i − 1`, else the last item of the cell above, else the stage header. Down → item `i + 1`, else the first item of the cell below, else no change. Left → the item at `min(i, last)` in the same lane of the previous stage, else the lane header. Right → the same in the next stage, else no change.
- **A stage header:** down → the first item of its first lane's cell; left and right → the neighbouring stage header; up → no change.
- **A lane header:** up and down → the neighbouring lane header; right → the first item of the first stage's cell in that lane; left → no change.

`moveJourneySelection(journeyIds, selection, direction)`: up and down between journey rows at level 0; left and right no change; nothing selected → the first journey.

### 8.3 Element moves and commands

`src/editing/moves.ts`: `moveElementBy(snapshot, elementId, direction): Command | null`.

- Up: `slot − 1` in the cell; at slot 0, the end of the cell in the lane above (same stage); in the first lane, `null`.
- Down: `slot + 1`; at the last slot, slot 0 of the cell in the lane below; in the last lane, `null`.
- Left and right: the neighbouring stage, same lane, slot `min(slot, count of the target cell)`; at the edge, `null`.

It doesn't pre-check the agent lane rule; the model rejects the move and the app shows the message.

`src/editing/commands.ts` builds commands; the caller passes ids and times, so every builder is pure:

```ts
addElementCommand(input: { stageId: Id; laneId: Id; slot: number; title: string; type?: ElementType; id: Id; now: string; actor: Actor }): Command;
  // type 'action' by default; title trimmed; freshness { verifiedAt: now, verifiedBy: actor }
updateElementCommand(element: Element, patch: { title?: string; type?: ElementType; description?: string; ownerRole?: string }): Command | null;
  // only keys that differ; title trimmed; an empty description or owner role becomes null (removes it); null when nothing differs
moveElementCommand(elementId: Id, target: DropTarget): Command;
moveElementTo(snapshot: JourneySnapshot, elementId: Id, target: DropTarget): Command | null;  // null when it's where it already is
removeElementCommand(elementId: Id): Command;
linkCommand(input: { from: Id; to: Id; kind: Link['kind']; id: Id }): Command;
unlinkCommand(linkId: Id): Command;
verifyCommand(elementId: Id, now: string, actor: Actor): Command;
addStageCommand(input: { name: string; index: number; id: Id }): Command;            // intendedOutcome ''
renameStageCommand(stageId: Id, name: string): Command;
setIntendedOutcomeCommand(stageId: Id, text: string): Command;
moveStageCommand(stageId: Id, toIndex: number): Command;
addLaneCommand(input: { kind: LaneKind; name: string; index: number; id: Id }): Command;
moveLaneCommand(laneId: Id, toIndex: number): Command;
insertionPoint(snapshot: JourneySnapshot, selection: LayoutEntity | null): DropTarget | null;
  // element → its cell at slot + 1; cell → its cell at its count; anything else → null
```

`src/editing/removal.ts`: `describeRemoval(snapshot, entity): { title: string; message: string; confirmLabel: string; commands: Command[] } | null` for an element, stage or lane. The message counts what goes with it, for example `The stage "Return home" holds 4 elements and 1 outcome. Deleting it removes them too. You can undo this.` A stage or lane that holds anything gets `cascade: true`.

### 8.4 Adding

N opens a text input at the insertion point (`insertionPoint`), labelled "New element title". Enter sends `addElement` with a fresh id (`newId()`) and the current time; a blank title shows "Give the element a title." and keeps the input open. On success the new element is selected. Esc or leaving the input cancels it.

### 8.5 Deleting

Delete opens the confirmation dialog with `describeRemoval`'s text. Focus starts on Cancel. Confirm sends the commands; Esc or Cancel closes it with nothing sent, and focus goes back to the selection.

### 8.6 Pointer

- **Pan** by dragging empty canvas, by wheel or trackpad scrolling without a modifier, or with one finger.
- **Zoom** with Ctrl or Cmd + wheel (trackpad pinches arrive this way), `factor = exp(−deltaY × 0.002)`, or a two-finger pinch, around the pointer or the pinch centre.
- **Click** selects what's under the pointer (by hit testing in world coordinates, not by DOM targets); clicking empty space selects nothing. **Double-click** zooms one level deeper at the pointer, anchored there: `zoomAt` with a factor that just passes the level's top scale. At level 3, double-clicking the expanded card edits it, like Enter.
- **Drag** a card at levels 1 and 2: after 4 px of movement it follows the pointer as a ghost, and `dropIndicator` shows where it would land. On release, `dropTarget` gives the cell and slot, and `moveElementTo` sends the move. Outside every cell, or Esc, it goes back where it was and nothing is sent. So no drop can place an element outside a cell.

### 8.7 Errors

Every rejected command shows the server's message: next to the input or form it came from, or in the shell's status area for keyboard moves, drags, undo and redo. Redo can fail even when the button is enabled (`canRedo` only says there is an entry); the message says why.

## 9. Views

### 9.1 Shell

A top bar with the breadcrumb (Service › Journey › Stage › Element, each a button that calls `goTo`, the current one marked `aria-current`), Undo and Redo (disabled by the journey's undo state), Export (SVG and PNG, at levels 1 to 3), and the live status ("Live", or "Reconnecting…"). Below it, the canvas and, on the right, the side panel (360 px). A polite live region announces level changes ("Stage: Access care"). Before the first load: "Loading…"; when the server can't be reached: "Can't reach the local server. Start it with pnpm start."; with no services: "No services yet. Run pnpm seed to load the demo."

### 9.2 Level 0: service

One row per journey of the focus service: the journey's name and its counts ("5 stages · 27 elements"), a strip of its stages with each stage's health (an icon and a word as well as colour), and a summary with the journey's health, "Gaps: none yet" and "Decisions waiting: none" (gaps arrive in M3, decisions in M4). From M4 they show the counts: "Gaps: 3" and "Decisions waiting: 1", or "none" (DECISION-CONTRACT 6.6). A journey that is the child of another journey's element says so ("Blueprints one step of Frailty pathway (demo)").

### 9.3 Level 1: journey

The full grid. Stage headers show the name; lane headers the name and kind. Cards show the title (up to two lines, then an ellipsis), a mark for the type (decisions use the accent), and a small mark with a text alternative when the element is stale. Connectors for every link, styled by kind: flow solid, handoff dashed, escalation dotted, each with an arrowhead. The official line arrives with versions in M4, and overlays with their milestones (B32).

### 9.4 Level 2: stage

The focus stage across every lane. The stage header shows the name, the intended outcome, and the stage's outcomes (level and statement), clipped to fit. Full cards: title, type, owner role, the agent and its authority when bound, and freshness ("Verified 12 days ago by you", marked when stale). Connectors for links between elements of this stage; a card with links to other stages says how many ("2 links to other stages").

### 9.5 Level 3: element

Level 2's stage with the focus element's card expanded in place (`expandedCardHeight`), the other cards dimmed. The expanded card shows its header (title, type, owner, freshness) and the expanded body from `src/details`: the description, its evidence (strength, summary, source, date), the metrics of its stage's outcomes (latest value, target, health, "Synthetic demo data" when synthetic, a small trend line with a text alternative), and its history (from `fetchHistory`). Sections with nothing in them are left out; with nothing at all it says "No description, evidence or metrics yet." Branches and gaps touching it arrive in M3. The body scrolls inside the card.

### 9.6 Side panel

Shows the selection:

- **Element:** a form for title, type, description and owner role (Save sends only what changed; Reset); "Mark as verified"; its links in and out, each with a remove button, and a form to add one (target element grouped by stage, and kind); its evidence; its stage's outcomes; its history; "Delete element". The type list offers `Agent task` only when the element has an agent binding, and says why otherwise.
- **Stage:** name and intended outcome (editable), its outcomes, move left and right, add a stage before or after, "Delete stage".
- **Lane:** name and kind, move up and down, add a lane below (kind and name), "Delete lane". Lanes have no rename command.
- **Cell:** where it is, and "Add element here" (title and type).
- **Journey, or nothing selected:** the journey's name and counts, its purpose (identity, intent, operations, hard limits) when it has one, and its lint warnings under "Checks".

Errors from a form show inside it, in an `role="alert"` region.

## 10. Export

Client-side, in `src/export/`. Both formats draw the journey at level 1 metrics: stage and lane headers, cells, cards with titles, connectors with arrowheads by kind.

```ts
export function buildJourneySvg(input: { snapshot: JourneySnapshot; layout: GridLayout; connectors: Connector[]; fontCss?: string }): string;
export function loadFontCss(): Promise<string>;          // @font-face rules with the bundled woff2 files as data URLs
export function svgToPng(svg: string, scale?: number): Promise<Blob>;  // default scale 2, via an <img> and a canvas
export function downloadBlob(blob: Blob, filename: string): void;
export function exportFilename(journeyName: string, extension: 'svg' | 'png'): string; // "frailty-pathway-demo.svg"; accents folded first ("på Ærø" → "pa-aero")
```

- The SVG is self-contained: `xmlns`, `width`, `height` and `viewBox` from `layout.bounds`, a `<title>` with the journey's name, the fonts inline, every colour written out (no CSS variables). Text is escaped. Card titles wrap to two lines by an estimated character width (0.56 em at the card's font size) and end with an ellipsis; each card also has a `<title>` with the full text. The same input gives the same string.
- Fonts come from the app's own bundled files, read with `fetch` on the same origin, so export makes no outbound call.

## 11. Testing

- **Unit and component tests** go next to their code (`*.test.ts`, `*.test.tsx`) and run in `pnpm test`. Pure modules test every rule in this contract; property tests (fast-check) cover the layout (4.3, 4.6, 4.7) and the anchor rule (7.3). Components use Testing Library with the seed state from `src/test/seed-state.ts`.
- **End to end** in `apps/web/e2e/`, run by `pnpm test:e2e` (B29). A fixture starts a fresh server per test with `startServer` on port 0, an in-memory store loaded with `loadSeed`, and the built web app, so tests never share state. Tests fail on any console error, any CSP violation, and any request to a host other than the app's own.
- **The M1 gate**, each criterion with its proof:

| Criterion | Proven by |
| --- | --- |
| No edit can place an element outside a cell | Layout properties (every card inside its cell, at every level); `dropTarget` returns a valid slot or nothing for any point; end to end: drags to many points (inside cells, on headers, in gutters, outside the grid) and Alt + arrow moves at every edge, after each of which every card's DOM box is inside its cell's DOM box, matches the layout within 1 px, and the server's draft passes `checkInvariants` |
| Zooming from service to element keeps the focused element in place | Anchor property tests (7.3) over random layouts and pointer positions; end to end: Ctrl + wheel from level 0 to 3 over a segment, then a card, measuring the anchored entity's DOM box before and after each change (within 1 px), and Enter and Esc keeping the centre |
| Undo restores the exact previous state | Server tests: write, undo, and the state deep-equals the state before (also through redo and reopening); end to end: edits in the UI (drag, add, edit, delete), Ctrl + Z each, and `/api/state`'s draft deep-equals the draft before |
| A command sent to the API from outside appears on the grid within a second | End to end: a command posted from the test process (not the page), five times, each visible on the grid in under 1,000 ms |

Plus axe checks with no violations (WCAG 2.2 AA rules) on levels 0 to 3, the side panel and the confirmation dialog, and one keyboard-only run through grid editing: select, add with N, zoom in with Enter, edit and save, zoom out with Esc, move with Alt + arrows, delete with confirmation, undo.
