# journeymapper planning: a tool for the AI-era service blueprint

> **Status: early thinking, expected to change.**
> First written on 16 Oct 2026 from Sebastian Nause-Blüml's notes of the same day, "Building a tool for the AI-era service blueprint". Nothing is built yet. The repo stays private until the licence is settled.
>
> - **Settled**: agreed for now. To change one, edit the row, add the date and add a line to the [change log](#change-log).
> - **Open**: still needs a decision. All open items are under [Open questions](#open-questions).
> - **Missing**: input the notes refer to that isn't in the repo yet.

**Where things are**

| File | What's in it |
| --- | --- |
| `docs/PLANNING.md` (this file) | Vision, purpose and context, decisions, requirements, product concept, how to build it, roadmap, MVP, business model, risks, open questions |
| [`docs/research/landscape.md`](research/landscape.md) | The full market research: vendors scored against the requirements, vendor profiles and prices, adjacent categories |
| [`docs/research/sources.md`](research/sources.md) | Every source from the notes, grouped by topic |

**Missing inputs**

- **MVP build spec.** The second tab of the original notes, "ready for Claude Code". Not in the repo and not reconstructed here. See [MVP build spec](#mvp-build-spec).
- **Five-layer diagram** ("living blueprint · 5 layers, 1 decision loop"). See [Five layers](#five-layers).
- **Architecture diagram** ("9 components, one write path"). See [Architecture and write path](#architecture-and-write-path).

**Contents:** [Summary](#summary) · [Vision](#vision) · [Purpose and context](#purpose-and-context) · [Decisions](#decisions) · [Requirements](#requirements) · [Why this gap](#why-this-gap) · [Product concept](#product-concept) · [How to build it](#how-to-build-it) · [Roadmap](#roadmap) · [MVP](#mvp) · [Business model and data protection](#business-model-and-data-protection) · [Risks](#risks) · [Open questions](#open-questions) · [Sources](#sources) · [Change log](#change-log)

---

## Summary

The tool is a decision-making tool for people and AI agents, built on a living service blueprint. The blueprint is the shared context: people build it by talking, frontline staff branch it to show how work really happens, and agents read it, gather evidence and draft options. People decide, and every decision is recorded and updates the model.

Journey management leaders such as TheyDo and JourneyTrack already cover structure, evidence, live data and delivery links. No tool found acts as a system prompt for agents, keeps a real decision log, or lets staff branch a workflow by voice. That is the opening.

Make it open source with a paid layer, so customers can self-host and keep their data. Build on the UXMap stack, rebuild Ben Reason's frailty pathway first, then pilot branches with one Danish team. Test early whether agents actually behave better with a blueprint as context, because nobody has shown that yet.

## Vision

**A living service blueprint that people and AI agents use to make decisions.**

- **One model, many readers.** A leadership team, a journey coordinator, a nurse at the bedside and an AI agent all work from the same typed model. Every view and every export is a projection of it, never a separate drawing.
- **Intended and actual, side by side.** The official blueprint says how the service should run. Frontline staff branch it to show how it really runs, by talking. Data feeds and traces add what systems can see.
- **People decide, and it's on record.** AI drafts, structures, clusters and proposes. Only a recorded human decision changes the official version, and every decision says who, what, why and on what evidence.
- **The blueprint governs agents.** Purpose, intent and operations compile into the instructions agents run on, with hard limits enforced in policy as well. Agents act within their authority, propose changes, and inform on purpose (the [three loops](#three-loops)).
- **A digital twin of a service, keyed on the person served** rather than a machine or a process. It closes the loop: a released version changes what agents do, and what happens on the ground flows back as evidence.
- **It connects rather than competes.** It reads from and writes to the systems organisations already run (process mining, enterprise architecture, agent platforms, governance tools, backlogs). See [landscape.md](research/landscape.md#adjacent-categories).
- **Customers keep their data.** An open source core they can self-host, with a paid layer for those who want hosting, governance features, enterprise plumbing and services.

## Purpose and context

### Why this, why now

- **Ben Reason's series** (17 Sep to 15 Oct 2026, [sources](#sources)) describes a blueprint for the age of AI that is live, evidenced and governing, not a drawing. In it, the blueprint becomes the system prompt agents run on and the place where people decide.
- **Decisions are what leaders need, and what agents need bounds for** (D1). The tool exists to support those decisions, not to make prettier maps. Visibility alone changes little (Bradford's command centre showed no consistent benefit to patient flow), so every view is tied to a decision.
- **Sebastian's additions** make the blueprint readable at board level, usable by the whole organisation, and honest about where reality differs from the plan (requirements 8 to 13).
- **The market leaves a gap.** Journey management tools lead on structure, evidence and delivery, but none is reliably strong on agents, whole-organisation use or intended against actual. See [Why this gap](#why-this-gap).
- **Regulation is coming.** The EU AI Act's [Art. 27][aiact27] impact assessment requires a description of the deployer's processes, which is a blueprint. Annex III duties start 2 Dec 2027 ([NLR][omnibus]).

### Who it's for

| Who | What they need from it | Where they meet it |
| --- | --- | --- |
| Leaders and boards | A story they can follow in one meeting, with every claim traceable; decisions waiting | Board story; zoom levels 0 and 1 |
| Journey coordinators and decision teams (diagonal slice) | Compare branches, review merges, decide value, priorities and what "working" means | Working blueprint, decision inbox; levels 1 and 2 |
| Teams working on a stage | Their stage across all lanes, with owners, agents and outcomes | Level 2 |
| Frontline staff (a nurse, a train driver, a wind technician) | Read it, question it, and say how the work really goes, in their own words | "My step" view; levels 2 and 3; voice |
| Step owners | Their step with evidence, metrics, history and branches | Level 3 |
| Engineers and delivery staff | Technical notes, system and API references, delivery manual sections | Level 4 (optional) |
| AI agents | Context, authority, escalation and hard limits; a way to propose changes | MCP server, SKILL.md and AGENTS.md exports, policy pairs |
| Buyers: public bodies, compliance teams | Something they can inspect, self-host and procure; an audit-grade decision trail; AI Act paperwork | Open source core; paid governance layer |

The first demo and pilot are in health and care, but the model isn't health-specific: requirement 9 names train drivers and wind technicians too.

### Where it starts

- **UXMap.** Sebastian's existing stack. Its MCP server, Yjs layer and annotation-to-prompt pipeline are reused, and an earlier tldraw prototype taught that agents should pin comments rather than draw. See [Reusing UXMap](#reusing-uxmap).
- **Ben Reason's frailty pathway prototype.** The first thing to rebuild, as a demo with demo data (D9).
- **Livework.** The first audience for that demo. Whether Livework would rather partner than watch is an open question.
- **Denmark.** The first pilot: one journey in one Danish organisation. No vendor showed a Danish customer. Danish data and consent rules, and Danish speech-to-text, are still open.
- **Claude Code and Claude Desktop.** The first build gets all its AI through them over MCP; the app calls no model (D3).

### The bet

Everything rests on one untested assumption: **agents act better and more safely with a structured blueprint as context.** Nobody has shown it yet. Tugarin and van Husen tested their blueprint extension for agentic AI in only three short pilots. Phase 3 of the [roadmap](#roadmap) exists to test it, and the summary says to test it early.

## Decisions

Nine decisions are settled and one is open. Settled decisions date from 16 Oct 2026 unless the row says otherwise.

| # | Decision | Choice | Why | Status |
| --- | --- | --- | --- | --- |
| D1 | Focus | A decision-making tool for people and AI agents. The blueprint is the shared context they reason over | Decisions are what leaders need and what agents need bounds for | Settled |
| D2 | First build | A local experiment: one user, one machine | Learn fast before solving accounts, hosting and procurement | Settled |
| D3 | AI in the first build | Through MCP only, from Claude Code and Claude Desktop. The app calls no model | Uses the user's own Claude subscription inside Anthropic's apps; no keys, no extra data flows | Settled |
| D4 | Data ownership | Open source core, built to be self-hosted later. Customers keep all content on their own infrastructure | Trust, public procurement, smaller data protection exposure | Settled |
| D5 | Business model | Paid layer on top later: EU-hosted cloud, governance features, enterprise plumbing, services | Pays for the work without locking anyone's data in | Settled |
| D6 | Canvas | Our own constrained grid. No freeform canvas, no tldraw | Requirement 12, and freedom from licence keys | Settled |
| D7 | Write path | Every change goes through one command API. Everything Claude writes lands as a suggestion, branch or proposal | Nobody can make it messy, and people stay in charge | Settled |
| D8 | Branches | Private by default, shared on purpose, merged only through a recorded decision | Staff can speak safely; every change stays traceable | Settled |
| D9 | Starting point | Reuse UXMap's MCP plumbing. The first demo is a frailty pathway with demo data | Fastest route to something Livework and a pilot can react to | Settled |
| D10 | Licence | AGPL-3.0 or Apache-2.0, settled before the first public release. The repo stays private until then | A call on protection versus adoption. See [Licence](#licence) | **Open** |

## Requirements

Ben Reason's series describes a blueprint that is live, evidenced and governing, not a drawing. Sebastian's additions make it readable at board level, usable by everyone, and honest about where reality differs from the plan. Together that gives thirteen requirements.

| # | Requirement | Where it comes from | What it means for the tool |
| --- | --- | --- | --- |
| 1 | Structured around experience | [Ben #1][ben1], [evidence prototype][ben-evidence] | Journeys and lifecycles are the spine (phases across, actors and layers down), not processes or the org chart |
| 2 | Evidence built in | [Ben #1][ben1], [evidence prototype][ben-evidence] | Outcomes and metrics sit on each stage. AI sources, checks and maintains them, and shows where data is missing |
| 3 | Hydrated with live data | [Ben #2][ben2] | Connects to operational systems so the blueprint shows the service as it runs, not as the workshop remembered it |
| 4 | Translation to business and delivery | [Ben #1][ben1] | Pushes decisions into backlogs, roadmaps and reporting, and pulls status back |
| 5 | Works as the system prompt | [Ben #2][ben2], [Ben #3][ben3] | Identity, intent and operations export as instructions AI agents run on. Hard limits are also enforced in permissions |
| 6 | Feedback loops | [Ben #3][ben3] | Three loops: AI acts within its authority, proposes changes to intent, informs on identity. Thresholds decide what passes upward |
| 7 | A place for human decisions | [Ben #2][ben2], [NHS piece][ben-nhs] | Diagonal-slice teams decide value, priorities and what "working" means. The tool records those decisions and who made them |
| 8 | A story at board level | Sebastian | One view a leadership team can follow in a single meeting, with every claim traceable to the detail underneath |
| 9 | Usable by the whole organisation | Sebastian | Simple enough that a nurse, a train driver or a wind technician can read it, question it and add to it. People talk to it; AI turns their account into blueprint and journey elements |
| 10 | Intended and actual, side by side | Sebastian | The official blueprint and the journey as people actually live it. A frontline account becomes a branch of the official version, with the differences marked and open to merging back |
| 11 | Active work made visible | Sebastian | Shows where investigation or improvement is under way, who owns it, what it is testing and when it reports back |
| 12 | Edits that can't break it | Sebastian | AI draws first. People can adjust by hand, but every edit changes the model, and the model enforces lanes, layout and links |
| 13 | Seamless zoom, board to delivery detail | Sebastian; [Ben #1][ben1] says one blueprint can be both a detailed specification and an executive summary | One model, five zoom levels, from service overview down to technical details and delivery manuals. The deepest levels are optional |

Requirements 1 to 4 and 10 keep the blueprint true. Requirements 5 to 7 make it govern. Requirements 8, 9, 11, 12 and 13 decide whether people use it and keep working in it.

## Why this gap

Journey management platforms lead on structure, evidence and delivery. No tool is reliably strong on agents, whole-organisation use, or intended against actual. Forrester's first evaluation of the category (Q4 2025, 11 vendors) named TheyDo, JourneyTrack and Cemantica as Leaders, and warned that adoption lags behind innovation ([summary][forrester]). Adjacent platforms (process intelligence, enterprise architecture, command centres, value stream tools, agent platforms, AI governance) model the organisation from the inside; the blueprint should read from them and write to them, not compete with them. The vendor-by-requirement comparison, vendor profiles and prices, and the adjacent categories are in [landscape.md](research/landscape.md).

**The gap:** nobody offers a governed, experience-structured model that staff can branch, people can talk to, and agents can follow.

- **Nobody keys agent instructions to a journey stage.** Agent platforms tie instructions to topics and capabilities ([Agent Script][agent-script]). Entra's sponsor field records who is accountable for an agent, not why it exists ([Entra][entra]).
- **Intended against actual is the biggest unmet need.** At Telenor, none of 16 completed journeys followed the planned journey ([Halvorsrud 2016][halvorsrud2016]). CJML separates planned and actual journeys, but its editor is an unsupported beta ([CJML][cjml]).
- **No tool branches a workflow.** TheyDo documents no version history, and Smaply restores old versions only as copies ([Smaply][smaply]). Process mining sees only digital traces, so phone and face-to-face work stays invisible ([Halvorsrud 2024][halvorsrud2024]).
- **Conversational capture serves designers, not staff.** TheyDo structures interview transcripts and Lucid's Process Agent asks about steps and owners ([TheyDo][theydo-agent-blog], [Lucid][lucid]). None lets a nurse describe their own step in their own words.
- **AI drafting, hand editing and enforced structure never meet.** Whiteboard AI blueprints land as loose shapes ([Miro][miro-blueprint]). Structured tools hold the model but feel rigid to designers ([Capterra review][capterra]).
- **Leaders and frontline staff sit outside the tools.** Fewer than half of blueprinting efforts include senior leaders ([NN/g][nngroup]). IT joins only about 30% of mapping initiatives, and frontline staff are often left out ([CX Dive][cxdive]).
- **Feedback stops at the first loop.** Agent optimisers tune task by task. No product or framework supports the double and triple loops Ben describes, where patterns challenge goals and purpose.

## Product concept

The product is a decision tool for people and agents. One typed model with five layers, three views and three loops gives everyone the same context, and every change to the official version passes a recorded human decision. Every view and every export is a projection of that model, never a separate drawing.

### Five layers

> **Missing:** the diagram ("living blueprint · 5 layers, 1 decision loop") isn't in the repo, so the five layers aren't named here yet. The text below mentions purpose, the official blueprint, branches, traces and decisions; check those against the diagram.

Purpose constrains the official blueprint, every branch and trace is checked against it, and only a recorded decision writes a new version back. Rare decisions reach up and change purpose itself.

### Core data model

| Entity | Key fields | Relations |
| --- | --- | --- |
| Service | provider, audience, channels | has Purpose, Journeys, Outcomes |
| Purpose | Identity, Intent and Operations levers; owner | scopes a Service, Journey or Stage; produces Hard limits |
| Journey | official or branch; current Version | belongs to a Service; has ordered Stages |
| Stage | order, intended outcome | holds Elements; has Outcomes |
| Lane | person served, frontstage, backstage, support, data, AI agent, physical evidence | belongs to a Journey |
| Element | type (action, touchpoint, handoff, decision, system), owner | sits at one Stage × Lane; linked by flow, handoff or escalation |
| Outcome | level (person, business, operations), target | measured by Metrics |
| Metric | source, refresh, threshold, owner | on an Outcome or Element |
| Evidence | type, strength (assumption, anecdote, qualitative, quantitative, tested), source, date | on an Element, Stage, Outcome, Gap or Decision |
| Actual trace | events per case or in aggregate (OCEL 2.0, CJML actual) | mapped to Elements; feeds Gaps |
| Branch | base Version, author, role, source account (transcript, optional audio), diff, status, visibility | forks a Version; counts as Evidence; merging needs a Decision |
| Gap | type (ad hoc, timing, failing, missing), count | on an Element; backed by Branches and Traces |
| Investigation | hypothesis tested, owner, status, ticket link | opened on a Gap; produces Evidence; ends in a Decision |
| Decision | who, what, why, loop level, evidence, before and after Version | merges Branches; changes Elements, Agents or Purpose |
| AI agent | authority (assistive, collaborative, delegated, autonomous), escalation, accountable human | on an Element in the AI lane; bound by Hard limits |
| Hard limit | rule text, paired policy ID, enforcement point | comes from Purpose; applies to Agents; checked for drift |
| Version | immutable snapshot, release note | created by a Decision; feeds all exports |

The agent fields follow Tugarin and van Husen's blueprint extension for agentic AI, published 11 Oct 2026 and tested in three cases ([Systems][tugarin2026]).

### Three views

- **Board story:** one page per journey with about three experience and three business KPIs and a traffic light, as [Stickdorn][stickdorn] recommends. It lists top gaps, open work and decisions waiting. Every claim links to its element and evidence, like an [Amazon six-pager][six-pager] with its appendix.
- **Working blueprint:** the full grid with toggles for actual journeys, evidence strength, active work and agent authority. Coordinators compare branches and review merges here.
- **Frontline "my step":** a team's own slice. What happens here, what good looks like, which agent does what, when to escalate. A "tell us how it really works" button records a branch by voice.

### Zoom levels

The views are stops on one continuous zoom, not separate screens. As you zoom in, the content changes, not just its size: each level shows what a decision at that height needs.

| Level | What you see | Who it is for |
| --- | --- | --- |
| 0 Service | All journeys of a service as rows, each with its health, gaps and decisions waiting | Leaders |
| 1 Journey | The full grid with titles only, the official line and the overlays | Coordinators, boards |
| 2 Stage | One stage across all lanes, with full cards, owners, agents and outcomes | Teams working on that stage |
| 3 Element | One card opened up: description, evidence, metrics, history, branches touching it | Whoever owns that step |
| 4 Detail (optional) | Technical notes, system and API references, delivery manual sections, or a child journey that blueprints this one step | Engineers, delivery staff, agents |

Level 4 is optional. A blueprint is complete without it; detail is added where a step needs it. A child journey lets one backstage step, such as medication reconciliation, open into its own blueprint. The delivery manual is then a projection of the model per role, not a separate document that drifts.

### How a branch travels

1. A worker opens their step and describes, by voice or text, how the work really goes.
2. AI turns the account into proposed changes against the official version and draws the branch.
3. The worker checks the marked differences, adjusts by hand if needed, and saves privately.
4. Shared branches are anonymised and clustered with similar ones.
5. A cluster past its threshold becomes a proposal with its evidence.
6. The journey's decision team merges it into a new version, declines it, or opens an investigation.

### Three loops

| Loop | Rule (Ben Reason) | What moves in | What moves out |
| --- | --- | --- | --- |
| Single | AI acts within its authority | task telemetry, eval scores, override rates | tactics inside the current instructions |
| Double | AI proposes, people decide | branch clusters, recurring gaps, metric breaches | merges, authority changes, investigations, a new version |
| Triple | AI informs, people decide | outcomes clashing with purpose, hard-limit hits | changes to Identity or Intent levers |

In Ben's words, the blueprint is where governance gets its evidence, and the prompt is where that evidence changes direction ([#3][ben3]).

### What digital twins teach

The tool is a digital twin of a service, keyed on the person served rather than a machine or a process. Five lessons carry over.

- **Model for decisions, not completeness.** Twin projects fail when they try to model everything. Evidence strength is this tool's fidelity indicator.
- **Close the loop.** A digital shadow only receives data; a twin also sends changes back. Released versions that change what agents do make this a true twin.
- **Show freshness.** Every element carries when it was last verified and by whom (a person, a branch or a data feed), so stale parts fade visibly.
- **What-if before deciding.** Every proposal shows the stages, roles, agents and outcomes it touches before anyone decides. Rule-based first, simulation later.
- **People are sensors.** Process data misses phone calls and corridor work. Staff branches fill that gap, so treat them as signal, not complaints.

Visibility alone changes little: an evaluation of Bradford's hospital command centre found no consistent benefit to patient flow ([Mebrahtu][mebrahtu]). Every view in this tool is tied to a decision.

## How to build it

Build a schema-first model behind a typed command API, reuse UXMap's Yjs and MCP plumbing, and treat every canvas as a view of the model.

### Architecture and write path

> **Missing:** the architecture diagram ("9 components, one write path"). The sketch below covers only the write path as the text describes it.

```mermaid
flowchart LR
    ai["AI output<br/>(Claude over MCP)"] --> cmd
    accounts["Spoken or written<br/>accounts"] --> cmd
    hand["Hand edits<br/>in the grid"] --> cmd
    cmd["Command API<br/>typed operations"] --> check["Validate and lint<br/>(Zod schema)"]
    check --> layout["Auto-layout<br/>(elkjs)"]
    layout --> model[("Model")]
    model --> out["Views and exports<br/>(projections of the model)"]
```

- **The command API is the guardrail.** AI output, voice accounts and hand edits all arrive as typed operations, get validated and auto-laid out, and only then reach the model. That is what keeps the drawing tidy whoever touches it.
- **Claude never writes to the official version directly.** What it writes lands as a suggestion, branch or proposal (D7).
- **Only a recorded decision makes a new Version** (D8). Versions feed all exports.
- **In the first build**, AI output and structured accounts both come from Claude over MCP. The app itself calls no model (D3).

### Stack and licences

| Component | Choice | Licence note |
| --- | --- | --- |
| Model and validation | TypeScript, Zod schema, command API, linter | Own code |
| Canvas | Own constrained grid: CSS grid in the DOM, SVG connectors, elkjs for routing | elkjs is EPL-2.0; check it against the chosen licence |
| Collaboration | Yjs plus Hocuspocus, self-hosted | MIT; hosted PartyKit [shuts 23 Oct 2026][partykit]; Liveblocks' server is AGPL |
| Data | Postgres | Permissive PostgreSQL licence |
| AI | Provider interface with bring-your-own-key, plus a local speech-to-text container | Runs on the customer's own keys and models |
| Agents | MCP server built on the official TypeScript SDK | Permissive |
| Exchange formats | JSON schema and Mermaid first; CJML and ArchiMate later | CJML spec is CC-BY-SA, so implement it without copying spec text |

Every dependency is permissive or weak copyleft, so both licence options stay open.

This is the target stack. The first build is single-user and calls no model, so the bring-your-own-key provider interface, speech-to-text and the Hocuspocus server aren't needed yet.

### What AI does and what people do

**AI** transcribes and structures accounts, drafts from documents, attaches sources, suggests evidence strength, detects gaps and clusters branches. It also drafts the board story, lints the model and compiles exports.

**People** confirm their own accounts, decide merges, and set levers, hard limits and thresholds. They own investigations, approve every export that reaches production, and judge what "working" means.

### Export targets

| Target | What it is | In the MVP? |
| --- | --- | --- |
| MCP server | `get_blueprint_context`, `propose_change`, `record_branch`, `lint_blueprint`, `comment_on`, plus skills over MCP ([spec][mcp]) | Yes |
| SKILL.md and AGENTS.md | One skill per step and role, with identity and intent as nested instruction files ([Agent Skills][agentskills], [AGENTS.md][agentsmd]) | SKILL.md export, yes |
| Policy pairs | Each hard limit becomes prompt text plus a Cedar or Rego rule, linked by ID with a drift check. Claude Code already splits guidance from enforcement this way ([docs][claude-code-memory]) | No, later |
| EU AI Act Art. 27 impact assessment | Requires a description of the deployer's processes, which is a blueprint ([Art. 27][aiact27]). Annex III duties start 2 Dec 2027 ([NLR][omnibus]) | No, later |

### Reusing UXMap

- UXMap's MCP server becomes the blueprint MCP.
- Its Yjs layer becomes the collaboration plane.
- Its annotation-to-prompt pipeline serves twice: spoken account to operations, and released version to agent instructions.
- From the tldraw prototype, keep the lesson that agents should pin comments rather than draw ([tldraw][tldraw-point]).

### Building our own canvas

Build a constrained grid, not a freeform canvas: about 4 to 6 months of full-time-equivalent work to something a pilot organisation can rely on. Requirement 12 makes this smaller than it sounds. Auto-layout places every element, so the hardest canvas problems never come up: freeform dragging, transforms, snapping and stacking order.

| Stage | Effort (solo, with coding agents) | What it covers |
| --- | --- | --- |
| Core grid | 4 to 6 weeks | Lanes × stages, cards, connectors, pan and zoom, edits through the command API, undo, SVG and PNG export |
| Collaboration and branches | 6 to 8 weeks | Presence, comments, branch overlay, side-by-side compare, merge review, touch-friendly "my step" view |
| Production quality | 2 to 3 months | Performance at hundreds of elements, cleaner connector routing, accessibility, PDF export, cross-browser testing |

Seamless zoom across the five levels adds about 2 to 3 weeks to the core grid. It is mostly a rendering problem, because each level is a projection of the same model: the hard part is smooth transitions that keep your place.

These are judgement estimates, not measurements. A two-week spike on the core grid will show whether they hold.

**What to skip:** an infinite freeform canvas. tldraw and Excalidraw took full teams years, and freeform is exactly what makes blueprints messy.

**Building blocks:**

- **CSS grid in the DOM** for the blueprint itself. Real elements give keyboard and screen-reader support almost for free, which matters for frontline use.
- **elkjs** for layout and right-angle connector routing. It is EPL-2.0 licensed, so check it fits the licence choice.
- **Yjs UndoManager** for undo and redo on the shared model.
- **React Flow** only if its edge handling is worth it; it is MIT licensed.

## Roadmap

The notes give no dates. Each phase is defined by what it has to prove before the next one is worth building.

| Phase | Build | What it proves |
| --- | --- | --- |
| 1 Model, canvas and voice | Command API, grid, lint, talk-to-it capture; frailty demo | Talk becomes valid structure; edits can't break it |
| 2 Branches and decisions | My step, branches, diff, decision inbox, versions, MCP proposals; self-hosted Danish pilot | Staff branch unaided; a merge passes a decision; agents propose through the same path |
| 3 Blueprint as system prompt | Export compiler, policy pairs, eval harness | Compiled context beats a plain prompt on blueprint scenarios |
| 4 Hydrate, govern, sell | Live data adapters, impact assessment drafts, EU-hosted cloud and paid layer | Leaders decide with it; a buyer pays |

**How the pieces line up**

1. **[MVP](#mvp): phase 1 and the tool side of phase 2**, built locally for one user. The demo content is the frailty pathway.
2. **First experiment, step one:** rebuild Ben's frailty pathway in the tool and share it with Livework.
3. **Accounts, collaboration and self-hosting**, so the tool can run inside an organisation. Not in the MVP.
4. **First experiment, step two: the Danish pilot.** This completes phase 2 and tests whether staff branch unaided.
5. **Phase 3** tests the core assumption. Phase 4 turns it into something a buyer pays for.

**Rough size.** The canvas alone is about 4 to 6 months of full-time-equivalent work to pilot quality: core grid 4 to 6 weeks (plus 2 to 3 for seamless zoom), collaboration and branches 6 to 8 weeks, production quality 2 to 3 months. A two-week spike on the core grid tests those estimates. See [Building our own canvas](#building-our-own-canvas).

### First experiment

1. **Rebuild Ben's frailty pathway prototype at the desk.** Care episodes as stages, care types as lanes, sources one click away ([Ben Reason][ben-evidence]). Share it with Livework as a conversation starter.
2. **Pilot one journey in one Danish organisation.** Ideally discharge from one hospital ward to one municipality's home care. It mirrors Ben's cross-organisation Sussex work.

What to measure in the pilot:

- Branches recorded without a facilitator
- Gaps the official version missed
- Decisions made in the tool

## MVP

**A local, single-user experiment** (D2): one person, one machine. It covers phase 1 and the tool side of phase 2. Accounts, self-hosting and the Danish pilot follow once it works on that machine.

- **AI comes in through MCP only**, from Claude Code and Claude Desktop, on the user's own Claude subscription. The app calls no model (D3).
- **Every change goes through the command API**, and everything Claude writes lands as a suggestion, branch or proposal (D7).
- **Demo content:** a frailty pathway with demo data (D9).

**What it has to prove**, from phases 1 and 2: talk becomes valid structure, edits can't break it, a merge passes a recorded decision, and agents propose through the same path as people. Whether staff branch unaided needs the pilot.

### In scope

First:

- The command API and grid, with lint and auto-layout
- The MCP server that lets Claude Code and Claude Desktop map, structure accounts and propose
- A suggestions inbox
- Branches with diff
- The decision inbox, with a decision log and versions

Then:

- Evidence with strength badges
- CSV metrics
- A one-page board view
- SKILL.md export

### Out of scope for now

- Accounts, collaboration and self-hosting for organisations
- An in-app AI assistant
- Speech-to-text
- Any freeform canvas
- Live data connectors beyond CSV
- Process mining
- SSO
- The hosted cloud and billing
- Policy compilation
- Impact assessment generation
- Jira sync

### Requirements the MVP touches

This mapping is a reading of the scope above, not from the notes. Check it against the build spec.

| Requirement | In the MVP |
| --- | --- |
| 1 Structured around experience | Yes: the grid of stages and lanes |
| 2 Evidence built in | Partly: evidence with strength badges, CSV metrics |
| 3 Hydrated with live data | Barely: CSV only, no live connectors |
| 4 Translation to business and delivery | No: Jira sync is out |
| 5 Works as the system prompt | Partly: MCP context and SKILL.md export; no policy compilation |
| 6 Feedback loops | Not clear from the scope |
| 7 A place for human decisions | Yes: decision inbox, decision log, versions |
| 8 A story at board level | Partly: a one-page board view |
| 9 Usable by the whole organisation | Partly: accounts structured through Claude; no speech-to-text, no accounts for others |
| 10 Intended and actual, side by side | Yes: branches with diff |
| 11 Active work made visible | Not clear from the scope |
| 12 Edits that can't break it | Yes: command API, lint, auto-layout |
| 13 Seamless zoom | Not clear from the scope |

### MVP build spec

> **Missing.** The notes say the MVP is specified in detail on a second tab ("MVP build spec"), ready for Claude Code. It isn't in the repo, and this doc doesn't try to reconstruct it. Paste it here, or add it as its own file next to this one and link it, before building starts.

## Business model and data protection

An open core with a paid layer fits these buyers and keeps data with the customer. GitLab, Grafana and Penpot run on versions of this model. Self-hosting shrinks our data protection exposure; it does not remove the customer's.

| Layer | What is in it | Why it sits there |
| --- | --- | --- |
| Open source core | Blueprint model and schema, grid, branches, decision log, MCP server, self-hosting, open export formats | Adoption and trust; public buyers can inspect it; no lock-in |
| Paid: hosted cloud | EU-hosted instance, backups, updates | For organisations that don't want to run it |
| Paid: governance | Audit-grade decision trail, policy compilation for agents, AI Act impact assessment drafts | What leaders and compliance teams pay for |
| Paid: enterprise plumbing | SSO, connectors to data warehouses, process mining and Jira | Integration effort grows with the customer |
| Paid: services | Onboarding, method training, support | Where service design expertise earns |

### Licence

Open decision D10.

- **AGPL-3.0** stops someone running the code as a closed cloud service.
- **Apache-2.0** spreads faster and is simpler for procurement, but is easier to copy.
- Check elkjs (EPL-2.0) against whichever is chosen.
- Settle it before the first public release. The repo stays private until then.

### Data protection

Where GDPR still reaches us:

- **Self-hosted, nothing phoning home:** we handle only billing, account and licence data. Licence checks send the key, never content.
- **Hosted cloud:** we become a processor, with a data processing agreement, a sub-processor list and EU hosting.
- **AI calls:** voice and language-model requests go to whoever runs the model. Offer bring-your-own-key and local speech-to-text, so nothing leaves the customer's infrastructure.
- **Support access:** logging into a customer's instance is processing. Cover it in the support contract.

**What stays with the customer:** staff accounts of workarounds, and any health context, will need a data protection impact assessment. Self-hosting makes that assessment easier, which is a selling point. Check the model with a Danish data protection lawyer before selling to public bodies.

## Risks

The biggest risk is the core assumption; the most likely risk is that someone with distribution gets there first.

| Risk | Response |
| --- | --- |
| **The core assumption is untested.** Nothing shows that agents act better or more safely with a structured blueprint as context. Tugarin and van Husen tested their extension in only three short pilots ([Systems][tugarin2026]) | Phase 3 exists to test this |
| **Incumbents may close the gap.** TheyDo pitches journeys as shared context for people and AI, and Celonis already sells context to agent platforms ([TheyDo][theydo-shared-context], [Celonis][celonis]) | Compete on branches, decisions and purpose, where none of them shows movement |
| **Healthcare data access is hard.** NHS FDP data stays in per-trust instances, and the BMA has raised concerns about the Single Patient Record ([NHS England][nhs-fdp], [BMA][bma]) | Danish rules were not researched, so start with staff accounts and published literature |
| **Staff accounts carry privacy risk.** A branch often admits a workaround, which can read as non-compliance | Keep branches private by default, aggregate before leaders see them, and keep audio only with consent |
| **Many branches create noise** | Cluster the differences, show counts and evidence strength, and set thresholds before a branch becomes a proposal |
| **Merge rights are undefined.** Stickdorn warns that more opportunities than capacity breeds frustration ([SDN][stickdorn]) | Give each journey a coordinator and a diagonal-slice team that decides, as in Ben's Sussex model |
| **Visibility alone does not change outcomes.** Bradford's command centre showed no consistent benefit to patient flow ([Mebrahtu][mebrahtu]) | Tie every view to a decision and a meeting that already exists |
| **Licences can trap the product.** tldraw enforces a paid key ([tldraw][tldraw-licence]), Liveblocks' server is AGPL, and bpmn-js needs a visible watermark ([bpmn.io][bpmn]) | Own grid (D6); keep dependencies permissive or weak copyleft; check elkjs against D10 |

## Open questions

**Open decision**

- D10 Licence: AGPL-3.0 or Apache-2.0. See [Licence](#licence).

**From the notes**

- Danish data and consent rules for staff accounts.
- Which speech-to-text provider handles Danish well.
- Whether Livework would rather partner than watch.

**Raised while writing this doc** (not in the notes; keep, answer or delete)

- **Five layers:** what are they? The diagram is missing. See [Five layers](#five-layers).
- **Voice in phase 1:** phase 1 lists "voice" and "talk-to-it capture", but the MVP leaves out speech-to-text and an in-app assistant. Does talk-to-it in the first build mean talking to Claude Desktop over MCP?
- **Hand edits and decisions:** the concept says every change to the official version passes a recorded decision. D7 and D8 cover Claude's writes and branches. Do a person's own hand edits to the official version also need a decision, or do they apply directly?
- **Testing the core assumption early:** the summary says to test early whether agents behave better with a blueprint as context, but the eval harness sits in phase 3. Should a small version of that test move into the MVP?
- **Views and zoom in the MVP:** the MVP lists the grid and a one-page board view. Are the "my step" view and the zoom levels (requirement 13) in or out? The build spec may say.
- **Freshness in the data model:** "last verified, and by whom" is a design rule but isn't a field in the [core data model](#core-data-model) yet.
- **Local storage for the MVP:** the target stack names Postgres and Yjs; the first build is one user on one machine. The build spec may already answer what the local build needs.

## Sources

Key sources below. Every source from the notes is in [sources.md](research/sources.md), and the vendor-specific links are in [landscape.md](research/landscape.md).

- Ben Reason's series on service blueprints in the age of AI: [#1 (17 Sep 2026)][ben1] · [evidence challenge (23 Sep)][ben-evidence] · [#2 (30 Sep)][ben2] · [NHS change approach (9 Oct)][ben-nhs] · [#3 Purpose (15 Oct)][ben3]
- [Tugarin and van Husen 2026, From artifacts to actors][tugarin2026]
- [Halvorsrud et al. 2016, Customer journey analysis][halvorsrud2016] and [2024, Customer journeys and process mining][halvorsrud2024]
- [CJML][cjml]
- [Forrester Wave: Customer Journey Management Platforms, Q4 2025 (summary)][forrester]
- [Stickdorn on journey management (SDN)][stickdorn]
- [Model Context Protocol specification][mcp], [Agent Skills][agentskills], [AGENTS.md][agentsmd]
- [EU AI Act Article 27][aiact27]
- [tldraw: agents can't point][tldraw-point]

[ben1]: https://www.linkedin.com/pulse/what-service-blueprint-age-ai-ben-reason-jglkf/
[ben-evidence]: https://www.linkedin.com/pulse/service-blueprints-using-ai-address-evidence-challenge-ben-reason-7dynf/
[ben2]: https://www.linkedin.com/pulse/2-what-service-blueprint-age-ai-ben-reason-9rsrf/
[ben-nhs]: https://www.linkedin.com/pulse/does-ai-requires-new-change-approach-nhs-ben-reason-ufz6f/
[ben3]: https://www.linkedin.com/pulse/3-purpose-service-blueprints-age-ai-ben-reason-ukpuf/
[tugarin2026]: https://www.mdpi.com/2079-8954/14/10/1282
[halvorsrud2016]: https://sintef.brage.unit.no/sintef-xmlui/bitstream/11250/2426253/1/Author+version%2C+JOSTP+article.pdf
[halvorsrud2024]: https://seslab.fi.muni.cz/media/3649762/iess-halvorsrud-customer-journey-process-mining.pdf
[cjml]: https://cjml.no
[forrester]: https://research.oz.spotlightar.com/reports/forrester-wave-customer-journey-management-platforms-q4-2025/market-definition
[stickdorn]: https://www.service-design-network.org/headlines/highlights-from-the-webinar-the-origins-and-future-of-journey-management-with-marc-stickdorn
[six-pager]: https://www.anecdote.com/2018/05/amazons-six-page-narrative-structure/
[mebrahtu]: https://eprints.whiterose.ac.uk/id/eprint/209410
[agent-script]: https://architect.salesforce.com/docs/architect/fundamentals/guide/hybrid-reasoning-agentforce-builder-agent-script
[entra]: https://learn.microsoft.com/en-us/entra/agent-id/key-concepts
[smaply]: https://www.smaply.com/llms.txt
[theydo-agent-blog]: https://www.theydo.com/blog/articles/goodbye-generic-ai-meet-theydo-agent
[lucid]: https://lucid.co/ai
[miro-blueprint]: https://miro.com/ai/ai-service-blueprint/
[capterra]: https://www.capterra.com.au/software/213609/theydo
[nngroup]: https://www.nngroup.com/articles/service-blueprinting-practice/
[cxdive]: https://www.customerexperiencedive.com/news/what-cx-leaders-need-to-know-about-customer-journey-mapping/820967/
[partykit]: https://docs.partykit.io/
[mcp]: https://modelcontextprotocol.io/specification/latest
[agentskills]: https://agentskills.io/home
[agentsmd]: https://agents.md/
[claude-code-memory]: https://code.claude.com/docs/en/memory
[aiact27]: https://artificialintelligenceact.eu/article/27/
[omnibus]: https://natlawreview.com/article/eu-digital-omnibus-ai-enters-force
[tldraw-point]: https://tldraw.dev/blog/agents-cant-point
[tldraw-licence]: https://tldraw.dev/sdk-features/license-key
[bpmn]: https://bpmn.io/license/
[theydo-shared-context]: https://www.theydo.com/blog/articles/beyond-the-map-2026-building-shared-context-for-better-business-decisions
[celonis]: https://www.celonis.com/news/press/celonis-launches-the-context-model-to-eliminate-enterprise-ais-operational-blind-spots-agrees-to-acquire-ai-decision-intelligence-leader-ikigai-labs
[nhs-fdp]: https://england.nhs.uk/long-read/federated-data-platform-update
[bma]: https://www.bma.org.uk/bma-media-centre/gps-have-real-concerns-over-single-patient-record-as-bill-has-second-reading-in-parliament

## Change log

| Date | Change |
| --- | --- |
| 16 Oct 2026 | First version, drawn from Sebastian's notes of the same day. MVP build spec and both diagrams still missing. |
| 16 Oct 2026 | Second pass: added Vision, Purpose and context, Roadmap and a fuller MVP section; restored every source link; moved the full market research and source list into `docs/research/`. |
