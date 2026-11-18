# journeymapper planning: a tool for the AI-era service blueprint

> **Status: early thinking, expected to change.**
> First written on 16 Oct 2026 from Sebastian Nause-Blüml's Claude Doc of the same day, [Building a tool for the AI-era service blueprint](https://claude.ai/artifact/QHcfj1QVSawmP8M7eriEyJ): the main tab, its two diagrams and the "MVP build spec" tab. M0 Foundations passed its gate on 17 Oct 2026 and M1 Grid and zoom on 18 Oct 2026. M2 MCP and suggestions and M3 Branches are built, with their live checks in Claude still to run (D26, D30). M4 Decisions passed its gate on 21 Oct 2026; M5 Depth and agent context started the same day (D36). The repo stays private until the licence is settled.
>
> **Source of truth:** decisions are now made in Claude Code conversations in this repo and recorded in these docs in the same session. The Claude Doc is no longer updated (D18).
>
> - **Settled**: agreed for now. To change one, edit the row, add the date and add a line to the [change log](#change-log).
> - **Open**: still needs a decision. Open decisions are in [Decisions](#decisions); other open items are under [Open questions](#open-questions).

**Where things are**

| File | What's in it |
| --- | --- |
| [`CLAUDE.md`](../CLAUDE.md) | How Claude Code works in this repo: source of truth, the orchestrator build method, the task ledger, git habits |
| `docs/PLANNING.md` (this file) | Vision, purpose and context, decisions, requirements, product concept, how to build it, roadmap, MVP summary, business model, risks, open questions |
| [`docs/MVP-BUILD-SPEC.md`](MVP-BUILD-SPEC.md) | The MVP build spec for Claude Code: scope, stack, data model types, command API, branches, decisions, views, zoom, MCP tools, seed data, milestones M0 to M6, testing |
| [`docs/MODEL-CONTRACT.md`](MODEL-CONTRACT.md) | The exact contract for the model package: command payloads and inverses, invariants, lint rules, diff, impact, the command log |
| [`docs/APP-CONTRACT.md`](APP-CONTRACT.md) | The exact contract for the app from M1: the local HTTP API and live updates, layout and connector routing, the web app's modules, zoom and interaction |
| [`docs/MCP-CONTRACT.md`](MCP-CONTRACT.md) | The contract for M2: draft commands, suggestions, the MCP server, its tools, prompts and modelling guide |
| [`docs/BRANCH-CONTRACT.md`](BRANCH-CONTRACT.md) | The contract for M3: versions, My step, branches, the overlay and gaps |
| [`docs/DECISION-CONTRACT.md`](DECISION-CONTRACT.md) | The contract for M4: proposals, impact, the decision inbox, deciding, versions and compare, investigations, the board page |
| [`docs/DEPTH-CONTRACT.md`](DEPTH-CONTRACT.md) | The contract for M5: the stage and journey briefs, zoom level 4, the SKILL.md and delivery manual exports |
| [`docs/PACKAGING-CONTRACT.md`](PACKAGING-CONTRACT.md) | The contract for M6: the one-command start, the JSON backup and restore, the Mermaid export, the network check, the README |
| [`docs/CONTEXT-CONTRACT.md`](CONTEXT-CONTRACT.md) | The contract for M7: sources on steps, the ranked audit, the one-step install for Claude and the agent guide |
| [`docs/VISUAL-CONTRACT.md`](VISUAL-CONTRACT.md) | The contract for M8: the design system, pictures drawn from recipes, the four lines, feelings, step status, touchpoints and the blueprint on a phone |
| [`docs/design-system/`](design-system/README.md) | Sebastian's design system, copied from his portfolio repo, where journeymapper's visual design iterates (D39) |
| [`docs/BRIEF-TEST.md`](BRIEF-TEST.md) | The kit for the brief test: five seed scenarios, what a good answer does, the protocol and the score sheet |
| [`docs/LIVE-CHECK.md`](LIVE-CHECK.md) | The steps for the gate checks that need a real conversation with Claude |
| [`DECISIONS.md`](../DECISIONS.md) | Build choices made where the spec is silent (B1, B2, …) |
| [`tasks.md`](../tasks.md) | The orchestrator's task ledger: every task's milestone, wave, tier, files and state |
| [`docs/research/landscape.md`](research/landscape.md) | The full market research: vendors scored against the requirements, vendor profiles and prices, adjacent categories |
| [`docs/research/sources.md`](research/sources.md) | Every source from the notes, grouped by topic |
| [Roadmap tracker](https://claude.ai/artifact/K5VbC8GZFZaPumosYKGQXu) | A live page of what's built and what's next: milestones and their gates, decisions, activity. Claude updates it after each wave, gate and decision (D20) |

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
- **Denmark.** The first pilot: one journey in one Danish organisation. No vendor showed a Danish customer. Danish speech-to-text, consent rules and the pilot partner are open decisions (D13 to D15).
- **Claude Code and Claude Desktop.** The first build gets all its AI through them over MCP; the app calls no model (D3).

### The bet

Everything rests on one untested assumption: **agents act better and more safely with a structured blueprint as context.** Nobody has shown it yet. Tugarin and van Husen tested their blueprint extension for agentic AI in only three short pilots. Phase 3 of the [roadmap](#roadmap) exists to test it properly. A first, small test comes earlier: MVP milestone M5 has Claude answer five seed scenarios with and without the stage brief, and writes the comparison up in `DECISIONS.md`.

## Decisions

Forty-eight decisions are numbered: thirty-eight settled and ten open. Settled decisions date from 16 Oct 2026 unless the row says otherwise. Build-level choices made while coding are in [`DECISIONS.md`](../DECISIONS.md).

### Settled

| # | Decision | Choice | Why |
| --- | --- | --- | --- |
| D1 | Focus | A decision-making tool for people and AI agents. The blueprint is the shared context they reason over | Decisions are what leaders need and what agents need bounds for |
| D2 | First build | A local experiment: one user, one machine | Learn fast before solving accounts, hosting and procurement |
| D3 | AI in the first build | Through MCP only, from Claude Code and Claude Desktop. The app calls no model | Uses the user's own Claude subscription inside Anthropic's apps; no keys, no extra data flows |
| D4 | Data ownership | Open source core, built to be self-hosted later. Customers keep all content on their own infrastructure. No telemetry, ever (build spec) | Trust, public procurement, smaller data protection exposure |
| D5 | Business model | Paid layer on top later: EU-hosted cloud, governance features, enterprise plumbing, services | Pays for the work without locking anyone's data in |
| D6 | Canvas | Our own constrained grid. No freeform canvas, no tldraw | Requirement 12, and freedom from licence keys |
| D7 | Write path | Every change goes through one command API. Everything Claude writes lands as a suggestion, branch or proposal | Nobody can make it messy, and people stay in charge |
| D8 | Branches | Private by default, shared on purpose, merged only through a recorded decision | Staff can speak safely; every change stays traceable |
| D9 | Starting point | Reuse UXMap's MCP plumbing. The first demo is a frailty pathway with demo data | Fastest route to something Livework and a pilot can react to |
| D18 | Source of truth | Decisions are made in Claude Code conversations in this repo and recorded in these docs in the same session. The Claude Doc is a frozen starting point | One place to read and change the plan |
| D19 | Build method | All multi-task build work follows the sebastians-orchestrator skill: an Opus 5.5 orchestrator directing Opus, Sonnet and Haiku 5.5 builders at xhigh effort, with review gates and a `tasks.md` ledger. See [How we build](#how-we-build) | Quality is decided in one place, and work goes to the cheapest model that can pass review |
| D20 | Progress tracking | A [roadmap tracker](https://claude.ai/artifact/K5VbC8GZFZaPumosYKGQXu) page, drawn from its own database. The orchestrator updates it after each wave, milestone gate and decision, prompted by a hook. Settled 17 Oct 2026 | Sebastian sees what's built and what's next without reading `tasks.md` |
| D21 | Purpose and detail in the snapshot | Each journey's snapshot holds its purpose (with hard limits) and its detail pages. They change only through commands and decisions, and every version keeps them. `Service.purposeId` is dropped: each journey has its own purpose. Settled 17 Oct 2026 | Purpose changes go through decisions (the triple loop), detail is versioned like everything else, and exports from a released version need its hard limits |
| D22 | Evidence and metrics are live records | Evidence and metric data sit beside each journey, not inside its versions. New evidence and CSV updates show at once everywhere, and Claude's `add_evidence` writes them directly. Outcomes point at metrics by id. Settled 17 Oct 2026 | Evidence is an observation, not a design choice: it shouldn't wait for a release, and Claude adding it must not change the draft |
| D23 | Merging into main | Claude merges finished, verified work into local `main` without asking: at every milestone gate, and for self-contained changes once `pnpm check` is green. Fast-forward only, and only when the main folder is clean. Pushing to GitHub still waits for Sebastian. Settled 18 Oct 2026 | Sebastian shouldn't have to run merges by hand, and `main` should always hold the latest finished work |
| D24 | Suggesting a new journey | A suggestion can propose a whole new journey: its target is `{ kind: 'newJourney', serviceId, name }`. The journey is created only when a person accepts the suggestion, so a rejected one leaves nothing behind. Additive: existing suggestions and data stay valid. Settled 18 Oct 2026 | "Map this document into a journey" usually means a new journey, and Claude may not create anything a person hasn't accepted (D7) |
| D25 | Accepted lines record their suggestion | The log entry that applies a suggestion's accepted lines carries `source: { kind: 'suggestion', suggestionId }`, so history says where a change came from. Optional, so every existing log entry stays valid. Settled 18 Oct 2026 | The spec's "accepted lines apply as commands from you, with the suggestion as their source", and every change stays traceable |
| D26 | M2's live check deferred | M2 MCP and suggestions merged into local `main` and M3 started before M2's live check in Claude Code and Claude Desktop. Its automated gate is green; the live check runs later, and anything it finds is fixed then. Settled 20 Oct 2026 | Sebastian wanted to keep building and test the Claude connection later |
| D27 | The first official version | A journey's first version is released from its draft without a decision: the seed releases version 1 of the demo, and the app can release version 1 of a journey that has none. Every later version needs a recorded decision (M4). Settled 20 Oct 2026 | Branches fork from the official version, and no journey has one until something releases it; decisions arrive only in M4 |
| D28 | Saved accounts wait as pending branches | An account saved in My step is a branch with the new status `pending` and no commands yet; the account can name the stage it's about (`account.stageId`, optional). Claude's `record_branch` fills in the commands and makes it a `draft`. Settled 20 Oct 2026 | Keeps one entity for an account and the branch it becomes, with two small additive changes |
| D29 | Shared branches show the role only | The MVP has one local user with no name, so shared branches show the author's role. `showName` stays in the type, always false, until accounts with names arrive. Settled 20 Oct 2026 | No name exists to show; no model change |
| D30 | M3's live check deferred | M3 Branches merged into local `main` before its live check (an account typed in My step becomes a branch through Claude). Its automated gate is green; the check runs later with M2's, from `docs/LIVE-CHECK.md`, and anything it finds is fixed then. Settled 20 Oct 2026 | Sebastian wanted M3 in main now and to test the Claude connection for M2 and M3 in one sitting |
| D31 | M4 started before the live checks | M4 Decisions started on 20 Oct 2026 while M2's and M3's live checks in Claude Code and Claude Desktop are still to run (D26, D30). Both automated gates are green; the live checks run later from `docs/LIVE-CHECK.md`, and anything they find is fixed then. This session pushes its own branch after each reviewed wave, because the cloud container is deleted when it idles; `main` isn't pushed. Settled 20 Oct 2026 | Sebastian wanted to keep building |
| D32 | Small additive fields for decisions | `Proposal` gains `title` and `createdAt`, so the inbox can sort by age and show a heading. `Investigation` gains `journeyId` and `openedAt`. The two log entries a merge writes carry `source: { kind: 'decision', decisionId }`, as D25 does for suggestions. Nothing stored before M4 changes. Settled 20 Oct 2026 | The spec's types have no date or heading for a proposal and no journey for an investigation, and every change should say where it came from |
| D33 | Board summary and gap labels | One board summary per journey, `{ journeyId, text, author, writtenAt }`, replaced each time Claude writes it and removable in the app. One label per gap, `{ gapId, journeyId, label, author, labelledAt }`; gaps with the same label show as a group. Neither keeps history. Settled 20 Oct 2026 | `set_board_narrative` and `label_gaps` write text the spec gives no type for; the latest is all the board and the gap list need |
| D34 | Investigating keeps a proposal open | A decision to investigate opens an investigation and leaves the proposal open, marked as being investigated, with its branches still proposed. Once the investigation reports, a second decision merges or declines it. Both decisions stay on record. Settled 20 Oct 2026 | An investigation is a step towards a decision, not the end of one |
| D35 | Testing waits for the finished MVP | Sebastian runs the live checks with Claude (M2, M3 and M4's optional steps in `docs/LIVE-CHECK.md`) and an end-to-end run in Edge once the MVP is done, after M6. M5 and M6 are built and gated on their automated checks meanwhile, and anything the live checks find is fixed then. `main` was pushed to GitHub at M4's gate. Settled 21 Oct 2026 | Sebastian prefers to test the whole MVP in one sitting |
| D36 | M5's three choices | The brief test (five seed scenarios with and without the stage brief) is run by Sebastian in Claude Desktop with the other live checks when the MVP is done (D35); M5 builds the scenarios, what a good answer must do and the protocol. Every release writes its exports as files beside the database (`data/exports/`), and the app lists them under the version. One SKILL.md per stage, as the build spec says; per step and role can come later. Settled 21 Oct 2026 | Sebastian took the recommended defaults |
| D37 | M6's four choices | The JSON backup holds everything the database holds, is downloaded from the app, and `pnpm restore <file>` brings it back into a new database. A Mermaid diagram per journey is built in M6, in the Export menu and in each version's exports. `pnpm start` checks Node, builds, loads the demo only into an empty database and serves the app; it doesn't open a browser. `pnpm check:network` proves no outbound calls automatically, and the README says how to check by hand on Windows. Settled 21 Oct 2026 | Sebastian took the recommended defaults |
| D38 | Four ideas from Uno Blueprint | Built as M7 after the MVP. **Sources:** each step gains an optional list of sources (a label, a link, the system it lives in, and when someone last checked it); one unchecked for 90 days is stale; Claude adds them through suggestions and people in the side panel. This changes the data model. **Install:** a Claude Code plugin (a marketplace in the repo, two commands, no JSON) and a Claude Desktop extension file that `pnpm build` makes and you double-click. **Agent guide:** served locally at http://127.0.0.1:4280/journeymapper.md, with an `AGENTS.md` in the repo that routes any coding agent to it; nothing is published until the licence is chosen (D10). **Audit:** an `audit_blueprint` MCP tool and prompt and an Audit tab in the app, findings ranked by what to fix first: agent and hard-limit risks, then ownership and conflicts, then stale sources and freshness, then tidiness, each linked to its step. Settled 23 Oct 2026 | Sebastian took the recommended options after looking at Uno Blueprint ([landscape](research/landscape.md)) |
| D39 | A more visual blueprint | Inspired by Uno Blueprint's lines, Airbnb's storyboard blueprints and FigJam's controls, on Sebastian's design system (copied from his portfolio repo into `docs/design-system/`). **Pictures:** any step can carry one picture, an image file stored on this computer beside the database, with a required description; people's lanes show it large like a storyboard frame, other lanes as a thumbnail. This changes the data model. **Demo art:** a consistent set of simple flat SVG illustrations drawn for the frailty demo, in the repo, no outside assets. **Lines:** the line of interaction, the line of visibility, the line of internal interaction, and a line of automation above the agent lanes, labelled, worked out from lane kinds, with lanes coloured by kind. **Process:** a clickable design mock-up first, iterated with Sebastian as a claude.ai page, then built as M8. Settled 24 Oct 2026 | Sebastian took the recommended options |
| D40 | Pictures drawn from recipes | Three picture tests drew the same scene recipes as isometric SVG, with three.js and with Blender (M8-S1 to S3, shown on the design canvas). **Renderer:** three.js in the app, tuned towards the Blender test's look (closer framing, calibrated colours, chunkier forms); Blender stays out of the product, at most a tool for authoring. **Storage:** a step's picture is either a recipe (setting, people from the journey's cast, poses, actions, props), redrawn when it's edited, with the drawn image kept for exports and for Claude, or an image file someone adds; both carry a description. This amends D39's "an image file" and changes the data model. **Claude:** writes recipes through the MCP server against a published vocabulary; when the app isn't open, the recipe is saved and the app draws it next time, so no new library. Settled 24 Oct 2026 | Sebastian took the recommended options |
| D41 | Emotions and personas | Every journey shows clearly how the person feels; Sebastian called it super important. **Feelings:** each step in a person lane can carry a feeling: a score from very bad to very good on five points, a word for it ("Anxious", "Listened to"), the person's own words, and what it's based on, using the evidence strengths the tool already has, so an assumed feeling shows as assumed. The blueprint view draws them as a feeling row under the person lane; low points are marked as things to fix. **Storyboard view:** a second view of the same journey, seen as one persona: their steps as large pictures, the feeling curve with faces and words, their words, and the frontstage they meet. A Blueprint and Storyboard switch sits beside the journey name. **Personas:** grown from the picture cast (D40): a cast member gets a short profile (their situation, what matters to them, what they need, what it's based on) and is linked to a person lane. **Pictures:** a person's expression follows their feeling. Changes the data model. Settled 24 Oct 2026 | Sebastian chose the storyboard with an emotion graph, then personas from the cast |
| D42 | Lived journeys, personas, blueprint | Three levels of the same thing, from concrete to abstract. **Lived journeys:** what one real person went through in one episode, in their own order and time, mapped from an interview, a diary or an observation, under a pseudonym and with consent. **Personas:** archetypes built when enough lived journeys share an experience or a profile; each keeps links to its people. **Blueprint:** the service as designed; personas feed its person lane and feeling row. Lived journeys and personas show the person's side, with touchpoints and an optional high-level "behind the scenes" row, not every backstage lane. Each has two views: a storyboard (pictures, the feeling curve, their words) and an expanded map (when, doing, thinking and saying, feeling, touchpoint, pain point, behind the scenes). Feelings follow the common journey-map convention: a score from −2 to +2 at each moment, joined by a smooth curve around a neutral line, troughs marked as pain points; a persona's curve is the middle of its people, with their range and their own lines behind it. Where lived journeys differ from the blueprint, gaps show, as they do for staff accounts. Changes the data model. Settled 24 Oct 2026 | Sebastian's model: the individual is concrete lived experience, the persona an abstraction of it, the blueprint the most abstract |
| D44 | Phones, and M8 then M9 | **Phones:** lived journeys and personas are fully usable on a phone, read and captured, and so is My step; the blueprint reads on a phone one stage at a time; editing the blueprint grid stays desktop-first. Phone screens follow Sebastian's case study decks: one moment per card, the picture across the top, the feeling curve in place of the deck's dots, square 44 px arrows. The design system's mobile rules become acceptance criteria (320 px minimum, no sideways scroll, 44 px touch targets). **Milestones:** M8 Visual design (the cleaner design on the design system, pictures from recipes, the lines, feelings on the blueprint, the blueprint on a phone) and M9 Lived journeys and personas (D41 and D42, with their phone views and capture), each with its own contract. Settled 25 Oct 2026 | Sebastian agreed both splits |
| D45 | Three more ideas from Uno Blueprint | After reading its repository (Service › Phase › Scenario › Path › steps and lanes › cell; no epics, no emotions). **Paths:** a stage can hold designed alternative routes beside the main one, each named for the condition that sends you down it: the happy path, variants and exceptions ("when discharge is delayed"). They are designed alternatives, unlike branches, which are lived accounts. **Touchpoints:** a registry of the apps, documents, places and channels a moment happens through, each with a kind and an icon, placed on steps and on lived journeys' moments, with a touchpoint row in the blueprint. **Step status:** proposed, planned, built, live, at risk or retired on each step, so current and future state show on one board. Not taken: perceived owner, recorded preconditions. Changes the data model. Settled 25 Oct 2026 | Sebastian chose three of the four offered |
| D47 | Voice in My step | A microphone button beside "How it really works" in My step: the person presses it, speaks, and the words appear in the box. It uses the browser's own speech recognition (in Edge, Microsoft's speech service; in Chrome, Google's), so the audio leaves the computer, only while the microphone is on, with a one-line note saying so under the button. Nothing else changes: the text is saved as before and nothing else leaves the computer. A local speech model (Whisper in the browser) may replace it later. Settled 18 Nov 2026 | Sebastian chose the opt-in browser speech over on-device speech, for a job interview the next day |
| D48 | A hosted demo where Claude works in the background | A claude.ai Artifact that shows the flow without installing anything: the night-helpline blueprint, My step with the Artifact's own dictation, and Claude (through the Artifact's `sample` capability) turning the spoken account into a branch, checked and laid out by journeymapper's own model package bundled into the page, then shown on top of the plan. It is labelled a demo; the tool itself still runs on your own computer, and the Artifact is not a hosted version of it. Settled 18 Nov 2026 | Sebastian's idea, for the same interview |

### Open

None of these blocks the MVP. Each must be settled before the point named. D10 comes from the main notes; D11 to D17 come from the [build spec](MVP-BUILD-SPEC.md#open-decisions).

| # | Decision | Options or question | Settle before |
| --- | --- | --- | --- |
| D10 | Licence | AGPL-3.0 or Apache-2.0: a call on protection versus adoption. The repo stays private until then. See [Licence](#licence) | First public release |
| D11 | Product name | Not discussed yet | First public release |
| D12 | AI for people without Claude | API key, OpenRouter, Sign in with ChatGPT, or the tool as a connector in their assistant | Anyone but Sebastian uses it |
| D13 | Speech-to-text for frontline accounts | Which provider handles Danish well, and whether local Whisper handles Danish clinical vocabulary | The pilot |
| D14 | Consent and retention for staff accounts | Danish data and consent rules, checked with a Danish data protection lawyer | The pilot |
| D15 | Pilot partner | Which organisation, and whether to involve Livework (would Livework rather partner than watch?) | The pilot |
| D43 | Consent for lived journeys | How people served give consent for their journeys, quotes and drawn likeness to be recorded and kept, how pseudonyms work, and how long journeys are kept. Extends D14, which covers staff accounts | Before the first real lived journey is recorded |
| D46 | Tablet Gothic for journeymapper | Whether journeymapper can use the design system's heading and interface typeface, which is commercial and licensed for Sebastian's portfolio. Until then Libre Franklin stands in (B91) | Before the first public release |
| D16 | Purpose model | How Purpose grows from three text fields into Ben Reason's nine levers | Phase 3 |
| D17 | What-if | Whether impact moves from rule-based to simulation | Phase 3 |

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

Every change to the official blueprint passes a human decision. The diagram from the notes ("living blueprint · 5 layers, 1 decision loop"), redrawn:

```mermaid
flowchart TB
    purpose["1 Purpose and governance<br/>Levers, hard limits, decision rights, decision log"]
    intended["2 Intended blueprint<br/>The official version: stages across, lanes down"]
    actual["3 Actual journeys<br/>Staff branches and process traces, gaps marked"]
    evidence["4 Evidence<br/>Metrics, research and accounts, with strength"]
    work["5 Active work<br/>Investigations on gaps, with owner and hypothesis"]
    decision{{"Decision<br/>Made by people, logged with evidence"}}
    exports["Exports<br/>Released versions to agents and regulators"]
    live["Live data<br/>Systems, research, agent telemetry"]

    purpose -->|constrains| intended
    intended -->|branches and traces fork from it| actual
    actual -->|gaps become evidence| evidence
    evidence -->|thresholds open work| work
    work -->|results| decision
    decision -->|new version| intended
    decision -->|purpose change| purpose
    intended --> exports
    live --> evidence
```

| # | Layer | What it holds |
| --- | --- | --- |
| 1 | Purpose and governance | Levers, hard limits, decision rights, decision log |
| 2 | Intended blueprint | The official version: stages across, lanes down |
| 3 | Actual journeys | Staff branches and process traces, gaps marked |
| 4 | Evidence | Metrics, research and accounts, with strength |
| 5 | Active work | Investigations on gaps, with owner and hypothesis |

Purpose constrains the official blueprint, every branch and trace is checked against it, and only a recorded decision writes a new version back. Rare decisions reach up and change purpose itself. Live data feeds the evidence layer, and released versions flow out as exports to agents and regulators.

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

This is the full conceptual model. The [build spec](MVP-BUILD-SPEC.md#data-model) turns it into TypeScript types for the MVP, and those types are the contract for the code. Where they differ:

- **Purpose** is three text fields (identity, intent, operations) plus hard limits. Ben Reason's nine levers come later. Each journey carries its own purpose in its snapshot (D21).
- **Evidence and metrics** are live records beside each journey, not part of its versions (D22).
- **Lanes** are person, frontstage, backstage, support, data and agent. There's no physical evidence lane.
- **Elements** gain an `agentTask` type, a slot in their cell (no x/y coordinates), a `Freshness` record (verified when, and by a person, Claude, a feed or a branch), and optional detail pages and a child journey.
- **Gaps** are typed by how a branch differs: differs, missing, extra or moved.
- **New types for the decision flow:** `Suggestion` (what Claude wrote, waiting for a person), `Proposal` with an `ImpactSummary`, `DetailPage`, and `Actor` (person, Claude as assistant, or later an operational agent).
- **Not in the MVP model:** actual traces from process data, and a separate AI agent entity; agents are bindings on elements.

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

### How we build

Build work follows the sebastians-orchestrator skill (D19). The working rules are in [`CLAUDE.md`](../CLAUDE.md).

- **One orchestrator, a fleet of builders.** The main session runs on Opus 5.5 and plans, writes briefs, routes, reviews and integrates. Builders on Opus, Sonnet and Haiku 5.5 do the building, several in parallel. Every model runs at xhigh effort, pinned in `.claude/settings.json` and `.claude/agents/`.
- **Milestones are gates.** The spec's milestones M0 to M6 run in order. Inside each, work runs in waves of independent tasks with disjoint files.
- **Nothing is done without a PASS.** The orchestrator reviews the actual diffs and test runs against each brief's acceptance criteria and the spec's definition of done. Failed work is redone, then escalated a tier, and ends with the orchestrator if needed.
- **Decisions stay with people.** Builders stop and report instead of deciding. Licence-sensitive dependencies, outbound network calls and data model changes go to Sebastian.
- **The ledger survives sessions.** `tasks.md` at the repo root tracks every task's milestone, wave, tier, files, state and redos.
- **Progress is visible.** The [roadmap tracker](https://claude.ai/artifact/K5VbC8GZFZaPumosYKGQXu) shows milestones, gates, decisions and activity at a glance, updated after each wave, gate and decision (D20).

### Architecture and write path

Every write goes through one command API, so nobody can break the model. The diagram from the notes ("architecture · 9 components, one write path"), redrawn:

```mermaid
flowchart TB
    views["Three views<br/>Board story, working grid, frontline my step"]
    ai["AI services<br/>Speech to text, structuring, clustering, narrative"]
    mcp["MCP server<br/>Agents read stage context and propose changes"]
    cmd["Command API<br/>Typed operations: validate, lint, auto-layout.<br/>Nothing else writes the model."]
    collab["Collaboration<br/>Yjs and Hocuspocus, one document per version, branch"]
    branch["Branch engine<br/>Fork, diff by entity, merge after a decision"]
    data["Data plane<br/>Postgres and Electric: metrics, evidence, decisions"]
    export["Export compiler<br/>Released versions to skills, AGENTS.md, policy pairs"]
    adapters["Data adapters<br/>CSV and sheets first, warehouses and traces later"]

    views --> cmd
    ai --> cmd
    mcp --> cmd
    cmd --> collab
    cmd --> branch
    cmd --> data
    branch --> collab
    collab --> export
    adapters --> data
```

- **The command API is the guardrail.** AI output, voice accounts and hand edits all arrive as typed operations, get validated and auto-laid out, and only then reach the model. That is what keeps the drawing tidy whoever touches it.
- **Claude never writes to the official version directly.** What it writes lands as a suggestion, branch or proposal (D7).
- **Only a recorded decision makes a new Version** (D8). Versions feed all exports.

This is the target architecture. The diagram's data plane names Electric next to Postgres; the stack table below doesn't list it yet.

**In the MVP** ([build spec](MVP-BUILD-SPEC.md#stack-and-repo-layout)) the same shape runs as one local process:

- **Views:** a React web app with the working grid, my step, suggestions inbox, decision inbox and board page.
- **AI services:** none in the app. Claude Code or Claude Desktop does that work through the MCP server (D3).
- **MCP server:** a thin stdio process that calls the local server's API.
- **Command API, branch engine and diff:** the pure `model` package. A branch is a base version plus a list of commands, so it never copies the blueprint.
- **Collaboration and data plane:** replaced by one SQLite file holding the command log and current state, with server-sent events to update the grid live. The model stays independent of storage, so Postgres and Yjs can replace SQLite when collaboration arrives.
- **Export compiler:** `packages/exports` writes JSON, Mermaid, SKILL.md per stage and a delivery manual per role.
- **Data adapters:** CSV metrics only.

### Stack and licences

| Component | Target choice | In the MVP (build spec) | Licence note |
| --- | --- | --- | --- |
| Model and validation | TypeScript, Zod schema, command API, linter | Same: TypeScript in strict mode, Zod schemas shared by web, server and MCP; pnpm monorepo on current Node LTS | Own code |
| Web app | Not named in the notes | React and Vite; plain CSS with design tokens | Both MIT |
| Canvas | Own constrained grid: CSS grid in the DOM, SVG connectors, orthogonal routing | Same, with our own gutter router instead of elkjs (B19) | Own code; elkjs (EPL-2.0) is no longer used |
| Collaboration | Yjs plus Hocuspocus, self-hosted | None: single user; server-sent events push changes to the grid | MIT; hosted PartyKit [shuts 23 Oct 2026][partykit]; Liveblocks' server is AGPL |
| Data | Postgres | One SQLite file with the command log and current state | Permissive PostgreSQL licence; SQLite is public domain |
| AI | Provider interface with bring-your-own-key, plus a local speech-to-text container | None in the app; Claude Code or Claude Desktop over MCP | Runs on the customer's own keys and models |
| Agents | MCP server built on the official TypeScript SDK | Same, over stdio | Permissive |
| Exchange formats | JSON schema and Mermaid first; CJML and ArchiMate later | JSON and Mermaid | CJML spec is CC-BY-SA, so implement it without copying spec text |
| Tests | Not named in the notes | Vitest, fast-check for property tests, Playwright, axe | MIT and Apache-2.0; axe-core is MPL-2.0 (weak copyleft) |

Every dependency is permissive or weak copyleft, so both licence options stay open. The build spec makes this a rule: stop and ask before adding a dependency without a permissive or weak-copyleft licence.

### What AI does and what people do

**AI** transcribes and structures accounts, drafts from documents, attaches sources, suggests evidence strength, detects gaps and clusters branches. It also drafts the board story, lints the model and compiles exports.

**People** confirm their own accounts, decide merges, and set levers, hard limits and thresholds. They own investigations, approve every export that reaches production, and judge what "working" means.

### Export targets

| Target | What it is | In the MVP? |
| --- | --- | --- |
| MCP server | `get_blueprint_context`, `propose_change`, `record_branch`, `lint_blueprint`, `comment_on`, plus skills over MCP ([spec][mcp]) | Yes, with a wider tool set; see below |
| SKILL.md and AGENTS.md | One skill per step and role, with identity and intent as nested instruction files ([Agent Skills][agentskills], [AGENTS.md][agentsmd]) | One SKILL.md per stage, regenerated on every release. AGENTS.md later |
| Delivery manual | Per role: every element the role owns or touches, its intended outcome, escalation, hard limits and the detail pages addressed to that role | Yes (build spec) |
| JSON and Mermaid | Open exchange formats | Yes (build spec) |
| Policy pairs | Each hard limit becomes prompt text plus a Cedar or Rego rule, linked by ID with a drift check. Claude Code already splits guidance from enforcement this way ([docs][claude-code-memory]) | No, later |
| EU AI Act Art. 27 impact assessment | Requires a description of the deployer's processes, which is a blueprint ([Art. 27][aiact27]). Annex III duties start 2 Dec 2027 ([NLR][omnibus]) | No, later |

**MCP tools in the MVP** ([build spec](MVP-BUILD-SPEC.md#mcp-server)): `list_journeys`, `get_blueprint_context` (any depth from 0 to 4, plus a stage brief with purpose, intended outcome, roles, agent bindings, hard limits and escalation), `get_element_detail`, `suggest_changes`, `list_pending_accounts`, `record_branch`, `list_gaps` and `label_gaps`, `propose_change`, `list_open_decisions` and `get_decision`, `add_evidence` (at most `quantitative` strength), `get_board_data` and `set_board_narrative`, `lint_blueprint`. MCP prompts such as `map_document` and `structure_account`, and a resource that explains the modelling rules, travel with the server. `comment_on` from the notes isn't in the MVP list. Operational agents with their own tokens over streamable HTTP come later.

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
- **Right-angle connector routing** through the gutters between cells, in our own code. elkjs was the first idea, but it can't route edges between nodes at fixed positions, which a grid needs (B19 in [`DECISIONS.md`](../DECISIONS.md)).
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

1. **[MVP](#mvp): phase 1 and the tool side of phase 2**, built locally for one user in seven milestones (M0 to M6). The demo content is the frailty pathway. M5 includes a first small test of the core assumption.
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

The full spec for Claude Code is in [MVP-BUILD-SPEC.md](MVP-BUILD-SPEC.md). This section summarises it.

**A local, single-user experiment** (D2): one person, one machine, no login. It covers phase 1 and the tool side of phase 2. Accounts, self-hosting and the Danish pilot follow once it works on that machine.

- **AI only through MCP.** Claude Code or Claude Desktop does the AI work through the tool's local MCP server, on the user's own Claude subscription. The app never calls a model and needs no API key (D3).
- **One write path.** Every change is a typed command, validated against invariants. Anything that arrives through MCP becomes a suggestion, branch or proposal that a person accepts or decides on in the app (D7).
- **Nothing leaves the machine** except what the user sends to Anthropic in their own Claude conversations. The server binds to localhost only: no telemetry, no update checks, no outbound calls.
- **Demo content:** "Frailty pathway (demo)", with stages Stay well, Access care, Cared for, Manage change and Return home, and lanes Person, Frontstage, Backstage, Support, Data and AI agents. About 25 elements, synthetic metrics marked as such, and 3 shared branches from a nurse, a home care worker and a GP that disagree with the official version in overlapping ways, so gaps cluster. No real patient data, and no invented statistic presented as real.

**What it proves:** talking to Claude produces a valid blueprint, a lived account becomes a branch, and a branch can become a recorded decision and a new version that agents read.

The spec goes further than the short MVP paragraph in the main notes. It also includes semantic zoom across all five levels, optional detail pages and child journeys, the my step view, gaps, proposals with an impact summary, investigations on the grid, and delivery manual, JSON and Mermaid exports. The spec is the reference for MVP scope.

### In scope

From the build spec:

- Services, journeys, stages, lanes, elements, links, outcomes, metrics from CSV, evidence with strength, freshness per element
- Grid view with semantic zoom across five levels, auto-layout, connectors, keyboard editing, undo, SVG and PNG export
- Optional detail at the deepest level: detail pages on elements, and child journeys that blueprint a single step
- MCP server used from Claude Code and Claude Desktop: read context at any depth, structure accounts, suggest changes, record branches, propose, lint
- Suggestions inbox in the app: what Claude wrote, previewed on the grid, accepted or rejected by the user
- My step view and branches: write an account, let Claude structure it, preview the difference, save privately, share
- Gaps from shared branches, grouped by element
- Proposals with an impact summary, a decision inbox, decisions, versions and version compare
- Investigations shown on the grid
- A one-page board view per journey
- Exports: JSON, Mermaid, a simple SKILL.md per stage, a delivery manual per role
- One command to start it all locally; no telemetry

### Later, not in the MVP

Accounts and roles, real-time collaboration, Docker self-hosting for organisations, an in-app AI assistant with its own keys, speech-to-text, any freeform canvas, live data connectors beyond CSV, process mining import, SSO, a hosted cloud, billing, policy compilation, AI Act document generation, Jira sync, and real patient data.

### Milestones

Each milestone ends in something that can be shown, and has acceptance criteria in the [spec](MVP-BUILD-SPEC.md#milestones). The next one doesn't start until they pass.

| Milestone | Build |
| --- | --- |
| M0 Foundations | Monorepo; model package with types, Zod schemas, commands, invariants, lint, diff, impact; SQLite command log; seed loader |
| M1 Grid and zoom | Grid with semantic zoom levels 0 to 3, auto-layout, connectors, editing through commands, undo, live updates, SVG and PNG export |
| M2 MCP and suggestions | MCP server with read and suggest tools, MCP prompts and the modelling resource, suggestions inbox |
| M3 Branches | My step, pending accounts, `record_branch`, preview, save, share; diff overlay and side-by-side; gaps |
| M4 Decisions | Proposals, impact summary, decision inbox, decide, versions, compare, investigations, board page with narrative |
| M5 Depth and agent context | Zoom level 4 with detail pages and child journeys; delivery manual and SKILL.md exports; the stage brief in `get_blueprint_context`; a small test of Claude on five seed scenarios with and without the brief |
| M6 Local packaging | README, one-command start, full JSON export, network check |

After the MVP, each with its own contract:

| Milestone | Build |
| --- | --- |
| M7 Context | Sources on steps, a ranked audit, a Claude Code plugin and a Claude Desktop extension, the agent guide and `AGENTS.md` (D38) |
| M8 Visual design | The cleaner design on Sebastian's design system, pictures drawn from recipes by a three.js kit, the four lines, feelings and expressions on the blueprint, the blueprint on a phone (D39 to D41, D44) |
| M9 Lived journeys and personas | Lived journeys of real people, personas built from them, both in storyboard and expanded views and on a phone, with capture, feeding the blueprint (D41, D42, D44) |

### Requirements the MVP touches

A reading of the build spec against the [requirements](#requirements), not part of the spec itself.

| Requirement | In the MVP |
| --- | --- |
| 1 Structured around experience | Yes: stages across, lanes down, elements in cells |
| 2 Evidence built in | Yes: evidence with strength, outcomes, CSV metrics, freshness |
| 3 Hydrated with live data | Barely: CSV metrics only, no live connectors |
| 4 Translation to business and delivery | Partly: delivery manual per role; no Jira sync |
| 5 Works as the system prompt | Partly: stage brief over MCP and SKILL.md per stage; hard limits as text, no policy compilation |
| 6 Feedback loops | Partly: each decision records its loop level; thresholds turn gaps into proposals; no agent telemetry yet |
| 7 A place for human decisions | Yes: proposals, decision inbox, decisions with rationale, versions |
| 8 A story at board level | Yes: one-page board view per journey, printable on A4 |
| 9 Usable by the whole organisation | Partly: mobile-first my step with typed accounts that Claude structures; one user, no speech-to-text |
| 10 Intended and actual, side by side | Yes: branches with diff overlay and side-by-side compare; gaps |
| 11 Active work made visible | Yes: investigations shown on the grid |
| 12 Edits that can't break it | Yes: command API, invariants, lint, auto-layout, undo |
| 13 Seamless zoom | Yes: semantic zoom levels 0 to 4 |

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
| **Licences can trap the product.** tldraw enforces a paid key ([tldraw][tldraw-licence]), Liveblocks' server is AGPL, and bpmn-js needs a visible watermark ([bpmn.io][bpmn]) | Own grid (D6); keep dependencies permissive or weak copyleft (B31) |

## Open questions

Open decisions (D10 to D17) are in [Decisions](#decisions). The three open questions in the main notes (Danish data and consent rules, Danish speech-to-text, and Livework) are now D13 to D15.

**Still open** (raised while writing this doc, not in the notes; keep, answer or delete)

- **SKILL.md granularity:** answered by D36: one per stage in the MVP, as the build spec says; per step and role can come later.
- **`comment_on`:** the notes list it as an MCP tool; the build spec's MCP tools don't include it. Dropped, or later?
- **Electric:** the architecture diagram's data plane pairs Postgres with Electric, but the stack table doesn't list it. Is it part of the target stack?
- **Positioning next to Uno Blueprint:** an open-source tool now pitches the blueprint as context engineering for product teams ([landscape](research/landscape.md)). Does journeymapper lead with decisions, versions and agent governance, which Uno lacks, and say so in the Livework demo?

**Answered by the build spec**

- **The five layers:** purpose and governance, intended blueprint, actual journeys, evidence, active work. See [Five layers](#five-layers).
- **Voice in phase 1:** in the MVP, frontline staff type an account in my step (or tell Claude), and Claude structures it through MCP into a draft branch. Speech-to-text comes later (D13).
- **Hand edits and decisions:** each journey has one working draft, edited with commands. The official version is the last released snapshot. Contributors never edit the draft; they branch. A coordinator's own draft changes reach the official version through a proposal and a decision, like branch clusters and agent proposals.
- **Testing the core assumption early:** milestone M5 has Claude answer five seed scenarios with and without the stage brief, written up in `DECISIONS.md`. The full eval harness stays in phase 3.
- **Views and zoom in the MVP:** all in. The working grid, suggestions inbox, my step, decision inbox and board page, with semantic zoom levels 0 to 3 in M1 and level 4 in M5.
- **Freshness in the data model:** every element and detail page carries a `Freshness` record (verified when, and by whom). Lint warns when an element hasn't been verified for 90 days.
- **Local storage for the MVP:** one SQLite file with the command log and current state. Postgres and Yjs replace it when collaboration arrives.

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
| 16 Oct 2026 | Third pass, from the Claude Doc itself: added the MVP build spec as `docs/MVP-BUILD-SPEC.md`; redrew the five-layer and architecture diagrams; split decisions into settled and open, adding D11 to D17 from the spec; rewrote the MVP section from the spec; answered most open questions. |
| 16 Oct 2026 | Settled D18 (source of truth: conversations here, recorded in these docs) and D19 (build with the sebastians-orchestrator skill). Added `CLAUDE.md`, the three builder definitions in `.claude/agents/` and `.claude/settings.json`, and a How we build section. |
| 17 Oct 2026 | Settled D20 (progress tracking): added the roadmap tracker page, its update rules in `CLAUDE.md`, and a reminder hook in `scripts/hooks/` registered in `.claude/settings.json`. |
| 17 Oct 2026 | M0 started. Settled D21 (purpose and detail pages in the journey snapshot) and D22 (evidence and metrics as live records). Added `docs/MODEL-CONTRACT.md` with the command, invariant, lint, diff and log contract, and `DECISIONS.md` for build choices. Updated the data model in the build spec to match. |
| 17 Oct 2026 | M0 Foundations passed its gate: 14 tasks, 1,115 tests. Build choices B16 (test helpers subpath) and B17 (store journal and other writers) added to `DECISIONS.md`. |
| 17 Oct 2026 | M1 Grid and zoom started: 16 tasks in 6 waves. Added `docs/APP-CONTRACT.md` (HTTP API, live updates, layout, zoom, interaction) and build choices B18 to B33. Connectors use our own gutter router instead of elkjs (B19), so the stack and licence notes no longer mention elkjs. |
| 18 Oct 2026 | Settled D23 (merging into main): Claude merges finished, verified work into local `main` without asking; the Git rules in `CLAUDE.md` say how. M0 is in `main`. |
| 18 Oct 2026 | M1 Grid and zoom passed its gate: 17 tasks, 2,624 unit and component tests and 25 end-to-end tests in Edge. Build choices B18 to B34 in `DECISIONS.md`; connectors use our own gutter router instead of elkjs (B19), and the app's CSP stays strict (B34). |
| 18 Oct 2026 | M2 MCP and suggestions started: 19 tasks in 6 waves, contract in `docs/MCP-CONTRACT.md`, build choices B35 to B45. Settled D24 (a suggestion can propose a new journey, created only on accept) and D25 (the log entry that applies accepted lines records its suggestion). Sebastian chose to build the MCP server from scratch on the official SDK rather than port UXMap's. |
| 20 Oct 2026 | Settled D26: M2 merged into `main` before its live check in Claude Code and Claude Desktop, which is deferred; M3 Branches started. |
| 20 Oct 2026 | M3 Branches started in the orchestrator session (the app wouldn't start a separate session over Remote Control). Settled D27 (version 1 is released without a decision), D28 (saved accounts wait as `pending` branches, with an optional stage) and D29 (shared branches show the role only). |
| 20 Oct 2026 | M3 Branches built: versions (version 1 released without a decision, D27), My step with pending accounts (D28), branches recorded by Claude through MCP, the overlay with ghosts and side by side, adjusting your own branch, and gaps. Automated gate green (5,062 tests, 55 end-to-end); the live check with Claude is open, with M2's, in `docs/LIVE-CHECK.md`. Build choices B46 to B54. |
| 20 Oct 2026 | Settled D30: M3 merged into `main` before its live check, which joins M2's in `docs/LIVE-CHECK.md`. |
| 20 Oct 2026 | M4 Decisions started in a cloud session, before the M2 and M3 live checks (D31). Settled D32 (proposal title and date, investigation journey and date, the merge's log source), D33 (one board summary per journey, one label per gap) and D34 (investigating keeps a proposal open). Added `docs/DECISION-CONTRACT.md` and build choices B55 onwards. |
| 21 Oct 2026 | M4 Decisions passed its gate: proposals with an impact summary, the decision inbox, deciding (merge, decline, investigate), versions and compare, investigations on the grid, the board page on one A4 page, and Claude's tools to propose, add evidence, label gaps and write the board summary. 21 tasks, 7,106 unit and component tests and 78 end-to-end tests. Build choices B55 to B68. The live checks for M2 and M3, with M4's optional steps, still wait in `docs/LIVE-CHECK.md`. |
| 21 Oct 2026 | Settled D35: the live checks with Claude and an Edge run wait until the MVP is done; M5 and M6 go ahead on their automated gates. `main` pushed to GitHub at M4's gate (5ab2c8f). |
| 21 Oct 2026 | M5 Depth and agent context started. Settled D36 (the brief test runs live at the end; exports as files beside the database, listed in the app; one SKILL.md per stage). Added `docs/DEPTH-CONTRACT.md` and build choices B69 to B73. |
| 21 Oct 2026 | M5 Depth and agent context passed its automated gate: zoom level 4 with a step's detail pages and child journey, detail markers and Open detail; the stage and journey briefs in `get_blueprint_context` (guide v4); a SKILL.md per stage and a delivery manual per role written to `data/exports/` on every release and listed in the Versions tab. 15 tasks, 7,850 unit and component tests and 91 end-to-end tests. Build choices B69 to B77. The brief test's write-up (the fourth criterion) waits for Sebastian's run with the live checks (D35, D36). |
| 21 Oct 2026 | `main` pushed to GitHub at M5's gate (50c86f4). M6 Local packaging started. Settled D37 (a JSON backup with restore, Mermaid in M6, `pnpm start` seeds an empty database, an automated network check). Added `docs/PACKAGING-CONTRACT.md` and build choices B78 to B81. |
| 21 Oct 2026 | M6 Local packaging passed its gate, so the MVP's seven milestones are built: `pnpm start` from a fresh clone to the demo in under a minute here, a JSON backup of everything with `pnpm restore`, a Mermaid diagram per journey, one Export menu, the README with "What leaves your machine", and `pnpm check:network`, which proves no outbound calls. 12 tasks, 8,246 unit and component tests and 105 end-to-end tests. Build choices B78 to B83. Next: Sebastian's end-of-MVP sitting (D35): the live checks with Claude, the brief test and a fresh clone in Edge. |
| 23 Oct 2026 | Added Uno Blueprint to the landscape and opened a positioning question. Settled D38 (four ideas from it: sources on steps, a Claude Code plugin and Claude Desktop extension, a local agent guide with `AGENTS.md`, and a ranked audit), built as M7 after the MVP. |
| 23 Oct 2026 | M7 Context passed its gate: sources on steps (in the app, Claude's context, every brief and SKILL.md, the manual and the demo), a ranked audit (an Audit panel and `audit_blueprint`), a Claude Code plugin and a Claude Desktop extension, and the agent guide at `/journeymapper.md` with `AGENTS.md`. 13 tasks, 8,815 unit and component tests and 121 end-to-end tests. Build choices B84 to B89. Sebastian's end-of-MVP sitting (D35) is next and covers M7. |
| 24 Oct 2026 | `main` pushed to GitHub at M7's gate (5a0f744). Settled D39 (a more visual blueprint: a picture per step, drawn demo art, the lines of interaction, visibility, internal interaction and automation, FigJam-style controls on Sebastian's design system), designed first as a mock-up, then built as M8. |
| 24 Oct 2026 | Settled D40 (pictures drawn from recipes with three.js in the app, tuned towards the Blender test's look; a picture is a recipe or a file; Claude's recipes wait for the app to draw them), after three picture tests drew the same recipes as isometric SVG, with three.js and with Blender. |
| 24 Oct 2026 | Settled D41 (emotions and personas: a feeling on each person step, a feeling row in the blueprint view, a persona storyboard view with an emotion graph, personas grown from the picture cast, expressions that follow feelings), after Sebastian asked whether the tool tells a persona's journey from a blueprint (it didn't). |
| 24 Oct 2026 | Settled D42 (lived journeys, personas and blueprint as three levels of abstraction, each linked to the one below, with storyboard and expanded views and the feeling curve). Opened D43 (consent for the lived journeys of people served). |
| 25 Oct 2026 | Settled D44 (phones: lived journeys, personas and My step fully on a phone, the blueprint readable a stage at a time; and the split into M8 Visual design and M9 Lived journeys and personas). Added the post-MVP milestones M7 to M9 to the roadmap. |
| 25 Oct 2026 | Read Uno Blueprint's repository: its top level is the service, then phase, scenario and path; it has no epics and no emotions. Settled D45 (paths, a touchpoint registry and step status, from Uno). |
| 25 Oct 2026 | Wrote the M8 contract ([VISUAL-CONTRACT.md](VISUAL-CONTRACT.md)) from the seven rounds of the design canvas; build choices B90 to B96. Opened D46 (Tablet Gothic for journeymapper). |
| 25 Oct 2026 | M8 Visual design passed its gate: the blueprint in the round 4 look on Sebastian's design system (Libre Franklin standing in for Tablet Gothic), pictures drawn from recipes by the three.js kit in a worker and kept by the server (or uploaded images), the four lines, the feeling row with its faces and curve, a touchpoint registry and row, step status with a filter, MCP 0.7.0 with `get_picture_kit`, `get_picture` and `draw_pictures`, the blueprint on a phone, and the demo with Grace's cast and eleven shipped drawings. 31 tasks, 10,352 unit and component tests, 143 end-to-end tests and the kit's browser test; nothing reaches outside the computer. Build choices B97 to B105. Sebastian's end-of-MVP sitting (D35) now covers M7 and M8; M9 comes next, starting with its design. |
| 18 Nov 2026 | `main` pushed to GitHub with M8 Visual design and the LinkedIn demo (the night-helpline example, the kit's baby, cot and night light (B106), the taller feeling curve (B107), and the video scripts in `demo/linkedin/`), so a fresh clone or `git pull` gets the latest version. |
| 18 Nov 2026 | Settled D47 (an opt-in microphone in My step using the browser's speech recognition) and D48 (a hosted Artifact demo in which Claude turns a spoken account into a branch in the background, on journeymapper's own model), for a job interview on 19 Nov. |
