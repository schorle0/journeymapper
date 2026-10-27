# Visual contract (M8)

The exact contract for M8, the visual design: the cleaner design on Sebastian's design system, pictures drawn from recipes, the four lines, feelings on the blueprint, step status and touchpoints, and the blueprint on a phone. Sebastian's choices are D39, D40, D41, D44 and D45 in [PLANNING.md](PLANNING.md), shaped over seven rounds on the design canvas (https://claude.ai/artifact/P3iz87eCj5Z7kUNXm7mLex). Build choices are B90 onwards in [DECISIONS.md](../DECISIONS.md). Earlier contracts still hold, especially [MODEL-CONTRACT.md](MODEL-CONTRACT.md) for commands, [APP-CONTRACT.md](APP-CONTRACT.md) for the app, [MCP-CONTRACT.md](MCP-CONTRACT.md) for tools, [DEPTH-CONTRACT.md](DEPTH-CONTRACT.md) for briefs and exports, and [PACKAGING-CONTRACT.md](PACKAGING-CONTRACT.md) for the backup and the network check.

Lived journeys, personas, the storyboard and expanded views, and capture on a phone are M9 (D42, D44), not here. Designed alternative paths (D45) come after M9.

M8's gate:

1. The blueprint looks like the approved mock-up (rounds 4 to 7): neutral surfaces, the design system's type, the four lines drawn from lane kinds, the feeling row and the touchpoint row, step status, and one marker on a card.
2. Any step can carry a picture, either a scene drawn on this computer from a recipe or an image someone adds, each with a description, with undo; Claude can write a recipe through a suggestion, using a vocabulary it can read.
3. Steps in a person lane can carry a feeling (a score, a word, the person's words, what it rests on), shown in the feeling row as faces and words joined by a curve; a picture's expression follows its step's feeling.
4. Steps carry a status, with a view that hides what isn't in use; touchpoints are a registry placed on steps, shown in a row, and choosing one shows every step that uses it.
5. The blueprint reads on a phone one stage at a time, with no sideways scroll from 320 px and touch targets of 44 px.
6. The demo shows all of it with its drawn pictures, and nothing reaches outside the computer: `pnpm check:network` passes.

## 1. Code map

```
packages/model/src/
  types.ts, schemas/        Picture, Feeling, StepStatus, Touchpoint, CastMember; snapshot additions  (2.1)
  apply/, invariants.ts     updateElement's new fields; touchpoint and cast commands                (2.2)
  suggestions/describe.ts   their lines                                                             (2.2)
  diff*.ts, impact.ts       the new fields and entities compared and described                      (2.3)
  lint.ts, audit.ts         step-at-risk                                                            (2.4)
  context/, brief/          the new fields for Claude and in the stage brief                        (2.5)
  layout/                   picture frames, the lines, the feeling and touchpoint rows, the filter  (5.2)
packages/scenes/            NEW: the picture kit (recipes, vocabulary, cache keys, drawing)         (3)
packages/exports/src/       the manual's new lines                                                  (2.5)
apps/server/src/            pictures and drawn pictures stored; routes; backup                      (4)
apps/mcp/src/               get_picture_kit, get_picture, draw_pictures, guide v6, 0.7.0             (6)
apps/web/src/
  styles/                   the design system's tokens and type                                     (5.1)
  canvas/, shell/, view/    the redesigned grid, top bar and toolbar, the status filter              (5.2, 5.3)
  pictures/                 NEW: drawing in a worker, the cache, PictureFrame                       (5.4)
  panel/, details/          Picture, Feeling, Status and Touchpoints sections; registry and cast    (5.5)
  export/                   the new rows and pictures in SVG and PNG                                (5.6)
  phone/                    NEW: the blueprint on a phone                                           (7)
seed/                       cast, recipes, feelings, statuses, touchpoints, drawn pictures           (8)
```

## 2. The model (D40, D41, D45: data model changes)

### 2.1 Types

```ts
// Added to Element:
//   picture?: Picture;
//   feeling?: Feeling;
//   status?: StepStatus;      // absent means 'live'
//   plannedFor?: string;      // only with status 'planned': non-blank, one line, at most 40 characters ("Q1 2027")
//   touchpointIds?: Id[];     // placed touchpoints, in the order shown; present only when non-empty

type Picture =
  | { kind: 'scene'; recipe: SceneRecipe; description: string }   // drawn on this computer by packages/scenes
  | { kind: 'image'; imageId: string; description: string };     // an image someone added; imageId is the
                                                                  // SHA-256 of its bytes, in lower-case hex
// description: non-blank, at most 300 characters: what the picture shows, read by screen readers and agents

interface Feeling {
  score: -2 | -1 | 0 | 1 | 2;   // very bad, bad, neutral, good, very good
  word: string;                 // non-blank, one line, at most 40 characters: "Anxious"
  quote?: string;               // non-blank, at most 280 characters: the person's own words
  basis: EvidenceStrength;      // 'assumption' shows as assumed
}

type StepStatus = 'proposed' | 'planned' | 'built' | 'live' | 'atRisk' | 'retired';

interface Touchpoint {
  id: Id;
  name: string;                 // non-blank, one line, at most 80 characters; unique in the journey, ignoring case
  kind: 'channel' | 'system' | 'document' | 'place' | 'device';
  description?: string;         // non-blank, at most 300 characters
  ownerRole?: string;           // non-blank, one line, at most 100 characters
}

interface CastMember {          // a person who appears in the journey's pictures
  id: Id;
  name: string;                 // non-blank, one line, at most 60 characters: "Grace"
  role: string;                 // non-blank, one line, at most 100 characters: "Older person"
  look: Record<string, unknown>; // the kit's appearance fields (3.2); a JSON object, at most 2,000 characters as JSON
}

// SceneRecipe is the kit's recipe (3.2). The model checks only its shape: a JSON object with `v: 1`,
// a `setting` object with a string `kind`, a `people` array whose `who` values are ids in the
// snapshot's cast, a `props` array, and at most 8,000 characters as JSON. The kit checks the vocabulary.

// Added to JourneySnapshot:
//   touchpoints?: Record<Id, Touchpoint>;   // present only when non-empty
//   cast?: Record<Id, CastMember>;          // present only when non-empty
```

The build spec's data model gains these lines. Older snapshots have none of them and stay valid. A feeling may sit on any step (B95), but the app shows the feeling row and the Feeling section for person lanes only.

### 2.2 Commands

| Command | Payload | Errors | Effect | Inverse |
| --- | --- | --- | --- | --- |
| `updateElement` | its existing patch, plus `picture?: Picture \| null`, `feeling?: Feeling \| null`, `status?: StepStatus \| null` (`null` means live), `plannedFor?: string \| null`, `touchpointIds?: Id[] \| null`; `null` removes | as today, plus `NOT_FOUND` for an unknown touchpoint id or a recipe's unknown cast id; `INVALID_VALUE` for `plannedFor` on a step whose status (after the patch) isn't `planned`, or a repeated touchpoint id | Set the fields; setting a status other than `planned` removes `plannedFor` | `updateElement` with the old values |
| `addTouchpoint` | `touchpoint: Touchpoint` | `DUPLICATE_ID`; `DUPLICATE_NAME` for a name already used, ignoring case | Add it | `removeTouchpoint` |
| `updateTouchpoint` | `touchpointId, patch: { name?, kind?, description?: string \| null, ownerRole?: string \| null }`, at least one key | `NOT_FOUND`; `DUPLICATE_NAME` | Set fields | `updateTouchpoint` with the old values |
| `removeTouchpoint` | `touchpointId` | `NOT_FOUND`; `IN_USE` while any step places it (the message names them) | Remove it | `addTouchpoint` |
| `addCastMember` | `member: CastMember` | `DUPLICATE_ID` | Add it | `removeCastMember` |
| `updateCastMember` | `memberId, patch: { name?, role?, look? }`, at least one key | `NOT_FOUND` | Set fields | `updateCastMember` with the old values |
| `removeCastMember` | `memberId` | `NOT_FOUND`; `IN_USE` while any recipe names them | Remove them | `addCastMember` |

- If the model has no `INVALID_VALUE`, `DUPLICATE_NAME` or `IN_USE` code, add them beside the existing codes; reuse an existing code where one already means the same.
- `addElement` may carry the new fields, checked as `updateElement` checks them. `removeElement`'s inverse carries them as they were.
- All are blueprint commands: Claude may use them in `suggest_changes`, `record_branch` and `propose_change`, and they diff, branch and merge like any other. The server refuses a command naming an `imageId` it doesn't hold (4.2).
- Each emits a `changed` event for its element, or a journey-level event for touchpoints and cast, as other journey-level commands do.
- **Describe**, quoting with single quotes and cutting long text as every other line does (MCP-CONTRACT 3.4), scores written `-2`, `-1`, `0`, `+1`, `+2`:
  - picture: `Draw a picture for '<step>': <description>` (a scene), `Add an image to '<step>': <description>`, `Remove the picture from '<step>'`;
  - feeling: `Record that the person feels '<word>' (<score>) at '<step>'`, `Remove the feeling from '<step>'`;
  - status: `Mark '<step>' as <proposed | planned | built | live | at risk | retired>`, with ` for <plannedFor>` when planned;
  - touchpoints: `Place '<name>', '<name>' on '<step>'`, `Remove the touchpoints from '<step>'`;
  - `Add the touchpoint '<name>' (<kind>)`, `Change the touchpoint '<name>'`, `Remove the touchpoint '<name>'`;
  - `Add '<name>' (<role>) to the cast`, `Change '<name>' in the cast`, `Remove '<name>' from the cast`.
  A patch touching several fields gives one line per field, as the existing `updateElement` lines do.

### 2.3 Diff and impact

The new element fields compare deeply: an element whose picture, feeling, status, plannedFor or touchpoints differ is `changed`. Touchpoints and cast members are new entity kinds in the diff (added, removed, changed), in `diffToCommands` and in the impact summary: `Feelings changed at "<step>"`, `Touchpoints: 1 added, 1 changed`, `Cast: 1 added`. Their round trips hold as for every other entity.

### 2.4 Lint and audit

A new lint rule `step-at-risk` warns on every step whose status is `atRisk` (target: the element; message: `"<step>" is at risk.`). It joins `LINT_RULES` after the existing rules and the audit's tier 2, with the fix sentence `Find out why, and open an investigation if it needs one.`

### 2.5 For Claude, in the brief and in the manual

- **`get_blueprint_context`:** from depth 2, each element gains `picture?: { kind, description }`, `feeling?: Feeling`, `status` (always, `live` when absent), `plannedFor?` and `touchpoints: string[]` (names). The journey gains `touchpoints: Touchpoint[]` and `cast: { id, name, role }[]` from depth 1.
- **Stage brief:** three new sections after `## Sources`, each one line per step in the brief's step order, so no existing line changes (B100):
  - `## Status`: `- "<step>": <status>` for every step that isn't live, with `, <plannedFor>` after `planned`; empty: `Every step is live.`
  - `## Touchpoints`: `- "<step>": <name>; <name>` in the step's own order (unknown ids skipped); empty: `No touchpoints are recorded.`
  - `## Feelings`: `- "<step>": <word> (<score>), <basis>; "<quote>"` (no quote part when there's none); empty: `No feelings are recorded.`
  - Status words: proposed, planned, built, at risk, retired. Scores `-2`, `-1`, `0`, `+1`, `+2`. Basis words: `assumed` for `assumption`, the others as stored. Stored text goes through `oneLine`.
  - `SKILL.md` follows; the MCP guide's section list and its drift test follow.
- **Delivery manual:** each step block gains `- Status: <status>` (only when not live), `- Touchpoints: <names>` (joined with `; `) or `- Touchpoints: none`, `- Picture: <description>` when it has one, and, for steps with a feeling, `- How the person feels: <word> (<score>), <basis>`.

## 3. The picture kit: `packages/scenes` (D40)

A new workspace package, ported to strict TypeScript from the three.js kit the M8 picture tests proved (version 1.2.0, in the session's scratchpad; its renders on the canvas are the reference for how pictures should look). One dependency: `three` (MIT), at the version the tests used.

### 3.1 Two halves

- **`@journeymapper/scenes/recipe`**, pure and without `three`, so the server, the MCP server and the model's tests can import it: the recipe types, `validateRecipe(recipe, cast): RecipeIssue[]` (empty when it can be drawn; each issue a plain sentence that names the value and what the kit knows), `describeKit(): KitVocabulary` (settings with their spots and which relations each allows, poses, actions and what each brings, props, expressions, facings, framings, lights, bubbles, the cast's look fields, and a JSON Schema for a recipe), `expressionFor(score)` (`-2` upset, `-1` worried, `0` neutral, `+1` content, `+2` happy), and `renderKey(input): Promise<string>`, the SHA-256 (lower-case hex, through WebCrypto) of a stable serialisation of the recipe, the cast members it names, the expression the step's feeling gives, the framing, the size and `KIT_VERSION`.
- **`@journeymapper/scenes/render`**, browser only: builds the scene with `three` and draws it with the kit's soft accumulated lighting into a canvas, `drawScene(canvas, input): Promise<void>`, deterministic for the same input on the same machine.

### 3.2 The recipe

Version 1 as the picture tests settled it: `setting: { kind, light?, time?, door?, … }`, `framing: 'close' | 'diorama'`, `subject?` (the cast id whose step this is), `people: { who, at, pose?, action?, toward?, target?, show?, expression?, holds?, wears?, without?, bubble?, device? }[]`, `props: { kind, on | against | at, … }[]`. `setting.time: "18:40"` sets both the light and any clock. Cast looks carry the kit's appearance fields (skin, hair, glasses, clothes, build, height, stoop, beard, accessories). A home profile per cast member, so one person's kitchen differs from another's, is welcome if it stays small; otherwise it waits for M9.

### 3.3 Feeling and expression

When a step has a feeling, the recipe's `subject` (or, when it has none, its first person) takes `expressionFor(feeling.score)`, unless the recipe sets that person's `expression` itself. The expression is part of the render key, so changing a feeling redraws the picture.

### 3.4 Sizes, framing, determinism

Two outputs: `frame`, 832 × 480 (12:7, close framing, the backdrop white) for cards in people's lanes, the panel and exports; and `thumb`, 192 × 192 (square, its own close framing) for other lanes. `KIT_VERSION` changes whenever drawing changes, so old drawings are never mistaken for new ones. The palette is the design system's, calibrated as the tests calibrated it.

### 3.5 Tests

Validation against every bad recipe the tests collected (34 or more), the vocabulary and its schema accepting every demo recipe, `expressionFor`, `renderKey` stable across key order and changing with each input, and the scene built in Node (no drawing) with the expected people, props and framing for the demo's recipes. Drawing is tested end to end in Chromium (9).

## 4. The server: stored pictures (B90)

### 4.1 Two tables

- `pictures`: `id` (the SHA-256 hex of the bytes), `mime` (`image/png`, `image/jpeg` or `image/webp`), `bytes`, `createdAt`. An image someone added.
- `renders`: `key` (a render key), `png`, `kitVersion`, `createdAt`. A drawing the app made, kept so nothing is drawn twice. Derived: left out of the JSON backup and empty after a restore.

### 4.2 Routes

| Route | Does | Checks |
| --- | --- | --- |
| `POST /api/pictures` | stores an image, returns `{ id }` (the same id for the same bytes) | `Content-Type` and magic bytes agree and are PNG, JPEG or WebP; at most 5 MB |
| `GET /api/pictures/:id` | the image, with its type and `Cache-Control: public, max-age=31536000, immutable` | 404 when absent |
| `PUT /api/renders/:key` | stores a drawing | the key is 64 hex characters; PNG; at most 2 MB |
| `GET /api/renders/:key` | the drawing, cached like an image | `204 No Content` with `Cache-Control: no-store` when there is no drawing under a well-formed key, which is the normal first showing (B102); 404 when the key isn't 64 lowercase hex characters |

Writes follow the existing API's same-origin and host checks. A command naming an `imageId` the `pictures` table doesn't hold is refused with `400` and `UNKNOWN_IMAGE`, wherever commands arrive (the draft, suggestions, branches, proposals). Images are never deleted in M8, since older versions may show them.

### 4.3 The backup

The JSON backup (B78) includes `pictures` rows with their bytes in base64 and leaves out `renders`; restore brings the images back. The backup's format version goes up by one, and an older backup still restores.

## 5. The app

### 5.1 Design tokens and type (B91)

From the design system (`docs/design-system/`), neutral first:

| Token | Value | Use |
| --- | --- | --- |
| page | `#FAFAFA` | the page behind everything |
| canvas | `#F5F5F5` | the journey's canvas |
| card, panel | `#FFFFFF` | cards, the side panel, the toolbar, menus |
| border | `#E5E5E5` | hairlines, 1 px |
| field border | `#8F8F8F` | the borders of inputs, selects and text areas (3.2:1 on white; B97) |
| grey line | `#A1A1A1` | connectors, the lines other than visibility |
| text muted | `#6B6B6B` | secondary text, counts, kinds (4.89:1 on the canvas; B97) |
| text | `#0A0A0A` | text, the line of visibility, the selected outline |
| primary | `#171717` on `#FAFAFA` text | the one main action in a view |
| fix | `#C81E1E` | only what needs fixing: findings, off target, at risk, low feelings (5.26:1 on the canvas; B97) |
| navy | `#0E1233` | the logo mark only |

Corners 2 px (`--radius: 0.125rem`). Buttons: primary (near-black), default (frosted light, `rgba(255,253,253,0.5)` with a hairline), ghost (text) and link (underlined); a press scales to 97% unless reduced motion is set. Focus: a 2 px ring with a 2 px offset. Type: **Libre Franklin** stands in for Tablet Gothic for headings and the interface (400, 500, 600, 700), **Lora** for prose (descriptions, outcomes, quotes; 400 and italic), **Geist Mono** for ids, all from `@fontsource` packages and served with the app (B28). IBM Plex goes. Green and amber leave the interface: on target is a neutral dot with its word; a stale source is a finding.

### 5.2 The grid (the mock-up's journey view)

- **Layout** (`packages/model/src/layout`), at levels 1 to 3:
  - **Picture frames.** A card in a person lane whose step has a picture gets a frame on top, `round((columnWidth − 2 × cellPadding) × 7 / 12)` high. Expanded cards show their picture in the body instead.
  - **Thumbnails.** Cards elsewhere show a square thumbnail at the left: 32 px at level 1, 48 px at levels 2 and 3.
  - **Lines.** `GridLayout.lines` holds `{ kind: 'interaction' | 'visibility' | 'internal' | 'automation', y, label }`, drawn in the row gutter between lanes:
    - the line of interaction after the last person lane;
    - the line of visibility after the last frontstage lane;
    - the line of internal interaction after the last backstage lane;
    - the line of automation before the first agent lane.

    Each is drawn only when lanes stand on both sides of it, and none is stored.
  - **Feeling row.** `GridLayout.feelingRow?` (`rect`, and each feeling's step id and x) follows the last person lane when any step there has a feeling: 120 px high at level 1 and 176 px at levels 2 and 3 (B107; it was 56 and 96), with the faces spread over its whole height by score: a +2 face's top meets the row's top and a −2 face's bottom meets its bottom.
  - **Touchpoint row.** `GridLayout.touchpointRow?` (`rect`, and per stage the ids of every touchpoint placed on any of its steps, in registry order) follows the last frontstage lane, or the person lanes and the feeling row when there is no frontstage lane, whenever any touchpoint is placed: 32 px at level 1, 44 px at levels 2 and 3.
  - **Filter.** An option `hide?: StepStatus[]` leaves those steps out of the layout.

  Hit testing and connector routing follow.
- **Lanes:** no tints. A lane's header is its name, with its kind in grey below, unless the name is the kind's word (ignoring case), where the kind line would only repeat it. D39 coloured lanes by kind; round 4, which Sebastian approved, dropped the colour to keep one accent per composition (B94).
- **Stage header:** the name (600), the health as a 6 px dot and its word (the dot red only when off target), and the intended outcome in Lora, grey, on one line.
- **Cards:**
  - White with a hairline border, 2 px corners and no tint.
  - The type icon in grey, the title (600) and the owner in grey.
  - **One marker:** findings, as a red dot with the count. Detail and investigation tags move to the expanded card and the panel. Review marks stay, since they're the point of those modes.
  - **Selection:** a 1.5 px near-black outline, offset 2 px.
  - **Status treatments:**
    - live: nothing;
    - proposed and planned: a dashed `#A1A1A1` outline with the word, and `plannedFor` after `Planned ·`;
    - built: the word;
    - at risk: the word in red;
    - retired: faded to 55% and struck through.
- **The lines:** a hairline across the grid with a small uppercase label in the lane header column. Visibility is solid near-black; interaction and automation are dashed grey; internal interaction is dotted grey.
- **The feeling row:**
  - A face for each step with a feeling, at its card's x, high or low by its score. Filled when its basis isn't `assumption`, hollow when it is; red at `-1` and below. The mouth turns up or down with the score.
  - The word beside each face.
  - A curve through the faces in reading order (stage, then slot). It runs level behind each face and its word and turns smoothly between them, never past the faces it joins (B107). A word goes on the face's right, or on its left at the grid's right edge, where it sits just above or below the curve so the curve never crosses it.
  - The row's label is `Feeling`, with `How <lane name> feels` in grey.
  - A screen reader reads it as one sentence: the steps and their words.
- **The touchpoint row:** a chip for each touchpoint, with an icon by kind and its name. Choosing one opens its panel (5.5) and outlines every step that places it, in every stage.
- **Connectors:** grey `#A1A1A1`, 1.25 px, with small arrowheads; escalations dashed.

### 5.3 The top bar and the toolbar

- **Top bar** (round 4):
  - **Left:** the logo mark, `journeymapper`, the breadcrumb, and a `Blueprint` tag.
  - **Right:** undo and redo; Suggestions, Branches, Decisions and Audit as ghost buttons with their counts in grey (Audit's in red); Export as a default button; the main action as primary.
  - **Below:** the official version line, quiet, with My step, Board and the live status.
  - It still fits at 1280 px and cuts nothing off at 1024 px (B82).
- **Toolbar:** floats at the bottom centre of the canvas: white, hairline, 2 px corners and a soft shadow. It holds the canvas's existing tools only:
  - adding, as one `Add` menu: a step, a stage, a lane;
  - linking, where the app has it;
  - the zoom level as a menu (Service, Journey, Stage, Step, Detail);
  - zoom out, the zoom amount and zoom in;
  - the status filter as a menu: `Everything` (the default), `Today and planned` (hides retired), `Today` (hides proposed, planned and retired).

  Nothing new is invented for it. 44 px targets.

### 5.4 Pictures: `apps/web/src/pictures`

- **`PictureFrame({ element, snapshot, framing: 'frame' | 'thumb' })`.** It shows the step's picture filling its box (`object-fit: cover`):
  - **an image:** from `/api/pictures/:id`;
  - **a scene:** it computes the render key, then fetches `/api/renders/:key`. When the answer is `204` (none yet), it asks the drawing queue, shows the muted box until the picture is ready, and stores the drawing with `PUT`.
  - **a recipe the kit refuses:** the box shows `Can't draw this scene` with the first issue as its title.

  `alt` is the picture's description, except inside a card, where the card already reads the step.
- **Drawing queue:** in a Web Worker with an `OffscreenCanvas` and WebGL2, one drawing at a time, steps on screen first. If WebGL2 isn't available, the box says `Pictures can't be drawn in this browser` and images still show.
- **Packaging:** `three` is bundled with the app (no CDN), so `pnpm check:network` still passes.

### 5.5 The side panel and the registries

The side panel takes the round 4 style: sections divided by hairlines, no boxes, secondary actions behind a `···` menu. New sections in the element panel, each change one command through the store so undo works, all read-only where the panel is read-only:

- **Picture:**
  - **With a picture:** the picture (frame), its description (editable), `Use an image instead` (upload), `Remove` (asks first). For a scene, also `Edit the scene`: the recipe as JSON in a code field, checked live by the kit, saved only when it can be drawn.
  - **Without a picture:** a muted 16:9 box with `Add an image`, and one line saying Claude can draw one (`draw_pictures`).
  - **Uploading:** posts to `/api/pictures`, then asks for the description before it sets the picture.
- **Feeling** (person lanes only):
  - five faces as a radio group (Very bad to Very good);
  - the word (required);
  - their words;
  - what it rests on (the evidence strengths in plain words);
  - `Remove`.
- **Status:** a select of the six statuses (`Live` first), and `Planned for` when planned.
- **Touchpoints:** the step's chips, each removable, and `Add a touchpoint`, which offers the registry's names or creates a new one (name and kind).
- **Journey panel:**
  - **Touchpoints:** the registry, each with its kind, how many steps place it, and edit and remove (remove disabled while in use, saying where).
  - **Cast:** each member's name and role, editable, with the look as JSON under `Advanced`.
- **Touchpoint panel**, when a chip is chosen: its name, kind, description, owner, and the steps that place it, each leading to its step.
- **Expanded card (level 3):** the picture in its body, then the feeling, the status and the touchpoints, read-only.

### 5.6 SVG and PNG exports

The grid exports draw the lines, the feeling row, the touchpoint row and the status treatments. Pictures are embedded from the drawings and images the server holds; a picture not yet drawn leaves its muted box. The fonts embedded in exports become the new ones.

## 6. MCP (0.7.0)

- **`get_picture_kit`** (read): `{ journeyId? }`. Returns the kit's vocabulary and recipe schema (`describeKit()`), the journey's cast (ids, names, roles, looks), and the rule that a step's feeling sets the subject's expression.
- **`get_picture`** (read): `{ elementId, journeyId?, version?: 'draft' | 'official' }`. Returns the picture as MCP image content, the drawing or the image, with its description. When a scene hasn't been drawn yet, it returns text: `Not drawn yet. Open journeymapper and it draws the picture.` A step without a picture says so.
- **The new commands** in `suggest_changes`, `record_branch` and `propose_change`, under the draft-command rules. A scene recipe is checked with `validateRecipe` before the suggestion is filed; the kit's issues come back as the error. A new cast member can travel in the same suggestion as the recipe that names them.
- **Prompt `draw_pictures`** (v1): `{ journeyId?, stageId? }`.
  1. Read the steps and the cast.
  2. Propose cast members if the people the pictures need are missing.
  3. Write one recipe and description for each step without a picture: person lanes first, then the steps the person meets.
  4. File them as one suggestion. Never decides.
- **The modelling guide v6:** pictures and recipes, feelings and their basis, status, touchpoints, the cast. `/journeymapper.md` and its drift test follow. The server's version becomes `0.7.0`, with `plugin.json` and the `.mcpb` alongside it. Content hashes are re-recorded.

## 7. The blueprint on a phone (D44)

Below 768 px the journey view becomes a reading view, in `apps/web/src/phone`, as the round 6 mock-up's fifth screen:

- **The top bar:** the breadcrumb and a menu button holding Suggestions, Branches, Decisions, Audit (with their counts), Export, My step and Board.
- **Stage tabs:** they scroll sideways inside their own strip (the page itself never does).
- **The stage:** its name, health and outcome.
- **The lanes:** stacked in order, with the lines between them as labelled hairlines.
- **Steps** as full-width cards: person steps with their frame and their face and word; others with their thumbnail, owner, status and findings count. The stage's touchpoints show as chips.
- **Tapping a step** opens a bottom sheet with its panel, read-only, with the line `Edit on a larger screen.`

Across the app (the journey view, the board page, My step): nothing scrolls sideways from 320 px to 767 px, touch targets are at least 44 px, heights use `dvh`, long words wrap (the design system's rule 9). Editing the grid stays desktop-first.

## 8. The seed

The frailty journey's version 1 gains:

- **The cast:** Grace (older person), Amara (her daughter and carer), the community nurse, Sam (community link worker) and Tom (frailty nurse), with the looks the picture tests drew.
- **Scene pictures:** for the five person steps and three frontstage steps the canvas shows, with the recipes and descriptions of the picture tests (rounds 4 and 5), adjusted to the cast's ids.
- **Feelings** on the five person steps:
  - Content, +1, qualitative;
  - Anxious, -2, qualitative;
  - Listened to, +1, qualitative;
  - Worried, -1, anecdote;
  - Relieved and unsure, 0, assumption.

  Each has a quote from the canvas.
- **Touchpoints:** Link worker line, GP phone line, 111, the shared care record, the care plan, the alarm pendant, the discharge letter and Home, placed on the steps that use them.
- **Statuses:** `Visit the same day` at risk, and a new planned frontstage step in Access care, `One number to ring, day and night`, planned for Q1 2027.

Ids follow the seed's scheme. The drawings ship with the seed (B96):

- `seed/renders/<key>.png` holds one file for each frame and thumbnail the demo shows.
- The seed loads them into `renders`.
- `pnpm seed:renders` redraws them in the container's Chromium when `KIT_VERSION` changes.
- A test fails when a seed recipe's key has no file.

## 9. Testing and the gate

The kit's Chromium draw-order test (M8-12b) runs on demand with `pnpm test:browser` and in the gate run, not in every check (B105).

- **Model:** every new command's checks, errors, effects and inverses (including `removeElement` with the new fields, and undo); describe lines; diff, `diffToCommands` and impact round trips for the new fields and entities; `step-at-risk` and its audit tier; context; the brief's suffixes and Feelings section; layout (frames, thumbnails, each line's placement across lane orders, the feeling and touchpoint rows, the filter); properties: random new commands then their inverses give the snapshot back.
- **Scenes:** as 3.5.
- **Server:** both tables and all four routes, with every check; `UNKNOWN_IMAGE`; the backup with images and without drawings; restore.
- **Exports and seed:** the manual's lines; the hand-written oracles updated by hand; the seed's new content and its drawings.
- **MCP:** both tools and the prompt; a suggestion with a recipe refused by the kit and one accepted; the guide's hash, sections and drift test.
- **Web:**
  - every new section and action, with undo and read-only;
  - the grid's lines, feeling row, touchpoint row and status treatments;
  - the filter;
  - `PictureFrame`'s states, with the worker stubbed;
  - the top bar's fit;
  - the phone view at 320, 390 and 767 px.
- **End to end** (Chromium, which draws with SwiftShader):
  - a scene recipe drawn and cached (the second visit draws nothing);
  - an image uploaded with its description, and removed with undo;
  - Claude's `draw_pictures` suggestion through the real MCP server, accepted and drawn;
  - a feeling set and the row and expression following;
  - a touchpoint created, placed and highlighted;
  - a status set and the filter hiding it;
  - the phone view with no sideways scroll;
  - axe on the new views;
  - `pnpm check:network`.
- **Screenshots:** the orchestrator compares the demo at 1366 and 1280 px, and the phone view at 390 px, with the mock-up before the gate.

| Criterion | Proven by |
| --- | --- |
| The blueprint looks like the approved mock-up | The grid's component tests and the orchestrator's screenshot review; Sebastian's own look at the end-of-MVP sitting (D35) |
| Pictures from recipes or images, with descriptions and undo; Claude writes recipes from a published vocabulary | The kit's tests, the server's tests, the end-to-end picture tests and the MCP suggestion test |
| Feelings in the feeling row; expressions follow them | The model's and grid's tests; the end-to-end feeling test |
| Status with its filter; touchpoints placed, shown and highlighted | The model's and grid's tests; the end-to-end status and touchpoint tests |
| The blueprint on a phone, a stage at a time | The phone view's tests and the end-to-end phone test at 320 and 390 px |
| The demo with its drawn pictures, nothing outside the computer | The seed's tests, the drawings' test, `pnpm check:network` |
