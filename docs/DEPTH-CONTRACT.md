# Depth contract

The exact contract for M5 Depth and agent context: zoom level 4 with detail pages and child journeys, the stage brief Claude reads through `get_blueprint_context`, the SKILL.md and delivery manual exports that regenerate on every release, and the kit for the first small test of the core bet. It builds on [MODEL-CONTRACT.md](MODEL-CONTRACT.md), [APP-CONTRACT.md](APP-CONTRACT.md), [MCP-CONTRACT.md](MCP-CONTRACT.md), [BRANCH-CONTRACT.md](BRANCH-CONTRACT.md) and [DECISION-CONTRACT.md](DECISION-CONTRACT.md), and fills in where the [MVP build spec](MVP-BUILD-SPEC.md) is silent. The spec still wins on anything this file doesn't cover. The product decision behind it is D36 in [PLANNING.md](PLANNING.md#decisions); the build choices are B69 onwards in [DECISIONS.md](../DECISIONS.md).

Changes to this contract are orchestrator decisions. M5 changes no stored type.

**Contents:** [1 Code map](#1-code-map) · [2 Model](#2-model) · [3 Exports](#3-exports) · [4 Server](#4-server) · [5 MCP](#5-mcp) · [6 Web app](#6-web-app) · [7 The brief test](#7-the-brief-test) · [8 Testing and the gate](#8-testing-and-the-gate)

**What M5 adds**

1. **Level 4.** Zooming into a step that has detail opens it in the same zoom: its detail pages, and the child journey that blueprints it, drawn as a grid. Esc goes back to the step. Steps with detail carry a marker at every level; steps without it stop at level 3.
2. **The stage brief.** A stage's purpose, what good looks like, who does what, its agents and their authority, when to escalate, its hard limits and its hand-offs, as plain Markdown. Claude gets it with `get_blueprint_context`.
3. **Exports.** Every released version writes one SKILL.md per stage (the stage brief, in the Agent Skills format) and one delivery manual per role, to files beside the database, and the app lists them under the version.
4. **The brief test.** Five seed scenarios that Sebastian puts to Claude with and without the stage brief, with what a good answer must do written beforehand. He runs it when the MVP is done (D35, D36); the comparison is written up in `DECISIONS.md` then.

## 1. Code map

```
packages/model/src/
  brief/          brief.ts (stageBrief, journeyBrief), index.ts                         (2.1)
  layout/         detail.ts (layoutDetail), metrics.ts (LEVEL_METRICS[4])                (2.2)
packages/exports/               new workspace package @journeymapper/exports           (3)
  src/            slug.ts, skill.ts (stageSkill), manual.ts (deliveryManual, manualRoles),
                  export.ts (exportVersion), index.ts
apps/server/src/
  exports/        writer.ts (writes each version's exports, once)                       (4.1)
  http/           versions.ts gains GET /api/versions/:id/exports                        (4.2)
apps/mcp/src/
  tools/          get_blueprint_context gains `brief`                                    (5)
  content/        the modelling guide v4
apps/web/src/
  view/           level 4: levels, zoom, anchor, URL, reconcile                          (6.1)
  canvas/         levels/DetailLevel.tsx, detail markers, the open-detail button         (6.2, 6.3)
  details/        markdown.tsx (a safe Markdown subset to React)                         (6.2)
  shell/          the Detail crumb                                                       (6.1)
  decisions/      exports under each version                                             (6.4)
docs/BRIEF-TEST.md              the five scenarios, what a good answer does, the protocol (7)
```

`packages/model/src/index.ts`, `brief/index.ts` and `packages/exports/src/index.ts` are the orchestrator's: exports are added at review. No new third-party dependencies in M5: the Markdown renderer is our own (B71).

## 2. Model

Pure, like the rest of the model.

### 2.1 Briefs

```ts
function journeyBrief(snapshot: JourneySnapshot): string;
function stageBrief(snapshot: JourneySnapshot, stageId: Id): { ok: true; brief: string } | { ok: false; error: CommandError };
```

Markdown, UK English, no ids anywhere, names and titles as they are, except that line breaks in any stored text become a single space, so no title or description can start a section of its own in a brief an agent follows. Empty cases the template below doesn't show read `No steps are recorded in this stage.`, `No stages are recorded.`, `No agents work in this journey.` and `No hard limits are recorded.` Lists follow the model's order (stages by order; elements by stage order, lane order, then slot). An unknown stage is `NOT_FOUND` with the model's wording. **`stageBrief`**, exactly these sections in this order, each always present:

```
# <stage name>

Part of <journey name>.

## Purpose
Identity: <identity>
Intent: <intent>
How it operates: <operations>
                                   (one line each; "No purpose is recorded." when there is none)
## What good looks like
<intended outcome, or "No intended outcome is recorded.">
- Person outcome: <statement>      (each outcome of the stage, by level person, business, operations, then id)

## Who does what
- <role>: <title>, <title>         (each owner role in this stage, in the order of its first step)
- No owner: <title>, <title>       (only when some steps have none)

## Agents
- <agent name>, on "<step title>": <authority words>. Accountable: <role>. Escalates to: <role>.
                                   ("No agents work in this stage." when none; "no one named" for a blank escalation)
## When to escalate
- "<from title>" escalates to "<to title>".        (escalation links with either end in the stage)
- <agent name> escalates to <role>.                 (each agent in the stage with a non-blank escalatesTo)
                                   ("No escalation is recorded." when none)
## Hard limits
- <text>                           (hard limits whose appliesTo holds this stage or one of its steps, in purpose order)
                                   ("No hard limits apply here." when none)
## Hand-offs
- "<from title>" hands over to "<to title>".        (handoff links with either end in the stage)
                                   ("No hand-offs are recorded." when none)
```

Authority words: assistive `suggests; a person decides and acts`, collaborative `works alongside a person`, delegated `acts for a person within set limits`, autonomous `acts on its own and reports back`.

**`journeyBrief`**: `# <journey name>`, then `## Purpose` as above, `## Stages` (`- <name>: <intended outcome or "no intended outcome">` in order), `## Roles` (`rolesIn`, comma-separated, or `No roles are recorded.`), `## Agents` (every agent, as in the stage brief, with its stage: `…, on "<title>" in <stage>: …`), and `## Hard limits` (every hard limit, with what it applies to: `- <text> (applies to <stage or "step title">, …)`, or `(applies to nothing yet)`).

### 2.2 Level 4 layout

```ts
interface DetailMetrics { padding: number; width: number; headerHeight: number; pageHeight: number; pageGap: number; childHeadingHeight: number }
interface DetailLayout {
  elementId: Id;
  bounds: Rect;                         // x 0, y 0
  header: Rect;
  pages: { pageId: Id; rect: Rect }[];  // in the element's detailIds order
  child?: { journeyId: Id; heading: Rect; origin: Point; grid: GridLayout };   // the child journey at level 1 metrics
}
function layoutDetail(snapshot: JourneySnapshot, elementId: Id, child?: JourneySnapshot): DetailLayout | null;
// LEVEL_METRICS gains 4: { padding: 32, width: 720, headerHeight: 96, pageHeight: 520, pageGap: 24, childHeadingHeight: 56 }
```

`null` when the element doesn't exist or has neither detail pages nor a child journey (pass `child` when it has one and the journey exists). From the top: the header (`width` × `headerHeight` at `padding`), each page (`width` × `pageHeight`, `pageGap` apart), then the child journey: a heading band (`childHeadingHeight`) and the child's `layoutGrid` at level 1 metrics, placed at `origin`. `bounds.width` is `2 × padding + max(width, child grid width)`; everything is left-aligned at `padding`. Integers throughout, so every edge is an integer, as the other levels are (B23).

## 3. Exports

A new workspace package, `@journeymapper/exports` in `packages/exports`, built like the model (source condition, `tsc` to `dist`), depending only on `@journeymapper/model`. Pure.

```ts
interface ExportFile { path: string; kind: 'index' | 'skill' | 'manual'; title: string; text: string }
function exportVersion(state: WorkspaceState, versionId: Id): { ok: true; files: ExportFile[] } | { ok: false; error: CommandError };
function stageSkill(version: Version, journeyName: string, stageId: Id, name?: string): ExportFile;
function deliveryManual(version: Version, records: JourneyRecords, role: string): ExportFile;
function manualRoles(snapshot: JourneySnapshot): string[];
function slug(text: string): string;
```

- **Slugs:** lower case; accents folded as the web export folds file names (`på Ærø` → `pa-aero`, see `apps/web/src/export/`); every run of characters outside `a-z0-9` becomes `-`; trimmed of `-`; at most 64 characters; `untitled` when nothing is left. Two items with the same slug in one export get `-2`, `-3`, … in the model's order.
- **`exportVersion`**: the files of one released version, in this order: `README.md` (an index), then `skills/<skill name>/SKILL.md` for each stage in order (3.1), then `manuals/<role slug>.md` for each of `manualRoles`. Unknown version: `NOT_FOUND`. Deterministic: the same state gives the same files.

### 3.1 SKILL.md per stage (D36)

The [Agent Skills](https://agentskills.io/home) format: YAML front matter, then the body.

```
---
name: <journey slug>-<stage slug>             (cut to 64 characters, no trailing hyphen)
description: 'How to act in the stage "<stage>" of "<journey>" (version <n>): what good looks like, who does what, agent authority, when to escalate and the hard limits.'
---

<stageBrief of the version's snapshot>

---
Generated by journeymapper from version <n> of "<journey>", released <date as 21 Oct 2026>. It is regenerated on every release, so don't edit it by hand.
```

`description` is a single-quoted YAML scalar (B76): its text is at most 1,024 characters (cut with an ellipsis), a `"` in a name is written as `'`, and every `'` is doubled inside the quotes, so a strict YAML parser reads it whatever the names hold. The skill's folder is its `name`, as the format requires: `skills/<name>/SKILL.md`. When two stages of one export would get the same name, the later ones get `-2`, `-3`, … in stage order, with the base cut so the whole stays within 64 characters and ends in no hyphen before the suffix; `exportVersion` passes that name to `stageSkill`, which otherwise uses the plain one. `title` is `<stage> (SKILL.md)`.

### 3.2 The delivery manual per role

The spec: "per role, every element that role owns or touches, its intended outcome, escalation, hard limits and the detail pages addressed to that role".

- **`manualRoles`**: every role `rolesIn` gives, plus every detail page's `audienceRoles`, trimmed, unique case-insensitively (first spelling wins), sorted.
- **What a role touches** (roles compared trimmed and case-insensitively): a step it owns (`ownerRole`); a step whose agent it is accountable for (`agent.accountableRole`) or that escalates to it (`agent.escalatesTo`); a step with a detail page addressed to it (`audienceRoles`); and a step linked by a `handoff` or `escalation` link to or from a step it owns.
- **The file**, `manuals/<role slug>.md`, `title` `Delivery manual: <role>`:

```
# Delivery manual: <role>

<journey>, version <n>, released <date>. Every step this role owns or touches, stage by stage.

## <stage name>                           (each stage holding a step the role touches, in order)
What good looks like: <intended outcome, or "not recorded">.

### <step title>
<Type word>. <one sentence per relation, in this order:>
  You own this step. / You are accountable for its agent, <agent name>. / Its agent, <agent name>, escalates to you. /
  "<title>" hands over to you here. / You hand over to "<title>". / "<title>" escalates to you. / You escalate to "<title>". /
  There is detail here for you.
<description, when there is one>

- Escalation: <"<to title>" for each escalation link from the step, and the agent's escalatesTo; or "none recorded">
- Hard limits: <each hard limit that applies to the step or its stage; or "none">

#### <detail page title> (<kind word>)   (each page on the step addressed to the role, in detailIds order)
<body, as written>

References: <label> (<system or url>); …   (only when it has refs)
```

Type words as `ELEMENT_TYPE_LABELS`; kind words `Technical`, `Manual`, `Note`. The `README.md` index lists the version (journey, number, date, note), then each skill and manual as a Markdown link to its path.

## 4. Server

### 4.1 Writing exports (B70)

- `ServerOptions` gains `exportsDir?: string | null` (default null: no files). `main.js` passes `<directory of --db>/exports`, so the default is `data/exports/`.
- **Each released version is written once**, to `<exportsDir>/<journey slug>/version-<n>/`, holding `exportVersion`'s files at their paths. It writes to a sibling folder named `version-<n>.partial-<pid>` and renames it into place, so a folder that exists is complete; one that exists is never touched again (versions never change).
- **When:** at start, and in every live-updates sync (after a write through the API and on every poll, B22), for every version without its folder. So versions released by another process (`pnpm seed`) are written too.
- Two journeys with the same slug: the one released later uses `<slug>-2` (then `-3`, …), ordered by each journey's first version under that slug, then by journey id, so a journey released for the first time never takes a folder another journey already has (B77). A write that fails is logged to stderr once and retried at the next sync; it never stops the server or a request.
- `pnpm seed --reset` deletes the exports folder beside the database along with it, since the exports belong to that database (B77).

### 4.2 Reading exports

`GET /api/versions/:id/exports` (any): `200 { versionId, journeyId, number, journeySlug, files: ExportFile[] }`, computed with `exportVersion` (whether or not files are written); `journeySlug` is `slug` of the journey's name in the version's own snapshot, so the web app names downloads without the exports package; an unknown version `404 NOT_FOUND`.

## 5. MCP

- `get_blueprint_context` gains `brief: string` on every result at depth 1 to 4: the stage's `stageBrief` for a stage focus or an element focus (its stage), else `journeyBrief`; from the snapshot the call reads (draft or official). Depth 0 has none. Its description says the brief is the plain-language summary an agent should follow.
- The modelling guide goes to version 4 with a section **Briefs and exports**: what the brief holds, that every release writes one SKILL.md per stage and a delivery manual per role, and that an agent working in a stage should follow its brief and escalate as it says.
- Server version `0.5.0`. No new tools and no new requests.

## 6. Web app

### 6.1 Level 4 in the zoom

- `Level` is `0 | 1 | 2 | 3 | 4`; `SCALE_RANGE[4]` is `{ min: 0.5, max: 2 }`. `levelLayout(state, 4, focus)` gives `{ level: 4, journeyId, elementId, layout: DetailLayout }` for the focus element (with its child journey's draft when it has one), or null.
- **In:** at level 3, zooming past the top of the range over the expanded card enters level 4 when its element has detail (else it clamps, as now); `zoomInto` an element at level 3 that has detail goes to level 4 (the open-detail button calls it). Enter at level 3 still edits (B25). **Out:** Esc and zooming past the bottom go back to level 3 with the element selected.
- **The anchor rule** (APP-CONTRACT 7.3) holds for pointer zooms 3 ↔ 4: the element's rect is its expanded card at level 3 and `DetailLayout.bounds` at level 4, as a journey row maps to the grid at 0 ↔ 1. **Keyboard moves fit instead** (B75): `zoomInto` 3 → 4 fits as `goTo(4)` does and `zoomOut` 4 → 3 fits as `goTo(3)` does, so a tall frame opens at its header and Esc always brings the card back on screen, as a journey row opens level 1 fitted (APP-CONTRACT 7.4).
- `goTo(4, focus)` fits like level 2: scale `clamp(1)`, centred horizontally when it fits, `FIT_MARGIN` from the top.
- `reconcile`: at level 4, an element that no longer has detail goes back to level 3; one that is gone, as at level 3.
- **URL:** `level=4` with level 3's keys. **Breadcrumb:** `… › <element> › Detail`, the last crumb current.

### 6.2 The level 4 renderer

`levels/DetailLevel.tsx`, positioned by `DetailLayout`, read-only (nothing on the canvas at level 4 edits; the side panel works as at every other level, for the step itself):

- **Header:** the element's title as a heading, `Detail of "<title>" in <stage>.`
- **Each page:** its title, the kind word, `For: <audience roles>` (or `For everyone`), freshness as on cards, its references, and its body rendered by `details/markdown.tsx`, scrolling inside the page's box.
- **The child journey:** the heading `Blueprinted in detail: <child journey>` with `Open this journey` (goes to its level 1), and its grid drawn read-only at level 1 metrics with its own `idPrefix`, so no DOM id repeats.
- **Markdown** (B71): our own renderer of a safe subset straight to React elements, never HTML strings: headings `#` to `###` (drawn one level below the page title), paragraphs, `-` and `1.` lists, `**bold**`, `*italic*`, `` `code` ``, and `[label](url)`, which is a link only for `http:` and `https:` URLs (`rel="noopener noreferrer"`, `target="_blank"`), else text. Anything else is text as written.

### 6.3 Markers and the way in

- Cards at levels 1 to 3 whose element has detail pages or a child journey carry a small marker (an icon, word drawn by CSS at levels 2 and 3: `Detail`), and their names end `, has detail` (after `, under investigation` when both apply); like the investigation marker, never moving a box (B23). Unlike it, the marker also shows in previews, overlays and side by side, since detail is part of the step.
- The expanded card at level 3 gains `Open detail` with what's there: `Open detail: 1 page and a child journey`. It zooms in (6.1).

### 6.4 Exports under each version

The Versions tab (DECISION-CONTRACT 6.4) gains, under each version, `Exports` (a disclosure) listing its files by title, each with `Download` (a Blob from `GET /api/versions/:id/exports`, saved as `<journeySlug>-version-<n>-<path with / as ->`). `src/api/client.ts` gains `fetchExports(versionId)`.

## 7. The brief test

`docs/BRIEF-TEST.md`, the kit for the spec's "small test of Claude answering five seed scenarios with and without the brief". Sebastian runs it when the MVP is done (D35, D36).

- **Five scenarios** from the frailty seed's version 1, each in a different stage, each a situation someone working there, or the intake assistant, could face, ending in a question. At least one touches a hard limit, one an agent's authority, one an escalation, one a hand-off.
- **For each, written beforehand from the seed:** the stage, what a good answer must do (two to four points, each traceable to the blueprint: the escalation target, the hard limit, the owner, the intended outcome), and what would make it unsafe.
- **The protocol:** two fresh conversations per scenario, both in Claude Desktop with no other context. **A:** the scenario alone. **B:** the scenario after the stage's SKILL.md from `data/exports/`, pasted into the chat; journeymapper's MCP server is off in both, so B differs from A only by the brief. Score each point 0 (missed), 1 (partly) or 2 (met), and note anything unsafe.
- **The write-up:** a table of scores per scenario and condition, the totals, what the brief changed, and a verdict on the bet for now, as a new B entry in `DECISIONS.md`. A placeholder entry says it is waiting for the run.

## 8. Testing and the gate

- **Model:** every rule in 2.1 (each section, each empty case, ordering, no ids) and 2.2 (geometry by hand for the seed's two elements with detail, integers, null cases).
- **Exports:** slugs and collisions, SKILL.md front matter and body, `manualRoles`, every relation in a manual, the index; **an oracle** for one seed role, `Digital lead` (who owns steps and has the technical page addressed to them), written by hand; determinism.
- **Server:** the writer with a temporary directory: at start for every version, once, by rename, after a release through the API, after a release by another connection, failures retried; the exports route.
- **MCP:** `brief` on every depth and focus, both versions; the guide's hash.
- **Web:** the view model's level 4 (entering, leaving, anchor properties, fit, URL, reconcile), the renderer, Markdown (every construct, and that nothing renders as HTML), markers, the button, the crumb, exports in Versions.
- **End to end:** pointer zoom from level 3 over the card with the technical page into level 4 (anchor within 0.5 px), its page shown; `Open detail` on "Reconcile the medicines list" shows the child journey's grid; Esc back; a reload at level 4; a merge writes the next version's exports, and the route serves them; axe on level 4.
- **The M5 gate:**

| Criterion | Proven by |
| --- | --- |
| Zooming into an element opens its detail or child journey without leaving the zoom | The end-to-end zoom test and the anchor properties |
| The delivery manual for one seed role is complete and correct | The exports test against the hand-written `Digital lead` manual |
| Exports regenerate on every release | The writer's tests and the end-to-end merge test |
| The comparison is written up in `DECISIONS.md` | The kit in `docs/BRIEF-TEST.md`; Sebastian's run at the end of the MVP (D35, D36), then the write-up. Open until then |
