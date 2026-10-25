# MVP build spec

> **Status: early thinking, expected to change.**
> Copied on 16 Oct 2026 from the "MVP build spec" tab of Sebastian's Claude Doc, [Building a tool for the AI-era service blueprint](https://claude.ai/artifact/QHcfj1QVSawmP8M7eriEyJ). The text below was copied unchanged apart from this note and two internal links; later decisions are marked where they change it (D21, D22 and D24 in the data model, B19 for connector routing). This file is now the source of truth for the MVP build, and the Doc is no longer updated: change the spec here, in conversation (D18).
>
> Build it with the sebastians-orchestrator skill, following the working rules in [CLAUDE.md](../CLAUDE.md) (D19).
>
> Context, vision and the wider roadmap are in [PLANNING.md](PLANNING.md). Open decisions are tracked there too.

The first version of the living blueprint decision tool, written for Claude Code. Read it top to bottom, then build one milestone at a time.

## How to use this spec

Read the whole spec before writing code, then build milestone by milestone (M0 to M6). Each milestone has acceptance criteria; don't start the next one until they pass.

- Keep a `tasks.md` ledger in the repo root: one task per line, its status and its milestone.
- The `model` package is the heart. Every other part calls it, and nothing writes the model any other way.
- When the spec is silent, choose the simplest option that keeps the invariants, and record it in `DECISIONS.md`.
- Stop and ask before adding a dependency without a permissive or weak-copyleft licence, adding any outbound network call, or changing the shape of the data model.
- Write tests with the code, not after it.
- If the UXMap repo has working MCP code, port it rather than rewriting it.

## The product

A decision-making tool for people and AI agents, built on a living service blueprint. Teams describe a service by talking, and the tool turns that into a structured blueprint: stages across, lanes down. Frontline staff open their step, say how the work really goes, and the tool draws their version as a branch of the official one. Branches, evidence and agent proposals flow into a decision inbox. People decide, each decision is logged, and a merge releases a new version. Agents read the released version through MCP and can only propose.

**This first build is a local experiment:** one user, one machine. All AI work happens in Claude Code or Claude Desktop through the tool's local MCP server, so the app itself never calls a model and needs no API key. Accounts, collaboration, self-hosting for organisations and an in-app assistant come later.

The decisions it rests on:

- **Open source core.** Built so that organisations can later self-host it and keep all content on their own infrastructure. No telemetry, ever.
- **Constrained grid, not a freeform canvas.** Elements live in cells. Positions come from the model, never from dragging to coordinates.
- **One write path.** Every change is a typed command, validated against invariants.
- **AI through MCP, people accept.** Claude reads the blueprint and writes suggestions, branches and proposals through MCP. Nothing Claude writes changes the official version until a person accepts or decides in the app.
- **Branches are private by default.** Shared on purpose, merged only through a recorded decision.
- **Twin principles.** Every element shows how fresh it is. Released versions flow back out to agents, closing the loop. Proposals show their impact before anyone decides.

## Scope

The MVP proves three things: talking to Claude produces a valid blueprint, a lived account becomes a branch, and a branch can become a recorded decision and a new version that agents read.

**In the MVP:**

- Services, journeys, stages, lanes, elements, links, outcomes, metrics from CSV, evidence with strength, freshness per element
- Grid view with semantic zoom across five levels, auto-layout, connectors, keyboard editing, undo, SVG and PNG export
- Optional detail at the deepest level: detail pages on elements, and child journeys that blueprint a single step
- MCP server used from Claude Code and Claude Desktop: read context at any depth, structure accounts, suggest changes, record branches, propose, lint
- Suggestions inbox in the app: what Claude wrote, previewed on the grid, accepted or rejected by you
- My step view and branches: write an account, let Claude structure it, preview the difference, save privately, share
- Gaps from shared branches, grouped by element
- Proposals with an impact summary, a decision inbox, decisions, versions and version compare
- Investigations shown on the grid
- A one-page board view per journey
- Exports: JSON, Mermaid, a simple SKILL.md per stage, a delivery manual per role
- One command to start it all locally; no telemetry

**Later, not in the MVP:** accounts and roles, real-time collaboration, Docker self-hosting for organisations, an in-app AI assistant with its own keys, speech-to-text, any freeform canvas, live data connectors beyond CSV, process mining import, SSO, a hosted cloud, billing, policy compilation, AI Act document generation, Jira sync, and real patient data.

## Stack and repo layout

TypeScript everywhere, in one pnpm monorepo, with the model as a pure package every app depends on. Keep the model independent of storage, so Postgres and Yjs can replace SQLite when collaboration arrives.

| Part | Choice |
| --- | --- |
| Language and runtime | TypeScript in strict mode, current Node LTS, pnpm workspaces |
| Web app | React and Vite; plain CSS with design tokens |
| Canvas | CSS grid in the DOM for cells; SVG layer for connectors; orthogonal routing through the gutters by our own router (B19: elkjs can't route between fixed positions) |
| Local server | One Node process: HTTP API for the web app, server-sent events so the grid updates live when Claude changes something |
| Storage | One SQLite file holding the command log and current state |
| Validation | Zod schemas shared by web, server and MCP |
| MCP | Official MCP TypeScript SDK, stdio transport; a thin process that calls the local server's API |
| Tests | Vitest, fast-check for property tests, Playwright, axe |

```
/apps
  /web        grid, my step, suggestions, decision inbox, board page
  /server     local HTTP API, command log, SQLite, live updates
  /mcp        MCP server for Claude Code and Claude Desktop
/packages
  /model      types, Zod schemas, commands, invariants, lint, diff, impact, layout
  /exports    JSON, Mermaid, SKILL.md
/seed         frailty pathway demo
tasks.md   DECISIONS.md   README.md   LICENSE (placeholder)
```

## Data model

Elements are placed by stage, lane and slot only; the model holds no x/y coordinates. IDs are ULIDs. These types are the contract; the Zod schemas in `packages/model` must match them.

```ts
type Id = string; // ULID
type Actor =
  | { kind: 'person'; userId: Id }            // in the MVP, the single local user
  | { kind: 'assistant'; client: string }     // Claude via MCP, e.g. 'claude-code', 'claude-desktop'
  | { kind: 'agent'; agentId: Id };           // later: operational agents with their own tokens

type Freshness = {
  verifiedAt: string; // ISO date
  verifiedBy: Actor | { kind: 'feed'; source: string } | { kind: 'branch'; branchId: Id };
};

// D21: purpose lives on each journey's snapshot, so the service no longer points to one.
interface Service { id: Id; name: string; audience: string; journeyIds: Id[] }

// MVP: three text fields plus hard limits. Ben Reason's nine levers come later.
interface Purpose { id: Id; identity: string; intent: string; operations: string; hardLimits: HardLimit[] }
interface HardLimit { id: Id; text: string; appliesTo: Id[] } // element or stage ids

interface Journey {
  id: Id; serviceId: Id; name: string;
  stageIds: Id[]; laneIds: Id[];
  officialVersionId?: Id; gapThreshold: number; // default 3
}
interface Stage { id: Id; name: string; intendedOutcome: string; order: number }

type LaneKind = 'person' | 'frontstage' | 'backstage' | 'support' | 'data' | 'agent';
interface Lane { id: Id; kind: LaneKind; name: string; order: number }

type ElementType = 'action' | 'touchpoint' | 'handoff' | 'decision' | 'system' | 'agentTask';
interface Element {
  id: Id; stageId: Id; laneId: Id; slot: number;
  type: ElementType; title: string; description?: string; ownerRole?: string;
  freshness: Freshness; agent?: AgentBinding;
  sources?: Source[];                        // M7 (D38): where the step is written down
  // M8 (D40, D41, D45; VISUAL-CONTRACT 2.1):
  picture?: Picture; feeling?: Feeling;
  status?: StepStatus; plannedFor?: string;  // absent status means 'live'
  touchpointIds?: Id[];
}
type Picture =
  | { kind: 'scene'; recipe: SceneRecipe; description: string }  // drawn on this computer (packages/scenes)
  | { kind: 'image'; imageId: string; description: string };    // SHA-256 of the image's bytes
interface Feeling { score: -2 | -1 | 0 | 1 | 2; word: string; quote?: string; basis: EvidenceStrength }
type StepStatus = 'proposed' | 'planned' | 'built' | 'live' | 'atRisk' | 'retired';
interface Touchpoint { id: Id; name: string; kind: 'channel' | 'system' | 'document' | 'place' | 'device'; description?: string; ownerRole?: string }
interface CastMember { id: Id; name: string; role: string; look: Record<string, unknown> }
interface Source {
  id: Id; label: string; url?: string; system?: string; freshness: Freshness;
}
interface AgentBinding {
  agentName: string;
  authority: 'assistive' | 'collaborative' | 'delegated' | 'autonomous';
  escalatesTo: string; accountableRole: string;
}
interface Link { id: Id; from: Id; to: Id; kind: 'flow' | 'handoff' | 'escalation' }

interface Outcome { id: Id; stageId: Id; level: 'person' | 'business' | 'operations'; statement: string; metricIds: Id[] }
interface Metric {
  id: Id; name: string; unit: string; source: 'csv' | 'manual'; synthetic: boolean;
  series: { at: string; value: number }[];
  threshold?: { op: '<' | '>'; value: number };
}

type EvidenceStrength = 'assumption' | 'anecdote' | 'qualitative' | 'quantitative' | 'tested';
interface Evidence { id: Id; attachedTo: Id; strength: EvidenceStrength; summary: string; source: string; addedBy: Actor; addedAt: string }

// What Claude wrote through MCP, waiting for a person to accept it.
interface Suggestion {
  id: Id; journeyId: Id;
  // D24: a new journey, created only when the suggestion is accepted.
  target: { kind: 'draft' } | { kind: 'newJourney'; serviceId: Id; name: string } | { kind: 'branch'; branchId: Id };
  commands: Command[]; summary: string[]; // one readable line per command
  source: Actor; sourceText?: string;      // the account or document it came from
  status: 'pending' | 'accepted' | 'partly' | 'rejected'; createdAt: string;
}

// D28: a saved account waits as a 'pending' branch; it can name the stage it's about.
// D29: showName stays false in the MVP, which has no user names.
interface Branch {
  id: Id; journeyId: Id; baseVersionId: Id;
  author: Actor; authorRole: string; showName: boolean;
  account: { text: string; stageId?: Id };
  commands: Command[];
  status: 'pending' | 'draft' | 'private' | 'shared' | 'proposed' | 'merged' | 'declined';
  createdAt: string;
}
interface Gap { id: Id; journeyId: Id; stageId: Id; elementId?: Id; kind: 'differs' | 'missing' | 'extra' | 'moved'; branchIds: Id[] }
interface Investigation { id: Id; gapId?: Id; elementId?: Id; hypothesis: string; ownerRole: string; status: 'open' | 'reporting' | 'closed'; dueAt?: string }

interface Proposal {
  id: Id; journeyId: Id; baseVersionId: Id;
  source: { kind: 'branches'; branchIds: Id[] } | { kind: 'assistant' } | { kind: 'person'; userId: Id };
  commands: Command[]; rationale: string; evidenceIds: Id[];
  impact: ImpactSummary; status: 'open' | 'decided';
}
interface ImpactSummary {
  stagesTouched: Id[]; elementsTouched: Id[]; rolesTouched: string[];
  agentsTouched: string[]; outcomesTouched: Id[]; lintAfter: LintIssue[]; conflicts: Conflict[];
}
interface Decision {
  id: Id; proposalId: Id; outcome: 'merge' | 'decline' | 'investigate';
  rationale: string; decidedBy: Id[]; loop: 'single' | 'double' | 'triple';
  decidedAt: string; versionId?: Id; investigationId?: Id;
}
interface Version { id: Id; journeyId: Id; number: number; snapshot: JourneySnapshot; note: string; decisionId?: Id; releasedAt: string }

// Normalised, keyed by id. Diff, impact and exports all work on snapshots.
// D21: purpose (with its hard limits) and detail pages are part of the snapshot.
interface JourneySnapshot {
  journey: Journey; stages: Record<Id, Stage>; lanes: Record<Id, Lane>;
  elements: Record<Id, Element>; links: Record<Id, Link>; outcomes: Record<Id, Outcome>;
  purpose?: Purpose; detailPages: Record<Id, DetailPage>;
  touchpoints?: Record<Id, Touchpoint>; cast?: Record<Id, CastMember>;   // M8 (D45, D40)
}

// D22: evidence and metrics are live records beside each journey, never inside a version.
interface JourneyRecords { evidence: Record<Id, Evidence>; metrics: Record<Id, Metric> }
```

Changed on 17 Oct 2026 by D21 and D22, and on 18 Oct 2026 by D24, a suggestion can propose a new journey (see [PLANNING.md](PLANNING.md#decisions)). D25 adds a `source` to the log entries that apply an accepted suggestion, in MODEL-CONTRACT.md section 10. The exact command payloads, inverses, invariants, lint rules, diff and log format are in [MODEL-CONTRACT.md](MODEL-CONTRACT.md).

The optional detail level adds two fields to `Element` and one type. All of it can be empty: a blueprint is valid without any detail.

```ts
// Added to Element:
//   detailIds?: Id[];       // detail pages on this step
//   childJourneyId?: Id;    // a journey that blueprints this one step

interface DetailPage {
  id: Id; elementId: Id;
  kind: 'technical' | 'manual' | 'note';
  title: string; body: string;          // Markdown
  audienceRoles: string[];              // who it is for; drives the delivery manual
  refs: { label: string; url?: string; system?: string }[]; // systems, APIs, documents
  freshness: Freshness;
}
```

## Command API, invariants and lint

Every change is a `Command`: a discriminated union validated by Zod and applied by one pure function. Nothing else writes the model, so nobody can make it messy.

```ts
function apply(snapshot: JourneySnapshot, cmd: Command, actor: Actor):
  | { ok: true; snapshot: JourneySnapshot; events: DomainEvent[] }
  | { ok: false; error: { code: string; message: string } } // message in plain words
```

| Group | Commands |
| --- | --- |
| Structure | `addStage`, `renameStage`, `moveStage`, `removeStage`, `addLane`, `moveLane`, `removeLane` |
| Elements | `addElement`, `updateElement`, `moveElement` (to stage, lane, slot), `removeElement`, `linkElements`, `unlinkElements` |
| Meaning | `setIntendedOutcome`, `addOutcome`, `attachMetric`, `addEvidence`, `verifyElement`, `bindAgent`, `unbindAgent`, `setPurpose`, `addHardLimit` |
| Detail (optional) | `addDetailPage`, `updateDetailPage`, `removeDetailPage`, `attachChildJourney`, `detachChildJourney` |

The local server applies a validated command in one SQLite transaction, appends it to the command log, and pushes the change to the web app. The web app and the MCP server both send commands, never raw state.

**Invariants** (the command is rejected):

- An element references an existing stage and lane. Slots are unique per cell and reflow automatically.
- Links join two existing elements and never an element to itself.
- Removing a stage or lane that holds elements requires `cascade: true`.
- An `agentTask` element sits in an `agent` lane and has an `AgentBinding` with an accountable role.
- A released version's snapshot never changes.
- A command that arrives through MCP never changes the draft or the official version directly. It becomes a Suggestion, a Branch or a Proposal that a person accepts or decides on in the app.

**Lint** (warnings, never blocking):

- A stage without an intended outcome
- An element without an owner role
- A `decision` element backed only by `assumption` or `anecdote` evidence
- An element not verified for 90 days (configurable)
- A handoff without a link to the receiving element
- An agent binding without an escalation
- A hard limit not attached to any element

**Undo:** every applied command records its inverse in the log. Undo and redo replay those inverses, scoped to the person's own commands.

**Layout:** cell positions come from stage order, lane order and slot. Connectors are routed orthogonally through the gutters between cells and rerun after each change. Changed on 17 Oct 2026 by B19 in [DECISIONS.md](../DECISIONS.md): the spec first named elkjs, which can't route edges between nodes at fixed positions. The layout and routing contract is in [APP-CONTRACT.md](APP-CONTRACT.md).

## Branches, diff and merge

A branch is a base version plus a list of commands. Its state is `apply(baseSnapshot, commands)`, so a branch never copies the blueprint and never drifts from its base.

1. **Record.** In my step, write how the work really goes, or tell Claude. Claude structures the account through MCP into commands against the base version and files it as a draft branch (see [AI through MCP](#ai-through-mcp)).
2. **Preview.** The tool draws the branch on the grid with the differences marked. The worker can adjust by hand, using the same commands.
3. **Save.** Branches start `private`: only the author sees them.
4. **Share.** Sharing is a deliberate action. Shared branches show the author's role, and their name only if they opt in.
5. **Gaps.** On share, every entity the branch adds, removes, changes or moves updates a Gap keyed by stage and element. In the MVP, grouping is by element id, then by stage plus similar title.
6. **Propose.** When a gap reaches the journey's threshold (default 3 branches), the coordinator is prompted to turn it into a proposal. Claude drafts combined commands and a rationale through MCP; you edit them in the app.

**Diff engine** (in `packages/model`): compare two snapshots by id and return added, removed, changed (field by field) and moved (stage, lane or slot changed) for elements, links, stages and outcomes. The same engine powers branch previews, proposal impact and version compare.

**Display:** an overlay on the official grid, with added elements outlined in the accent colour, removed ones faded and struck through, changed ones marked with a dot, and moved ones showing a ghost at the old position. A toggle switches to side-by-side.

**Merge:** a proposal's commands are replayed on the current draft. A command that targets an entity that no longer exists, or a slot that is now taken, is a `Conflict`. Conflicts are listed in the impact summary and must be resolved by hand before the decision.

## Proposals, decisions and versions

Every change to the official blueprint passes a recorded human decision. This flow is the core of the product, so build it with the same care as the model.

- **Draft and official.** Each journey has one working draft, its current state in the local database, edited with commands. The official version is the last released snapshot. Contributors never edit the draft; they branch.
- **Proposal sources.** Branch clusters, agents through MCP, and coordinators releasing their own draft changes. All three produce the same `Proposal` object.
- **Impact summary (what-if).** Before anyone decides, compute which stages, elements, roles, agents and outcomes the proposal touches, the lint results after applying it, and any conflicts. It is rule-based: no predictions in the MVP.
- **Decision inbox.** Open proposals sorted by number of branches behind them, then age. Each shows the rationale, evidence with strength, the diff on the grid, and the impact summary.
- **Decide.** Three options: merge, decline with a reason, or open an investigation. The decider writes a rationale and picks the loop level. Suggest `double` when elements or agent bindings change and `triple` when Purpose changes.
- **Merge releases.** A merge applies the commands to the draft and releases it as a new numbered version, linked to the decision. If the draft holds other unreleased changes, the impact summary lists them and they are released together.
- **Versions.** Immutable snapshots. Any two can be compared with the diff engine. Branches and proposals record the version they were based on.
- **Investigations.** Opened from a gap or a decision, with a hypothesis, owner role and due date. They appear on the grid as a marker on their element.

## Views and interaction

Four views share one model. Each view is designed around a decision someone makes there.

- **Working grid** (coordinators, designers). Stages as columns, lanes as rows, cards in cells, with pan and zoom. Toggles for the branch overlay, evidence strength, freshness, investigations and agent authority. Keyboard: arrows move the selection, Enter edits, N adds an element in the selected cell, Delete asks for confirmation. Dragging only snaps between cells and slots. A side panel shows the selected element's details, evidence, outcomes and history.
- **Suggestions inbox** (a panel on the grid and in my step). Lists what Claude wrote through MCP as readable lines, for example "Add 'Call the family' in Frontstage, Return home". Hovering a line highlights it on the grid. You accept all, some or none; accepted lines apply as commands from you, with the suggestion as their source.
- **My step** (frontline, mobile first). Pick a journey and a role or stage. It shows what happens here, what good looks like, which agents are involved and when to escalate. A "Tell us how it really works" field saves the account; Claude picks it up through MCP and returns a draft branch. The preview is a compact grid of that stage with the differences marked, then Save privately or Share.
- **Decision inbox and decision page** (coordinators, leaders), as described above.
- **Board page** (leaders), one per journey. Up to three person and three business metrics, each with a traffic light against its threshold. It also shows the top five gaps, open investigations, decisions waiting and the last five decisions. Every item links into the grid. It prints on one A4 page from the browser.

**Look and feel:** calm and grid-first, greys plus one accent used for the official line and for decisions. Start with IBM Plex Sans and Mono (M8 moved to Libre Franklin, Lora and Geist Mono, B91). Contrast meets WCAG 2.2 AA, and touch targets in my step are at least 44 px.

## Zoom levels and detail

The grid zooms semantically: as you zoom in, the content changes level, not just size. Every level is a projection of the same snapshot, so nothing is drawn twice and nothing drifts.

| Level | Renders | Enter by |
| --- | --- | --- |
| 0 Service | One row per journey: stage strip, health from metric thresholds, gap count, decisions waiting | Zooming out from a journey, or the service home |
| 1 Journey | Full grid, element titles only, official line, overlays | Opening a journey |
| 2 Stage | One stage across all lanes, full cards with owner, agent authority, outcomes, freshness | Zooming into a stage column |
| 3 Element | One card expanded in place: description, evidence, metrics, history, branches and gaps touching it | Zooming into a card, or Enter on a selected card |
| 4 Detail (optional) | The element's detail pages, or its child journey rendered as a grid at level 1 | Zooming into an element that has detail; a marker shows that it does |

**Interaction:**

- Pinch, scroll with a modifier, or `+` and `-` zoom continuously. Level changes happen at thresholds with a short cross-fade, and the element under the cursor stays under the cursor.
- `Enter` zooms into the selection, `Esc` zooms out one level. A breadcrumb (Service › Journey › Stage › Element › Detail) is always visible and clickable.
- The URL encodes the level and focus, so any zoom state can be linked and shared.
- Elements without detail simply stop at level 3. Empty levels are never shown as empty boxes.

**Rules for detail:**

- Detail pages and child journeys are optional, and no lint rule asks for them.
- A child journey cannot contain any of its ancestors, so the model has no cycles.
- Detail changes go through commands, appear in diffs and proposals, and are versioned like everything else.
- The delivery manual export compiles, per role, every element that role owns or touches, its intended outcome, escalation, hard limits and the detail pages addressed to that role.

## AI through MCP

In the MVP the app calls no model. You work with Claude in Claude Code or Claude Desktop, and Claude works on the blueprint through the local MCP server, on your own Claude subscription inside Anthropic's own apps.

A session goes like this:

1. Start the tool locally. Claude Code or Claude Desktop launches the MCP server.
2. Ask Claude, for example "Map this document into a journey" or "Structure the pending accounts".
3. Claude reads the blueprint and writes suggestions, draft branches or proposals.
4. You review them in the app, highlighted on the grid, and accept or reject.

| Job | How you ask | Lands as |
| --- | --- | --- |
| Draft a journey from a document | "Map this into a journey" plus the text | A suggestion on the draft |
| Structure an account | "Structure the pending accounts" | A draft branch per account |
| Group gaps | "Group the new gaps" | Labels on gap groups |
| Draft a proposal | "Turn this gap into a proposal" | An open proposal |
| Write the board summary | "Write the board summary" | Narrative text, marked as Claude's |
| Explain lint | "What's wrong with this journey?" | An answer in the chat |

**Rules:**

- Every MCP write is validated by the same Zod schemas. Errors come back in plain words that Claude can act on.
- Nothing written through MCP changes the draft or the official version until you accept or decide in the app.
- The modelling rules travel with the server: MCP prompts such as `map_document` and `structure_account`, and a resource that explains lanes, element types and invariants. Claude Code and Claude Desktop then behave the same way. Version them, with fixtures and snapshot tests.
- Nothing leaves your machine except what Claude sends to Anthropic as part of your conversation.

**Later:** an in-app assistant behind a provider interface (API key, OpenRouter or a local model) for people who don't use Claude, plus speech-to-text for frontline accounts.

## MCP server

The MCP server is the only way AI touches the tool in the MVP. It runs locally over stdio, built on the official MCP TypeScript SDK, and calls the local server's API.

| Tool | What it does | Writes |
| --- | --- | --- |
| `list_journeys` | Services and journeys with their ids | Nothing |
| `get_blueprint_context` | The draft or released version at a chosen `depth` (0 to 4) and focus (service, journey, stage, lane or element), as JSON plus a short brief: purpose, intended outcome, roles, agent bindings, hard limits, escalation | Nothing |
| `get_element_detail` | An element's detail pages and child journey, if it has any | Nothing |
| `suggest_changes` | Commands against the draft, including detail commands, with one readable line each | A suggestion |
| `list_pending_accounts` | Accounts saved in my step that are waiting to be structured | Nothing |
| `record_branch` | Commands for one account against its base version | A draft branch |
| `list_gaps`, `label_gaps` | Read gaps, and attach short labels to groups | Labels only |
| `propose_change` | Commands, a rationale and evidence ids | An open proposal |
| `list_open_decisions`, `get_decision` | Read proposals, decisions and investigations | Nothing |
| `add_evidence` | Evidence on an element, at most `quantitative` strength | Evidence, marked as Claude's |
| `get_board_data`, `set_board_narrative` | Read board data, and write the narrative | Narrative, marked as Claude's |
| `lint_blueprint` | Lint issues for a journey | Nothing |

**Connect it** (see the [Claude Code MCP docs](https://code.claude.com/docs/en/mcp)):

```
# Claude Code
claude mcp add blueprint -- node /path/to/repo/apps/mcp/dist/index.js

# Claude Desktop: claude_desktop_config.json
{
  "mcpServers": {
    "blueprint": { "command": "node", "args": ["/path/to/repo/apps/mcp/dist/index.js"] }
  }
}
```

**Export:** `packages/exports` writes one SKILL.md per stage from a released version. Each covers the stage's purpose, intended outcome, roles, agent authority, escalation and hard limits, and is regenerated on every release. It also writes a delivery manual per role as Markdown, compiled as described in [Zoom levels and detail](#zoom-levels-and-detail).

**Later:** operational agents with their own tokens over streamable HTTP, scoped to journeys, filing proposals as themselves.

## Running locally

One user, one machine, nothing leaving it except your own conversations with Claude.

- **Start:** `pnpm install`, then `pnpm start` builds everything, loads the demo journey into an empty database and serves the app at http://127.0.0.1:4280 (D37). `pnpm dev` starts the local server and the web app for development. `pnpm seed` loads the demo journey. Data lives in `./data/blueprint.sqlite`.
- **Network:** the server binds to localhost only. No telemetry, no update checks, no outbound calls. The README says so in a section called "What leaves your machine".
- **User:** a single local user, no login.
- **Backup:** copy the SQLite file, or export everything as JSON from the app; `pnpm restore <file>` brings a JSON backup back into a new database (D37). The exact formats are in [PACKAGING-CONTRACT.md](PACKAGING-CONTRACT.md).
- **Privacy defaults stay in the code** for later: private branches visible to their author only, shared branches showing role rather than name unless the author opts in.
- **Licence:** the `LICENSE` file is a placeholder, and the repo stays private until the licence is chosen.

**Later:** accounts and roles, Docker Compose for organisations, Postgres and Yjs for real-time collaboration, and agent tokens over HTTP.

## Seed data

Ship one demo journey, clearly labelled as demo data, so every view has something real-looking to show from the first run.

- **Service:** "Frailty pathway (demo)", with a short Purpose text and three hard limits, for example "An agent never makes a clinical decision".
- **Stages:** Stay well, Access care, Cared for, Manage change, Return home. This follows the patient-flow structure in Ben Reason's healthcare prototype.
- **Lanes:** Person, Frontstage, Backstage, Support, Data, AI agents.
- **Content:** about 25 elements, 2 agent bindings, 6 outcomes, and 4 metrics with synthetic CSV series (`synthetic: true`). Evidence items cite placeholder sources and are marked as demo.
- **Lived reality:** 3 shared branches from different roles (nurse, home care worker, GP) that disagree with the official version in overlapping ways, so gaps cluster.
- **History:** 1 open proposal, 1 past decision with its version, 1 open investigation. Two elements carry optional detail: one technical page, and one child journey for medication reconciliation.

Use no real patient data. Present no invented statistic as real.

## Milestones

Seven milestones, each ending in something you can show. The targets in the right-hand column are requirements to test against, not measured facts.

| Milestone | Build | Done when |
| --- | --- | --- |
| M0 Foundations | Monorepo; model package with types, Zod schemas, commands, invariants, lint, diff, impact; SQLite command log; seed loader | `pnpm test` passes; property tests show no command sequence breaks an invariant; replaying the command log rebuilds the same state; the seed loads with only the expected lint warnings |
| M1 Grid and zoom | Grid view with semantic zoom levels 0 to 3, auto-layout, connectors, editing through commands, undo, live updates from the server, SVG and PNG export | No edit can place an element outside a cell; zooming from service to element keeps the focused element in place; undo restores the exact previous state; a command sent to the API from outside appears on the grid within a second |
| M2 MCP and suggestions | MCP server with read and suggest tools, MCP prompts and the modelling resource, suggestions inbox | From both Claude Code and Claude Desktop, "map this document into a journey" produces a valid suggestion; accepting some lines applies only those; invalid commands return errors Claude can fix |
| M3 Branches | My step, pending accounts, `record_branch`, preview, save, share; diff overlay and side-by-side; gaps | An account typed in my step becomes a draft branch through Claude; the overlay marks added, removed, changed and moved correctly on all seed branches |
| M4 Decisions | Proposals, impact summary, decision inbox, decide, versions, compare, investigations, board page with narrative | Three shared branches become a proposal that you merge; the new version shows the change and links to its decision; the board page prints on one A4 page |
| M5 Depth and agent context | Zoom level 4: detail pages and child journeys; delivery manual and SKILL.md exports; the stage brief in `get_blueprint_context`; a small test of Claude answering five seed scenarios with and without the brief | Zooming into an element opens its detail or child journey without leaving the zoom; the delivery manual for one seed role is complete and correct; exports regenerate on every release; the comparison is written up in `DECISIONS.md` |
| M6 Local packaging | README, one-command start, full JSON export, network check | On a fresh clone the README gets you to a working demo in under 15 minutes; a network capture shows no outbound calls from the tool |
| M7 Context (after the MVP, D38) | Sources on steps, a ranked audit, a one-step install for Claude Code and Claude Desktop, a local agent guide and `AGENTS.md` ([CONTEXT-CONTRACT.md](CONTEXT-CONTRACT.md)) | Sources added, edited, checked and removed by a person and by Claude, stale ones flagged; the audit ranked in the app and through MCP, each finding leading to its step; two commands for Claude Code and one file for Claude Desktop; a coding agent finds the guide, which matches the tools |

## Testing and definition of done

The model package carries most of the risk, so it gets the heaviest testing.

- **Model:** unit tests for every command, plus property tests with fast-check. Random command sequences never break an invariant. Diffing a branch against its base and replaying the diff gives the branch back. Merge flags exactly the conflicts it should.
- **MCP:** contract tests for every tool against a seeded local server, covering valid input, invalid input and the plain-language errors. No live model calls in CI.
- **End to end:** Playwright runs the core loop. Edit the grid, save an account in my step, file a draft branch through the MCP test client, share it, propose, decide, release.
- **Accessibility:** axe checks on every view, plus one keyboard-only run through grid editing.

A task is done when its tests pass, types are strict and lint is clean. It also needs no new outbound network calls, `tasks.md` updated, and `DECISIONS.md` updated if a choice was made.

## Open decisions

None of these blocks the MVP; each must be settled before the stage named.

| Decision | Settle before |
| --- | --- |
| Licence: AGPL-3.0 or Apache-2.0 | First public release |
| Product name | First public release |
| AI for people without Claude: API key, OpenRouter, Sign in with ChatGPT, or the tool as a connector in their assistant | Anyone but you uses it |
| Speech-to-text for frontline accounts, and whether local Whisper handles Danish clinical vocabulary | The pilot |
| Consent and retention rules for staff accounts, checked with a Danish data protection lawyer | The pilot |
| Pilot partner, and whether to involve Livework | The pilot |
| How Purpose grows from three text fields into Ben Reason's nine levers | Phase 3 |
| Whether what-if moves from rule-based impact to simulation | Phase 3 |
