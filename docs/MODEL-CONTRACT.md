# Model contract

The exact contract for `packages/model` and the command log, written for M0. It fills in where the [MVP build spec](MVP-BUILD-SPEC.md) is silent: command payloads, inverses, invariants, lint, diff, impact and the log. Builders implement against this file. The spec still wins on anything this file doesn't cover.

Changes to this contract are orchestrator decisions, recorded in [DECISIONS.md](../DECISIONS.md). Changes to the shape of the data model need Sebastian: D21 and D22 in [PLANNING.md](PLANNING.md#decisions) are the two made so far.

**Contents:** [1 Types](#1-types) · [2 State and functions](#2-state-and-functions) · [3 Commands](#3-commands) · [4 Invariants](#4-invariants) · [5 Stale references](#5-stale-references) · [6 Lint](#6-lint) · [7 Diff](#7-diff) · [8 Diff to commands](#8-diff-to-commands) · [9 Impact and conflicts](#9-impact-and-conflicts) · [10 Command log and store](#10-command-log-and-store) · [11 Ids](#11-ids) · [12 Module layout](#12-module-layout)

## 1. Types

### 1.1 Spec types, with D21 and D22 applied

Every type in the spec's [Data model](MVP-BUILD-SPEC.md#data-model) is the contract, word for word, with these changes:

```ts
// D21: purpose lives on the journey, so the service no longer points to one.
interface Service { id: Id; name: string; audience: string; journeyIds: Id[] }

// The optional detail fields from the spec, now part of Element itself.
interface Element {
  id: Id; stageId: Id; laneId: Id; slot: number;
  type: ElementType; title: string; description?: string; ownerRole?: string;
  freshness: Freshness; agent?: AgentBinding;
  detailIds?: Id[];       // present only when the element has detail pages
  childJourneyId?: Id;
}

// D21: purpose (with its hard limits) and detail pages are part of the versioned snapshot.
interface JourneySnapshot {
  journey: Journey; stages: Record<Id, Stage>; lanes: Record<Id, Lane>;
  elements: Record<Id, Element>; links: Record<Id, Link>; outcomes: Record<Id, Outcome>;
  purpose?: Purpose;
  detailPages: Record<Id, DetailPage>;
}

// D22: evidence and metrics are live records beside the journey, never inside a version.
interface JourneyRecords { evidence: Record<Id, Evidence>; metrics: Record<Id, Metric> }
```

### 1.2 Types the spec names but doesn't define

```ts
type Command = /* the blueprint command union, section 3.1 to 3.4 */;
type RecordCommand = /* section 3.5 */;
type WorkspaceCommand = /* section 3.6 */;
type AnyCommand = Command | RecordCommand | WorkspaceCommand;
// Suggestion, Branch and Proposal carry Command[]: blueprint commands only.

type EntityKind =
  | 'stage' | 'lane' | 'element' | 'link' | 'outcome' | 'detailPage'
  | 'purpose' | 'hardLimit' | 'evidence' | 'metric' | 'service' | 'journey';
interface DomainEvent { type: 'added' | 'removed' | 'changed' | 'moved'; entity: EntityKind; id: Id }

type ErrorCode =
  | 'INVALID_COMMAND' | 'WRONG_SCOPE' | 'NOT_FOUND' | 'DUPLICATE_ID' | 'INVALID_POSITION'
  | 'STAGE_NOT_EMPTY' | 'LANE_NOT_EMPTY' | 'AGENT_LANE_REQUIRED' | 'AGENT_BINDING_REQUIRED'
  | 'SELF_LINK' | 'DUPLICATE_LINK' | 'NO_PURPOSE' | 'PURPOSE_ID_MISMATCH'
  | 'ALREADY_ATTACHED' | 'NOT_ATTACHED' | 'CHILD_JOURNEY_SELF' | 'CHILD_JOURNEY_CYCLE'
  | 'INVARIANT_VIOLATION';
interface CommandError { code: ErrorCode; message: string }

type LintRule =
  | 'stage-without-intended-outcome' | 'element-without-owner' | 'decision-on-weak-evidence'
  | 'element-not-verified' | 'handoff-without-link' | 'agent-without-escalation'
  | 'hard-limit-unattached';
interface LintIssue {
  rule: LintRule; severity: 'warning';
  targetKind: 'stage' | 'element' | 'hardLimit'; targetId: Id; message: string;
}

interface Conflict {
  commandIndex: number;                       // position in the replayed command list
  kind: 'missing-target' | 'slot-taken' | 'rejected';
  targetId?: Id; message: string;
}

interface InvariantViolation { code: string; message: string; ids: Id[] }
```

### 1.3 Validation on top of the types

The Zod schemas match the TypeScript types exactly (a type-level test proves it for every entity) and add these rules:

- **Objects are strict.** Unknown keys are rejected, so a typo in a command fails loudly.
- **Ids** are ULIDs: `^[0-7][0-9A-HJKMNP-TV-Z]{25}$`.
- **Timestamps** (`verifiedAt`, `addedAt`, `createdAt`, `releasedAt`, `decidedAt`, `dueAt`, `at` in metric series and the log) are ISO 8601 datetimes in UTC, for example `2026-10-17T12:00:00.000Z`.
- **Names and titles** must not be blank after trimming: `Service.name`, `Journey.name`, `Stage.name`, `Lane.name`, `Element.title`, `DetailPage.title`, `Metric.name`, `AgentBinding.agentName`, `AgentBinding.accountableRole`, `HardLimit.text`. Other strings may be empty: an empty `intendedOutcome` or `escalatesTo` is a lint warning, not an error.
- **Numbers:** `slot`, `order` and `index` are integers from 0. `Version.number` is an integer from 1. `gapThreshold` is an integer from 1. Metric values are finite.
- **Id lists act as sets:** no duplicates in `journeyIds`, `stageIds`, `laneIds`, `metricIds`, `appliesTo`, `detailIds`, `branchIds`, `evidenceIds`, `decidedBy`, `stagesTouched`, `elementsTouched`, `outcomesTouched`.
- **Canonical form:** an optional field is absent, never `undefined`, and `detailIds` is absent when an element has no detail pages. This keeps deep equality reliable for replay, undo and diff.

## 2. State and functions

Everything in this section is pure: no clock, no randomness, no I/O, and inputs are never mutated.

```ts
type ApplyResult =
  | { ok: true; snapshot: JourneySnapshot; events: DomainEvent[]; inverse: Command[] }
  | { ok: false; error: CommandError };

function apply(snapshot: JourneySnapshot, cmd: Command, actor: Actor): ApplyResult;
// All or nothing. Inverse undoes the whole list: the inverses in reverse order.
function applyAll(snapshot: JourneySnapshot, cmds: Command[], actor: Actor):
  | { ok: true; snapshot: JourneySnapshot; events: DomainEvent[]; inverse: Command[] }
  | { ok: false; error: CommandError; index: number };

function applyRecord(records: JourneyRecords, cmd: RecordCommand, actor: Actor):
  | { ok: true; records: JourneyRecords; events: DomainEvent[]; inverse: RecordCommand[] }
  | { ok: false; error: CommandError };

interface JourneyState { draft: JourneySnapshot; records: JourneyRecords }
interface WorkspaceState { services: Record<Id, Service>; journeys: Record<Id, JourneyState> }

// Applies one log entry's commands, all or nothing.
function applyToWorkspace(
  state: WorkspaceState, journeyId: Id | null, commands: AnyCommand[], actor: Actor,
):
  | { ok: true; state: WorkspaceState; events: DomainEvent[]; inverse: AnyCommand[] }
  | { ok: false; error: CommandError; index: number };

function replayLog(entries: LogEntry[]): WorkspaceState;          // throws if an entry fails
function undoTargets(entries: LogEntry[], journeyId: Id, actor: Actor):
  { undo?: LogEntry; redo?: LogEntry };
function checkInvariants(snapshot: JourneySnapshot): InvariantViolation[];
function emptySnapshot(journey: Journey): JourneySnapshot;
function emptyRecords(): JourneyRecords;
```

- `apply` validates the command with Zod (`INVALID_COMMAND`, with a message listing each issue by path), checks the command's preconditions (section 3), builds the new snapshot, then runs `checkInvariants` on it as a safety net. If the safety net fires, `apply` returns `INVARIANT_VIOLATION` and no snapshot. That should never happen: the property tests prove the preconditions are complete.
- `apply` returns `WRONG_SCOPE` for a record or workspace command, and `applyRecord` returns it for anything but a record command.
- `actor` doesn't change the resulting state. Timestamps and freshness travel in the command payload.
- `applyToWorkspace`: with `journeyId: null`, every command must be a workspace command. With a journey id, every command must be a blueprint or record command for that journey (they may mix), and the journey must exist (`NOT_FOUND`). Blueprint commands go through `apply`, record commands through `applyRecord`. After the commands, it checks the workspace rules in [section 4](#4-invariants): a child journey that doesn't exist is `NOT_FOUND`, and a cycle is `CHILD_JOURNEY_CYCLE`. The inverse of workspace commands is empty: they can't be undone.

## 3. Commands

Every command is `{ type: '<name>', ...payload }`, one member of a Zod discriminated union on `type`.

**Rules for all commands**

- **The caller supplies ids and timestamps.** A command that creates something carries the whole entity, with its id. `apply` never makes ids or reads the clock, so replaying a log gives the same state every time.
- **Positions are insertion points.** `order`, `index` and `slot` are 0-based positions in the current list, from 0 to its length. Inserting shifts later items down by one; removing closes the gap. So stage and lane orders are always 0 to n−1, and the slots in every cell (one stage × one lane) are always 0 to n−1. That's what "slots reflow automatically" means.
- **Ids are unique across the whole snapshot**, whatever the entity kind: journey, stages, lanes, elements, links, outcomes, detail pages, purpose and hard limits. A clash is `DUPLICATE_ID`.
- **Errors are in plain words** that a person or Claude can act on, and name the entity by its title or name where it has one. For example: `The stage "Return home" still holds 4 elements and 1 outcome. Remove them first, or send removeStage again with cascade: true.`
- **Events:** each command emits one event per entity it adds, removes, changes or moves, including cascades. Items that only shift because of an insert or removal don't get events. A command that changes nothing (a move to the same place, a patch with the same values) succeeds with no events.
- **Inverse:** a list of commands that, applied to the result, gives back the exact previous snapshot (deep equal). Every inverse below is exact.

### 3.1 Structure

| Command | Payload | Rejects | Effect | Inverse |
| --- | --- | --- | --- | --- |
| `addStage` | `stage: Stage` (its `order` is the insertion point) | `DUPLICATE_ID`; `INVALID_POSITION` if `order` > number of stages | Insert, renumber `order`, update `journey.stageIds` | `removeStage { stageId }` |
| `renameStage` | `stageId, name` | `NOT_FOUND` | Set name | `renameStage` with the old name |
| `moveStage` | `stageId, toIndex` | `NOT_FOUND`; `INVALID_POSITION` if `toIndex` > n−1 | Take out, insert at `toIndex`, renumber | `moveStage` to the old index |
| `removeStage` | `stageId, cascade?: boolean` | `NOT_FOUND`; `STAGE_NOT_EMPTY` if it holds elements or outcomes and `cascade` isn't `true` | Remove the stage, its outcomes, its elements, their links and their detail pages; renumber | See below |
| `addLane` | `lane: Lane` (its `order` is the insertion point) | `DUPLICATE_ID`; `INVALID_POSITION` | Insert, renumber, update `journey.laneIds` | `removeLane { laneId }` |
| `moveLane` | `laneId, toIndex` | `NOT_FOUND`; `INVALID_POSITION` | Take out, insert, renumber | `moveLane` to the old index |
| `removeLane` | `laneId, cascade?: boolean` | `NOT_FOUND`; `LANE_NOT_EMPTY` if it holds elements and `cascade` isn't `true` | Remove the lane, its elements, their links and their detail pages; renumber | See below |

**Inverse of a cascading remove**, in this order: add the stage or lane back at its old `order`; `addOutcome` for each removed outcome (stages only); `addElement` for each removed element, sorted by stage order, then lane order, then slot, with its old slot and without `detailIds`; `addDetailPage` for each removed page, element by element in the same order, at its old index; `linkElements` for each removed link, sorted by id.

### 3.2 Elements

| Command | Payload | Rejects | Effect | Inverse |
| --- | --- | --- | --- | --- |
| `addElement` | `element: Element` without `detailIds` (the schema rejects it) | `DUPLICATE_ID`; `NOT_FOUND` for the stage or lane; `INVALID_POSITION` if `slot` > elements in the cell; `AGENT_LANE_REQUIRED` if an `agentTask` isn't in an `agent` lane; `AGENT_BINDING_REQUIRED` if an `agentTask` has no `agent`; `CHILD_JOURNEY_SELF` | Insert into the cell at `slot` | `removeElement` |
| `updateElement` | `elementId, patch: { type?, title?, description?: string \| null, ownerRole?: string \| null }`, at least one key | `NOT_FOUND`; `AGENT_LANE_REQUIRED` or `AGENT_BINDING_REQUIRED` if the result is an `agentTask` that breaks the rule | Set fields; `null` removes an optional field | `updateElement` with the old values of the patched keys (`null` where a field was absent) |
| `moveElement` | `elementId, stageId, laneId, slot` | `NOT_FOUND`; `INVALID_POSITION` if `slot` > elements in the target cell, not counting this one; `AGENT_LANE_REQUIRED` for an `agentTask` | Take out of its cell, insert into the target cell at `slot` | `moveElement` to the old stage, lane and slot |
| `removeElement` | `elementId` | `NOT_FOUND` | Remove it, its links and its detail pages; close the gap in its cell | `addElement` (old slot, no `detailIds`), then `addDetailPage` for each page at its old index, then `linkElements` for each removed link sorted by id |
| `linkElements` | `link: Link` | `DUPLICATE_ID`; `NOT_FOUND` for `from` or `to`; `SELF_LINK`; `DUPLICATE_LINK` if a link with the same `from`, `to` and `kind` exists | Add the link | `unlinkElements` |
| `unlinkElements` | `linkId` | `NOT_FOUND` | Remove the link | `linkElements` with the old link |

Freshness, agent binding, detail pages and child journey are not part of `updateElement`; they have their own commands.

### 3.3 Meaning and purpose

| Command | Payload | Rejects | Effect | Inverse |
| --- | --- | --- | --- | --- |
| `setIntendedOutcome` | `stageId, intendedOutcome` (may be empty) | `NOT_FOUND` | Set it | Old value |
| `addOutcome` | `outcome: Outcome` | `DUPLICATE_ID`; `NOT_FOUND` for the stage | Add it. Metric ids aren't checked (section 5) | `removeOutcome` |
| `removeOutcome` | `outcomeId` | `NOT_FOUND` | Remove it | `addOutcome` with the old outcome |
| `attachMetric` | `outcomeId, metricId, index?` | `NOT_FOUND`; `ALREADY_ATTACHED`; `INVALID_POSITION` | Insert the id into `metricIds` at `index` (default: the end) | `detachMetric` |
| `detachMetric` | `outcomeId, metricId` | `NOT_FOUND`; `NOT_ATTACHED` | Remove the id | `attachMetric` at the old index |
| `verifyElement` | `elementId, freshness: Freshness` | `NOT_FOUND` | Replace `freshness` | `verifyElement` with the old freshness |
| `bindAgent` | `elementId, binding: AgentBinding` | `NOT_FOUND` | Set or replace `agent` | `bindAgent` with the old binding, or `unbindAgent` if there was none |
| `unbindAgent` | `elementId` | `NOT_FOUND`; `NOT_ATTACHED` if no binding; `AGENT_BINDING_REQUIRED` for an `agentTask` | Remove `agent` | `bindAgent` with the old binding |
| `setPurpose` | `purpose: { id, identity, intent, operations }` | `DUPLICATE_ID` when creating; `PURPOSE_ID_MISMATCH` if a purpose with another id exists | No purpose yet: create it with `hardLimits: []`. Otherwise: set the three text fields | `clearPurpose` if it was created, else `setPurpose` with the old text |
| `clearPurpose` | none | `NO_PURPOSE` | Remove the purpose and its hard limits | `setPurpose` with the old text, then `addHardLimit` for each hard limit at its old index |
| `addHardLimit` | `hardLimit: HardLimit, index?` | `NO_PURPOSE`; `DUPLICATE_ID`; `INVALID_POSITION` | Insert at `index` (default: the end). `appliesTo` ids aren't checked (section 5) | `removeHardLimit` |
| `removeHardLimit` | `hardLimitId` | `NO_PURPOSE`; `NOT_FOUND` | Remove it | `addHardLimit` at the old index |

### 3.4 Detail (optional)

| Command | Payload | Rejects | Effect | Inverse |
| --- | --- | --- | --- | --- |
| `addDetailPage` | `page: DetailPage, index?` | `DUPLICATE_ID`; `NOT_FOUND` for the element; `INVALID_POSITION` if `index` > the element's page count | Add the page; insert its id into the element's `detailIds` at `index` (default: the end) | `removeDetailPage` |
| `updateDetailPage` | `pageId, patch: { kind?, title?, body?, audienceRoles?, refs?, freshness? }`, at least one key | `NOT_FOUND` | Set fields | `updateDetailPage` with the old values |
| `removeDetailPage` | `pageId` | `NOT_FOUND` | Remove the page and its id from `detailIds` (remove `detailIds` when it empties) | `addDetailPage` at the old index |
| `addSource`, `updateSource`, `removeSource` | M7 (D38): see [CONTEXT-CONTRACT.md](CONTEXT-CONTRACT.md) 2.2 | | | |
| `attachChildJourney` | `elementId, childJourneyId` | `NOT_FOUND` for the element; `CHILD_JOURNEY_SELF` if it's this journey | Set or replace `childJourneyId` | `attachChildJourney` with the old id, or `detachChildJourney` |
| `detachChildJourney` | `elementId` | `NOT_FOUND`; `NOT_ATTACHED` | Remove `childJourneyId` | `attachChildJourney` with the old id |

Events: `addDetailPage` and `removeDetailPage` emit an event for the page and a `changed` event for its element.

### 3.5 Record commands (D22)

Applied by `applyRecord` to a journey's records. Never part of a snapshot, a branch or a proposal.

| Command | Payload | Rejects | Inverse |
| --- | --- | --- | --- |
| `addEvidence` | `evidence: Evidence` | `DUPLICATE_ID` | `removeEvidence` |
| `removeEvidence` | `evidenceId` | `NOT_FOUND` | `addEvidence` |
| `addMetric` | `metric: Metric` | `DUPLICATE_ID` | `removeMetric` |
| `removeMetric` | `metricId` | `NOT_FOUND` | `addMetric` |
| `setMetricSeries` | `metricId, series` | `NOT_FOUND` | `setMetricSeries` with the old series |

`attachedTo` isn't checked: evidence may later attach to gaps and decisions, which aren't in the snapshot. The limit of `quantitative` for Claude's evidence belongs to the MCP tool (M2), not here.

### 3.6 Workspace commands

Applied by `applyToWorkspace` with `journeyId: null`. They can't be undone.

| Command | Payload | Rejects | Effect |
| --- | --- | --- | --- |
| `createService` | `service: { id, name, audience }` | `DUPLICATE_ID` | Add the service with `journeyIds: []` |
| `createJourney` | `journey: { id, serviceId, name, gapThreshold? }` | `DUPLICATE_ID`; `NOT_FOUND` for the service | Add a journey state with an empty snapshot (`stageIds: []`, `laneIds: []`, `gapThreshold` default 3, no `officialVersionId`) and empty records; append the id to the service's `journeyIds` |

## 4. Invariants

`checkInvariants(snapshot)` returns every violation. All of these hold after every successful `apply`:

1. Every record's keys equal its entities' ids (stages, lanes, elements, links, outcomes, detail pages).
2. Ids are unique across the journey, stages, lanes, elements, links, outcomes, detail pages, purpose and hard limits.
3. `journey.stageIds` lists exactly the stages, in order, and the stage at index i has `order` i. The same holds for lanes.
4. Every element references an existing stage and lane.
5. In every cell, the slots are exactly 0 to n−1.
6. Every link joins two existing elements, never an element to itself, and no two links share `from`, `to` and `kind`.
7. Every `agentTask` element sits in an `agent` lane and has an agent binding. Every agent binding has a non-blank accountable role.
8. Every outcome references an existing stage.
9. Every detail page references an existing element. Each element's `detailIds` lists exactly the ids of its pages, and is absent when it has none.
10. No element's `childJourneyId` is the journey's own id.
11. The snapshot as a whole passes its Zod schema, which covers the rules in [section 1.3](#13-validation-on-top-of-the-types).

Workspace rules, checked by `applyToWorkspace`:

12. Every `childJourneyId` in a draft points at an existing journey, and following child journeys never leads back to a journey already on the path (no cycles).
13. Each service's `journeyIds` lists exactly the journeys whose `serviceId` is that service.

Not in M0: "a released version's snapshot never changes" (M4) and "nothing from MCP changes the draft or the official version directly" (M2) are server rules for later milestones.

## 5. Stale references

Three references may point at something that no longer exists, so that undo can always put things back exactly: hard limit `appliesTo`, outcome `metricIds` (metrics are records) and evidence `attachedTo`. Commands don't check them and removals don't clean them up. Everything that reads them (lint, impact, exports and views) skips ids it can't resolve.

## 6. Lint

```ts
function lint(snapshot: JourneySnapshot, ctx: {
  evidence: Record<Id, Evidence>;
  now: string;                  // ISO datetime
  notVerifiedDays?: number;     // default 90
}): LintIssue[];
```

Warnings only, never blocking. The result is ordered by rule (in the order of the table), then by position: stages by order; elements by stage order, lane order, then slot; hard limits by their order in the purpose.

| Rule | Fires when | Target |
| --- | --- | --- |
| `stage-without-intended-outcome` | The stage's `intendedOutcome` is blank | stage |
| `element-without-owner` | `ownerRole` is absent or blank | element |
| `decision-on-weak-evidence` | A `decision` element has no evidence attached to it of strength `qualitative`, `quantitative` or `tested`. That includes a decision with no evidence at all | element |
| `element-not-verified` | More than `notVerifiedDays` × 24 hours have passed between `freshness.verifiedAt` and `now` | element |
| `handoff-without-link` | A `handoff` element has no outgoing link (`from` is the element) of kind `handoff` or `flow` | element |
| `agent-without-escalation` | The element has an agent binding with a blank `escalatesTo` | element |
| `hard-limit-unattached` | A hard limit's `appliesTo` holds no id of an existing element or stage | hardLimit |
| `source-stale` (M7) | A source's `freshness.verifiedAt` is more than `notVerifiedDays` × 24 hours before `now` ([CONTEXT-CONTRACT.md](CONTEXT-CONTRACT.md) 3.1) | element |
| `agent-free-under-hard-limit` (M7) | An element's agent has `delegated` or `autonomous` authority and a hard limit applies to it or its stage (CONTEXT-CONTRACT 3.1) | element |

Two readings of the spec's wording: a decision "backed only by assumption or anecdote" includes one with no evidence at all, and a hard limit attached to a stage counts as attached, because the spec lets hard limits apply to stages.

Messages are plain words naming the entity, for example `"Ready to go home?" is a decision backed only by anecdote. Add stronger evidence or test it.`

## 7. Diff

```ts
interface FieldChange { field: string; before: unknown; after: unknown }
interface Changed<T> { id: Id; before: T; after: T; fields: FieldChange[] }
interface Reordered { id: Id; fromIndex: number; toIndex: number }
interface Position { stageId: Id; laneId: Id; slot: number }

interface SnapshotDiff {
  journey: Changed<Journey> | null;
  stages: { added: Stage[]; removed: Stage[]; changed: Changed<Stage>[]; moved: Reordered[] };
  lanes: { added: Lane[]; removed: Lane[]; changed: Changed<Lane>[]; moved: Reordered[] };
  elements: {
    added: Element[]; removed: Element[]; changed: Changed<Element>[];
    moved: { id: Id; from: Position; to: Position }[];
  };
  links: { added: Link[]; removed: Link[]; changed: Changed<Link>[] };
  outcomes: { added: Outcome[]; removed: Outcome[]; changed: Changed<Outcome>[] };
  detailPages: { added: DetailPage[]; removed: DetailPage[]; changed: Changed<DetailPage>[] };
  purpose: { added?: Purpose; removed?: Purpose; changed?: Changed<Purpose> };
  hardLimits: { added: HardLimit[]; removed: HardLimit[]; changed: Changed<HardLimit>[]; moved: Reordered[] };
}

function diffSnapshots(before: JourneySnapshot, after: JourneySnapshot): SnapshotDiff;
function isEmptyDiff(diff: SnapshotDiff): boolean;
```

- Entities are matched by id. Values are compared deeply (freshness, agent bindings, refs, id lists in order).
- **Changed** lists every differing field, sorted by field name. Fields that belong to moves are left out: `order` for stages, lanes and hard limits; `stageId`, `laneId` and `slot` for elements. `journey` compares everything except `stageIds` and `laneIds`. `purpose.changed` compares `id`, `identity`, `intent` and `operations`; hard limits are diffed on their own.
- **Moved, for elements:** the stage or lane differs, or the element stayed in its cell but its rank among the elements that are in that same cell in both snapshots changed. A slot that shifts only because something was added or removed around it is not a move.
- **Moved, for stages, lanes and hard limits:** the rank among items present in both snapshots changed. `fromIndex` and `toIndex` are the actual positions before and after.
- Every list is sorted by id, so the diff is deterministic.
- An added hard limit carries no position, because `HardLimit` has no position field. Where it sits is its index in `after.purpose.hardLimits`; `diffToCommands` reads it there. Everything else in `after` can be rebuilt from `before` and the diff alone.

## 8. Diff to commands

```ts
function diffToCommands(before: JourneySnapshot, after: JourneySnapshot): Command[];
```

For any `after` that commands can reach from `before`, `applyAll(before, diffToCommands(before, after), actor)` succeeds and gives a snapshot deep equal to `after`. This is the spec's round trip: diffing a branch against its base and replaying the diff gives the branch back. It throws a plain error if `after` differs in something no command can express: the journey's id, service, name, gap threshold or official version, or a lane's name or kind. A lane can only change name or kind if a removed lane's id is reused for a different lane, which no client does: every new entity gets a fresh ULID.

The commands come out in this order: removals of links, detail pages, outcomes, hard limits and elements; stages and lanes added and moved into place, then renamed; elements placed cell by cell and then updated; removed stages and lanes (late, so elements that only move out of them aren't deleted and re-created); then purpose, outcomes, detail pages, hard limits and links.

## 9. Impact and conflicts

```ts
function computeImpact(input: {
  draft: JourneySnapshot;          // what the commands will be replayed on
  base?: JourneySnapshot;          // the version they were written against, if known
  commands: Command[];
  evidence: Record<Id, Evidence>;
  now: string;
}): { summary: ImpactSummary; after: JourneySnapshot; diff: SnapshotDiff };
```

**Replay.** Apply the commands to the draft one at a time. A command the draft rejects is skipped, recorded as a conflict, and replay goes on with the next one, so the summary covers everything else. When `base` is given, the same commands are applied to it in step, to know what each command expected to find.

- `missing-target`: the draft rejected the command with `NOT_FOUND`. `targetId` is the missing id.
- `slot-taken` (only with `base`): before an `addElement` or `moveElement` is applied, the element at its target stage, lane and slot in the draft isn't the one at that position in the base. An empty slot counts as a value, so "empty in the base, taken in the draft" is a conflict. The command is skipped.
- `rejected`: any other rejection, with the error's message. If a command fails on the base as well, it is `rejected` with the base's message.
- **Order of the checks for each command:** the base first (a command the base rejects is `rejected` and skipped on both sides); then the draft, where `NOT_FOUND` makes it `missing-target`; then `slot-taken`; then any other draft rejection. The base keeps advancing when the draft skips a command, so later commands are judged against what the proposal saw.

**Touched sets**, from `diff = diffSnapshots(draft, after)`. Every list is sorted and has no duplicates:

- `elementsTouched`: elements added, removed, changed or moved; both ends of every link added, removed or changed; the element of every detail page added, removed or changed.
- `stagesTouched`: stages added, removed, changed or moved; the stage of every touched element, before and after; the stage of every outcome added, removed or changed.
- `rolesTouched`: the non-blank `ownerRole`, `agent.accountableRole` and `agent.escalatesTo` of every touched element, before and after; the `audienceRoles` of every detail page added, removed or changed. Trimmed.
- `agentsTouched`: the `agent.agentName` of every touched element, before and after.
- `outcomesTouched`: outcomes added, removed or changed, and every outcome in the draft or after whose stage is touched.
- `lintAfter`: `lint(after, { evidence, now })`.
- `conflicts`: as above, in command order.

## 10. Command log and store

The store lives in `apps/server/src/store/`. It uses Node's built-in `node:sqlite` (`DatabaseSync`). The default file is `./data/blueprint.sqlite`; tests use `:memory:` or a temporary file.

```ts
// Model package: the log entry's shape and its Zod schema.
interface LogEntry {
  seq: number;               // 1, 2, 3, … with no gaps
  at: string;                // ISO datetime when it was applied
  actor: Actor;
  journeyId: Id | null;      // null for workspace commands
  kind: 'do' | 'undo' | 'redo';
  targetSeq: number | null;  // undo: the entry it undoes; redo: the undo entry it reverses
  commands: AnyCommand[];
  inverse: AnyCommand[];     // what undoes this entry, in the order to apply it
  source?: { kind: 'suggestion'; suggestionId: Id }; // D25: only on entries that apply an accepted suggestion
}
```

```sql
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);   -- schema_version = '1'
CREATE TABLE command_log (
  seq INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,           -- JSON
  journey_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('do', 'undo', 'redo')),
  target_seq INTEGER,
  commands TEXT NOT NULL,        -- JSON
  inverse TEXT NOT NULL,         -- JSON
  source TEXT                    -- JSON or NULL (D25; added by schema version 2, docs/MCP-CONTRACT.md 4.1)
);
CREATE TABLE services (id TEXT PRIMARY KEY, data TEXT NOT NULL);                     -- JSON Service
CREATE TABLE journeys (id TEXT PRIMARY KEY, draft TEXT NOT NULL, records TEXT NOT NULL); -- JSON
```

- **Every write is one transaction:** validate with Zod, apply with `applyToWorkspace` to the current state, append the log entry, write the changed `services` and `journeys` rows, commit. On any failure, roll back and return the plain error; nothing is written.
- **The tables are the current state; the log is the history.** Opening a file loads state from the tables. Replaying the log from an empty workspace must give exactly the same state. That is the M0 gate test.
- **Undo and redo** are scoped to one actor in one journey. `undoTargets` walks that actor's entries for that journey in order: a `do` pushes onto the undo stack and clears the redo stack; an `undo` pops the undo stack and pushes onto the redo stack; a `redo` pops the redo stack and pushes onto the undo stack. Undo appends a new entry of kind `undo` whose commands are the target's `inverse`. Redo appends an entry of kind `redo` whose commands are the undo entry's `inverse`. Each new entry's own `inverse` comes from applying it. If an inverse no longer applies because something else changed, undo fails with the plain error and writes nothing. The log is append-only: undo never deletes entries.

## 11. Ids

`packages/model/src/ids.ts`:

- `encodeUlid(timeMs: number, random: Uint8Array): Id` encodes 48 bits of time and 80 bits (10 bytes) of randomness as a 26-character ULID.
- `createIdFactory({ now, random })` returns a function that makes ids from the injected clock and random source.
- `newId()` uses `Date.now()` and `globalThis.crypto.getRandomValues`. Only callers outside the pure functions use it.
- `isId(value)` checks the ULID pattern.
- `LOCAL_USER_ID = '00000000000000000000000001'` and `LOCAL_USER: Actor = { kind: 'person', userId: LOCAL_USER_ID }`: the single local user of the MVP.

## 12. Module layout

```
packages/model/src/
  index.ts                 public API
  types.ts                 the types in section 1, hand-written
  schemas/                 entities.ts, commands.ts, log.ts, index.ts
  ids.ts
  errors.ts                helpers for CommandError
  snapshot.ts              emptySnapshot, emptyRecords, cell and ordering helpers
  invariants.ts
  apply/                   index.ts (apply, applyAll), structure.ts, elements.ts,
                           meaning.ts, detail.ts, records.ts (applyRecord)
  workspace.ts             applyToWorkspace, replayLog, undoTargets
  lint.ts
  diff.ts
  diff-to-commands.ts
  impact.ts
  testing/                 fast-check arbitraries, exported as @journeymapper/model/testing
apps/server/src/store/     SQLite store
seed/src/                  frailty pathway content
```
