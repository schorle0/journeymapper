# Branches contract

The exact contract for M3 Branches: the first official version, accounts saved in My step, branches that Claude records through MCP, the diff overlay and side by side, and gaps. It builds on [MODEL-CONTRACT.md](MODEL-CONTRACT.md), [APP-CONTRACT.md](APP-CONTRACT.md) and [MCP-CONTRACT.md](MCP-CONTRACT.md), and fills in where the [MVP build spec](MVP-BUILD-SPEC.md) is silent. The spec still wins on anything this file doesn't cover. The product decisions behind it are D27 to D29 in [PLANNING.md](PLANNING.md#decisions); the build choices are B46 onwards in [DECISIONS.md](../DECISIONS.md).

Changes to this contract are orchestrator decisions. Changes to the shape of the data model need Sebastian.

**Contents:** [1 Code map](#1-code-map) · [2 Model](#2-model) · [3 Store](#3-store) · [4 HTTP API](#4-http-api) · [5 MCP](#5-mcp) · [6 Web app](#6-web-app) · [7 Seed](#7-seed) · [8 Testing and the gate](#8-testing-and-the-gate)

**How a branch travels**

1. A journey has an official version: version 1 is released straight from the draft (D27); later versions come from decisions in M4.
2. In My step, a person picks a journey and a stage or role, reads what should happen, and writes how it really goes. Saving stores a **pending** branch: the account, no commands yet (D28).
3. In Claude Code or Claude Desktop the person says "structure my pending accounts". Claude reads the account and the official version, and `record_branch` turns it into commands against that version. The branch becomes a **draft**.
4. The person previews the branch with the differences marked, adjusts it by hand if needed, saves it **privately**, and **shares** it when ready. A shared branch shows the author's role only (D29).
5. Shared branches turn into **gaps**, grouped by element, so the coordinator sees where reality differs from the plan and how many people say so.

## 1. Code map

```
packages/model/src/
  types.ts, schemas/      Branch (D28), Version use, releaseVersion, WorkspaceState.versions   (2.1)
  workspace.ts            releaseVersion, officialVersion                                       (2.2)
  ids-derived.ts          derivedId: stable ULIDs from a key, pure                              (2.3)
  branches/               state.ts (branchSnapshot), overlay.ts (branchOverlay),
                          gaps.ts (computeGaps, describeGaps), index.ts                         (2.4 to 2.6)
  mystep.ts               myStepBrief, rolesIn                                                  (2.7)
apps/server/src/
  store/                  schema version 3, versions and branches                               (3)
  http/                   versions.ts, branches.ts, gaps; live `branch` events                  (4)
  seed/                   releases version 1 and loads the seed's branches                      (7)
apps/mcp/src/
  tools/                  list-pending-accounts.ts, record-branch.ts, list-gaps.ts;
                          get_blueprint_context gains version 'official'                         (5)
  content/                structure_account v2, the modelling guide v2
apps/web/src/
  api/, state/            versions, branches, gaps                                              (6.1)
  mystep/                 the My step view                                                      (6.2)
  branches/               the Branches panel and gaps list                                      (6.3)
  canvas/                 overlay marks and ghosts; side by side                                (6.4, 6.5)
  shell/                  branch modes, the route and the URL                                   (6.6, 6.7)
seed/src/                 branches.ts: the three shared branches and one pending account        (7)
```

`packages/model/src/index.ts` stays the orchestrator's: builders don't edit it, and exports are added at review. No new dependencies in M3.

## 2. Model

Pure, like the rest of the model: no clock, no randomness, no I/O.

### 2.1 Types

D28 changes `Branch`; nothing else stored changes shape.

```ts
interface Branch {
  id: Id; journeyId: Id; baseVersionId: Id;
  author: Actor; authorRole: string;     // authorRole: non-blank
  showName: boolean;                     // D29: always false in the MVP
  account: { text: string; stageId?: Id };   // D28: stageId names the stage the account is about
  commands: Command[];
  status: 'pending' | 'draft' | 'private' | 'shared' | 'proposed' | 'merged' | 'declined';   // D28: 'pending'
  createdAt: string;
}

// The spec's Version, unchanged. In M3 every version is number 1 with no decisionId (D27).
interface Version { id: Id; journeyId: Id; number: number; snapshot: JourneySnapshot; note: string; decisionId?: Id; releasedAt: string }

// Contract types (MODEL-CONTRACT 2), extended:
interface WorkspaceState { services: Record<Id, Service>; journeys: Record<Id, JourneyState>; versions: Record<Id, Version> }

// A new workspace command (MODEL-CONTRACT 3.6), logged and replayed like the others.
type ReleaseVersionCommand = {
  type: 'releaseVersion';
  version: { id: Id; journeyId: Id; number: number; note: string; releasedAt: string };   // note: non-blank
};

type ErrorCode = /* MCP-CONTRACT 3.1, plus: */ 'INVALID_BRANCH' | 'NO_VERSION' | 'WRONG_STATUS';
```

- `BranchSchema`'s status enum gains `pending`, and `account` gains `stageId: IdSchema.optional()`. `account.text` is non-blank and at most 20,000 characters. A stored M2 branch (there are none) would still parse.
- `WorkspaceCommandSchema` and `AnyCommandSchema` gain `releaseVersion`; `WORKSPACE_COMMAND_TYPES` lists it. `VersionSchema` already exists.
- `emptyWorkspace()` gains `versions: {}`. Every place that builds a `WorkspaceState` by hand gains it too; the type-equality tests cover it.
- `Journey.officialVersionId` stays absent: the official version is derived (2.2), so releasing never changes the draft (B47).

### 2.2 Versions in the workspace

`applyToWorkspace` handles `releaseVersion` with `journeyId: null`, like the other workspace commands:

- Rejects: `INVALID_COMMAND` from the schema; `NOT_FOUND` when the journey doesn't exist; `DUPLICATE_ID` when the id is any service's, journey's or version's; `INVALID_COMMAND` when `number` isn't 1, or the journey already has a version: `"<journey>" already has version 1. Later versions come from a recorded decision.` (M4 replaces this number rule with DECISION-CONTRACT 2.2: the next number, and a decision for every version after 1.)
- Effect: `versions[id] = { ...version, snapshot: <the journey's draft as it is now> }`. The draft doesn't change. Event: `{ type: 'added', entity: 'version', id }` (`EntityKind` gains `version`).
- Inverse: none (workspace commands can't be undone).
- Invariant: a version, once in `versions`, never changes. `replayLog` rebuilds versions like everything else.

```ts
function officialVersion(state: WorkspaceState, journeyId: Id): Version | undefined;   // the highest number
function journeyVersions(state: WorkspaceState, journeyId: Id): Version[];            // by number ascending
```

### 2.3 Derived ids

```ts
function derivedId(key: string): Id;
```

A stable ULID from a string: time part 0, random part the first 10 bytes of a pure 128-bit FNV-1a hash of the key's UTF-8 bytes. The same key always gives the same id; different keys practically never collide. Used for gap ids (2.6) and ghost ids (2.5).

### 2.4 A branch's state

```ts
function branchBase(state: WorkspaceState, branch: Branch): JourneySnapshot | undefined;  // its version's snapshot
function branchSnapshot(state: WorkspaceState, branch: Branch):
  { ok: true; base: JourneySnapshot; snapshot: JourneySnapshot } | { ok: false; error: CommandError };
```

`snapshot` is `applyAll(base, branch.commands)`. `NO_VERSION` when the base version is missing; the model's error, with its index, when a command doesn't apply (which the store prevents).

### 2.5 The overlay

```ts
interface OverlayMarks {
  added: ReadonlySet<Id>;     // stages, lanes, elements, links the branch adds
  removed: ReadonlySet<Id>;   // ghosts of what it removes: their own ids
  changed: ReadonlySet<Id>;   // stages, lanes, elements, links with field changes, and the journey when anything changed
  moved: ReadonlySet<Id>;     // elements at their new place, and stages and lanes that moved
  ghosts: ReadonlyMap<Id, Id>; // ghost id → the moved element it stands for
}
interface Overlay { display: JourneySnapshot; marks: OverlayMarks; diff: SnapshotDiff }
function branchOverlay(base: JourneySnapshot, after: JourneySnapshot): Overlay;
```

`diff` is `diffSnapshots(base, after)`. `display` is `after` plus ghosts, so the canvas draws it with its usual renderers:

- **Removed stages and lanes** go back in at their base position: walking the base order, each removed one is inserted at `min(its base order, current count)`; then every order is renumbered. They're in `removed`.
- **Removed elements** go back into their base cell (whose stage and lane now exist, as real or ghost): in each cell, the branch's elements in slot order, then each removed element inserted at `min(its base slot, current count)`, walking base slots ascending; slots renumbered. In `removed`.
- **Removed touchpoints and cast members** (M8, B98) go back when a removed element that comes back names them, so the display still passes the invariants. They're in `removed`.
- **Moved elements** keep their new place and are in `moved`. Each also gets a **ghost** at its base cell and slot, placed like a removed element, with id `derivedId('ghost:' + id)`, the base element's title, type and lane, no links and no detail, and no agent unless it's an agent task, whose ghost keeps its binding so the display still passes invariant 7. In `ghosts`.
- **Removed links** go back in when both ends are in `display`; in `removed`.
- `display.journey.stageIds` and `laneIds` follow the new orders. `display` passes `checkInvariants` except `DUPLICATE_LINK`, which a removed link and an added link with the same ends and kind can break; the canvas doesn't care.
- `changed`: ids in `diff.*.changed` for stages, lanes, elements and links, excluding element changes that touch only `freshness`.

### 2.6 Gaps

```ts
interface GapInput { branch: Branch; base: JourneySnapshot; after: JourneySnapshot }
function computeGaps(official: Version, shared: readonly GapInput[]): Gap[];

interface GapView {
  gap: Gap;
  stageName: string;                 // from official, or the branch's new stage
  title: string;                     // the element's title, or for 'extra' the first branch's title
  roles: string[];                   // authorRole of each branch, in branchIds order
  reachedThreshold: boolean;         // branchIds.length >= the journey's gapThreshold
}
function describeGaps(official: Version, gaps: readonly Gap[], branches: readonly Branch[], shared: readonly GapInput[]): GapView[];
```

Only branches whose status is `shared` and whose `baseVersionId` is `official.id` count. Branches are taken in `createdAt`, then id, order. For each, `d = diffSnapshots(base, after)`:

| What the branch does | Gap key | `kind` | `stageId` | `elementId` |
| --- | --- | --- | --- | --- |
| Removes an element | `missing:<elementId>` | `missing` | its base stage | the element |
| Moves an element | `moved:<elementId>` | `moved` | its base stage | the element |
| Changes an element's `type`, `title`, `description`, `ownerRole`, `agent` or `childJourneyId` | `differs:<elementId>` | `differs` | its base stage | the element |
| Adds, removes or changes a link whose two ends are in the base and still in the branch | `differs:<from>` | `differs` | `from`'s base stage | `from` |
| Adds an element | an extra cluster (below) | `extra` | its stage in the branch | absent |

Changes to freshness, detail pages, outcomes, purpose, stages and lanes don't make gaps in M3. A link that comes or goes only because one of its ends was added or removed isn't a gap of its own: the `missing` or `extra` gap already says so. A changed link (an id reused with other ends) is tested as it was and as it is, separately, and counts on the `from` of each version that passes. A branch counts once per gap.

**Extra clusters.** An added element's stage key is its stage's id when the official version has that stage, else `new:` plus its stage's normalised name. It joins the first cluster, in creation order, with the same stage key whose first title is similar to its own; otherwise it starts a cluster. The cluster's key is `extra:<stage key>:<first element's id>`.

**Similar titles.** Normalise each title: lower case; every character outside `a-z0-9` becomes a space; split; drop the words `a an the to of and or for with at in on by from about their them they it is`; strip a trailing `s` from words longer than 3 letters. Two titles are similar when their word sets' Jaccard index (shared ÷ all) is at least 0.5, or both sets are empty.

**Ids and order.** `gap.id = derivedId('gap:' + journeyId + ':' + key)`. `branchIds` in branch order. Gaps sort by branch count descending, then the official stage order (new stages last), then element position, then id.

### 2.7 My step

```ts
type MyStepFocus = { kind: 'stage'; stageId: Id } | { kind: 'role'; role: string };
interface MyStepBrief {
  focus: MyStepFocus;
  stages: { id: Id; name: string; intendedOutcome: string; outcomes: { level: Outcome['level']; statement: string }[] }[];
  lanes: { id: Id; name: string; kind: LaneKind; elements: { id: Id; title: string; type: ElementType; ownerRole?: string; stageId: Id }[] }[];
  agents: { elementId: Id; title: string; agentName: string; authority: AgentBinding['authority']; escalatesTo: string; accountableRole: string }[];
  escalations: { fromTitle: string; toTitle: string }[];
}
function myStepBrief(snapshot: JourneySnapshot, focus: MyStepFocus): { ok: true; brief: MyStepBrief } | { ok: false; error: CommandError };
function rolesIn(snapshot: JourneySnapshot): string[];
```

- A **stage** focus: that stage; lanes that hold its elements, in lane order, elements in slot order.
- A **role** focus: the elements whose `ownerRole`, `agent.accountableRole` or `agent.escalatesTo` equals the role (trimmed, case-insensitive); `stages` are the stages that hold them, in order; lanes as above.
- `agents`: the bound elements among those. `escalations`: escalation links with at least one end among them, plus a line for each agent with a non-blank `escalatesTo` (`fromTitle` the element, `toTitle` the role).
- `rolesIn`: every non-blank `ownerRole`, `accountableRole` and `escalatesTo`, trimmed, unique case-insensitively (first spelling wins), sorted.
- Unknown stage: `NOT_FOUND`. A role nothing matches: `NOT_FOUND` with `No step in "<journey>" names the role "<role>".`

## 3. Store

### 3.1 Schema version 3

```sql
CREATE TABLE versions (
  id TEXT PRIMARY KEY, journey_id TEXT NOT NULL, number INTEGER NOT NULL,
  data TEXT NOT NULL,                              -- JSON Version
  UNIQUE (journey_id, number)
);
CREATE TABLE branches (
  id TEXT PRIMARY KEY, journey_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','draft','private','shared','proposed','merged','declined')),
  created_at TEXT NOT NULL,
  rev INTEGER NOT NULL UNIQUE,                     -- bumped on every write to this table
  data TEXT NOT NULL                               -- JSON Branch
);
```

A third table, `branch_discards (id TEXT PRIMARY KEY, journey_id TEXT NOT NULL, rev INTEGER NOT NULL UNIQUE)`, remembers discarded branches, so the rev never goes back and live updates can announce a discard; a discarded id is never used again. An M2 file migrates in place. Versions are part of the state: written in the same transaction as the log entry that releases them, insert only, loaded on open, and rebuilt by replay. Branches, like suggestions (B35), live outside the log.

### 3.2 Methods

```ts
class BlueprintStore {
  // … M0 to M2 methods, unchanged; state() now includes versions …
  getVersion(id: Id): Version | undefined;
  saveAccount(input: { journeyId: Id; authorRole: string; text: string; stageId?: Id }, actor: Actor, at: string, id: Id): StoreResult<Branch>;
  recordBranch(input: RecordBranchInput, actor: Actor, at: string, newId: () => Id): StoreResult<{ branch: Branch; ids: Record<string, Id> }>;
  appendBranchCommands(id: Id, commands: Command[], actor: Actor): StoreResult<Branch>;
  undoBranchCommand(id: Id, actor: Actor): StoreResult<Branch>;
  setBranchStatus(id: Id, status: 'private' | 'shared', actor: Actor): StoreResult<Branch>;
  discardBranch(id: Id, actor: Actor): StoreResult<null>;
  insertBranch(branch: Branch): StoreResult<Branch>;          // the seed loader only
  getBranch(id: Id): Branch | undefined;
  listBranches(filter?: { journeyId?: Id; status?: Branch['status'] }): Branch[];   // newest first
  branchesSince(rev: number): { rev: number; branch: Branch }[];       // branches that still exist
  discardedBranchesSince(rev: number): { rev: number; id: Id; journeyId: Id }[];
  branchesRev(): number;                                                // across both tables
}
type RecordBranchInput =
  | { branchId: Id; commands: unknown[] }                                                // a pending or draft branch
  | { journeyId: Id; authorRole: string; account: { text: string; stageId?: Id }; commands: unknown[] };
```

Every method is one `BEGIN IMMEDIATE` transaction, all or nothing, writing the `branches` table only. Rows read back through `BranchSchema`.

| Method | Checks | Effect |
| --- | --- | --- |
| `saveAccount` | the journey exists (`NOT_FOUND`); it has an official version (`NO_VERSION`: `"<journey>" has no official version yet. Release version 1 first.`); `stageId`, when given, is a stage of that version (`NOT_FOUND`); role and text as in 2.1 | a `pending` branch on the official version, by `actor`, `showName: false`, no commands |
| `recordBranch` | a `branchId` that exists (`NOT_FOUND`), whose status is `pending` or `draft` (`WRONG_STATUS`); or a journey as in `saveAccount`. Then `resolveDraft(base, commands, { newId, now: at, actor, subject: 'branch' })` (MCP-CONTRACT 3.3) | status `draft`, `commands` the resolved ones; a new branch's author is `LOCAL_USER` (the person whose account it is; Claude only structures it, so freshness says `actor`). Issues: `INVALID_BRANCH`, `The branch has 3 problems, so nothing was recorded. Fix them and send it again.`, with `issues` |
| `appendBranchCommands` | exists; author is `actor` (`WRONG_STATUS`: `Only the author can change a branch.`); status `pending`, `draft` or `private` (`WRONG_STATUS`: `A shared branch can't change.`); `applyAll(current branch state, commands)` succeeds (the model's error and index) | commands appended; `pending` becomes `draft` |
| `undoBranchCommand` | as above, and at least one command (`NOT_FOUND`: `There is nothing to undo in this branch.`) | the last command removed |
| `setBranchStatus` | author; `private` from `draft`; `shared` from `draft` or `private` (`WRONG_STATUS` otherwise) | status set |
| `discardBranch` | author; status `pending`, `draft` or `private` | the row deleted, and a `branch_discards` row added (the one method that writes two tables) |

## 4. HTTP API

Added to APP-CONTRACT 3.4 and MCP-CONTRACT 5.1. Errors as there, with `issues` for `INVALID_BRANCH`. `WRONG_STATUS` and `NO_VERSION` are `409`; other store rejections `422`.

| Route | Who | Does | Success |
| --- | --- | --- | --- |
| `POST /api/journeys/:journeyId/versions` | app | Body `{}` or `{ note }`: release version 1 (note default `Version 1`) | `200 WriteResponse` |
| `GET /api/versions/:id` | any | One version | `200 { version }` |
| `GET /api/branches?journeyId=&status=` | any | Branches the local user may see (below), newest first | `200 { rev, branches: Branch[] }` |
| `GET /api/branches/:id` | any | One branch, if visible | `200 { branch }`, else `404` |
| `POST /api/branches` | app | Body `{ journeyId, authorRole, text, stageId? }`: save an account | `201 { branch }` |
| `POST /api/branches/record` | any | Body `{ client, branchId, commands }` or `{ client, journeyId, authorRole, account, commands }` | `200 { branch, ids, lines: string[], reviewUrl }` |
| `POST /api/branches/:id/commands` | app | Body `{ commands }`: adjust by hand | `200 { branch }` |
| `POST /api/branches/:id/undo` | app | Undo the last command | `200 { branch }` |
| `POST /api/branches/:id/save` and `/share` | app | Save privately, share | `200 { branch }` |
| `POST /api/branches/:id/discard` | app | Discard | `200 {}` |
| `GET /api/journeys/:journeyId/gaps` | any | `describeGaps` over the shared branches on the official version | `200 { versionId, gaps: GapView[] }`, empty without a version |

- **Who.** "app" routes need an allowed `Origin`, as accepting a suggestion does (MCP-CONTRACT 5.4), with the message `Branches are saved, changed and shared in the app. Open http://127.0.0.1:<port>/my-step.` The MCP client sends no `Origin`, so Claude can record a branch but never save, share or discard one.
- **Visible branches.** The local user sees their own branches in every status, and other people's in `shared`, `proposed`, `merged` and `declined`. Private means private.
- **Record.** The server's actor is `{ kind: 'assistant', client }` for freshness; `lines` is `describeCommands(base, commands)`; `reviewUrl` is `<server>/my-step?branch=<id>`. `client` as in MCP-CONTRACT 5.2.
- **Live updates.** One `branch` event per branch written, in rev order, with `{ rev, id, journeyId, status }` (a discarded branch has status `discarded`). Versions arrive through the usual `change` events, since releasing writes the log. Clients refetch branches on every `hello`.

## 5. MCP

Server version `0.3.0`. The MCP rule (MCP-CONTRACT 6) now reads: a command that arrives through MCP never changes the draft or an official version; it becomes a suggestion or a branch that a person accepts, saves or shares in the app. `api.ts` gains exactly three requests, `GET /api/branches`, `POST /api/branches/record` and `GET /api/journeys/:id/gaps`, and the test listing them is updated. Every tool's contract test still checks that the log and the state are unchanged; `record_branch`'s also checks that only the `branches` table moved.

| Tool | Input | Result |
| --- | --- | --- |
| `list_pending_accounts` | `journeyId?` | `{ accounts: [{ branchId, journeyId, journeyName, authorRole, stageId?, stageName?, text, createdAt, baseVersion: { id, number } }] }` |
| `record_branch` | `branchId`, or `journeyId` + `authorRole` + `account: { text, stageId? }`; `commands` (1 to 500 draft commands) | `{ branchId, journeyId, journeyName, status: 'draft', lines: [{ line, text }], ids, reviewUrl }`, sentence `Recorded a draft branch with 8 changes for 'Frailty pathway'. The author reviews it in My step before saving or sharing: <reviewUrl>` |
| `list_gaps` | `journeyId` | the gaps route's result, with stage names, titles and roles |
| `get_blueprint_context` | gains `version: 'draft' \| 'official'` (default `draft`) | for `official`, the context of the journey's official version, with `version: 'official'` on the result; `NO_VERSION` when it has none; depth 0 ignores `version` |
| `list_journeys` | unchanged | each journey gains `officialVersion: { id, number, releasedAt } \| null` and `pendingAccounts` |

- `record_branch` advertises `DraftCommandSchema` for `commands` and checks only the envelope, like `suggest_changes`. Its description says the commands are against the branch's **official version**, not the draft, so Claude reads `get_blueprint_context` with `version: 'official'` first.
- **`structure_account` v2** (`CONTENT_VERSIONS.structure_account: 2`, new hash): with no account argument, list the pending accounts and record one branch per account; with an account argument (told in the chat), record a new branch for it with the role it states. Rules as in MCP-CONTRACT 7.6, plus: read the official version, model only the differences the account describes, keep everything else as it is, and tell the person to review each branch at its link.
- **The modelling guide v2** gains a section "Branches": what a branch is (a base version plus commands), that it's private until the author shares it, how `record_branch` differs from `suggest_changes`, and one worked `record_branch` call.
- Fixtures: `fixtures/account-nurse.md` stays; `fixtures/account-branch-commands.json` holds draft commands for it against the seed's official version, and the contract tests record it.

## 6. Web app

### 6.1 Data layer

```ts
// src/api/client.ts
fetchBranches(query?): Promise<ApiResult<{ rev: number; branches: Branch[] }>>;
saveAccount(input): Promise<ApiResult<{ branch: Branch }>>;
appendBranchCommands(id, commands), undoBranch(id), saveBranch(id), shareBranch(id), discardBranch(id);
releaseVersion(journeyId, note?): Promise<ApiResult<WriteResponse>>;
fetchGaps(journeyId): Promise<ApiResult<{ versionId: Id | null; gaps: GapView[] }>>;
// src/api/live.ts: handlers gain onBranch(event: BranchEvent)

// src/state/workspace.ts: WorkspaceView gains
branches: { status: 'loading' | 'ready' | 'error'; rev: number; list: Branch[] };
// and WorkspaceStore gains the matching actions, each resolving after the branches (and, for a release, the state) are refetched.
```

Gaps are computed in the browser with `computeGaps` and `describeGaps` from the state and the shared branches, so they update the moment a branch is shared; `fetchGaps` exists for tests and parity.

### 6.2 My step

A route of its own, `/my-step`, mobile first. The server already serves `index.html` for any path not under `/api/`.

- **Pick.** A journey (each with its official version, or `No official version yet` with a `Release version 1` button, which asks first: `Release version 1 of "<journey>"? People can then branch from it.`), then `By stage` or `By role` (`rolesIn`).
- **The brief** (`myStepBrief` on the official version): the stage's name and intended outcome under `What good looks like`, its outcomes, `What happens here` by lane, `Agents involved` with authority in words (`assists`, `works alongside`, `acts for`, `acts on its own`), and `When to escalate`.
- **Tell us how it really works.** A role field (prefilled from a role pick), a large text area, and `Save my account`. After saving: `Saved. Ask Claude to structure it: in Claude Code or Claude Desktop, say "Structure my pending accounts".`
- **My branches**, the local user's, newest first: status in words (`Waiting for Claude`, `Draft`, `Private`, `Shared`). A draft or private one opens its **preview**: the stage at level 2 on a compact read-only canvas with the overlay (6.4), the summary lines below, and `Save privately` (draft), `Share` (asks first: `Share this branch? It will show your role, not your name.`), `Discard` (asks first), and on a wide screen `Adjust on the grid`.
- Touch targets at least 44 px; it works at 375 px wide with no horizontal scroll; words follow APP-CONTRACT 6.2.

### 6.3 The Branches panel

A `Branches` button in the top bar beside `Suggestions`, with the count of shared branches as its badge. Its panel has two tabs:

- **Branches:** `Yours` (every status) and `Shared by others` (role, date, how many changes). Each opens the overlay (6.6).
- **Gaps:** `describeGaps`, grouped by stage: the title, the kind in words (`Missing in N branches`, `Moved in N`, `Done differently in N`, `Extra step in N`), the roles, and `Ready for a proposal` when the threshold is reached. Selecting one goes to its element at level 3 on the official version's overlay of the first branch behind it.
- Level 3's side panel gains `Branches and gaps`: the gaps on that element and the branches behind them.

### 6.4 Overlay marks

`CanvasMarks` (MCP-CONTRACT 8.4) gains `removed`, `moved` and `ghosts` (the 2.5 shapes); the M2 `added`, `changed` and `hovered` stay. On cards, stage and lane headers, connectors and level-0 rows:

- **Added:** as M2 (accent outline, `New`).
- **Removed:** faded, the title struck through, `Removed`.
- **Changed:** as M2 (dot, `Changed`).
- **Moved:** at the new place, `Moved`; its ghost: dashed outline, faded, `Was here`, not selectable by Tab, and its name says `<title>, moved from here`.
- Every mark adds to the accessible name and draws its tag word with CSS (WCAG 2.5.3), as in M2. Removed links are dashed and faded; added links in the accent colour.

### 6.5 Side by side

A toggle in the overlay banner: `Overlay` or `Side by side`. Side by side shows two read-only canvases next to each other (stacked below 900 px): the official version on the left with `removed` and `changed` marks, the branch on the right with `added`, `changed` and `moved`, both at the same level and focus, each fitted. Their headings are `Version 1` and `<role>'s branch`.

### 6.6 Branch modes in the shell

- **Overlay** (any visible branch): like review mode (MCP-CONTRACT 8.5): read-only canvas, `display` and `marks` from `branchOverlay(base, after)`, a banner `Showing <role>'s branch over version 1.` with the side-by-side toggle and `Close`. Undo and redo are disabled.
- **Adjust** (the author's draft or private branch): the canvas edits the branch state (no ghosts; `added`, `changed` and `moved` marks), `send` goes to `POST /api/branches/:id/commands`, undo to `/undo`, redo is disabled. The banner says `Adjusting your branch. Changes stay private until you share.` with `Save privately`, `Share` and `Done`.

### 6.7 Routes and the URL

- `/` is the grid; `/my-step` is My step. A link between them in each top bar: `My step` and `Working grid`.
- The grid's URL gains `branch=<id>` and `compare=side` after the level keys; `mode=adjust` for adjusting.
- My step's URL: `/my-step?journey=<id>&stage=<id>` or `&role=<text>`, and `branch=<id>` while a preview is open. Opening `/my-step?branch=<id>` (the `reviewUrl`) opens that branch's preview once branches have loaded.

## 7. Seed

- The loader releases version 1 of each seed journey after its commands (`releaseVersion`, note `Version 1 (demo)`, by `LOCAL_USER`, at `now`), then inserts the seed's branches with `insertBranch`.
- **Three shared branches** on the frailty journey's version 1, by three different people (`{ kind: 'person', userId: ctx.id('person.<key>') }`), roles `Community nurse`, `Home care worker` and `GP` (or the nearest roles the seed already uses), each with a first-person account (invented, no real data, no statistics) and 3 to 6 commands that match its account.
- **They overlap so gaps cluster**: one extra step all three add in the same stage with similar titles (one gap, three branches, reaching the threshold of 3); at least two other gaps with two branches each; and every gap kind (`missing`, `moved`, `differs`, `extra`) at least once.
- **One pending account** by the local user (role and stage from the seed), for the live check.
- The plan gains `branches` and `expectedGaps` (`kind`, element key or stage key and title, branch keys) and, per branch, `expectedDiff` (the element and link keys it adds, removes, changes and moves), written by hand as an independent oracle.

## 8. Testing and the gate

- **Model:** unit tests for every rule in 2.2 to 2.7. Properties: `branchOverlay`'s display holds every id of `after` and every removed id, marks match `diff`, and removing the ghosts and removed items gives back `after`'s elements in their slots; `computeGaps` is deterministic, independent of input order, and counts a branch at most once per gap; `derivedId` is stable.
- **Store:** every method and rejection; the migration of an M2 file; versions replay; branches survive reopening.
- **HTTP:** every route, the app-only rule, visibility, `branch` events.
- **MCP:** contract tests for the three new tools and the official context, the content hashes, and recording the fixture branch. The MCP rule tests as extended in section 5.
- **End to end** (Playwright, B29): My step at 375 px wide: pick, read the brief, save an account; the built MCP server over stdio records it (`list_pending_accounts`, then `record_branch` with the fixture); the preview shows its marks; save privately, then share; the gap list updates. The overlay of each seed branch marks exactly its `expectedDiff`; side by side shows both; adjusting a branch by hand applies and undoes. axe finds no violations on My step, the Branches panel, the overlay and side by side; a keyboard-only run saves an account and shares a branch.
- **The M3 gate:**

| Criterion | Proven by |
| --- | --- |
| An account typed in My step becomes a draft branch through Claude | The end-to-end MCP test above (a stand-in without a model), and Sebastian's live check: an account saved in My step, then "Structure my pending accounts" in Claude Code; steps written so he can run them with M2's |
| The overlay marks added, removed, changed and moved correctly on all seed branches | The end-to-end overlay test against each branch's hand-written `expectedDiff`, and the overlay properties |
