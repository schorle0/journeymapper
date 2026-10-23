# MCP and suggestions contract

The exact contract for M2 MCP and suggestions: what Claude writes, how the server turns it into a suggestion, how a person accepts some or all of it in the app, and the MCP server Claude Code and Claude Desktop talk to. It fills in where the [MVP build spec](MVP-BUILD-SPEC.md) is silent, the way [MODEL-CONTRACT.md](MODEL-CONTRACT.md) and [APP-CONTRACT.md](APP-CONTRACT.md) do for M0 and M1, and it builds on both. The spec still wins on anything this file doesn't cover. The choices behind it are B35 to B45 in [DECISIONS.md](../DECISIONS.md), and D24 and D25 in [PLANNING.md](PLANNING.md#decisions).

Changes to this contract are orchestrator decisions. Changes to the shape of the data model need Sebastian.

**Contents:** [1 Code map](#1-code-map) · [2 Dependencies](#2-dependencies) · [3 Model](#3-model) · [4 Store](#4-store) · [5 HTTP API](#5-http-api) · [6 The MCP rule](#6-the-mcp-rule) · [7 MCP server](#7-mcp-server) · [8 Web app](#8-web-app) · [9 Testing and the gate](#9-testing-and-the-gate)

**How a suggestion travels**

1. Claude reads the blueprint through MCP tools and writes **draft commands**: the model's commands, except that it may use placeholders like `"$assess"` instead of ids and leave out ids, positions and freshness (3.2).
2. `suggest_changes` sends them to the local server. The server resolves the placeholders, checks every command against the journey's draft, writes one readable line per command, and files a `Suggestion` in its own table (4). The draft and the command log don't change. If anything is wrong, nothing is filed and Claude gets every problem in plain words (3.3).
3. The app's Suggestions panel lists it. Reviewing it previews the result on the grid, with what it adds and changes marked (8).
4. The person ticks the lines they want and accepts them, or rejects the lot. Accepted lines apply as one change from the person, recorded with the suggestion as its source (D25), and undo works on it like on any other edit.

## 1. Code map

```
packages/model/src/
  suggestions/      draft.ts (draft commands, resolveDraft), describe.ts (summary lines),
                    preview.ts (previewSuggestion, lineDependencies), index.ts       (3.2 to 3.5)
  context/          context.ts (blueprintContext, elementDetail, journeyList), index.ts (3.6)
apps/server/src/
  store/            schema.ts (version 2), store.ts (suggestion methods)             (4)
  http/             routes.ts and suggestions.ts (the suggestion routes), sse.ts     (5)
apps/mcp/                                                                            (7)
  src/              index.ts, config.ts, api.ts, client-name.ts, server.ts, format.ts,
                    tools/, prompts/, resources/, content/, testing.ts
  fixtures/         sample documents and accounts, their draft commands, content hashes
apps/web/src/
  api/, state/      suggestion requests and the pending list                         (8.1)
  suggestions/      review.ts (pure), SuggestionInbox.tsx, SuggestionReview.tsx       (8.2, 8.3)
  canvas/           read-only mode and marks                                         (8.4)
  shell/            the Suggestions button, review mode, the URL                     (8.5)
```

`packages/model/src/index.ts` stays the orchestrator's: builders don't edit it, and exports are added at review.

## 2. Dependencies

Everything in [APP-CONTRACT.md section 2](APP-CONTRACT.md#2-dependencies) still holds: the licence list (B31), no outbound network calls, no browser downloads, current stable versions pinned with `^`.

New in M2, in `apps/mcp` only:

| Package | Where | Licence |
| --- | --- | --- |
| `@modelcontextprotocol/server` (2.x) | mcp | Apache-2.0; depends on `@modelcontextprotocol/core` (Apache-2.0) and `zod` (MIT) |
| `zod` | mcp | MIT (the same major as the model's) |
| `@modelcontextprotocol/client` (2.x) | mcp (dev), web (dev, for the end-to-end MCP test) | Apache-2.0; pulls in `jose`, `cross-spawn`, `eventsource`, `eventsource-parser`, `pkce-challenge` (all MIT) and their dependencies |

The MCP server's runtime imports only `@modelcontextprotocol/server`, `zod` and `@journeymapper/model`. Nothing at runtime imports `@journeymapper/server`, so the MCP process never loads `node:sqlite`. Check `pnpm licenses list --long` after installing and list every licence.

## 3. Model

Pure functions, like the rest of the model: no clock, no randomness, no I/O. Callers pass ids and times in.

### 3.1 Types

D24 and D25 each add one field to a stored type, both additive, so everything already stored stays valid. Everything else in this section is a contract type that is never stored.

```ts
// D24: a suggestion can propose a whole new journey, created only when it's accepted.
interface Suggestion {
  id: Id;
  journeyId: Id;               // for 'newJourney': the id the journey will get; no journey has it yet
  target:
    | { kind: 'draft' }
    | { kind: 'newJourney'; serviceId: Id; name: string }   // name: non-blank
    | { kind: 'branch'; branchId: Id };                      // M3; the server refuses it in M2
  commands: Command[];
  summary: string[];           // one readable line per command, written by the server (3.4)
  source: Actor;               // { kind: 'assistant', client } for everything from MCP
  sourceText?: string;
  status: 'pending' | 'accepted' | 'partly' | 'rejected';
  createdAt: string;
}

// D25: the entries that apply an accepted suggestion say so. Absent on every other entry.
interface LogEntry { /* as in MODEL-CONTRACT 10, plus: */ source?: { kind: 'suggestion'; suggestionId: Id } }

// Two new error codes, for the store and the HTTP API.
type ErrorCode = /* MODEL-CONTRACT 1.2, plus: */ 'INVALID_SUGGESTION' | 'NOT_PENDING';

// A problem with a suggestion Claude sent. Never stored.
interface SuggestionIssue {
  index: number | null;   // the command's 0-based position; null for the suggestion as a whole
  path: string;           // where in the command, e.g. 'element.stageId'; '' for the whole command
  code: 'EMPTY' | 'TOO_MANY' | 'INVALID_DRAFT' | 'NOT_ALLOWED' | 'UNKNOWN_PLACEHOLDER'
      | 'DUPLICATE_PLACEHOLDER' | 'WRONG_PLACEHOLDER_KIND' | ErrorCode;
  message: string;        // plain words; see 3.3
}
```

The Zod schemas match: `SuggestionSchema`'s target union gains the `newJourney` member (strict, `serviceId: IdSchema`, `name: NonBlankSchema`), `LogEntrySchema` gains `source` as optional, `ErrorCodeSchema` gains the two codes, and `SuggestionIssueSchema` is new. The type-equality tests cover them. An M1 log entry without `source` still parses.

### 3.2 Draft commands

`DraftCommandSchema` is what Claude writes in `suggest_changes`. It's a discriminated union on `type` over the 30 blueprint commands, each the command's own schema (MODEL-CONTRACT 3.1 to 3.4) with these relaxations and nothing else:

- **R1, references.** Every id-valued field, and every id inside an id list, accepts a ULID or a **placeholder**: a string matching `^\$[A-Za-z][A-Za-z0-9_-]{0,63}$`, for example `"$assess"` or `"$call-family"`.
- **R2, created ids.** The id of the entity a command creates may be a placeholder or left out: `addStage.stage.id`, `addLane.lane.id`, `addElement.element.id`, `linkElements.link.id`, `addOutcome.outcome.id`, `addDetailPage.page.id`, `addHardLimit.hardLimit.id`, `setPurpose.purpose.id`. Left out, it gets a fresh id that nothing else in the suggestion can refer to. `setPurpose.purpose.id` left out means the existing purpose's id, or a fresh one when there is none.
- **R3, positions.** `addStage.stage.order`, `addLane.lane.order`, `addElement.element.slot` and `moveElement.slot` may be left out: the end of the list or cell, worked out when the command is reached. The optional `index` fields stay optional as they are. `moveStage.toIndex` and `moveLane.toIndex` stay required.
- **R4, freshness.** `addElement.element.freshness`, `addDetailPage.page.freshness` and `verifyElement.freshness` may be left out: `{ verifiedAt: now, verifiedBy: actor }`, where `actor` is the assistant writing the suggestion.
- **R5, defaults.** May be left out: `addStage.stage.intendedOutcome` (`''`), `addOutcome.outcome.metricIds` (`[]`), `addDetailPage.page.audienceRoles` (`[]`), `addDetailPage.page.refs` (`[]`).

Objects stay strict: an unknown key is an error, so a typo fails loudly. Record commands (`addEvidence`, …) and workspace commands (`createService`, `createJourney`) are not draft commands.

**Placeholders.** A placeholder is **defined** where it stands in a created-id field (R2), and **used** anywhere else. Every placeholder has a kind, from where it's defined: stage, lane, element, link, outcome, detailPage, hardLimit or purpose. Each reference field expects a kind: `stageId` a stage; `laneId` a lane; `elementId`, `link.from` and `link.to` an element; `linkId` a link; `outcomeId` an outcome; `pageId` a detail page; `hardLimitId` a hard limit; `hardLimit.appliesTo` an element or a stage. No command creates metrics or journeys, so `metricId`, `outcome.metricIds` and `childJourneyId` take existing ULIDs only.

### 3.3 Resolving a draft

```ts
interface ResolveContext {
  newId: () => Id;            // fresh ULIDs, in the order they're needed
  now: string;                // ISO datetime, for freshness (R4)
  actor: Actor;               // the assistant, for freshness (R4)
  subject?: 'suggestion' | 'branch' | 'proposal';   // M4: what the messages name; 'suggestion' by default
}
type ResolveResult =
  | { ok: true; commands: Command[]; ids: Record<string, Id>; after: JourneySnapshot }
  | { ok: false; issues: SuggestionIssue[] };

function resolveDraft(base: JourneySnapshot, input: unknown, ctx: ResolveContext): ResolveResult;
export const MAX_SUGGESTION_COMMANDS = 500;
```

`ids` maps each placeholder (with its `$`) to the id it got. `commands` are real commands that pass `CommandSchema`, and `applyAll(base, commands)` succeeds and gives `after`.

The checks run in four passes. A pass with any issue ends there and returns every issue it found, so Claude sees all the problems of one kind at once without a cascade of follow-on errors.

1. **The list.** Not an array, or empty: `EMPTY` (index `null`). More than 500: `TOO_MANY`.
2. **Each command on its own.** A record or workspace command type: `NOT_ALLOWED`. Any other unknown or missing `type`: `INVALID_DRAFT`, listing the 30 types. Then `DraftCommandSchema`: one `INVALID_DRAFT` issue per Zod issue, with its path.
3. **Placeholders, in command order.** A placeholder defined twice: `DUPLICATE_PLACEHOLDER` at the second. A placeholder used before it's defined, or never defined, or put where a metric or journey id goes: `UNKNOWN_PLACEHOLDER`. A placeholder of the wrong kind: `WRONG_PLACEHOLDER_KIND`.
4. **Applying, in order, on `base`.** For each command: substitute ids, fill R2 to R5 from the current snapshot, then `apply`. A rejection becomes an issue with the model's code and message, and the pass goes on from the unchanged snapshot. When a `NOT_FOUND` names an id that an earlier command in this suggestion was meant to create, and that command failed, the message adds `This is because command N failed.`

**Messages.** Each issue with an index starts with `Command N (type "label")`: N counts from 1, and the label is the command's title or name where it has one (`stage.name`, `lane.name`, `element.title`, `name` in `renameStage`, `page.title`, the first 40 characters of `outcome.statement` or `hardLimit.text`). Then the path, if there is one, and what's wrong in plain words with what to do instead. Every id this suggestion minted is written back as the placeholder Claude used. For example:

- `Command 4 (addElement "Call the family"), element.stageId: "$return" isn't defined by an earlier command. Define it first, for example in addStage as stage.id "$return", or use the id of an existing stage from get_blueprint_context.`
- `Command 6 (linkElements), link.to: "$assess" is a stage, but link.to needs an element.`
- `Command 2 (addEvidence): evidence can't go in a suggestion. A suggestion holds blueprint commands only: addStage, renameStage, … (all 30).`
- `Command 9 (addElement "Book a ride"): The lane "AI agents" is an agent lane… ` (the model's own message, as `apply` gives it).

### 3.4 Summary lines

```ts
function describeCommands(
  base: JourneySnapshot,
  commands: readonly Command[],
  names?: { metrics?: Record<Id, string>; journeys?: Record<Id, string> },
): string[];
```

One line per command, in plain English, naming things as they are just before that command: it applies the commands in order (skipping any that fail, which still get a line from what's known). Titles and names go in single quotes, as the spec's example does; lane and stage names after "in" don't. Text longer than 60 characters is cut to 59 and an ellipsis. Ids never appear: something not found reads as "an element", "a stage", and so on.

| Command | Line |
| --- | --- |
| `addStage` | `Add the stage 'Assess'` when the journey has no stages; otherwise `… before 'Access care'` at position 0, else `… after 'Stay well'` |
| `renameStage` | `Rename the stage 'Assess' to 'Assess needs'` |
| `moveStage` | `Move the stage 'Assess' to position 3 of 5` |
| `removeStage` | `Remove the stage 'Assess'`, plus ` and the 4 elements and 1 outcome in it` with cascade and content |
| `addLane` | `Add the agent lane 'AI agents'`, placed like stages (`before …`, `after …`); the kind is the lane kind's own word |
| `moveLane`, `removeLane` | As for stages: `Move the lane 'Data' to position 2 of 6`; `Remove the lane 'Data'` plus ` and the 3 elements in it` |
| `addElement` | `Add 'Call the family' in Frontstage, Return home` for an action; other types name it: `Add the decision 'Ready to go home?' in Backstage, Return home`, `the touchpoint`, `the handoff`, `the system`, `the agent task` |
| `updateElement` | `Change 'X': ` then the changes joined by `; `: `rename it 'Y'`, `make it a decision`, `set the description to 'text'` (`set an empty description` for blank text), `remove the description`, `set the owner role to 'Ward nurse'`, `remove the owner role` |
| `moveElement` | `Move 'X' to Backstage, Cared for`; within its own cell, `Move 'X' to position 2 in its cell` |
| `removeElement` | `Remove 'X' from Frontstage, Return home`, plus ` and its 2 links` when it has any |
| `linkElements` | flow: `Link 'A' to 'B'`; handoff: `Add a handoff from 'A' to 'B'`; escalation: `Add an escalation from 'A' to 'B'` |
| `unlinkElements` | `Remove the link from 'A' to 'B'` |
| `setIntendedOutcome` | `Set the intended outcome of 'Stage' to 'text'`; empty: `Clear the intended outcome of 'Stage'` |
| `addOutcome`, `removeOutcome` | `Add a person outcome to 'Stage': 'statement'` (business, operations); `Remove the outcome 'statement' from 'Stage'` |
| `attachMetric`, `detachMetric` | `Measure 'statement' with 'Metric name'`; `Stop measuring 'statement' with 'Metric name'` (metric names from `names.metrics`, else `a metric`) |
| `verifyElement` | `Mark 'X' as verified` |
| `bindAgent`, `unbindAgent` | `Bind the agent 'Name' (delegated) to 'X'`; `Unbind the agent 'Name' from 'X'` |
| `setPurpose`, `clearPurpose` | `Set the journey's purpose` when there is none, else `Change the journey's purpose`; `Clear the journey's purpose and its 3 hard limits` |
| `addHardLimit`, `removeHardLimit` | `Add the hard limit 'text'`, plus ` for 'X' and 'Stage'` naming what `appliesTo` resolves to (skipping what it can't); `Remove the hard limit 'text'` |
| `addDetailPage`, `updateDetailPage`, `removeDetailPage` | `Add the technical page 'Title' to 'X'` (manual, note); `Change the page 'Title'`; `Remove the page 'Title' from 'X'` |
| `attachChildJourney`, `detachChildJourney` | `Blueprint 'X' with the journey 'Name'` (from `names.journeys`, else `another journey`); `Detach the child journey from 'X'` |

Counts use the model's `plural` helper ("1 element", "2 elements"). The builder may adjust wording inside these patterns; anything else is a contract change.

### 3.5 Preview and dependencies

```ts
interface LinePreview {
  index: number;
  selected: boolean;
  status: 'applied' | 'failed' | 'skipped';   // skipped: not selected
  command: Command;        // as it applies at this point, positions clamped (below)
  error?: CommandError;    // only for 'failed'
  events: DomainEvent[];   // only for 'applied'
  touched: Id[];           // the ids in `events`, sorted, no duplicates
}
interface SuggestionPreview {
  after: JourneySnapshot;
  lines: LinePreview[];
  failed: number[];        // indexes of selected lines that failed, ascending
}

function previewSuggestion(
  base: JourneySnapshot, commands: readonly Command[], selected: readonly boolean[] | null, actor: Actor,
): SuggestionPreview;       // null selects every line
function clampPositions(snapshot: JourneySnapshot, command: Command): Command;
function lineDependencies(base: JourneySnapshot, commands: readonly Command[]): number[][];
function dependencyClosure(deps: readonly number[][], start: number, direction: 'needs' | 'neededBy'): number[];
```

- **Preview** walks the lines in order from `base`. A line that isn't selected is `skipped`. A selected line is clamped, then applied: on success it's `applied` and the snapshot moves on; on failure it's `failed` and the snapshot stays. The preview and the server's accept (4.3) use this one function, so what the person sees is what they get.
- **Clamping** keeps a position from pointing past the end now that earlier lines may be missing or the draft has changed: `addStage.stage.order` and `addLane.lane.order` to at most the count; `addElement.element.slot` to at most the cell's count; `moveElement.slot` to at most the target cell's count without the element; `moveStage.toIndex` and `moveLane.toIndex` to at most count − 1; the optional `index` of `attachMetric`, `addHardLimit` and `addDetailPage` to at most the list's length. Nothing else changes, and a command whose positions are in range comes back as the same object.
- **Dependencies.** Line `j` needs line `i` (`i < j`) when `j`'s payload holds, anywhere, an id that `i` creates (the R2 fields), other than `j`'s own created id; and when `j` is `addHardLimit`, `removeHardLimit` or `clearPurpose` and `i` is the line that creates the purpose because `base` has none. `lineDependencies` returns each line's direct needs, ascending.
- `dependencyClosure(deps, i, 'needs')` is every line `i` needs, directly or through others; `'neededBy'` every line that needs `i`. Sorted, without `i`.

A property ties these together: for any suggestion and any selection closed under `needs`, a selected line that fails with `NOT_FOUND` for an id the suggestion creates does so only because its creating line was ticked and failed for another reason, or because an earlier applied line removed it (a cascade, say). Id dependencies can't see those two, so they show in the preview as failed lines with their reason, and the first one is the root cause.

### 3.6 Context for Claude

```ts
type ContextDepth = 0 | 1 | 2 | 3 | 4;
type ContextFocus = { kind: 'service' | 'journey' | 'stage' | 'lane' | 'element'; id: Id };

function blueprintContext(
  state: WorkspaceState,
  input: { depth: ContextDepth; journeyId?: Id; focus?: ContextFocus },
  now: string,
): { ok: true; context: BlueprintContext } | { ok: false; error: CommandError };
function elementDetail(state: WorkspaceState, elementId: Id): { ok: true; detail: ElementDetail } | { ok: false; error: CommandError };
function journeyList(state: WorkspaceState, pending?: Record<Id, number>): JourneyList;
```

Plain JSON for `get_blueprint_context`, `get_element_detail` and `list_journeys`, with ids so Claude can refer to things, and names so it can read them. Lists keep the model's order: stages and lanes by `order`, elements by stage order, lane order, then slot; links, outcomes and pages by id.

**`journeyList`**: `{ services: [{ id, name, audience, journeys: [{ id, name, stageCount, laneCount, elementCount, pendingSuggestions, childOf? }] }] }`, services by name, journeys in the service's `journeyIds` order. `childOf` is `{ journeyId, elementId, elementTitle }` when another journey's element has this journey as its child. `pendingSuggestions` comes from `pending` (journey id → count), 0 when missing.

**`blueprintContext`**, by depth:

- **Depth 0, service:** `{ depth: 0, services: [...] }`, each service as in `journeyList` (without `pendingSuggestions`, which only `list_journeys` knows) plus, for each journey, `stages: [{ id, name }]` and `health` (`journeyHealth(…).status`). A `service` focus keeps that service only. Other focus kinds and `journeyId` are ignored at depth 0.
- **Depth 1, journey:** `{ depth: 1, journey: { id, serviceId, name }, stages: [{ id, name, order, intendedOutcome }], lanes: [{ id, name, kind, order }], elements: [{ id, title, type, stageId, laneId, slot }], links: [{ id, kind, from, to, fromTitle, toTitle }] }`.
- **Depth 2, stage:** depth 1, and each element gains `ownerRole`, `agent`, `freshness` (`{ verifiedAt, verifiedBy, days }` with `days` from `daysSinceVerified`), `childJourneyId`, `detailCount`; the context gains `outcomes: [{ id, stageId, level, statement, metricIds }]` and `purpose: { identity, intent, operations, hardLimits: [{ id, text, appliesTo }] }` when there is one. Optional fields are left out when absent.
- **Depth 3, element:** depth 2, and each element gains `description` and `evidence: [{ id, strength, summary, source, addedAt, addedBy }]` (records attached to it); the context gains `metrics: [{ id, name, unit, synthetic, threshold, latest, health }]` for every metric the included outcomes name.
- **Depth 4, detail:** depth 3, and the context gains `detailPages: [{ id, elementId, kind, title, body, audienceRoles, refs }]` for the included elements and `childJourneys: [{ elementId, journeyId, name, stageCount, elementCount }]`.

**The journey** is `focus`'s journey (the one that holds the focused stage, lane or element), else `journeyId`. For depths 1 to 4 one of them is needed; a mismatch between the two is `INVALID_COMMAND`, and an id that isn't found is `NOT_FOUND` with the model's plain message.

**Focus** narrows the elements; stages and lanes are always all listed, because they're the frame Claude writes into. `journey` or none: every element. `stage`: the elements in that stage. `lane`: the elements in that lane. `element`: that element. Links: every link with at least one included end. Outcomes: those of the stages that hold an included element, and always a focused stage's own; every stage's for a journey focus or none. The context records `focus` as given, and `version: 'draft'`; from M3, the `get_blueprint_context` tool stamps `version: 'official'` on a read of the official version.

**`elementDetail`**: `{ journeyId, element: { id, title, type, stageId, laneId }, detailPages: [...as depth 4], childJourney?: { id, name, stages: [{ id, name }], elementCount } }`. An unknown element is `NOT_FOUND`.

`get_blueprint_context`'s stage brief (purpose, intended outcome, roles, agent bindings, hard limits and escalation as prose) is M5's, and released versions are M4's. M2 reads the draft.

## 4. Store

### 4.1 Schema version 2

`SCHEMA_VERSION` becomes 2. The migration from 1:

```sql
ALTER TABLE command_log ADD COLUMN source TEXT;   -- JSON; NULL unless the entry applies a suggestion
CREATE TABLE suggestions (
  id TEXT PRIMARY KEY,
  journey_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'partly', 'rejected')),
  created_at TEXT NOT NULL,
  rev INTEGER NOT NULL UNIQUE,   -- 1, 2, 3, …: bumped on every write to this table
  data TEXT NOT NULL             -- JSON Suggestion
);
```

An M1 file opens and migrates in place; its log and state are untouched. Rows read back through `SuggestionSchema` like every other row.

### 4.2 Methods

```ts
class BlueprintStore {
  // … M0 and M1 methods, unchanged …
  fileSuggestion(suggestion: Suggestion): StoreResult<Suggestion>;
  getSuggestion(id: Id): Suggestion | undefined;
  listSuggestions(filter?: { status?: Suggestion['status']; journeyId?: Id }): Suggestion[];
  suggestionsSince(rev: number): { rev: number; suggestion: Suggestion }[];  // rev ascending
  suggestionsRev(): number;                                                  // 0 when none
  acceptSuggestion(id: Id, lines: number[], actor: Actor, at: string):
    StoreResult<{ suggestion: Suggestion; writes: WriteResult[] }>;
  rejectSuggestion(id: Id, actor: Actor, at: string): StoreResult<Suggestion>;
}
```

- **`fileSuggestion`** checks the suggestion with `SuggestionSchema`, that its status is `pending`, and that its id is new (`DUPLICATE_ID`), then inserts it with the next rev. It writes the `suggestions` table only: never the log, never the state.
- **`listSuggestions`**: newest first, by `createdAt` then id, both descending.
- **`suggestionsSince`** lists the suggestions written after `rev`, each with its current rev, for live updates (5.3).
- **Accept**, in one `BEGIN IMMEDIATE` transaction, all or nothing:
  1. The suggestion exists (`NOT_FOUND`) and is pending (`NOT_PENDING`: `This suggestion was already accepted.`, `…partly accepted.`, `…rejected.`).
  2. `lines` are integers, each a valid line, with no repeats, at least one (`INVALID_COMMAND`; rejecting is a separate call). Their order doesn't matter.
  3. The base: for `draft`, the journey's current draft (`NOT_FOUND` if it's gone); for `newJourney`, the service must exist (`NOT_FOUND`) and no journey may have the suggestion's `journeyId` (`DUPLICATE_ID`), and the base is `emptySnapshot` of that journey with `gapThreshold` 3. A `branch` target is `INVALID_COMMAND` (M3).
  4. `previewSuggestion(base, commands, selection, actor)`. If any selected line failed, nothing is written: the error is the first failed line's code, with `Line N ('summary line') can't be applied now: <its message> Untick it, or tick the lines it needs.`, and `index` N − 1.
  5. For `newJourney`, append a workspace entry with `createJourney { id: journeyId, serviceId, name }`. Then append one `do` entry for the journey with the applied lines' commands, in order. Both entries carry `source: { kind: 'suggestion', suggestionId }` and the person as actor.
  6. Set the status: `accepted` when every line was selected, else `partly`. Bump the rev.
- **Reject** sets a pending suggestion's status to `rejected` and bumps the rev (`NOT_FOUND`, `NOT_PENDING` as above). It writes nothing else.
- **The log reads `source`** into each entry and writes it as JSON, or `NULL`. Replay ignores it, so replaying the log still rebuilds exactly the stored state, with accepted suggestions in it.
- **Another writer.** The suggestion cache, if there is one, reloads when `PRAGMA data_version` changes, like the state does (B17).

Undo works on the accepted entry like on any other: it's the person's. A `createJourney` can't be undone, so undoing an accepted new journey leaves it empty. The suggestion's status doesn't change on undo: the log is the history.

## 5. HTTP API

### 5.1 Routes

Added to APP-CONTRACT 3.4. Every error is `{ "error": { "code", "message", "index"?, "issues"? } }`: `issues` is new, a `SuggestionIssue[]`.

| Route | Does | Success |
| --- | --- | --- |
| `POST /api/suggestions` | File a suggestion (5.2) | `201 FileSuggestionResponse` |
| `GET /api/suggestions?status=&journeyId=` | List them, newest first; `status` one of the four, else all | `200 { rev, suggestions: Suggestion[] }` |
| `GET /api/suggestions/:id` | One suggestion | `200 { suggestion }`, `404 NOT_FOUND` |
| `POST /api/suggestions/:id/accept` | Body `{ lines: number[] }`: accept those lines (4.2) | `200 { suggestion, writes: WriteResponse[] }` |
| `POST /api/suggestions/:id/reject` | Reject it; no body, or `{}` | `200 { suggestion }` |

`rev` in the list is the store's `suggestionsRev()`. Store rejections are `422` with the code, message and index, as in M1; `NOT_PENDING` is `409`. A bad `status` query value is `400`. `writes` holds one `WriteResponse` per entry written, in seq order, so a new journey's accept has two. Each write is announced to the live streams before the response, as M1 does.

### 5.2 Filing a suggestion

```ts
// The body has exactly these keys; sourceText is optional.
interface FileSuggestionRequest {
  client: string;          // the assistant's client, 1 to 64 characters, e.g. 'claude-code'
  target: { journeyId: Id } | { newJourney: { serviceId: Id; name: string } };
  commands: unknown[];     // draft commands (3.2), checked by resolveDraft
  sourceText?: string;     // the document or account, at most 200,000 characters
}
interface FileSuggestionResponse {
  suggestion: Suggestion;
  ids: Record<string, Id>;    // placeholder → id
  lintAfter: LintIssue[];     // lint of the draft with every line accepted, now
}
```

The server works out the base (the journey's draft, or for a new journey an empty snapshot with a fresh journey id), runs `resolveDraft` with its own `newId` and clock and `actor: { kind: 'assistant', client }`, writes the lines with `describeCommands` (metric names from the journey's records, journey names from the workspace), and files a pending suggestion with a fresh id. `target` becomes `{ kind: 'draft' }` or `{ kind: 'newJourney', serviceId, name }` (name trimmed).

- A body that isn't that shape: `400 BAD_REQUEST`, saying what the shape is.
- An unknown journey or service: `422 NOT_FOUND`. A new journey's name that is blank: `400`.
- `resolveDraft` issues: `422 INVALID_SUGGESTION`, message `The suggestion has 3 problems, so nothing was filed. Fix them and send it again.` (`The suggestion has 1 problem, so nothing was filed. Fix it and send it again.` for one), with `issues`.

### 5.3 Live updates

Added to APP-CONTRACT 3.5: one `suggestion` event per suggestion written, in rev order.

```
event: suggestion
data: {"rev":4,"id":"01J…","journeyId":"01J…","status":"pending"}
```

`LiveUpdates` remembers the last rev it announced (from `suggestionsRev()` at start) and, in every `sync()`, announces `suggestionsSince(lastRev)` as well as new log entries: right after each write through the API, and every `pollMs`. `hello` is unchanged; clients refetch suggestions on every hello.

### 5.4 Accepting is the app's

`POST /api/suggestions/:id/accept` and `/reject` need an `Origin` header that is one of the allowed origins (APP-CONTRACT 3.3: the server's own and `extraOrigins`). Without one: `403 FORBIDDEN`, `Suggestions are accepted or rejected in the app. Open http://127.0.0.1:<port>/ and use the Suggestions panel.` A browser always sends `Origin` on these requests; the MCP server's client never does. The usual Origin check (a wrong Origin is `403`) still applies to every other write.

## 6. The MCP rule

The spec's rule, from this milestone on: **a command that arrives through MCP never changes the draft or the official version directly; it becomes a suggestion that a person accepts in the app.** It holds by construction, and tests prove each part:

1. **The MCP server can't ask for anything else.** Its API client (7.3) knew exactly four requests in M2 (M3 adds three for branches, see [BRANCH-CONTRACT.md section 5](BRANCH-CONTRACT.md#5-mcp); M4 adds eight for the decision flow, see [DECISION-CONTRACT.md section 5.1](DECISION-CONTRACT.md#51-the-mcp-rule-from-m4)): `GET /api/health`, `GET /api/state`, `GET /api/suggestions` and `POST /api/suggestions`. A test lists them; nothing in `apps/mcp/src` outside `api.ts` calls `fetch`.
2. **Filing changes nothing but the suggestions table.** Server tests file valid, invalid and randomly generated suggestions and check that the state and the log are exactly as before, every time.
3. **Only the app accepts** (5.4). A test shows accept and reject without an Origin are refused and write nothing.
4. **Every MCP tool leaves the blueprint alone.** The contract tests check, after every tool call, that the log's last seq and the state are unchanged.

## 7. MCP server

### 7.1 Package and process

`apps/mcp` is the workspace package `@journeymapper/mcp`, built with `tsc` to `apps/mcp/dist`. It runs as `node <repo>/apps/mcp/dist/index.js`, which Claude Code or Claude Desktop starts over stdio:

```
claude mcp add journeymapper -- node <repo>/apps/mcp/dist/index.js

// claude_desktop_config.json
{ "mcpServers": { "journeymapper": { "command": "node", "args": ["<repo>/apps/mcp/dist/index.js"] } } }
```

- **stdout carries the protocol and nothing else.** Everything the process logs goes to stderr. On start it writes one line there: `journeymapper MCP server, using http://127.0.0.1:4280`.
- It holds no state of its own and never touches the SQLite file: every tool asks the local server.
- It ends when stdin closes, and on SIGINT and SIGTERM.
- It doesn't start the local server. If the server isn't running, each tool says so (7.3).
- Server info: name `journeymapper`, version from `MCP_SERVER_VERSION` (`0.2.0` for M2, `0.3.0` from M3, whose instructions also mention branches, `0.4.0` from M4, whose instructions also say a person decides on proposals, `0.5.0` from M5, whose instructions are unchanged, `0.6.0` from M7, with the `audit_blueprint` tool and prompt), and these instructions: `journeymapper holds living service blueprints. Read the resource journeymapper://guide/modelling before you write anything. Everything you write becomes a suggestion that a person reviews and accepts in the journeymapper app; nothing changes until they do.`

### 7.2 Configuration

The local server's address is `http://127.0.0.1:4280` by default. `--server <url>` overrides it, and wins over the environment variable `JOURNEYMAPPER_URL`. The URL must use `http:`, a host of `127.0.0.1`, `localhost` or `[::1]`, any port, and no path beyond `/`, query, fragment or credentials. Anything else stops the process before it connects, with exit code 2 and a plain message on stderr: `journeymapper's MCP server only talks to a journeymapper server on this computer. Use an address like http://127.0.0.1:4280.` That's how the MCP process makes no outbound call.

### 7.3 The API client

`api.ts` is the only file that calls `fetch`. It sends JSON, no `Origin`, with a 10-second timeout, and never throws:

```ts
type ApiResult<T> = { ok: true; value: T } | { ok: false; error: { status: number; code: string; message: string; index?: number; issues?: SuggestionIssue[] } };
interface LocalApi {
  health(): Promise<ApiResult<{ ok: true; seq: number }>>;
  state(): Promise<ApiResult<{ seq: number; state: WorkspaceState }>>;
  listSuggestions(query?: { status?: Suggestion['status']; journeyId?: Id }): Promise<ApiResult<{ rev: number; suggestions: Suggestion[] }>>;
  fileSuggestion(body: FileSuggestionRequest): Promise<ApiResult<FileSuggestionResponse>>;
  readonly baseUrl: string;
}
function createLocalApi(baseUrl: string, fetchImpl?: typeof fetch): LocalApi;
```

No response, or a timeout, is status 0, code `NETWORK`: `Can't reach journeymapper at http://127.0.0.1:4280. Start it in the journeymapper folder with pnpm dev or pnpm start, then try again.` A body it can't read is `BAD_RESPONSE`. The server's own errors pass through as they are.

### 7.4 Who is writing

The actor of everything a session files is `{ kind: 'assistant', client }`, with `client` from the MCP client's `clientInfo.name` after initialisation: `claude-code` stays `claude-code`; `claude-ai` (Claude Desktop's name) becomes `claude-desktop`; anything else is lowercased, every run of characters outside `a-z 0-9 . _ -` becomes `-`, trimmed of `-`, cut to 64 characters, and `mcp-client` if nothing is left.

### 7.5 Tools

Every tool has a title, a description written for Claude, a strict Zod input schema with a description on every field (the server advertises its JSON Schema and checks input itself, so a mismatch gets journeymapper's plain message, not the SDK's), and `annotations` with `openWorldHint: false`; read tools add `readOnlyHint: true`. A result has `structuredContent` (the result object) and one text block: a short sentence, a blank line, then the result as JSON with two-space indents. An error has `isError: true` and one text block: the message, then each issue's message on its own line. A tool never throws to the SDK.

| Tool | Input | Result |
| --- | --- | --- |
| `list_journeys` | none | `journeyList(state, pending)`, with pending counts from `GET /api/suggestions?status=pending` |
| `get_blueprint_context` | `depth` (0 to 4, default 1), `journeyId?`, `focus?` (`{ kind, id }`), `version?` (`'draft'` or `'official'`, default `'draft'`; BRANCH-CONTRACT 5) | `blueprintContext(state, …, now)`; at depths 1 to 4 also `brief`, the stage or journey brief from the same snapshot (DEPTH-CONTRACT 5) |
| `audit_blueprint` (M7) | `journeyId?`, `version?` (`'draft'` or `'official'`) | `audit(snapshot, records, now)`, ranked in four tiers with each target's name ([CONTEXT-CONTRACT.md](CONTEXT-CONTRACT.md) 3.3) |
| `get_element_detail` | `elementId` | `elementDetail(state, elementId)` |
| `lint_blueprint` | `journeyId` | `{ journeyId, journeyName, issues: LintIssue[] }`, from `lint(draft, { evidence, now })` |
| `list_suggestions` | `journeyId?`, `status?` | `{ suggestions: [{ id, journeyId, journeyName, target, status, createdAt, source, lineCount, lines }] }`: no commands; `journeyName` is the target's name for a new journey |
| `suggest_changes` | exactly one of `journeyId` or `newJourney: { serviceId, name }`; `commands` (1 to 500 draft commands, `DraftCommandSchema`); `sourceText?` | `{ suggestionId, journeyId, journeyName, status: 'pending', lines: [{ line, text }], ids, lintAfter, reviewUrl }` |

- `suggest_changes`'s sentence: `Filed a suggestion with 12 lines for 'Hospital discharge'. Nothing changes until the person accepts it in the app: <reviewUrl>`, where `reviewUrl` is `<server>/?suggestion=<id>`. Its description tells Claude to read the modelling guide first, to put a whole job in one call with placeholders, to fix and resend on errors, and that `newJourney` proposes a journey that only exists once accepted. Its `annotations` add `readOnlyHint: false, destructiveHint: false, idempotentHint: false`.
- `suggest_changes` advertises the full `DraftCommandSchema` for `commands`, so Claude writes the right shape, but checks only the envelope itself (the target, the list's length, `sourceText`). Every problem inside a command comes back from the server's `resolveDraft` as `INVALID_SUGGESTION` with its `Command N (type "label")` lines, the form the modelling guide teaches. A tool's `advertisedSchema` holds what `tools/list` shows when it's richer than what the tool checks.
- `now` is the MCP process's clock.
- An id that isn't found, or a mismatch, comes back as an error with the model's plain message.
- The size of `suggest_changes`'s JSON input schema is measured in a test and reported; if it passes 60 KB the builder stops and reports.

### 7.6 Prompts

| Prompt | Arguments | What it asks Claude to do |
| --- | --- | --- |
| `map_document` | `document` (required), `journeyName?`, `journeyId?` | Map the document into a journey: a new one in the closest service (named `journeyName`, or a short name from the document), or into the journey `journeyId`. One `suggest_changes` call. |
| `structure_account` | `account` (required), `role?`, `journeyId?` | Structure an account of how the work really goes into suggested changes to the journey it describes, with the account as `sourceText`. Version 1 files a suggestion on the draft; M3 moves this to `record_branch` and bumps the version (B42). |

Each prompt returns three user messages, because an MCP prompt message holds one content block: the rules as text; the modelling guide as an embedded resource (`{ type: 'resource', resource: { uri, mimeType, text } }`); and the document or account as text, clearly fenced. The rules for both:

- Read what's there first: `list_journeys`, then `get_blueprint_context` at depth 2 for the journey you change.
- Model only what the text says. Don't invent steps, roles, numbers or evidence; leave out what it doesn't say.
- Stages are what the person served goes through, in order, usually 3 to 7. Lanes are the six kinds, only those the text needs, in the order person, frontstage, backstage, support, data, agent. Elements sit in one stage and one lane; pick the type by what the step is.
- Give an owner role when the text names who does it. Link steps that hand work on, with `handoff` links for handoffs.
- Agents: an `agentTask` only in an agent lane, with a binding whose accountable role and escalation the text supports.
- One `suggest_changes` call for the whole job, with placeholders. If it returns problems, fix every one and send again; nothing was filed.
- Then tell the person how many lines you suggested, what's in them, and that they review and accept them in the app at the review link.

Prompt descriptions end with their version, for example `Map a document into a journey (v1).`

### 7.7 The modelling guide

One resource, `journeymapper://guide/modelling`, titled `Modelling guide (v<n>)` with the guide's current version (v4 from M5, v5 from M7), `text/markdown`. Version 1 covered: what a journey is here (stages across, lanes down, elements in cells, no coordinates); the six lane kinds and when to use each; the six element types and when to use each; slots and how positions work; links and their kinds; outcomes, purpose and hard limits; the invariants a command can break, in plain words; how suggestions work (nothing changes until the person accepts, they may accept only some lines, each line is written by the server); the draft-command rules (3.2) with every command's fields in a compact table; one worked example (a two-stage journey with lanes, five elements, a link, an outcome) as a `suggest_changes` call; and how to read and fix an error. Later versions add the sections their milestones' contracts name; v4 adds "Briefs and exports" (DEPTH-CONTRACT 5); v5 adds sources, their three commands and the audit (CONTEXT-CONTRACT 3.3).

### 7.8 Versions and fixtures

- `src/content/versions.ts` exports `CONTENT_VERSIONS = { map_document: 1, structure_account: 1, 'guide/modelling': 1 }`. Prompt descriptions and the guide's title take their version from it.
- `fixtures/content-hashes.json` records `{ version, sha256 }` for each: the guide's text, and each prompt's own text (its rules and fenced material, not the embedded guide, which has its own version), rendered for every combination of arguments that changes its wording (changed in M3, B54). A test recomputes them. If the text changed and the version didn't, it fails with `The text of map_document changed. Bump its version in src/content/versions.ts and record the new hash in fixtures/content-hashes.json.`
- Snapshot tests keep the rendered prompts and the guide under `apps/mcp/src/content/__snapshots__/`.
- Fixtures: `fixtures/discharge-document.md` (a short, invented description of leaving hospital and settling at home, with no real data and no statistics); `fixtures/discharge-commands.json` (draft commands a careful model could write for it, as a new journey in the frailty service, using placeholders, at least 4 stages, 4 lanes and 15 elements, links and two outcomes); `fixtures/account-nurse.md` and `fixtures/account-commands.json` (an account and draft commands against the seed journey). The contract tests file both through `suggest_changes` and snapshot the summary lines. The guide's worked example is checked the same way.

## 8. Web app

### 8.1 Data layer

Added to APP-CONTRACT 6.4:

```ts
// src/api/client.ts
export function fetchSuggestions(query?: { status?: Suggestion['status']; journeyId?: Id }): Promise<ApiResult<{ rev: number; suggestions: Suggestion[] }>>;
export function acceptSuggestion(id: Id, lines: number[]): Promise<ApiResult<{ suggestion: Suggestion; writes: WriteResponse[] }>>;
export function rejectSuggestion(id: Id): Promise<ApiResult<{ suggestion: Suggestion }>>;
// src/api/live.ts: subscribeLive's handlers gain onSuggestion(event: SuggestionEvent)
export interface SuggestionEvent { rev: number; id: Id; journeyId: Id; status: Suggestion['status'] }

// src/state/workspace.ts: WorkspaceView gains
suggestions: { status: 'loading' | 'ready' | 'error'; rev: number; pending: Suggestion[] };
// and WorkspaceStore gains
refreshSuggestions(): Promise<void>;
acceptSuggestion(id: Id, lines: number[]): Promise<ApiResult<{ suggestion: Suggestion; writes: WriteResponse[] }>>;
rejectSuggestion(id: Id): Promise<ApiResult<{ suggestion: Suggestion }>>;
```

- The store fetches `GET /api/suggestions?status=pending` on `start()`, on every `hello`, and on a `suggestion` event whose rev is above the current one. Refreshes coalesce like state refreshes do, and an older response is dropped.
- Accept and reject count in `pending`, set `lastError` on failure, and resolve after both the state and the suggestions have been refetched.
- History (`src/details/helpers.ts`, `HistoryList`): `historySource(entry)` is `From Claude's suggestion` for an entry with `source.kind === 'suggestion'`, else null, and the list shows it as its own line under the entry's label.

### 8.2 The review model

`src/suggestions/review.ts`, pure:

```ts
export interface Review { suggestionId: Id; selected: boolean[]; hovered: number | null }
export function startReview(suggestion: Suggestion): Review;                // every line selected
export function toggleLine(suggestion: Suggestion, base: JourneySnapshot, review: Review, index: number):
  { review: Review; alsoChanged: number[] };
export function setAll(review: Review, value: boolean): Review;
export function reviewBase(state: WorkspaceState, suggestion: Suggestion): JourneySnapshot | null; // null: its journey is gone
export function reviewPreview(state: WorkspaceState, suggestion: Suggestion, review: Review): {
  preview: SuggestionPreview; display: WorkspaceState; marks: CanvasMarks;
} | null;
```

- Unticking line `i` also unticks `dependencyClosure(deps, i, 'neededBy')`; ticking it also ticks `dependencyClosure(deps, i, 'needs')`. `alsoChanged` lists the other lines that changed, so the panel can say so.
- `reviewBase`: the journey's draft for a `draft` target, or for a `newJourney` target `emptySnapshot` of a journey with the suggestion's `journeyId`, `serviceId` and `name`.
- `display` is the workspace state with the preview's `after` as that journey's draft (added, with the service's `journeyIds` gaining it, for a new journey), so the canvas draws the preview with its usual renderers.
- `marks`: `added` holds the ids with an `added` event, `changed` those with `changed` or `moved` events and not added, `hovered` the hovered line's `touched` ids. The journey itself is in `added` for a new journey, and in `changed` for a draft with at least one applied line, so level 0 can mark its row. Removed things aren't in the preview; their lines say what goes. The full diff overlay, with ghosts for removed and moved items, comes in M3.

### 8.3 The panel

`src/suggestions/SuggestionInbox.tsx` and `SuggestionReview.tsx`, shown in the side panel's place while the inbox is open.

- **Inbox.** Heading `Suggestions`. One item per pending suggestion, newest first: the journey's name (or `New journey: <name>`), who wrote it (`Claude (claude-code)`, through `verifiedByText`-style words) and when (`formatDateTime`), and the line count. Each is a button that opens its review. Empty: `No suggestions waiting. Ask Claude to map a document or structure an account, and what it suggests appears here.`
- **Review.** A back button to the inbox; the heading (journey name, or `New journey: <name>`); who and when; the source text, collapsed under `What Claude worked from`; then the lines, as a list of checkboxes labelled with the summary line. Hovering or focusing a line sets `hovered`. A line the preview couldn't apply shows `Can't apply: <message>` under it and counts as a problem. When ticking or unticking also changed other lines, a polite live region says `Also ticked 2 lines it needs.` or `Also unticked 3 lines that need it.`
- **Actions.** `Select all` and `Select none`; `Accept 5 lines` (the count of ticked lines; disabled with none ticked or while any ticked line can't apply, with the reason beside it); `Reject suggestion`, which asks first through the confirmation dialog (`Reject this suggestion? Nothing in it will be applied.`). Errors from the server show in a `role="alert"` region inside the panel.
- **After.** Accept closes the review and the inbox, shows the journey at level 1, and says `Accepted 5 of 7 lines.` (or `Accepted all 7 lines.`) in the status area. Reject goes back to the inbox and says `Rejected the suggestion.`
- Words follow APP-CONTRACT 6.2; touch targets are at least 24 px, and the checkbox rows at least 44 px tall.

### 8.4 The canvas while reviewing

The canvas gains two props:

```ts
readOnly?: boolean;                 // default false
marks?: CanvasMarks;                // default none
export interface CanvasMarks { added: ReadonlySet<Id>; changed: ReadonlySet<Id>; hovered: ReadonlySet<Id> }
```

- **Read-only:** no adding (N), no deleting, no dragging, no Alt + arrow moves, and Enter or double-click at level 3 don't edit. Selecting, zooming, panning, the breadcrumb and export still work. `send` is never called. The canvas root gets `data-readonly`, the grid (`role="grid"`, levels 1 to 3) gets `aria-readonly="true"`, and the canvas description says read-only in words, since ARIA allows `aria-readonly` on a grid but not on the root's region or level 0's list.
- **Marks** apply to element cards, stage headers, lane headers and connectors (by link id), at every grid level, and to journey rows at level 0 (by journey id). Added: a 2 px accent outline and a small `New` tag. Changed: an accent dot and a `Changed` tag. Hovered: a thicker accent ring, and the camera pans just enough to bring the item into view when it's off screen (no level change, no zoom). Each mark adds to the item's accessible name (`, suggested`, `, changed by the suggestion`), never relying on colour alone, and the tag's word is drawn by CSS rather than written as text, so a card's name still holds exactly its visible label (WCAG 2.5.3); connectors, which aren't focusable, show added links in the accent colour.

### 8.5 The shell

- **The Suggestions button** in the top bar, beside Export: `Suggestions` with the pending count as a badge (`Suggestions, 2 waiting` as its accessible name; no badge at 0). It opens and closes the inbox.
- **Review mode.** Opening a review keeps the view the person had and moves to the suggestion's journey at level 1, fitted. The canvas gets `display`, `readOnly` and `marks`; a banner above it says `Previewing Claude's suggestion. Nothing changes until you accept it.` with `Close preview`. Closing the review, or accepting or rejecting, goes back to the view the person had if it still exists, and reconciles otherwise. Undo and redo are disabled while reviewing.
- **The URL** gains `suggestion=<id>`, after the level keys, while a review is open. Opening `/?suggestion=<id>` opens that review once the suggestions have loaded; a suggestion that isn't pending opens the inbox with `That suggestion has already been handled.` in the status area.
- A suggestion that is resolved elsewhere while its review is open (another tab) closes the review with `This suggestion was handled elsewhere.`
- The status area's messages about suggestions use a note tone (the accent rule and an "i"), because its red rule means an error (APP-CONTRACT 6.2). A one-line accept says `Accepted 1 line.`
- While reviewing, the view runs against `display`, and no undo state or history is fetched, since the preview's ids may not exist on the server.

## 9. Testing and the gate

- **Model:** unit tests for every rule in 3.2 to 3.6, including every message pattern; property tests over random suggestions built from `@journeymapper/model/testing`: a resolved suggestion's commands pass `CommandSchema` and `applyAll` gives `after`; `previewSuggestion` with every line selected gives `after`; with any selection, the applied lines' commands replayed with `applyAll` on the base give the preview's `after`; selections closed under `needs` never fail on an id the suggestion creates; `clampPositions` returns in-range commands and leaves in-range ones identical; `describeCommands` gives exactly one non-empty line per command and never an id.
- **Store:** filing, listing, accept (all lines, some lines, a new journey), reject, every rejection code; the migration of an M1 file; `source` round-trips through the log and reopening; replay equals the stored state with accepted suggestions in it; undo of an accepted entry; and the property in section 6, part 2.
- **HTTP:** every route's success and error shapes, the Origin rule in 5.4, `suggestion` events in rev order, and `issues` in 422 bodies.
- **MCP contract tests**, in `apps/mcp`, against a seeded local server (`startServer` on port 0 with an in-memory store and `loadSeed`), through a real MCP client from `@modelcontextprotocol/client` connected to `createMcpServer` over the SDK's in-memory transport. For every tool: valid input, invalid input and its plain-language error, and part 4 of section 6. Also: the server unreachable; the client name mapping for `claude-code` and `claude-ai`; prompt and resource listing and rendering; the content hashes; the fixtures filed through `suggest_changes`; and one test that spawns the built `dist/index.js` over stdio and files the discharge fixture. No live model calls.
- **End to end** (Playwright, B29): the test starts the built MCP server over stdio with `@modelcontextprotocol/client`, pointed at the test's own server, and files the discharge fixture as a new journey. The inbox shows it within a second; the review previews it on the grid with marks; hovering a line marks its card; unticking a stage line unticks the lines that need it; accepting some lines applies exactly those (the new draft deep-equals `applyAll` of the base with those commands); rejecting another suggestion leaves the draft exactly as it was; the accepted change undoes. axe finds no violations on the inbox, the review and the canvas in review mode; and a keyboard-only run opens the inbox, reviews, unticks a line and accepts.
- **The M2 gate:**

| Criterion | Proven by |
| --- | --- |
| From both Claude Code and Claude Desktop, "map this document into a journey" produces a valid suggestion | Sebastian, in a real conversation in each app, with the sample document (`fixtures/discharge-document.md`); the suggestion appears in the inbox with its source client, and its preview passes `checkInvariants`. Stand-ins without a model: the `claude-code` and `claude-ai` client tests, the stdio test and the end-to-end MCP test |
| Accepting some lines applies only those | Store and server tests, the preview properties, and the end-to-end test above |
| Invalid commands return errors Claude can fix | `resolveDraft` tests for every issue code and message, the `suggest_changes` contract tests (every issue in one answer, placeholders named as written, nothing filed), and the live check: Claude fixing a rejected call when it happens |
| Nothing written through MCP changes the draft until a person accepts it in the app | Section 6, parts 1 to 4 |
