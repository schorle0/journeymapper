# Decisions contract

The exact contract for M4 Decisions: proposals with an impact summary, the decision inbox, deciding, versions and version compare, investigations, and the board page with Claude's narrative. It builds on [MODEL-CONTRACT.md](MODEL-CONTRACT.md), [APP-CONTRACT.md](APP-CONTRACT.md), [MCP-CONTRACT.md](MCP-CONTRACT.md) and [BRANCH-CONTRACT.md](BRANCH-CONTRACT.md), and fills in where the [MVP build spec](MVP-BUILD-SPEC.md) is silent. The spec still wins on anything this file doesn't cover. The product decisions behind it are D31 to D34 in [PLANNING.md](PLANNING.md#decisions); the build choices are B55 onwards in [DECISIONS.md](../DECISIONS.md).

Changes to this contract are orchestrator decisions. Changes to the shape of the data model need Sebastian.

**Contents:** [1 Code map](#1-code-map) · [2 Model](#2-model) · [3 Store](#3-store) · [4 HTTP API](#4-http-api) · [5 MCP](#5-mcp) · [6 Web app](#6-web-app) · [7 Seed](#7-seed) · [8 Testing and the gate](#8-testing-and-the-gate)

**How a decision travels**

1. Shared branches pile up into gaps (M3). When a gap reaches the journey's threshold, the Gaps tab says it's ready for a proposal and how to ask Claude.
2. In Claude Code or Claude Desktop the person says "Turn this gap into a proposal". Claude reads the gap, the branches behind it and the official version, and `propose_change` files an **open proposal**: a title, a rationale, evidence, the branches as its source, and combined commands written against the official version. The branches become `proposed`. Nothing else changes. Claude can also propose on its own, and a coordinator can propose releasing their own draft changes.
3. The **decision inbox** lists open proposals, most branches behind them first, then oldest first. Opening one shows its title, rationale, evidence with strength, the accounts behind it, the next version drawn on the grid against the official one, and the impact summary: what it touches, the checks after it, its conflicts, and the draft's unreleased changes that go out with it. Lines can be removed, and the title and rationale edited.
4. The person **decides**: merge, decline or investigate, with a rationale and a loop level (one is suggested). A merge needs no conflicts: it applies the lines to the draft and releases the draft as the next version, linked to the decision. Declining closes the proposal. Investigating opens an investigation and keeps the proposal open for a later decision (D34).
5. **Versions** never change, and any two can be compared on the grid. A merged version links to its decision.
6. **Investigations** come from a gap or a decision. They show as a marker on their element, and move from open to reporting to closed.
7. The **board page** gives one journey on one A4 page: metrics with traffic lights, the top gaps, open investigations, decisions waiting, the last five decisions, and Claude's summary.

## 1. Code map

```
packages/model/src/
  types.ts, schemas/      D32 and D33 fields and records, releaseVersion.decisionId, error codes   (2.1)
  workspace.ts            releaseVersion for later versions                                          (2.2)
  decisions/              review.ts (proposalReview, suggestLoop), lines.ts (removeProposalLines),
                          inbox.ts (sortProposals, proposalState), index.ts                          (2.3 to 2.5)
  branches/gaps.ts        proposed branches count; GapView gains proposalIds and label               (2.6)
  board/                  board.ts (boardData), index.ts                                             (2.7)
apps/server/src/
  store/                  schema version 4: proposals, decisions, investigations, narratives,
                          gap labels; the decision-flow methods                                     (3)
  http/                   proposals.ts, investigations.ts, journey-flow.ts (evidence, narrative,
                          gap labels, board), flow.ts (GET /api/flow); `flow` live events            (4)
  seed/                   loads the seed's decision flow                                             (7)
apps/mcp/src/
  tools/                  propose-change, list-open-decisions, get-decision, label-gaps,
                          add-evidence, get-board-data, set-board-narrative                          (5.2)
  content/, prompts/      draft_proposal, group_gaps, write_board_summary; the guide v3              (5.3)
apps/web/src/
  api/, state/            the decision flow: fetch, file, edit, decide, investigations, narrative    (6.1)
  decisions/              the Decisions panel, the proposal view and decide form, versions,
                          investigations                                                             (6.2 to 6.5)
  panel/                  the element's investigations                                               (6.5)
  canvas/                 investigation markers, level 0 counts, proposal and version marks          (6.6)
  board/                  the board page                                                             (6.8)
  shell/                  the Decisions button, proposal, decision and compare modes, the official
                          line, the board route, the URL                                             (6.7, 6.9)
seed/src/                 flow.ts: version 2 of the medicines journey by a past decision, an open
                          proposal from Claude, an open investigation                                (7)
```

`packages/model/src/index.ts` stays the orchestrator's: builders don't edit it, and exports are added at review. So do the new `decisions/index.ts` and `board/index.ts`. No new dependencies in M4.

## 2. Model

Pure, like the rest of the model: no clock, no randomness, no I/O.

### 2.1 Types

D32 adds four fields and one log source; D33 adds two records. All additive: nothing stored before M4 changes.

```ts
interface Proposal {
  id: Id; journeyId: Id; baseVersionId: Id;
  title: string;                      // D32: non-blank, at most 120 characters
  source: { kind: 'branches'; branchIds: Id[] } | { kind: 'assistant' } | { kind: 'person'; userId: Id };
  commands: Command[];                // at most 500
  rationale: string;                  // non-blank, at most 20,000 characters
  evidenceIds: Id[];
  impact: ImpactSummary;              // as computed when it was filed or last edited (3.2)
  status: 'open' | 'decided';
  createdAt: string;                  // D32
}

interface Decision {                  // the spec's, unchanged
  id: Id; proposalId: Id; outcome: 'merge' | 'decline' | 'investigate';
  rationale: string;                  // non-blank, at most 20,000 characters
  decidedBy: Id[];                    // non-empty
  loop: 'single' | 'double' | 'triple';
  decidedAt: string; versionId?: Id; investigationId?: Id;
}

interface Investigation {
  id: Id;
  journeyId: Id;                      // D32
  gapId?: Id; elementId?: Id;
  hypothesis: string;                 // non-blank, at most 2,000 characters
  ownerRole: string;                  // non-blank, at most 120 characters
  status: 'open' | 'reporting' | 'closed';
  dueAt?: string;
  openedAt: string;                   // D32
}

// D32: the two entries a merge writes say which decision wrote them.
interface LogEntry { /* … */ source?: { kind: 'suggestion'; suggestionId: Id } | { kind: 'decision'; decisionId: Id } }

// D33: one narrative per journey, replaced on each write.
interface BoardNarrative { journeyId: Id; text: string; author: Actor; writtenAt: string }   // text: non-blank, at most 4,000
// D33: one label per gap; gaps with the same label form a group.
interface GapLabel { gapId: Id; journeyId: Id; label: string; author: Actor; labelledAt: string }   // label: non-blank, at most 60

// releaseVersion (BRANCH-CONTRACT 2.1) gains the decision that releases a later version.
type ReleaseVersionCommand = {
  type: 'releaseVersion';
  version: { id: Id; journeyId: Id; number: number; note: string; releasedAt: string; decisionId?: Id };
};

type ErrorCode = /* BRANCH-CONTRACT 2.1, plus: */ 'INVALID_PROPOSAL' | 'NOT_OPEN' | 'CONFLICTS' | 'NOTHING_TO_RELEASE';
```

- Lengths count after trimming; the store trims titles, labels, roles and the narrative before saving. A `branches` source has at least one branch id. Investigation `dueAt` is an ISO datetime.
- `BoardNarrativeSchema` and `GapLabelSchema` are new and strict. The type-equality tests cover every changed and new type.

### 2.2 Later versions

`applyToWorkspace` on `releaseVersion`, replacing BRANCH-CONTRACT 2.2's number rule:

- `number` must be the journey's next number: 1 when it has no version, else its highest number plus one. Otherwise `INVALID_COMMAND`: `The next version of "<journey>" is 3, not 5.`
- Version 1 has no decision (D27): with a `decisionId`, `INVALID_COMMAND`: `Version 1 of "<journey>" is released without a decision.`
- Every later version needs one: without a `decisionId`, `INVALID_COMMAND`: `Version 2 of "<journey>" needs the decision that releases it.` The model doesn't check that the decision exists, since decisions live in the store (3); the store writes both in one transaction.
- Effect, event and inverse as in M3: the snapshot is the draft as it is now, with `decisionId` kept on the version.

### 2.3 Reviewing a proposal

```ts
interface ProposalLine {
  index: number;
  text: string;                  // describeCommands(draft, commands)[index]
  conflict?: Conflict;           // this line's conflict, if it has one
}
interface ProposalReview {
  official: Version;             // the journey's official version now
  base: Version;                 // the version the proposal was written against
  impact: ImpactSummary;         // computeImpact({ draft, base: base.snapshot, commands, evidence, now }).summary
  after: JourneySnapshot;        // the draft with every line that applies: the next version
  lines: ProposalLine[];
  unreleased: string[];          // the draft's changes since the official version, one line each
  release: Overlay;              // branchOverlay(official.snapshot, after): the next version on the grid
  nextVersion: number;           // official.number + 1
  suggestedLoop: Decision['loop'];   // suggestLoop(release.diff)
  blocked: string | null;        // why it can't be merged now; null when it can
}
function proposalReview(state: WorkspaceState, proposal: Proposal, now: string):
  { ok: true; review: ProposalReview } | { ok: false; error: CommandError };
function suggestLoop(diff: SnapshotDiff): Decision['loop'];
```

- `evidence` is the journey's evidence records. Errors: the journey is gone (`NOT_FOUND`), it has no official version (`NO_VERSION`), the base version is gone (`NOT_FOUND`).
- `unreleased`: `describeCommands(official.snapshot, diffToCommands(official.snapshot, draft))`, with metric and journey names as the server's summary lines use them. Empty when the draft matches the official version. If `diffToCommands` throws (only for differences no command makes), one line: `The draft differs from version <n> in ways no single change describes.`
- **`suggestLoop`**: `triple` when the purpose is added, removed or changed, or any hard limit is added, removed, changed or moved; else `double` when any element is added, removed or moved, or changed in any field but `freshness` (an agent binding is an element field); else `single`. The spec: "Suggest double when elements or agent bindings change and triple when Purpose changes".
- **`blocked`**, the first that applies:
  - Conflicts: `Resolve the 2 conflicts first: remove the lines that conflict, or change the draft so they apply.` For one: `Resolve the conflict first: remove the line that conflicts, or change the draft so it applies.`
  - Nothing to release, when `isEmptyDiff(diffSnapshots(official.snapshot, after))`: `Nothing to release: with this proposal the draft is the same as version 2.`
- The store's decide (3.3) uses this same function, so what the person sees is what they get.

### 2.4 Removing lines

```ts
function removeProposalLines(base: JourneySnapshot, commands: readonly Command[], remove: readonly number[]):
  { commands: Command[]; removed: number[] };
```

Removes the given lines and every line that needs one of them, by `lineDependencies(base, commands)` and `dependencyClosure(…, 'neededBy')` (MCP-CONTRACT 3.5). `removed` is every removed index, ascending; `commands` keeps the rest in order. An index out of range or repeated throws a `RangeError`; the store checks first.

### 2.5 The inbox

```ts
function branchCount(proposal: Proposal): number;          // branchIds.length for a branches source, else 0
function sortProposals(proposals: readonly Proposal[]): Proposal[];   // branchCount desc, then createdAt asc, then id asc
type ProposalState = 'waiting' | 'investigating' | 'merged' | 'declined';
function proposalState(proposal: Proposal, decisions: readonly Decision[], investigations: readonly Investigation[]): ProposalState;
```

`proposalState`: a decided proposal is `merged` or `declined` by its last decision (by `decidedAt`, then id). An open one is `investigating` when its last decision opened an investigation that isn't `closed`, else `waiting`.

### 2.6 Gaps in M4

- `computeGaps` counts branches whose status is `shared` **or `proposed`**, still only on the official version. A gap stays until its branches are merged or declined. Branches on an older version stop counting once a newer version is released (B61).
- `describeGaps` gains a last, optional argument `extras?: { proposals?: readonly Proposal[]; labels?: readonly GapLabel[] }`. `GapView` gains `proposalIds?: Id[]` (the open proposals whose `branches` source names any branch behind the gap, by `createdAt` then id; absent when there are none) and `label?: string` (the gap's label; absent when it has none). Both stay absent without `extras`, so every existing caller gets exactly what it got in M3.

### 2.7 Board data

```ts
interface BoardMetric {
  metricId: Id; name: string; unit: string; synthetic: boolean;
  outcome: string;               // the statement of the outcome it measures
  stageName: string;
  status: HealthStatus; latest?: { at: string; value: number }; threshold?: { op: '<' | '>'; value: number };
}
interface BoardDecision {
  decision: Decision; proposalTitle: string; versionNumber?: number;
}
interface BoardData {
  journey: { id: Id; name: string; serviceName: string };
  official: { id: Id; number: number; releasedAt: string } | null;
  narrative: BoardNarrative | null;
  metrics: { person: BoardMetric[]; business: BoardMetric[] };   // at most 3 each
  gaps: GapView[];               // the top five, with proposalIds and labels (2.6)
  gapCount: number;
  investigations: Investigation[];   // open and reporting
  waiting: { proposal: Proposal; state: ProposalState }[];       // open proposals, in sortProposals order
  lastDecisions: BoardDecision[];    // at most 5
}
interface BoardInput {
  state: WorkspaceState; journeyId: Id;
  branches: readonly Branch[]; proposals: readonly Proposal[]; decisions: readonly Decision[];
  investigations: readonly Investigation[]; narrative: BoardNarrative | null; labels: readonly GapLabel[];
}
function boardData(input: BoardInput): { ok: true; board: BoardData } | { ok: false; error: CommandError };
```

- An unknown journey is `NOT_FOUND`. The blueprint is the official version's snapshot, or the draft when there is none.
- **Metrics:** walk the outcomes by stage order, then outcome id; for `person` outcomes take each metric id in order that is a metric in the journey's records and not taken yet, until three; the same for `business`. `operations` outcomes aren't on the board. Health by `metricHealth`.
- **Gaps:** `describeGaps` over the counting branches (2.6), with `extras`; the first five and the total.
- **Investigations:** the journey's, status `open` or `reporting`, by `dueAt` ascending (none last), then `openedAt`, then id.
- **Decisions:** the journey's decisions (by their proposal's journey), newest first by `decidedAt` then id; `versionNumber` from `versionId`.

## 3. Store

### 3.1 Schema version 4

```sql
CREATE TABLE proposals (
  id TEXT PRIMARY KEY, journey_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'decided')),
  created_at TEXT NOT NULL,
  rev INTEGER NOT NULL UNIQUE,
  data TEXT NOT NULL                -- JSON Proposal
);
CREATE TABLE decisions (            -- insert only
  id TEXT PRIMARY KEY, journey_id TEXT NOT NULL, proposal_id TEXT NOT NULL,
  decided_at TEXT NOT NULL,
  rev INTEGER NOT NULL UNIQUE,
  data TEXT NOT NULL                -- JSON Decision
);
CREATE TABLE investigations (
  id TEXT PRIMARY KEY, journey_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'reporting', 'closed')),
  rev INTEGER NOT NULL UNIQUE,
  data TEXT NOT NULL                -- JSON Investigation
);
CREATE TABLE board_narratives (journey_id TEXT PRIMARY KEY, rev INTEGER NOT NULL UNIQUE, data TEXT NOT NULL);
CREATE TABLE gap_labels (gap_id TEXT PRIMARY KEY, journey_id TEXT NOT NULL, rev INTEGER NOT NULL UNIQUE, data TEXT NOT NULL);
```

The five tables are the **decision flow** and share one rev counter, kept in `meta` under `flow_rev`: every write to any of them, a removal included, takes the next rev, so the counter never goes back (B56). An M3 file migrates in place. Like suggestions and branches, the flow lives outside the command log: only a merge writes the log, and adding evidence is an ordinary record entry. Rows read back through their schemas.

### 3.2 Methods

```ts
class BlueprintStore {
  // … M0 to M3 methods, unchanged …
  fileProposal(input: FileProposalInput, actor: Actor, at: string, newId: () => Id):
    StoreResult<{ proposal: Proposal; ids: Record<string, Id>; lines: string[] }>;
  editProposal(id: Id, patch: { title?: string; rationale?: string; removeLines?: number[] }, at: string):
    StoreResult<{ proposal: Proposal; removed: number[] }>;
  decideProposal(id: Id, input: DecideInput, actor: Actor, at: string, newId: () => Id): StoreResult<DecideResult>;
  openInvestigation(input: InvestigationInput, at: string, id: Id): StoreResult<Investigation>;
  setInvestigationStatus(id: Id, status: Investigation['status']): StoreResult<Investigation>;
  setNarrative(journeyId: Id, text: string, author: Actor, at: string): StoreResult<BoardNarrative>;
  clearNarrative(journeyId: Id): StoreResult<null>;
  labelGaps(journeyId: Id, labels: { gapId: Id; label: string }[], author: Actor, at: string): StoreResult<GapLabel[]>;
  insertProposal(proposal: Proposal): StoreResult<Proposal>;            // the seed loader only
  getProposal(id: Id): Proposal | undefined;
  listProposals(filter?: { journeyId?: Id; status?: Proposal['status'] }): Proposal[];   // newest first
  getDecision(id: Id): Decision | undefined;
  listDecisions(filter?: { journeyId?: Id; proposalId?: Id }): Decision[];             // newest first
  getInvestigation(id: Id): Investigation | undefined;
  listInvestigations(filter?: { journeyId?: Id; status?: Investigation['status'] }): Investigation[];  // newest first
  getNarrative(journeyId: Id): BoardNarrative | undefined;
  listNarratives(): BoardNarrative[];
  listGapLabels(journeyId?: Id): GapLabel[];
  flowRev(): number;                                                     // 0 when nothing was written
}

type FileProposalInput = {
  journeyId: Id; title: string; rationale: string;
  source: { kind: 'branches'; branchIds: Id[] } | { kind: 'assistant' } | { kind: 'person' };
  commands: unknown[];              // draft commands against the official version; [] for a person
  evidenceIds: Id[];
};
type DecideInput =
  | { outcome: 'merge'; rationale: string; loop: Decision['loop']; note?: string }
  | { outcome: 'decline'; rationale: string; loop: Decision['loop'] }
  | { outcome: 'investigate'; rationale: string; loop: Decision['loop'];
      investigation: { hypothesis: string; ownerRole: string; dueAt?: string; elementId?: Id } };
interface DecideResult {
  decision: Decision; proposal: Proposal; version?: Version; investigation?: Investigation;
  writes: WriteResult[];            // the log entries a merge wrote, in seq order; [] otherwise
}
type InvestigationInput = { journeyId: Id; gapId?: Id; elementId?: Id; hypothesis: string; ownerRole: string; dueAt?: string };
```

Every method is one `BEGIN IMMEDIATE` transaction, all or nothing. Lists are newest first by their date column, then id, both descending.

| Method | Checks | Effect |
| --- | --- | --- |
| `fileProposal` | the journey exists (`NOT_FOUND`) and has an official version (`NO_VERSION`); title and rationale (`INVALID_PROPOSAL`, as below); each evidence id is evidence of this journey (`NOT_FOUND`: `There is no evidence with the id <id> in "<journey>". Add it with add_evidence first, or leave it out.`). **Branches:** each branch exists and is visible (`NOT_FOUND`), is of this journey, is `shared` (`WRONG_STATUS`: `The GP's branch is already in a proposal.`, `…is private.`, and so on) and is on the official version (`WRONG_STATUS`: `The GP's branch is on version 1, but the official version is 2.`). **Person:** `actor` is a person; `commands` is empty (`INVALID_PROPOSAL`: `A proposal to release the draft carries no commands of its own.`); the draft differs from the official version (`NOTHING_TO_RELEASE`: `The draft is the same as version 2, so there is nothing to propose.`). **Branches and assistant:** `resolveDraft(official.snapshot, commands, { newId, now: at, actor, subject: 'proposal' })` with 1 to 500 commands; its issues come back as `INVALID_PROPOSAL`: `The proposal has 3 problems, so nothing was filed. Fix them and send it again.`, with `issues` | an `open` proposal with a fresh id (the first id `newId` gives), `baseVersionId` the official version, `source.userId` the actor's for a person, `createdAt` `at`, `impact` from `computeImpact({ draft, base: official.snapshot, commands, evidence, now: at })`. A branches source sets its branches to `proposed`. `lines` is `describeCommands(official.snapshot, commands)` |
| `editProposal` | exists (`NOT_FOUND`); open (`NOT_OPEN`: `This proposal was already decided.`); at least one key; title and rationale as above; `removeLines` are distinct valid indexes, at least one (`INVALID_COMMAND`) | title and rationale set; lines removed with `removeProposalLines(base, …)`; `impact` recomputed at `at` |
| `decideProposal` | 3.3 | 3.3 |
| `openInvestigation` | the journey exists; at least one of `gapId` and `elementId` (`INVALID_COMMAND`); a `gapId` is a gap of the journey now (`NOT_FOUND`: `There is no gap with the id <id> in "<journey>" now.`); an `elementId` is an element of the draft or the official version (`NOT_FOUND`); hypothesis and owner role non-blank (`INVALID_COMMAND`) | an `open` investigation with `openedAt` `at`; with only a `gapId`, `elementId` is the gap's element when it has one |
| `setInvestigationStatus` | exists; not `closed` (`WRONG_STATUS`: `This investigation is closed.`); a different status (`WRONG_STATUS`: `This investigation is already reporting.`) | status set |
| `setNarrative` | the journey exists; text as in 2.1 (`INVALID_COMMAND`) | the journey's narrative replaced |
| `clearNarrative` | a narrative exists (`NOT_FOUND`: `"<journey>" has no board summary.`) | the row deleted; the flow rev still moves on |
| `labelGaps` | the journey exists; 1 to 100 labels; each `gapId` a gap of the journey now; labels as in 2.1 (`INVALID_COMMAND`, naming the gap's position) | each label written, replacing any label the gap had; returns the journey's labels by `gapId` |
| `insertProposal` | `ProposalSchema`; a new id; the journey and its base version exist | inserted as it is |

The messages say whose branch by its role, `The GP's branch`, never by id.

### 3.3 Deciding

`decideProposal`, in one transaction:

1. The proposal exists (`NOT_FOUND`) and is open (`NOT_OPEN`). `actor` is a person (`decidedBy: [actor.userId]`). The rationale is non-blank (`INVALID_COMMAND`: `Write why you decided this.`). `loop` is one of the three.
2. **Merge.** `proposalReview(state, proposal, at)`. Its error, if any. `blocked` by conflicts is `CONFLICTS`; by nothing to release, `NOTHING_TO_RELEASE`, both with its words. Otherwise, with ids from `newId` in this order, the decision's then the version's:
   - append a `do` entry for the journey with the proposal's commands, by `actor`, when there are any;
   - append a workspace entry with `releaseVersion { id, journeyId, number: nextVersion, note, releasedAt: at, decisionId }`, where `note` is the trimmed `note`, or the proposal's title;
   - both entries carry `source: { kind: 'decision', decisionId }` (D32);
   - insert the decision (`outcome: 'merge'`, `versionId`); set the proposal `decided`; set a branches source's branches to `merged`.
3. **Decline.** Insert the decision; set the proposal `decided`; set a branches source's branches to `declined`.
4. **Investigate.** Hypothesis and owner role as in `openInvestigation`; an `elementId` an element of the draft or the official version. With ids from `newId`, the decision's then the investigation's: insert the investigation (`open`, `openedAt` `at`, the proposal's journey) and the decision with its `investigationId`. The proposal stays `open` and its branches `proposed` (D34).

Undo works on the merge's `do` entry like on any other of the person's: the draft goes back, and the released version stays as it was, so the draft then differs from it. A `releaseVersion` can't be undone.

## 4. HTTP API

### 4.1 Routes

Added to APP-CONTRACT 3.4, MCP-CONTRACT 5.1 and BRANCH-CONTRACT 4. Errors as there, with `issues` for `INVALID_PROPOSAL`. `NOT_OPEN`, `WRONG_STATUS`, `NO_VERSION`, `CONFLICTS` and `NOTHING_TO_RELEASE` are `409`; other store rejections `422`.

| Route | Who | Does | Success |
| --- | --- | --- | --- |
| `GET /api/flow?journeyId=` | any | The decision flow, or one journey's | `200 FlowResponse` |
| `POST /api/proposals` | 4.2 | File a proposal | `201 { proposal, ids, lines, reviewUrl }` |
| `GET /api/proposals/:id` | any | One proposal | `200 { proposal }` |
| `POST /api/proposals/:id/edit` | app | Body `{ title?, rationale?, removeLines? }` | `200 { proposal, removed }` |
| `POST /api/proposals/:id/decide` | app | Body `DecideInput` (3.2) | `200 { decision, proposal, version?, investigation?, writes: WriteResponse[] }` |
| `GET /api/decisions/:id` | any | One decision with what it touched | `200 { decision, proposal, version?, investigation? }` |
| `POST /api/investigations` | app | Body `InvestigationInput` | `201 { investigation }` |
| `POST /api/investigations/:id/status` | app | Body `{ status }` | `200 { investigation }` |
| `POST /api/journeys/:journeyId/evidence` | any | Body `{ client, attachedTo, strength, summary, source }`: Claude's evidence (4.3) | `201 { evidence, write: WriteResponse }` |
| `POST /api/journeys/:journeyId/narrative` | any | Body `{ client, text }`: Claude's board summary | `200 { narrative }` |
| `POST /api/journeys/:journeyId/narrative/clear` | app | Remove the board summary | `200 {}` |
| `POST /api/journeys/:journeyId/gap-labels` | any | Body `{ client, labels: [{ gapId, label }] }` | `200 { labels: GapLabel[] }` |
| `GET /api/journeys/:journeyId/board` | any | `boardData` with the store's flow and the local user's visible branches | `200 { board }`, `422 NOT_FOUND` |

```ts
interface FlowResponse {
  rev: number;                         // flowRev()
  proposals: Proposal[]; decisions: Decision[]; investigations: Investigation[];
  narratives: BoardNarrative[]; gapLabels: GapLabel[];
}
```

- **App-only routes** need an allowed `Origin`, as accepting a suggestion does, with the message `Decisions are made in the app. Open http://127.0.0.1:<port>/ and use the Decisions panel.` (for edit, decide and investigations) or `The board summary is removed in the app.` (for clear).
- `client` is as in MCP-CONTRACT 5.2. The actor for `client` writes is `{ kind: 'assistant', client }`; the server makes ids and stamps the time.
- Bodies have exactly the keys listed (others are `400`), and a body that isn't that shape is `400 BAD_REQUEST`, saying what the shape is.

### 4.2 Filing a proposal

Two shapes:

- **From Claude**, no `Origin` needed: `{ client, journeyId, title, rationale, source: { kind: 'branches', branchIds } | { kind: 'assistant' }, commands, evidenceIds? }`.
- **From the app**, with an allowed `Origin`: `{ journeyId, title, rationale }`, a person's proposal to release the draft (source `person`, the local user, no commands).

A body with `client` is Claude's; without it, the app's, and without an allowed `Origin` that is `403` with the app-only message. `reviewUrl` is `<server>/?proposal=<id>`.

### 4.3 Claude's evidence

`add_evidence` writes an `addEvidence` record command (D22) as one `do` entry for the journey, by the assistant: `{ id: <fresh>, attachedTo, strength, summary, source, addedBy: { kind: 'assistant', client }, addedAt: <now> }`.

- `strength` is at most `quantitative`: `tested` is `422 INVALID_COMMAND`, `Claude can add evidence up to quantitative. Tested evidence comes from a person.` (the spec's limit).
- `summary` and `source` non-blank, at most 2,000 and 500 characters.
- `attachedTo` must be an element or stage of the journey's draft or official version, a gap of the journey now, or a proposal, decision or investigation of the journey (`422 NOT_FOUND`: `There is nothing with the id <id> in "<journey>" that evidence can attach to.`).

### 4.4 Live updates

One more event, after the M3 ones in every sync: when `flowRev()` has moved past the last rev announced, one `flow` event with the new rev.

```
event: flow
data: {"rev":12}
```

A decision that merges also writes two log entries and the branches, so it is announced as two `change` events, the `branch` events and one `flow` event. Clients refetch the flow on every `hello` and on a `flow` event above their rev.

## 5. MCP

### 5.1 The MCP rule from M4

Server version `0.4.0`, whose instructions also mention proposals. The rule (MCP-CONTRACT 6) now reads: **a command that arrives through MCP never changes the draft or an official version; it becomes a suggestion, a branch or a proposal that a person accepts, saves, shares or decides on in the app.** Claude writes three things directly, each marked as its own: evidence records (D22, at most `quantitative`), gap labels and the board summary (D33).

- `api.ts` gains exactly eight requests: `GET /api/flow`, `POST /api/proposals`, `GET /api/proposals/:id`, `GET /api/decisions/:id`, `POST /api/journeys/:id/evidence`, `POST /api/journeys/:id/narrative`, `POST /api/journeys/:id/gap-labels` and `GET /api/journeys/:id/board`. The test that lists them is updated.
- Every tool's contract test still checks the state and the log after every call: unchanged, except that `add_evidence` appends exactly one entry, by the assistant, holding one `addEvidence` and nothing else, and leaves every draft and version exactly as before. `propose_change` writes only the proposals table and its branches' status; `label_gaps` and `set_board_narrative` only their own tables.
- Deciding, editing a proposal and opening investigations need the app's `Origin`; a test shows the MCP client is refused and nothing is written.

### 5.2 Tools

| Tool | Input | Result |
| --- | --- | --- |
| `propose_change` | `journeyId`, `title`, `rationale`, `source?` (`{ kind: 'branches', branchIds }` or `{ kind: 'assistant' }`, default `assistant`), `commands` (1 to 500 draft commands), `evidenceIds?` | `{ proposalId, journeyId, journeyName, status: 'open', baseVersion: { id, number }, lines: [{ line, text }], ids, impact: { stages, elements, roles, agents, outcomes, conflicts, checksAfter }, reviewUrl }`, sentence `Filed a proposal with 3 lines for 'Frailty pathway'. A person decides on it in the app: <reviewUrl>` |
| `list_branches` | `journeyId`, `branchIds?` | `{ branches: [{ id, journeyId, journeyName, authorRole, status, createdAt, baseVersion: { id, number }, account: { text, stageId?, stageName? }, lines: [{ line, text }] }] }`: the journey's branches whose status is `shared` or `proposed` (only those, also when `branchIds` names others), newest first, with `lines` from `describeCommands` on each branch's base version. It reads `GET /api/branches`, a request `api.ts` already makes. Found by M4-06: `draft_proposal` needs to read what each branch behind a gap says |
| `list_open_decisions` | `journeyId?` | `{ proposals: [{ id, journeyId, journeyName, title, source, roles, branchCount, state, createdAt, lineCount }], investigations: [{ id, journeyId, journeyName, hypothesis, ownerRole, status, dueAt, gapId, elementId, elementTitle }] }`: open proposals in `sortProposals` order, investigations open or reporting |
| `get_decision` | `id`: a proposal's or a decision's | `{ proposal: { …the proposal without impact, lines: [{ line, text, conflict }] }, review: { nextVersion, conflicts, checksAfter, unreleased, suggestedLoop, blocked } \| null, decisions, versions: [{ id, number, releasedAt }], investigations }`: `review` only for an open proposal |
| `label_gaps` | `journeyId`, `labels` (1 to 100 `{ gapId, label }`) | `{ journeyId, journeyName, labels: [{ gapId, label, title }] }`, sentence `Labelled 5 gaps in 2 groups for 'Frailty pathway'.` |
| `add_evidence` | `journeyId`, `attachedTo`, `strength` (`assumption` to `quantitative`), `summary`, `source` | `{ evidenceId, journeyId, attachedTo, strength }`, sentence `Added quantitative evidence to 'Call the pharmacy'. It shows as Claude's.` |
| `get_board_data` | `journeyId` | `{ board, boardUrl }`, with `boardUrl` `<server>/board?journey=<id>` |
| `set_board_narrative` | `journeyId`, `text` (1 to 4,000 characters) | `{ journeyId, journeyName, narrative, boardUrl }`, sentence `Wrote the board summary for 'Frailty pathway'. It shows on the board page, marked as Claude's: <boardUrl>` |

- `list_journeys` gains `openProposals` on each journey.
- `propose_change` advertises `DraftCommandSchema` for `commands` and checks only the envelope, like `suggest_changes`. Its description says the commands are written against the journey's **official version** (read `get_blueprint_context` with `version: 'official'` first), that a `branches` source names the shared branches it answers, and that a person decides on it in the app.
- `impact` in `propose_change` gives counts and names: `stages` and `elements` as titles, `roles`, `agents`, `outcomes` as statements, `conflicts` as messages with their line numbers, `checksAfter` as the number of lint warnings after.
- Annotations as in MCP-CONTRACT 7.5: read tools `readOnlyHint: true`; the four writing tools `readOnlyHint: false, destructiveHint: false`.

### 5.3 Prompts and the guide

| Prompt | Arguments | What it asks Claude to do |
| --- | --- | --- |
| `draft_proposal` | `journeyId` (required), `gapId?` | Turn a gap (or the gaps that are ready, when no gap is given) into one proposal: read the gaps, the branches behind them and the official version; write combined commands that change only what the branches agree on; a title and a rationale that cite the roles and their accounts without quoting names; the branches as the source; one `propose_change` call |
| `group_gaps` | `journeyId` (required) | Read the gaps and give each a short label so related gaps share one; one `label_gaps` call |
| `write_board_summary` | `journeyId` (required) | Read `get_board_data` and write a short summary for leaders (at most 150 words, plain words, no figures that aren't in the data, synthetic data called synthetic); one `set_board_narrative` call |

Each returns the three messages MCP-CONTRACT 7.6 describes. `CONTENT_VERSIONS` gains the three at version 1; the modelling guide goes to version 3, with sections **Proposals and decisions** (what a proposal is, its sources, that commands are against the official version and replayed on the draft, conflicts, that a person decides), **Evidence** (strengths, Claude's limit), **Gaps and labels**, and **The board**, and one worked `propose_change` call. Hashes and snapshots as in MCP-CONTRACT 7.8.

### 5.4 Fixtures

`fixtures/proposal-pharmacy-commands.json`: draft commands for the seed's three-branch gap (the call to the pharmacy in Return home) against the frailty journey's version 1. The contract tests file it through `propose_change` with the three branches as the source, and the end-to-end test merges it.

## 6. Web app

### 6.1 Data layer

```ts
// src/api/client.ts
fetchFlow(journeyId?): Promise<ApiResult<FlowResponse>>;
fileReleaseProposal(input: { journeyId; title; rationale }): Promise<ApiResult<{ proposal: Proposal; … }>>;
editProposal(id, patch), decideProposal(id, input: DecideInput), fetchDecision(id);
openInvestigation(input: InvestigationInput), setInvestigationStatus(id, status), clearNarrative(journeyId);
fetchBoard(journeyId): Promise<ApiResult<{ board: BoardData }>>;      // for tests and parity
// src/api/live.ts: handlers gain onFlow(event: { rev: number })

// src/state/workspace.ts: WorkspaceView gains
flow: { status: 'loading' | 'ready' | 'error'; rev: number; proposals: Proposal[]; decisions: Decision[];
        investigations: Investigation[]; narratives: BoardNarrative[]; gapLabels: GapLabel[] };
```

The store fetches the flow on `start()`, every `hello` and every `flow` event above its rev, coalescing like the other refreshes. Each action counts in `pending`, sets `lastError` on failure, and resolves after the flow (and for a decide that merges, the state and the branches) is refetched. The board page and the gaps compute from the flow and the state in the browser, so they update the moment anything changes.

### 6.2 The Decisions panel

A `Decisions` button in the top bar beside `Branches`, with the number of open proposals as its badge (`Decisions, 2 waiting`). Its panel, in the side panel's place like the others, has four tabs:

- **Waiting:** open proposals in `sortProposals` order, for every journey. Each shows its title, the journey, where it came from (`From 3 branches: Community nurse, Home care worker, GP`, `Drafted by Claude`, `From you`), its age (`2 days ago`), `Investigating` when it is, and `2 conflicts` when it has any. Each opens the proposal (6.3). Empty: `No decisions waiting. When a gap is ready, ask Claude to turn it into a proposal.` For the focus journey, when its draft holds unreleased changes: `Propose releasing the draft`, a small form with a title (prefilled `Release the draft changes`) and a rationale, then `File proposal`.
- **Decided:** decisions newest first: the outcome in words (`Merged into version 3`, `Declined`, `Investigation opened`), the proposal's title, the date, the loop (`Double loop`), and the start of the rationale. Each opens the decision (6.4).
- **Versions:** the focus journey's versions, newest first (6.4).
- **Investigations:** every investigation, open and reporting first (6.5).

### 6.3 The proposal and the decide form

Opening a proposal shows it in the panel and puts the grid in **proposal mode** (6.9). The panel, top to bottom:

- The title, the journey, where it came from, and when. A decided proposal says how it was decided and links to the decision.
- **Why:** the rationale. `Edit` swaps the title and rationale for a form (`Save`, `Cancel`).
- **Evidence:** each evidence item with its strength in words, summary, source and who added it (`Claude (claude-code)` for Claude's), and **Accounts behind it**: each branch's role and account, collapsed under the role.
- **What it changes:** the impact summary in words: `Stages: Return home`, `Steps: Call the pharmacy, Start the home care visits`, `Roles: …`, `Agents: …`, `Outcomes: …`, each list `None` when empty; `Checks after: 3 warnings`, expandable to the list.
- **Conflicts**, when there are any: each with its line and the model's message.
- **Released with it**, when the draft holds unreleased changes: `The draft has 2 changes that aren't in version 2 yet. Merging releases them too.` and the lines.
- **Lines:** each line's text, marked `Conflict` when it has one, with `Remove line`. Removing a line that others need asks first: `Remove this line and the 2 lines that need it?`.
- **Decide** (open proposals only): a radio group `Merge into version 3`, `Decline`, `Investigate first`; `Why you decided this` (required); the loop as a radio group, `Single loop: tactics within the current design`, `Double loop: changes the design itself`, `Triple loop: changes the purpose`, with the suggested one ticked and `Suggested: double loop, because steps change.` beside it; for a merge, `Release note` (prefilled with the title); for an investigation, `Hypothesis`, `Owner role`, `Due date` (optional, a date) and `Step` (optional: the steps the proposal touches). The button says what it does: `Merge and release version 3`, `Decline proposal`, `Open investigation`. Merge is disabled with `blocked`'s words beside it, and asks first: `Merge this proposal and release version 3? People and agents reading the official version get it.`
- After: a merge closes the proposal, shows the journey at level 1, and says `Released version 3.`; a decline goes back to Waiting and says `Declined the proposal.`; an investigation keeps the proposal open and says `Opened an investigation.`. Errors from the server show in a `role="alert"` region in the panel.

### 6.4 Versions, compare and decisions

- **Versions tab:** each version as `Version 3`, its date, its note, and for a decided one `Merged: <proposal title>` as a link to the decision; version 1 says `Released without a decision`. Each later version has `Show changes`, which compares it with the one before. Below: **Compare**, two selects (`From`, `To`: every version and, in `To`, `The draft`), defaulting to the previous and latest version, and `Compare`.
- **Compare mode** (6.9) draws `branchOverlay(from, to)` on the grid with the version words (6.6), with the banner `Comparing version 2 with version 3.` (or `with the draft.`) and the overlay or side-by-side toggle, whose headings are `Version 2` and `Version 3` (or `The draft`).
- **A decision** opens in the panel: the outcome, why, who (`you`) and when, the loop, the proposal's title and rationale, and its version (`Version 3`, which opens the compare with the version before) or its investigation. A merge's decision puts the grid in compare mode for its version and the one before.

### 6.5 Investigations

- **Opening one:** from a gap in the Branches panel's Gaps tab (`Open an investigation`), and from the decide form. The form asks for the hypothesis, the owner role and an optional due date.
- **The Investigations tab** lists each with its hypothesis, the step's title (or the gap's), the owner role, the due date (`Due 3 Nov 2026`, `Overdue` after it), and its status in words (`Open`, `Reporting`, `Closed`), with `Mark as reporting` and `Close` as the status allows. Selecting one goes to its element at level 3.
- **The element's side panel** gains **Investigations**: those on the element, with the same words and buttons.

### 6.6 The canvas

- **Investigation markers.** The canvas gains `investigations?: ReadonlySet<Id>`: the elements with an open or reporting investigation. Their cards, at levels 1 to 3, carry a small marker with its word drawn by CSS (`Investigating`), and their accessible name gains `, under investigation`. Not drawn in a preview, an overlay or a compare.
- **Level 0** gains `counts?: ReadonlyMap<Id, { gaps: number; waiting: number }>`: each journey's summary says `Gaps: 3` and `Decisions waiting: 1`, or `none` for 0, in place of M1's placeholders.
- **Marks words.** `MarksContext` gains `proposal` and `version`: `, added by the proposal`, `, changed by the proposal`, and `, added in this version`, `, changed in this version`; removed, moved and ghost read as for branches.

### 6.7 The official line

At levels 1 to 3, above the grid, for the focus journey: a thin rule in the accent colour and one line of text. With an official version: `Official: version 2, released 20 Oct 2026.` then `The draft has 3 changes not released yet.` with `Show changes` (compare with the draft) and `Propose release` (the Waiting tab's form), or `The draft matches version 2.`. Without one: `No official version yet.` with `Release version 1` (asks first, as in My step). Hidden in every mode but the plain grid.

### 6.8 The board page

A page of its own at `/board?journey=<id>` (the first journey of the first service when the id is missing or unknown), linked as `Board` from the grid's top bar and back with `Working grid`. A select switches journeys. Built from `boardData` in the browser.

- **Heading:** the journey's name, `Board`, the official version (`Version 2, released 20 Oct 2026`) and today's date.
- **Summary:** the narrative, with `Written by Claude (claude-code), 20 Oct 2026` and `Remove summary` (asks first). Empty: `No summary yet. Ask Claude to write the board summary.`
- **For people** and **For the business:** up to three metrics each: name, latest value and unit, target (`Target: below 3 days`), a traffic light that is a colour, an icon and a word (`On target`, `Off target`, `No data`), and `Synthetic demo data` when synthetic. None: `No person metrics yet.`
- **Top gaps** (up to five, and `3 more` when there are), **Open investigations**, **Decisions waiting**, **Last decisions** (up to five). Every item is a link into the grid: a gap or an investigation to its element at level 3, a proposal to `/?proposal=<id>`, a decision to `/?decision=<id>`. Empty lists say `None`.
- **Print:** `@page { size: A4; margin: 12mm }`; the controls are hidden, links print as text, the colours and icons stay, and the whole page fits one A4 page.

### 6.9 The shell, routes and the URL

- Routes: `/` the grid, `/my-step`, and `/board`. The top bar links: `My step` and `Board`.
- **Proposal mode** (`proposal=<id>`): like the branch overlay: read-only canvas showing `review.release.display` with its marks, the banner `Showing version 3 as it would be with this proposal.`, the overlay or side-by-side toggle (`Version 2` and `Version 3 with this proposal`) and `Close`. Undo and redo are disabled. Opening `/?proposal=<id>` opens it once the flow has loaded; a decided proposal opens its last decision with `That proposal has already been decided.` in the status area.
- **Decision mode** (`decision=<id>`) and **compare mode** (`from=<versionId>&to=<versionId or draft>`), with `compare=side` for side by side, as in 6.4.
- One mode at a time: a suggestion, a branch, a proposal, a decision or a compare. Their URL keys come after the level keys, in that order.
- The level 0 counts come from the gaps and the open proposals; the investigation markers from the flow.

## 7. Seed

The spec's history: one open proposal, one past decision with its version, one open investigation.

- **The past decision** is on the medicines reconciliation journey, so the frailty journey stays on version 1 and M3's branches and gaps keep their meaning (B64). After version 1, a coordinator's changes to that journey's draft (2 to 4 commands that keep its lint clean), then a person's proposal to release them (no commands, `Release the reviewed checklist` or similar, with a rationale), then a merge with a rationale and `double` loop: version 2, linked to the decision.
- **The open proposal** is Claude's (`source: assistant`) on the frailty journey's version 1: one or two commands that touch nothing the seed's branches touch and conflict with nothing, a title, a rationale and one evidence id of the seed's.
- **The open investigation** is on the gap the nurse and the home care worker make by moving the pharmacist's medicines check: a hypothesis, the owner role `Pharmacist`, due in 14 days.
- Nothing in it is a real person, a real number or a statistic. Every timestamp is the seed's `now` (`ctx.at(0)`), except the investigation's due date, 14 days after it (`ctx.at(-14)`).

The plan gains `flow`:

```ts
interface SeedFlow {
  pastRelease: {
    journeyKey: string;                    // 'medicines'
    commands: Command[];                   // the coordinator's draft changes after version 1
    proposal: { id: Id; title: string; rationale: string; createdAt: string };   // a person's (B59)
    decision: { id: Id; rationale: string; loop: Decision['loop']; note: string; decidedAt: string };
    versionId: Id;                         // version 2
    expectedDiff: SeedBranchDiff;          // version 1 to 2, by readable key, written by hand
  };
  openProposal: {
    journeyKey: string;                    // 'frailty'
    id: Id; title: string; rationale: string;
    commands: Command[];                   // real commands against version 1
    evidenceIds: Id[]; client: string;     // 'claude-code'
    createdAt: string;
  };
  investigation: {
    id: Id; journeyKey: string;
    gapId: Id; elementId: Id;              // a gap of plan.expectedGaps, as computeGaps ids it
    hypothesis: string; ownerRole: string; openedAt: string; dueAt: string;
  };
}
```

After the branches are inserted, the loader, as the local user unless said otherwise: writes `pastRelease.commands` to the journey's draft, one entry each; files the person's proposal with `fileProposal` (no commands; `newId` gives `proposal.id`); merges it with `decideProposal` (`newId` gives `decision.id`, then `versionId`); files the open proposal with `fileProposal` as `{ kind: 'assistant', client }` (`newId` gives `id`; the commands, being real, resolve as they are); then opens the investigation with `openInvestigation`. Each at its plan time.

## 8. Testing and the gate

- **Model:** unit tests for every rule in 2.2 to 2.7. Properties: for random proposals on random drafts, `proposalReview`'s `after` equals replaying the lines with no conflict on the draft; `blocked` is null exactly when there are no conflicts and something to release; `removeProposalLines` leaves a list closed under `needs` (a removed line can still leave a later line's position past the end, which the review then shows as a conflict); `sortProposals` is a total order independent of input order; `boardData` is deterministic.
- **Store:** every method and rejection; the migration of an M3 file; a merge writes exactly the two entries, the version and the decision, and replay rebuilds the version with its `decisionId`; decline and investigate write no log; the flow rev only moves forward; a property over random proposals: merging gives a draft equal to `applyAll` of the draft before with the proposal's commands, and version n+1's snapshot equals that draft.
- **HTTP:** every route, the app-only rule for each, `flow` events, the evidence limit.
- **MCP:** contract tests for the eight new tools and `list_journeys`; the MCP rule as in 5.1; the content hashes; the fixture proposal filed from the three branches.
- **End to end** (Playwright, B29): the built MCP server over stdio files the fixture proposal from the three branches; the Decisions badge shows it within a second; the proposal shows the three accounts, the impact and no conflicts; in a second proposal, removing a line that others need removes them too, after asking; merging with a rationale releases version 2 with its decision, the draft deep-equals `applyAll` of the draft before with the commands, the branches are merged and the gap is gone; the Versions tab shows version 2 linking to its decision, and its compare marks exactly the fixture's added element; declining the seed's open proposal; investigating from a gap shows a marker on its element; the board page prints to a one-page A4 PDF. axe finds no violations on the Decisions panel's tabs, the proposal view, the decide form, compare mode and the board page; a keyboard-only run opens a proposal and decides it.
- **The M4 gate:**

| Criterion | Proven by |
| --- | --- |
| Three shared branches become a proposal that you merge | The end-to-end test above, through the real MCP server without a model; the store's merge tests and property. Live in Claude, with the steps in `docs/LIVE-CHECK.md`: "Turn the gap into a proposal" |
| The new version shows the change and links to its decision | The end-to-end Versions and compare test against the fixture's added element, and the decision view linking back |
| The board page prints on one A4 page | The end-to-end print test: Chromium's PDF of `/board` at A4 has exactly one page, for the seed and after the merge |
