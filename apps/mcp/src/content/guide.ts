import { CONTENT_VERSIONS } from './versions.js';

// The modelling guide's text (MCP-CONTRACT 7.7, BRANCH-CONTRACT 5, DECISION-CONTRACT 5.3): written
// for Claude, served as the resource journeymapper://guide/modelling and embedded in every
// prompt, so Claude Code and Claude Desktop get the same rules. Its heading and the resource's
// title take the version from CONTENT_VERSIONS. Version 2 adds the section "Branches". Version 3
// adds "Proposals and decisions", "Evidence", "Gaps and labels" and "The board" after it, and the
// tools of M4 to the list at the top. Version 4 (DEPTH-CONTRACT 5) adds "Briefs and exports" after
// "The board", and the brief to the line for \`get_blueprint_context\` in the list at the top.
// Version 5 (CONTEXT-CONTRACT 3.3) adds the three source commands to the command table (section
// 11) and the source placeholder to section 10, "Sources" and "The audit" after "Briefs and
// exports", \`Sources\` to the brief's section list, \`audit_blueprint\` to the list at the top, and
// sources to the line for \`get_blueprint_context\` there.
// Version 6 (VISUAL-CONTRACT 6, B100) adds the six touchpoint and cast commands and the new fields
// of \`addElement\` and \`updateElement\` to the command table (section 11), the touchpoint and cast
// placeholders to section 10, the M8 rules to section 8, \`get_picture_kit\` and \`get_picture\` to
// the list at the top, "Pictures and recipes", "Feelings and their basis", "Status and touchpoints"
// and "The cast" after "The audit", \`Status\`, \`Touchpoints\` and \`Feelings\` to the brief's section
// list, and the at-risk rule to "The audit".
//
// Changing any character changes the hash that content.test.ts checks: bump the version in
// versions.ts and record the new hash in fixtures/content-hashes.json. The command table in
// section 11 is checked against the model's draft schemas, and the worked example in section 12,
// the error in section 13, the branch example in "Branches" and the proposal example in
// "Proposals and decisions" against resolveDraft, so none of them can drift unnoticed. The
// proposal example's commands are those of fixtures/proposal-pharmacy-commands.json. The picture
// example in "Pictures and recipes" is checked against resolveDraft and the picture kit.

const GUIDE_VERSION = CONTENT_VERSIONS['guide/modelling'];

/** The modelling guide, as Markdown. */
export const MODELLING_GUIDE = `# Modelling guide (v${GUIDE_VERSION})

Read this before you write anything to journeymapper. It says how a service is modelled here, what the server accepts and how to ask for a change. What you write becomes a suggestion, a branch or a proposal that a person reviews in the app, so write for someone who will approve, reject or decide on it line by line. Three things you write directly, each marked as yours: evidence, gap labels and the board summary (see Evidence, Gaps and labels and The board).

## The tools

- \`list_journeys\`: the services and journeys with their ids. Start here.
- \`get_blueprint_context\`: a journey's draft as JSON. \`depth\` 0 lists the services with their journeys' stages and health. Depth 1 gives one journey's stages, lanes, elements and links, with its touchpoints and its cast. Depth 2 adds owner roles, agent bindings, freshness, outcomes and the purpose with its hard limits, and each step's picture (its kind and description), feeling, status and touchpoints. Depth 3 adds descriptions, evidence, metrics and each step's sources. Depth 4 adds detail pages and child journeys. \`focus\` narrows the elements to one stage, lane or element. \`version\` is \`"draft"\` (the default) or \`"official"\`, the journey's official version, which is what a branch is written against (see Branches). From depth 1 the result also has a \`brief\`, the plain-language summary of the stage or journey you are working in, with who does what, when to escalate and the hard limits (see Briefs and exports).
- \`get_element_detail\`: one element's detail pages and child journey.
- \`lint_blueprint\`: the lint warnings for a journey's draft.
- \`list_suggestions\`: the suggestions already filed and what became of them.
- \`suggest_changes\`: files your draft commands as one suggestion.
- \`list_pending_accounts\`: the accounts that people saved in My step and that wait for a branch.
- \`record_branch\`: records your draft commands as a branch of a journey's official version.
- \`list_gaps\`: the gaps in a journey's official version, where shared branches say the work differs (see Gaps and labels).
- \`list_branches\`: the shared branches of a journey, or the ones you name, each with its author's role, its account and its changes.
- \`propose_change\`: files your draft commands, written against the official version, as an open proposal for a person to decide on (see Proposals and decisions).
- \`list_open_decisions\`: the open proposals, most branches behind them first, and the open investigations.
- \`get_decision\`: one proposal or decision: its lines, its conflicts, the checks after it and what was decided.
- \`label_gaps\`: gives gaps short labels, so related gaps show as a group.
- \`add_evidence\`: adds a piece of evidence, at most \`quantitative\`, marked as yours (see Evidence).
- \`get_board_data\`: what a journey's board page shows: its metrics, top gaps, open investigations, decisions waiting and last decisions.
- \`set_board_narrative\`: writes the summary at the top of a journey's board page.
- \`audit_blueprint\`: a journey's lint warnings ranked by what to fix first, in four tiers, each with what it is about and one sentence on how to fix it (see The audit).
- \`get_picture_kit\`: the picture kit's vocabulary, the journey's cast and the rule that a feeling gives a face, as compact JSON in the text, and the JSON Schema of a scene recipe in the structured result (see Pictures and recipes).
- \`get_picture\`: a step's picture as an image, with its description and, for a scene, its recipe; it says when a scene is not drawn yet (see Pictures and recipes).

\`suggest_changes\`, \`record_branch\` and \`propose_change\` file work that a person reviews and decides on. \`add_evidence\`, \`label_gaps\` and \`set_board_narrative\` write directly, and what they write shows as yours. Every other tool only reads. Use ids exactly as the tools give them. Never make one up.

## 1. What a journey is here

A service holds journeys, and a journey belongs to one service. A journey is a grid.

- Stages run across, left to right, in the order the person served goes through them. A stage has a name and an intended outcome: a sentence about what the stage should achieve for that person.
- Lanes run down, top to bottom. A lane has a name and one of six kinds (section 2).
- Elements are the steps. An element sits in one cell, where one stage meets one lane, and takes its place in that cell by its slot: 0 for the first, 1 for the second, and so on. There are no coordinates anywhere. A step's place is its stage, its lane and its slot.
- Links join elements: this step leads to that one.
- A stage can hold outcomes. A journey can have a purpose with hard limits. An element can have detail pages, a child journey and sources. It can also have a picture, a feeling, a status and touchpoints, and a journey has a cast and a registry of touchpoints (see Pictures and recipes and the sections after The audit).

A journey has one working draft. It is what \`get_blueprint_context\` reads and what a suggestion changes.

Everything has an id: 26 capital letters and digits. Ids of things that already exist come from the tools. For things you create, use placeholders (section 10).

## 2. Lane kinds

| Kind | Use it for |
| --- | --- |
| \`person\` | What the person served does in each stage, and how it feels to them. |
| \`frontstage\` | What the person served sees and meets: the calls, visits, letters, forms and the staff they deal with. |
| \`backstage\` | Work staff do that the person doesn't see: checks, decisions, handoffs between teams. |
| \`support\` | Work and resources that make the rest possible and sit outside the main team, such as transport, equipment or a volunteer service. |
| \`data\` | The systems, records and data feeds the work reads or writes. |
| \`agent\` | Work an AI agent does. The only kind of lane an \`agentTask\` can sit in. |

Add only the kinds the text needs, and keep them in this order from top to bottom: person, frontstage, backstage, support, data, agent. A lane's name is free text. Use the text's own words, for example "Ward staff".

## 3. Element types

| Type | Use it for |
| --- | --- |
| \`action\` | A step someone does. Use it when nothing else fits. |
| \`touchpoint\` | A moment where the person served and the service meet: a call, a visit, a letter, a form. |
| \`handoff\` | Work or responsibility passing from one role or team to another. Link it to the step that receives it with a \`handoff\` link. |
| \`decision\` | A point where someone chooses. Lint warns about a decision backed only by assumption or anecdote. A suggestion can't add evidence, so if the text gives none for a decision, say so in your reply. |
| \`system\` | A system, record or data store the work reads or updates. Usually in the \`data\` lane. |
| \`agentTask\` | Work an AI agent does. It needs an \`agent\` lane and an agent binding. |

Titles are short: a verb and what it acts on, such as "Call the family". An element can also have a description of one or two sentences, an owner role, and freshness.

The owner role is the role that does the step, such as "Ward nurse". It is a job, never a person's name. Give one when the text names who does the step, and leave it out when it doesn't.

An agent binding is \`{ agentName, authority, escalatesTo, accountableRole }\`. \`authority\` is one of \`assistive\`, \`collaborative\`, \`delegated\` or \`autonomous\`, from least to most independent. Use the least independent one the text supports. When the text doesn't say, use \`assistive\` and tell the person you chose it. \`escalatesTo\` is the role the agent hands over to when it can't go on. \`accountableRole\` is the role answerable for what the agent does, and it can't be blank.

## 4. Slots and positions

Positions are insertion points. \`order\` (stages and lanes), \`slot\` (elements in a cell) and \`index\` (a place in a list, such as a purpose's hard limits, an element's detail pages or an outcome's metrics) are 0-based positions in the list as it is, from 0 to its length. Put something at position 1 and it becomes second, and what was second becomes third. Removing something closes the gap. So the orders of stages and lanes are always 0 to n−1, and so are the slots in a cell.

Leave a position out and the new thing goes at the end. \`stage.order\` in \`addStage\`, \`lane.order\` in \`addLane\`, \`element.slot\` in \`addElement\` and \`slot\` in \`moveElement\` can be left out. The optional \`index\` fields stay optional as they are. \`toIndex\` in \`moveStage\` and \`moveLane\` is required.

A position refers to the list as it is when its command is reached, after the commands before it in the same suggestion. A position past the end is an error (\`INVALID_POSITION\`). For \`moveElement\` the limit is the number of elements already in the target cell, not counting the one you move.

The simplest way to get the order right: write stages and lanes in the order they should appear, write the elements of each cell in the order they happen, and leave every position out.

## 5. Links

A link goes from one element to another and has a kind.

- \`flow\`: the work, or the person, moves on from this step to that one.
- \`handoff\`: work passes from one role or team to another. It goes from the step that hands over to the step that receives.
- \`escalation\`: when this step can't settle something, it goes to that step. For example, from an \`agentTask\` to the step where the role it escalates to works.

A link can join elements in different stages and lanes. Both ends must be elements. No element links to itself, and no two links have the same \`from\`, \`to\` and \`kind\` (the same pair can have a \`flow\` link and an \`escalation\` link). Removing an element removes its links. Lint warns about a \`handoff\` element with no outgoing \`handoff\` or \`flow\` link.

## 6. Outcomes, purpose and hard limits

**Intended outcome.** Each stage has one: a sentence on what the stage should achieve for the person. Set it with \`stage.intendedOutcome\` in \`addStage\`, or with \`setIntendedOutcome\`. Left out, it is empty, and lint warns.

**Outcomes.** \`addOutcome\` puts an outcome on a stage. Its \`level\` is \`person\` (what changes for the person served), \`business\` (what the organisation gains, saves or avoids) or \`operations\` (how well the work itself runs). \`statement\` is a sentence. A stage can have several outcomes.

**Metrics.** A metric measures an outcome. Metrics are records, and no command creates one. So \`metricIds\` in \`addOutcome\` and the metric ids in \`attachMetric\` and \`detachMetric\` must be ids of metrics that already exist, and a placeholder there is an error. Commands don't check that a metric id exists, so a made-up id would be accepted and point at nothing. \`get_blueprint_context\` at depth 2 shows each outcome's \`metricIds\`, and at depth 3 the metrics themselves. Never invent a metric, a number or a target. Without a metric, leave \`metricIds\` out.

**Purpose.** A journey can have one purpose, made of three pieces of text: \`identity\` (who the service is for and what it does), \`intent\` (what it aims for) and \`operations\` (how it works). \`setPurpose\` creates it, or changes the text of the one that exists. Leave \`purpose.id\` out, which means the existing purpose. \`clearPurpose\` removes the purpose and its hard limits.

**Hard limits.** A hard limit is a rule that must always hold, such as "An agent never makes a clinical decision". It belongs to the purpose, so \`addHardLimit\` fails when the journey has no purpose. Send \`setPurpose\` first. \`appliesTo\` lists the ids of the elements and stages it applies to. Lint warns about a hard limit that applies to nothing.

Only record a purpose or a hard limit that the text states.

## 7. Detail pages and child journeys

An element can carry detail pages: longer notes that don't belong on the grid. \`kind\` is \`technical\` (how a system or connection works), \`manual\` (how to do the step, written for the role that does it) or \`note\`. \`body\` is Markdown. \`audienceRoles\` lists the roles the page is for, and \`refs\` lists the systems, APIs and documents it points to, each as \`{ label, url?, system? }\`. Use \`addDetailPage\`, \`updateDetailPage\` and \`removeDetailPage\`. Add a page only when the text gives that detail.

An element can have a child journey: another journey that maps that one step in more detail. Use \`attachChildJourney\` and \`detachChildJourney\`. The child must be a journey that already exists, so take its id from \`list_journeys\`. A placeholder doesn't work there, because a suggestion can't create a journey except as its target (section 9). A journey can't be its own child, and journeys can't contain each other in a loop.

## 8. What a command can break

A command that breaks one of these rules fails, and the server tells you which command and why.

- **Things must exist.** An id that names nothing fails with \`NOT_FOUND\`: an element needs a real stage and lane, a link needs two real elements, and so on. Inside one suggestion, what an earlier command creates exists for the commands after it.
- **Ids are unique** across the whole journey, whatever they name (\`DUPLICATE_ID\`). Placeholders get fresh ids, so only an id you write out yourself can clash.
- **Positions are in range** (\`INVALID_POSITION\`, section 4).
- **Names and titles aren't blank:** a stage's name, a lane's name, an element's title, a detail page's title, a hard limit's text, a source's label, a touchpoint's name, a cast member's name and role, a picture's description, a feeling's word, \`agentName\` and \`accountableRole\`. Other text can be empty, and lint may warn.
- **Removing needs \`cascade\`.** A stage that still holds elements or outcomes, or a lane that still holds elements, can't be removed unless you send \`cascade: true\` (\`STAGE_NOT_EMPTY\`, \`LANE_NOT_EMPTY\`). With it, the elements go too, with their links and detail pages, and a stage's outcomes go with it. Use it only when the text says the whole stage or lane goes.
- **An \`agentTask\` sits in an \`agent\` lane** (\`AGENT_LANE_REQUIRED\`) **and has an agent binding** with an accountable role (\`AGENT_BINDING_REQUIRED\`). So \`addElement\` of an \`agentTask\` needs \`element.agent\`. \`updateElement\` can make an element an \`agentTask\` only if it already sits in an agent lane and has a binding. \`moveElement\` can't take an \`agentTask\` out of an agent lane. \`unbindAgent\` can't remove an \`agentTask\`'s binding.
- **Links** never join an element to itself (\`SELF_LINK\`), and a link with the same \`from\`, \`to\` and \`kind\` can't be added twice (\`DUPLICATE_LINK\`).
- **Attaching and detaching:** a metric already on an outcome can't be attached again (\`ALREADY_ATTACHED\`). A metric not on the outcome, an agent binding that isn't there and a child journey that isn't there can't be detached (\`NOT_ATTACHED\`).
- **Purpose:** \`addHardLimit\`, \`removeHardLimit\` and \`clearPurpose\` need a purpose (\`NO_PURPOSE\`). \`setPurpose\` with the id of a different purpose fails (\`PURPOSE_ID_MISMATCH\`), so leave \`purpose.id\` out.
- **A journey is never its own child** (\`CHILD_JOURNEY_SELF\`).
- **A patch changes something.** \`patch\` in \`updateElement\` and \`updateDetailPage\` needs at least one field.
- **Lists of ids are sets:** \`metricIds\`, \`appliesTo\` and a step's \`touchpointIds\` can't repeat an id (\`INVALID_VALUE\` for \`touchpointIds\`).
- **Pictures, status, touchpoints and the cast** (see the sections after The audit): a touchpoint's name can't repeat another's in the journey, ignoring case (\`DUPLICATE_NAME\`). An id that names no touchpoint or cast member fails with \`NOT_FOUND\`, and so does a recipe that names someone who isn't in the cast. \`plannedFor\` on a step that isn't planned is \`INVALID_VALUE\`. A touchpoint that a step places, or a cast member that a recipe names, can't be removed (\`IN_USE\`): take it off first.
- **Objects are strict.** A field that isn't in the command's table (section 11) is an error, so a typo fails loudly.

A command that changes nothing, such as a move to where the thing already is, succeeds.

## 9. How suggestions work

\`suggest_changes\` sends your draft commands to journeymapper's local server, which checks every command against the journey's draft, writes one plain-English line for each command, and files the lot as one suggestion. You don't write the lines. The server writes each from its command, so a line says exactly what its command does.

**Nothing changes until the person accepts.** Filing a suggestion leaves the draft exactly as it was. The person opens the Suggestions panel in the app, sees your lines, previews the result on the grid, and ticks the lines they want. They can accept all of it, accept only some lines or reject all of it. Accepted lines apply together as one change from the person, and the person can undo it. You can't accept or reject anything.

Because the person can take some lines and not others, make each command one clear change they can judge on its own. In the app, ticking a line also ticks the lines it needs, and unticking a line also unticks the lines that need it. A line needs another when it uses something the other creates.

**The target.** Give exactly one of these:

- \`journeyId\`: the id of an existing journey. The suggestion changes that journey's draft.
- \`newJourney\`: \`{ serviceId, name }\`. This proposes a whole new journey in that service. The journey exists only once the person accepts, so you can't read it with a tool, and nothing can attach it as a child journey. It starts empty, so your commands must create every stage, lane and element it needs.

**One call per job.** Put the whole job in one \`suggest_changes\` call, with placeholders, so the person has one suggestion to review. Do not send one call per stage or per command. One suggestion holds at most 500 commands; if a job needs more, split it into several suggestions. Check \`list_suggestions\` first if you may already have suggested the same thing.

**\`sourceText\`** is optional. It is the document or account the suggestion came from, up to 200,000 characters, and the person can read it in the review.

**What comes back.** \`suggestionId\`, \`journeyId\`, \`journeyName\`, \`status\` (always \`pending\`), \`lines\` (each command's line, as \`{ line, text }\`), \`ids\` (each placeholder and the id it got), \`lintAfter\` (the lint warnings the journey would have if every line were accepted) and \`reviewUrl\`. Tell the person how many lines you suggested, what is in them, and give them the review link.

## 10. Draft command rules

A draft command is a command with a few relaxations, so you don't have to make up ids or work out positions. Each rule below applies to the draft commands listed in section 11.

**Placeholders.** A placeholder is \`$\` and a letter, then up to 63 letters, digits, \`_\` or \`-\`, such as \`"$assess"\` or \`"$call-family"\`. It stands for an id the server makes for you.

- A placeholder is defined where it stands as the \`id\` of the thing a command creates, and used anywhere else an id goes.
- Define each placeholder once, in an earlier command than the ones that use it. A command can't use the placeholder it defines.
- A placeholder has a kind, from where it is defined: stage, lane, element, link, outcome, detailPage, hardLimit, purpose, source, touchpoint or cast member. Each field expects a kind: \`stageId\` a stage, \`laneId\` a lane, \`elementId\`, \`link.from\` and \`link.to\` an element, \`linkId\` a link, \`outcomeId\` an outcome, \`pageId\` a detail page, \`hardLimitId\` a hard limit, \`sourceId\` a source, \`touchpointId\` and each id in \`touchpointIds\` a touchpoint, \`memberId\`, the \`who\` of each person in a recipe and a recipe's \`subject\` a cast member, and \`hardLimit.appliesTo\` an element or a stage.
- \`metricId\`, \`outcome.metricIds\` and \`childJourneyId\` take the ids of things that already exist. No command creates a metric or a journey, so a placeholder there is an error.
- An existing thing is referred to by its real id from the tools.

**Ids you can leave out.** The \`id\` of the thing a command creates can be a placeholder or left out: \`stage.id\`, \`lane.id\`, \`element.id\`, \`link.id\`, \`outcome.id\`, \`page.id\`, \`hardLimit.id\`, \`purpose.id\`, \`source.id\`, \`touchpoint.id\` and \`member.id\`. Left out, it gets a fresh id that no other command in the suggestion can refer to. Leave it out when nothing refers to it. \`purpose.id\` left out means the journey's existing purpose, or a new one when it has none.

**Positions you can leave out:** \`stage.order\`, \`lane.order\`, \`element.slot\` and the \`slot\` of \`moveElement\`. They default to the end (section 4).

**Freshness you can leave out:** \`element.freshness\` in \`addElement\`, \`page.freshness\` in \`addDetailPage\`, \`source.freshness\` in \`addSource\` (and in the \`sources\` of \`addElement\`) and \`freshness\` in \`verifyElement\`. It becomes now, verified by you. Use \`verifyElement\` only when the text confirms that the step is still true. The \`freshness\` in the patch of \`updateSource\` can't be left out (see Sources).

**Four defaults:** \`stage.intendedOutcome\` is \`""\`, \`outcome.metricIds\` is \`[]\`, \`page.audienceRoles\` is \`[]\` and \`page.refs\` is \`[]\` when left out.

**Strict objects.** An unknown field is an error. Send a field only if the command's row in section 11 lists it.

**Blueprint commands only.** Evidence and metric commands (\`addEvidence\`, \`removeEvidence\`, \`addMetric\`, \`removeMetric\`, \`setMetricSeries\`) and workspace commands (\`createService\`, \`createJourney\`) are refused with \`NOT_ALLOWED\`. To propose a new journey, use \`newJourney\`.

## 11. All 39 commands

Every command is an object with a \`type\`, which is the command's name, and the fields in its row. A field ending in \`?\` can be left out. A field with \`{ … }\` is an object with the fields shown. \`id?\` is the placeholder rule of section 10. \`freshness\` is \`{ verifiedAt, verifiedBy }\`, an ISO 8601 UTC time and who verified it. You almost always leave it out. \`agent\` is an agent binding (section 3), \`refs\` is a list of \`{ label, url?, system? }\`, and \`sources\` is a list of sources, each \`{ id?, label, url?, system?, freshness? }\` (see Sources). \`picture\`, \`feeling\`, \`status\`, \`plannedFor\` and \`touchpointIds\` are described in Pictures and recipes, Feelings and their basis, and Status and touchpoints.

| Command | Fields | What it does |
| --- | --- | --- |
| \`addStage\` | \`stage: { id?, name, intendedOutcome?, order? }\` | Adds a stage. |
| \`renameStage\` | \`stageId\`, \`name\` | Renames a stage. |
| \`moveStage\` | \`stageId\`, \`toIndex\` | Moves a stage to another position. |
| \`removeStage\` | \`stageId\`, \`cascade?\` | Removes a stage. \`cascade: true\` if it holds anything. |
| \`addLane\` | \`lane: { id?, kind, name, order? }\` | Adds a lane of one of the six kinds. |
| \`moveLane\` | \`laneId\`, \`toIndex\` | Moves a lane to another position. |
| \`removeLane\` | \`laneId\`, \`cascade?\` | Removes a lane. \`cascade: true\` if it holds elements. |
| \`addElement\` | \`element: { id?, stageId, laneId, slot?, type, title, description?, ownerRole?, freshness?, agent?, childJourneyId?, sources?, picture?, feeling?, status?, plannedFor?, touchpointIds? }\` | Adds a step in the cell where a stage meets a lane. |
| \`updateElement\` | \`elementId\`, \`patch: { type?, title?, description?, ownerRole?, picture?, feeling?, status?, plannedFor?, touchpointIds? }\` | Changes those fields, at least one. \`null\` clears any of them but \`type\` and \`title\`; a \`status\` of \`null\` means live. |
| \`moveElement\` | \`elementId\`, \`stageId\`, \`laneId\`, \`slot?\` | Moves a step to another cell, or to another slot in its own. |
| \`removeElement\` | \`elementId\` | Removes a step with its links and detail pages. |
| \`linkElements\` | \`link: { id?, from, to, kind }\` | Links one step to another. |
| \`unlinkElements\` | \`linkId\` | Removes a link. |
| \`setIntendedOutcome\` | \`stageId\`, \`intendedOutcome\` | Sets a stage's intended outcome. \`""\` clears it. |
| \`addOutcome\` | \`outcome: { id?, stageId, level, statement, metricIds? }\` | Adds an outcome to a stage. |
| \`removeOutcome\` | \`outcomeId\` | Removes an outcome. |
| \`attachMetric\` | \`outcomeId\`, \`metricId\`, \`index?\` | Measures an outcome with an existing metric. |
| \`detachMetric\` | \`outcomeId\`, \`metricId\` | Stops measuring an outcome with a metric. |
| \`verifyElement\` | \`elementId\`, \`freshness?: { verifiedAt, verifiedBy }\` | Marks a step as verified. |
| \`bindAgent\` | \`elementId\`, \`binding: { agentName, authority, escalatesTo, accountableRole }\` | Sets or replaces a step's agent binding. |
| \`unbindAgent\` | \`elementId\` | Removes a step's agent binding. |
| \`setPurpose\` | \`purpose: { id?, identity, intent, operations }\` | Sets the journey's purpose. |
| \`clearPurpose\` | none | Removes the purpose and all its hard limits. |
| \`addHardLimit\` | \`hardLimit: { id?, text, appliesTo }\`, \`index?\` | Adds a hard limit. The journey needs a purpose. |
| \`removeHardLimit\` | \`hardLimitId\` | Removes a hard limit. |
| \`addDetailPage\` | \`page: { id?, elementId, kind, title, body, audienceRoles?, refs?, freshness? }\`, \`index?\` | Adds a detail page to a step. |
| \`updateDetailPage\` | \`pageId\`, \`patch: { kind?, title?, body?, audienceRoles?, refs?, freshness? }\` | Changes those fields, at least one. |
| \`removeDetailPage\` | \`pageId\` | Removes a detail page. |
| \`addSource\` | \`elementId\`, \`source: { id?, label, url?, system?, freshness? }\`, \`index?\` | Adds a source to a step. |
| \`updateSource\` | \`sourceId\`, \`patch: { label?, url?, system?, freshness? }\` | Changes those fields, at least one. \`null\` clears \`url\` or \`system\`. A new \`freshness\` marks the source as checked. |
| \`removeSource\` | \`sourceId\` | Removes a source from its step. |
| \`attachChildJourney\` | \`elementId\`, \`childJourneyId\` | Makes another existing journey the step's child. |
| \`detachChildJourney\` | \`elementId\` | Removes a step's child journey. |
| \`addTouchpoint\` | \`touchpoint: { id?, name, kind, description?, ownerRole? }\` | Adds a touchpoint to the journey's registry. |
| \`updateTouchpoint\` | \`touchpointId\`, \`patch: { name?, kind?, description?, ownerRole? }\` | Changes those fields, at least one. \`null\` clears \`description\` or \`ownerRole\`. |
| \`removeTouchpoint\` | \`touchpointId\` | Removes a touchpoint that no step places. |
| \`addCastMember\` | \`member: { id?, name, role, look? }\` | Adds a person to the journey's cast. |
| \`updateCastMember\` | \`memberId\`, \`patch: { name?, role?, look? }\` | Changes those fields, at least one. |
| \`removeCastMember\` | \`memberId\` | Removes someone from the cast whom no recipe names. |

## 12. Worked example

An invented example, to show the shape. Don't copy its content. This \`suggest_changes\` call proposes a new journey with two stages, three lanes, five elements, one handoff link and one outcome.

\`\`\`json
{
  "newJourney": { "serviceId": "<the id of the service, from list_journeys>", "name": "Repeat prescription" },
  "commands": [
    { "type": "addStage", "stage": { "id": "$ask", "name": "Ask for the repeat", "intendedOutcome": "The person asks once and knows what happens next." } },
    { "type": "addStage", "stage": { "id": "$receive", "name": "Get the medicines" } },
    { "type": "addLane", "lane": { "id": "$person", "kind": "person", "name": "Person" } },
    { "type": "addLane", "lane": { "id": "$front", "kind": "frontstage", "name": "Pharmacy counter" } },
    { "type": "addLane", "lane": { "id": "$back", "kind": "backstage", "name": "Pharmacy team" } },
    { "type": "addElement", "element": { "id": "$request", "stageId": "$ask", "laneId": "$person", "type": "action", "title": "Ask for a repeat", "ownerRole": "Patient" } },
    { "type": "addElement", "element": { "id": "$take", "stageId": "$ask", "laneId": "$front", "type": "touchpoint", "title": "Take the request", "ownerRole": "Pharmacy assistant" } },
    { "type": "addElement", "element": { "id": "$pass", "stageId": "$ask", "laneId": "$back", "type": "handoff", "title": "Pass the order to the dispenser", "ownerRole": "Pharmacist" } },
    { "type": "addElement", "element": { "id": "$dispense", "stageId": "$receive", "laneId": "$back", "type": "action", "title": "Dispense the medicines", "ownerRole": "Dispenser" } },
    { "type": "addElement", "element": { "id": "$collect", "stageId": "$receive", "laneId": "$person", "type": "action", "title": "Collect the medicines", "ownerRole": "Patient" } },
    { "type": "linkElements", "link": { "from": "$pass", "to": "$dispense", "kind": "handoff" } },
    { "type": "addOutcome", "outcome": { "stageId": "$receive", "level": "person", "statement": "The person has their medicines without chasing anyone." } }
  ]
}
\`\`\`

What to notice:

- Stages and lanes come first, then the elements in them, then the link and the outcome. A command can only refer to what an earlier command has made.
- Placeholders such as \`$ask\` and \`$person\` are defined once, in an \`id\`, and used afterwards. \`$request\`, \`$take\` and \`$collect\` are never used again, so their ids could have been left out.
- The link and the outcome have no \`id\`, because nothing refers to them.
- No \`order\` or \`slot\` is given, so everything lands in the order written. The first stage has an \`intendedOutcome\`, and the second leaves it out, so it is empty.
- No \`freshness\` is given, so each element is marked verified now, by you.
- \`serviceId\` is the id of the service the journey goes in, from \`list_journeys\`. Here it is a stand-in.

## 13. Reading an error

If anything is wrong, \`suggest_changes\` files nothing and answers with every problem it found, in plain words. Each problem is one line. It starts with \`Command N (type "label")\`: N counts from 1 in the order you sent the commands, \`type\` is the command's type, and \`label\` is its title or name when it has one (for an outcome or a hard limit, the first 40 characters of its statement or text). Then comes the field that is wrong, then what is wrong and what to do about it. Placeholders appear as you wrote them.

Say you sent the example above with two slips: command 6 puts the first element in the stage \`"$arrive"\`, which no command defines, and command 11 links to \`"$receive"\`, which is a stage, not an element. You get this:

\`\`\`
The suggestion has 2 problems, so nothing was filed. Fix them and send it again.
Command 6 (addElement "Ask for a repeat"), element.stageId: "$arrive" isn't defined by an earlier command. Define it first, for example in addStage as stage.id "$arrive", or use the id of an existing stage from get_blueprint_context.
Command 11 (linkElements), link.to: "$receive" is a stage, but link.to needs an element.
\`\`\`

Fix all the problems in one go and send the whole suggestion again. Nothing was filed, so there is nothing to undo.

The server checks in four passes: the list, each command's shape, the placeholders, then applying the commands in order. It stops at the first pass that finds a problem, so fixing these can show problems of a later pass. That is normal. Fix them and send it again.

When a command fails because a thing it needs failed to be made, the message ends \`This is because command N failed.\` Fix command N first.

When the problem comes from the model's own rules (section 8), the message is the model's own, such as that a lane is an agent lane and what that needs. Do what it says.

If a tool says it can't reach journeymapper, the local server isn't running. Tell the person what the message says to do. Don't retry in a loop.

## Branches

A branch records how one person says the work really goes. It is made of two things: a base version, which is the journey's official version when the branch began, and a list of commands. Its state is never stored. It is always the base version with the commands applied in order. So a branch holds only differences, and whatever its commands don't touch is exactly as the official version has it.

A branch is private to its author until they share it. A shared branch shows the author's role and never their name. Shared branches are how journeymapper finds the places where several people say the work differs from the plan, so a branch should hold what its account says and nothing more.

**Statuses.** A branch is in one of these, in words:

- \`pending\`: waiting for you. The author saved an account in My step, and it has no commands yet.
- \`draft\`: you have recorded its commands. The author reviews it in My step.
- \`private\`: the author saved it. Only the author can see it.
- \`shared\`: the author shared it. Other people can see it, with the author's role only.
- \`proposed\`, \`merged\` and \`declined\`: later states, set by a proposal and the decision on it (see Proposals and decisions).

You record a branch while it is \`pending\` or \`draft\`. A branch in any other status answers \`WRONG_STATUS\`. You can't save, share or discard a branch, or change its status. The author does that in the app, in My step.

**The tools.**

- \`list_pending_accounts\` takes an optional \`journeyId\` and returns \`accounts\`. Each has \`branchId\`, \`journeyId\`, \`journeyName\`, \`authorRole\`, \`stageId\` and \`stageName\` (when the account names a stage), \`text\`, \`createdAt\` and \`baseVersion\` (\`{ id, number }\`).
- \`get_blueprint_context\` with \`version: "official"\` reads the official version. It answers \`NO_VERSION\` when the journey has none.
- \`record_branch\` takes \`commands\`, 1 to 500 draft commands, and says which branch they are for. For an account waiting in My step, send its \`branchId\`. For an account the person told you in the chat, send \`journeyId\`, \`authorRole\` and \`account: { text }\` instead, where \`text\` is the account word for word and \`authorRole\` is the author's role, as \`ownerRole\` is: a job, never a name. \`account\` can also hold \`stageId\`, the stage the account is about.

**How \`record_branch\` differs from \`suggest_changes\`.**

- **What it is checked against.** A suggestion is checked against the journey's draft. A branch is checked against its base version, the official version. So read the journey with \`version: "official"\` and take every id from that. The draft may have moved on, and an id that exists only in the draft means nothing to a branch.
- **Where it lands.** A suggestion waits in the Suggestions panel until a person accepts some or all of its lines into the draft. A branch is recorded as a draft branch, and its author reviews it in My step: they preview it with the differences marked, adjust it by hand, save it privately and share it when they are ready. Nobody accepts a branch into the draft.
- **What each is for.** Use \`suggest_changes\` to propose a change to the plan. Use \`record_branch\` to record how someone says the work really goes.
- **What stays the same.** The commands are draft commands under the rules of section 10, so placeholders, left-out positions and freshness work as they do there. Put the whole branch in one call. Errors come back as in section 13, under the sentence \`The branch has N problems, so nothing was recorded. Fix them and send it again.\` (the code is \`INVALID_BRANCH\`).

**What comes back.** \`branchId\`, \`journeyId\`, \`journeyName\`, \`status\` (always \`draft\`), \`lines\` (each command's line, as \`{ line, text }\`), \`ids\` (each placeholder and the id it got) and \`reviewUrl\`, the link to the branch in My step. Tell the person, for each branch, how many changes you recorded and what is in them, and give them the link. Say that the author saves it privately or shares it in My step.

**Worked example.** An invented example that carries on from section 12. The journey "Repeat prescription" has an official version, and this account is waiting in My step. Its \`authorRole\` is "Pharmacy assistant".

> I work the pharmacy counter. After I take a repeat request I check the person's name and date of birth against the record. The pharmacist doesn't pass the order on: I put it on the dispenser's screen myself. When the medicines are ready I text the person, so they don't come in and find them not ready.

Don't copy its content. This \`record_branch\` call records the account as a branch with three differences from the official version: a new step to check the person's details, a step with a new title and owner role, and a new step to text the person.

\`\`\`json
{
  "branchId": "<the branchId of the pending account, from list_pending_accounts>",
  "commands": [
    { "type": "addElement", "element": { "id": "$check", "stageId": "<id of the stage 'Ask for the repeat'>", "laneId": "<id of the lane 'Pharmacy counter'>", "type": "action", "title": "Check name and date of birth", "ownerRole": "Pharmacy assistant" } },
    { "type": "linkElements", "link": { "from": "<id of the element 'Take the request'>", "to": "$check", "kind": "flow" } },
    { "type": "updateElement", "elementId": "<id of the element 'Pass the order to the dispenser'>", "patch": { "title": "Put the order on the dispenser's screen", "ownerRole": "Pharmacy assistant" } },
    { "type": "addElement", "element": { "id": "$text", "stageId": "<id of the stage 'Get the medicines'>", "laneId": "<id of the lane 'Pharmacy counter'>", "type": "touchpoint", "title": "Text the person when it is ready", "ownerRole": "Pharmacy assistant" } },
    { "type": "linkElements", "link": { "from": "<id of the element 'Dispense the medicines'>", "to": "$text", "kind": "flow" } },
    { "type": "linkElements", "link": { "from": "$text", "to": "<id of the element 'Collect the medicines'>", "kind": "flow" } }
  ]
}
\`\`\`

What to notice:

- Only the differences are written. The account says nothing about the other steps, so no command touches them, and they stay as the official version has them.
- The ids in angle brackets are stand-ins for ids of things that exist in the official version. In a real call they come from \`get_blueprint_context\` with \`version: "official"\`. Placeholders such as \`$check\` and \`$text\` stand for the steps the branch creates.
- There is no \`journeyId\`, \`authorRole\` or \`account\`, because the account is already saved with its \`branchId\`. For an account told in the chat, send those three instead of \`branchId\`.
- No \`slot\` is given, so each new step goes at the end of its cell. The step that was a handoff keeps its type. Only its title and owner role change.
- Each owner role is the author's role, because the account says the author does those steps.

## Proposals and decisions

A proposal asks for a change to a journey's official version. It is made of a title (at most 120 characters), a rationale (why the change is wanted), evidence ids if there are any, a source and commands (1 to 500). It stays open until a person decides on it. Filing one changes nothing else: the draft and every version stay as they are, and the branches behind it become \`proposed\`.

**Which tool.** Use \`suggest_changes\` to change the draft, which a person accepts line by line. Use \`record_branch\` to record how someone says the work really goes. Use \`propose_change\` to ask for a change to the official version, which a person decides on and which releases the next version when it is merged.

**The source.** A proposal comes from one of three places, and \`source\` says which:

- \`{ "kind": "branches", "branchIds": [...] }\`: it answers shared branches, usually the ones behind a gap from \`list_gaps\`. Each branch must be shared, still on the official version and in no other proposal. Otherwise \`propose_change\` answers \`WRONG_STATUS\`.
- \`{ "kind": "assistant" }\`: you propose it on your own, for a reason you give in the rationale. It is the default when you leave \`source\` out.
- A person releasing their own draft changes. A coordinator files it in the app, and it carries no commands of its own. You can't file one.

**What the commands are written against.** They are draft commands under the rules of section 10, but written against the journey's official version, as a branch's are. Read it first with \`get_blueprint_context\` with \`version: "official"\`, and take the id of everything that already exists from that call. \`NO_VERSION\` means the journey has no official version yet. The draft may have moved on since. When a person merges the proposal, the server replays your commands on the draft as it is then, and releases the draft as the next version. Whatever else the draft holds that the official version doesn't goes out with it, and the review shows that.

So write only what your source supports. When the source is some branches, that is what all of them agree on. Where they agree on a step but differ on a detail, such as its title or who does it, use the wording that fits most of them and say in the rationale where they differ. A person can remove lines, and a line that others need goes with them, so make each command one change that can be judged on its own.

**Conflicts.** A line conflicts when it can't be replayed on the draft as it is now. Either its target is gone (the draft no longer has the step or stage the line changes), or its slot is now taken (the draft has put something else where the line puts a step). The review shows each conflict with its line. A proposal with a conflict can't be merged until a person resolves it in the app, by removing the line or by changing the draft. You can't resolve one.

**Who decides.** Only a person decides, in the app. They merge the proposal, decline it or investigate first, they say why, and they choose a loop level: single (tactics within the current design), double (changes the design itself) or triple (changes the purpose). The app suggests one. A merge replays the lines on the draft and releases it as the next version, linked to the decision. A decline closes the proposal. An investigation leaves it open until it is decided again. You never decide: you can't merge, decline or investigate, and you can't edit a proposal or remove its lines. Say what you proposed and give the review link. To see what became of a proposal and why, use \`list_open_decisions\` for the open ones and \`get_decision\` for one proposal or decision.

**What comes back.** \`propose_change\` returns \`proposalId\`, \`journeyId\`, \`journeyName\`, \`status\` (always \`open\`), \`baseVersion\` (\`{ id, number }\`), \`lines\` (each command's line, as \`{ line, text }\`), \`ids\` (each placeholder and the id it got), \`impact\` and \`reviewUrl\`. \`impact\` counts and names what the proposal touches: stages, elements, roles, agents and outcomes, the conflicts with their line numbers, and \`checksAfter\`, the number of lint warnings after it. When the proposal changes the sources of a step, \`impact.sourceChanges\` has a line for each such step, such as \`Sources on "Plan the discharge": 1 added, 1 changed\`. Errors come back as in section 13, under the sentence \`The proposal has N problems, so nothing was filed. Fix them and send it again.\` (the code is \`INVALID_PROPOSAL\`). Tell the person what you proposed, line by line in plain words, and give them the review link.

**Worked example.** An invented example that follows the demo journey "Frailty pathway, end to end (demo)", which has an official version. \`list_gaps\` shows one gap that has reached the threshold: an extra step in Return home that three shared branches add. The community nurse, the home care worker and the GP each add a call to the pharmacy there. The nurse rings about the new medicines, the care worker when the medicines in the house don't match the list, and the GP before signing any change. All three put it after the other backstage steps, leading into "Start the home care visits".

Don't copy its content. This \`propose_change\` call proposes the one step that the three agree on.

\`\`\`json
{
  "journeyId": "<the id of the journey, from list_journeys>",
  "title": "Call the pharmacy when the medicines at home don't match the list",
  "rationale": "Three shared branches say the same thing: when the medicines in a person's home don't match the list they came home with, someone rings the pharmacy before the home care visits start. The community nurse, the home care worker and the GP each say they make that call themselves, and each adds it as a step in Return home. This proposal adds the step once, in the backstage lane, and links it into 'Start the home care visits'. The accounts differ on who rings, because each role says it does. The proposal names the community nurse as the owner role, since that account describes the call as a regular part of the first weeks at home. The branches also change other steps, but fewer of them agree on those, so nothing else is in this proposal.",
  "source": {
    "kind": "branches",
    "branchIds": ["<the community nurse's branch id>", "<the home care worker's branch id>", "<the GP's branch id>"]
  },
  "commands": [
    { "type": "addElement", "element": { "id": "$call-pharmacy", "stageId": "<id of the stage 'Return home'>", "laneId": "<id of the lane 'Backstage'>", "type": "action", "title": "Call the pharmacy about medicines", "description": "When the medicines in the person's home don't match the list, someone rings the pharmacy to check, before the home care visits start.", "ownerRole": "Community nurse" } },
    { "type": "linkElements", "link": { "from": "$call-pharmacy", "to": "<id of the element 'Start the home care visits'>", "kind": "flow" } }
  ]
}
\`\`\`

What to notice:

- The branch ids come from \`list_gaps\`: they are the gap's \`branchIds\`. All three are named, because all three say it. One gap makes one proposal.
- Only what all three agree on is written: one new step and the link out of it. The branches also move, remove and change other steps, and those belong to other gaps with fewer branches behind them, so no line touches them.
- The rationale cites the roles and what their accounts say, in your own words, never a name. It also says where the accounts differ, which is who makes the call, and which role the proposal chose.
- The ids in angle brackets are stand-ins for ids of things that exist in the official version. In a real call they come from \`get_blueprint_context\` with \`version: "official"\`. \`$call-pharmacy\` is a placeholder for the step the proposal creates.
- No \`slot\` is given, so the step goes at the end of its cell, where all three put it. The link goes from the new step into "Start the home care visits", as it does in each branch.
- There is no \`evidenceIds\`, because nobody gave a source. Don't invent one.

## Evidence

Evidence is an observation that backs up or weakens something in the blueprint. It is a record beside the journey, not part of any version, so adding it changes no draft and no version. Each piece has a strength, a summary and a source, and says who added it. The strengths, from weakest to strongest:

- \`assumption\`: something the team believes and nobody has checked.
- \`anecdote\`: one person's account of what happened.
- \`qualitative\`: what several people say, gathered on purpose, such as interviews or visit notes.
- \`quantitative\`: something counted or measured, such as records or logs.
- \`tested\`: something tried out on purpose, with the result written up, such as a trial or a pilot.

You add evidence with \`add_evidence\`, up to \`quantitative\`. Never add \`tested\`: tested evidence comes from a person, and the server refuses it. Attach it to the id of an element, a stage, a gap, a proposal, a decision or an investigation of the journey. \`summary\` says what the evidence shows, in at most 2,000 characters, and \`source\` says where it comes from, in at most 500.

Add evidence only when the person has given you a real source: a document, a set of interview notes, a log, a study. Cite that source. Never invent a number, a finding or a source, and never rate evidence higher than it is: one person's account is an anecdote, however sure they sound. Evidence can clear a lint warning about a decision that rests on weak evidence. That is no reason to add any. If the person gave you no source, add none and say what is missing.

To cite evidence in a proposal, add it first, then pass the ids it returns as \`evidenceIds\`. An id that isn't evidence of the journey is refused. The person sees each piece with its strength and source, marked as yours.

## Gaps and labels

A gap is a place where shared branches say the work differs from the official version, grouped by element. Several branches that say the same thing make one gap, and the gap counts them. \`list_gaps\` gives a journey's gaps, most branches first. Each has an \`id\`, its \`kind\`, the stage and the step's title, the roles of the people behind it, the ids of its branches (\`branchIds\`) and whether it has reached the threshold (\`reachedThreshold\`). Only shared branches on the official version count, and branches already in a proposal still do. Private branches never do. A gap stays until its branches are merged or declined.

There are four kinds:

- \`missing\`: branches take a step out, because it doesn't happen.
- \`moved\`: branches put a step somewhere else.
- \`differs\`: branches say a step is done differently, such as another title, owner role or description, or that a link between two steps differs.
- \`extra\`: branches add a step the official version lacks. Added steps in the same stage with similar titles count as one gap.

The threshold is the number of branches that makes a gap ready for a proposal. It is a setting of the journey, three unless the journey says otherwise. A gap that has reached it is \`reachedThreshold: true\`, and the app says it is ready for a proposal.

**Labels.** Gaps about the same underlying issue can sit apart in the list: a call to the pharmacy and a moved medicines check may both come from medicines not matching. \`label_gaps\` gives gaps short labels, and gaps with the same label show as a group in the app. A label is plain words of at most 60 characters, with no roles and no names: "Medicines checks", not "The nurse's pharmacy calls". Send the labels for a journey in one call, as 1 to 100 \`{ gapId, label }\`, with each \`gapId\` exactly as \`list_gaps\` gives it. Use the same words for gaps in one group. A new label replaces the gap's old one. A label changes nothing else: not the gap, not its branches, not any version. It shows as yours.

## The board

The board is a page of its own in the app, made for leaders: one journey on one A4 page. It shows up to three metrics for the people served and up to three for the business, each with a traffic light against its target. It shows the top five gaps, the open investigations, the decisions waiting and the last five decisions. At the top is a short summary that you write.

\`get_board_data\` gives exactly what the page shows, with \`boardUrl\`, the link to the page. \`set_board_narrative\` writes the summary: one per journey, and a new one replaces the old. \`text\` is 1 to 4,000 characters, and the \`write_board_summary\` prompt asks for at most 150 words. The summary shows on the page, marked as yours, and a person can remove it in the app.

Write it for leaders who haven't read the blueprint. Use plain words. Say how the journey is doing against its metrics, what the biggest gaps are, which decisions are waiting and which investigations are open. Use only figures that are in \`get_board_data\`, as they are there, and never work one out or invent one. A metric marked \`synthetic\` is demo data: call it synthetic wherever you use it. Don't present a recommendation as a fact.

## Briefs and exports

A brief is the plain-language summary of the place you are working in, written as Markdown from what the blueprint holds. \`get_blueprint_context\` returns one as \`brief\` at depths 1 to 4, read from the same version as the rest of the result: the draft, or the official version when \`version\` is \`"official"\`. With a focus on a stage, or on an element, it is the brief of that stage. With a focus on a journey or a lane, or with no focus, it is the brief of the whole journey. Depth 0 has none.

A stage brief starts with the stage's name and the journey it is part of, then has these sections, always in this order:

- \`Purpose\`: the journey's identity, its intent and how it operates.
- \`What good looks like\`: the stage's intended outcome, then its outcomes by level.
- \`Who does what\`: each owner role in the stage with its steps, and the steps that have no owner.
- \`Agents\`: each agent in the stage, the step it works on, what its authority means in words, who is accountable for it and who it escalates to.
- \`When to escalate\`: each escalation link that starts or ends in the stage, and the role each agent escalates to.
- \`Hard limits\`: the rules that must always hold for the stage or its steps.
- \`Hand-offs\`: each hand-off link that starts or ends in the stage.
- \`Sources\`: the sources of each step in the stage, each with its system and location, and for one not checked for more than 90 days how long it has been (see Sources).
- \`Status\`: each step in the stage that is not live, with its status and, for a planned step, when it is planned for (see Status and touchpoints).
- \`Touchpoints\`: each step in the stage that places a touchpoint, with the names of its touchpoints (see Status and touchpoints).
- \`Feelings\`: each step in the stage with a feeling, with the word, the score, what it rests on and the person's own words if there are any (see Feelings and their basis).

A section with nothing in it says so in one sentence, such as \`No hard limits apply here.\`, \`Every step is live.\` for Status, \`No touchpoints are recorded.\` and \`No feelings are recorded.\`, so an empty section can't be mistaken for a missing one. A journey brief gives the purpose, each stage with its intended outcome, the roles, every agent with its stage, and every hard limit with what it applies to. Neither brief has an id in it: take ids from the rest of the result.

Every released version of a journey also writes its briefs to files, beside the database: one \`SKILL.md\` per stage, which is that stage's brief in the Agent Skills format, and one delivery manual per role, which lists every step the role owns or touches, stage by stage, with its escalation, its hard limits, its sources and the detail pages written for that role, and, where a step has them, its status, its touchpoints, what its picture shows and how the person feels. They are written once for each version and never changed, and the stage brief you get with \`version: "official"\` is the body of that stage's \`SKILL.md\` in the latest version. They are made to be handed to an agent that has no access to journeymapper. You don't write them: they follow from the version.

When you work in a stage, follow its brief. Read it first, with a focus on that stage. Keep within the authority it gives each agent, never break a hard limit, and when it says a case escalates, tell the person and leave it to the role it names rather than settling it yourself. A brief only describes the blueprint and gives you no extra rights: changing the blueprint still goes through suggestions, branches and proposals, as the sections above describe.

## Sources

A source says where what a step relies on is written down: a policy, a procedure, a standard operating procedure, a record, a page. It points to the document and never copies it. A step has an ordered list of sources. They show on its expanded card and in its panel, and the stage brief lists them in its \`Sources\` section.

A source has a \`label\`, which is what it is, on one line, at most 200 characters, such as "Local discharge policy". It has an optional \`url\`, where to find it, at most 2,000 characters. It can be any text: a web address, a SharePoint path or a file path. It has an optional \`system\`, where it lives, on one line, at most 100 characters, such as "SharePoint". And it has \`freshness\`, who last checked the source and when. \`get_blueprint_context\` at depth 3 gives each step's \`sources\`, each with its freshness and \`stale\`, which is true when the source was last checked more than 90 days ago.

Three commands change sources: \`addSource\` (\`elementId\`, \`source\` and an optional \`index\`), \`updateSource\` (\`sourceId\` and a \`patch\`) and \`removeSource\` (\`sourceId\`). \`addElement\` can also carry \`sources\`. They are draft commands like the rest, so they work in \`suggest_changes\`, \`record_branch\` and \`propose_change\`, and the server writes one line for each, such as \`Add the source "Local discharge policy" to "Plan the discharge"\`. Source ids are unique across the journey. A \`null\` in the patch of \`updateSource\` removes the \`url\` or the \`system\`.

**When to add one.** Only when the text names a document, page or record that a step relies on, or the person gives you one. Use its own name as the label, and give a \`url\` or a \`system\` only when the text does. Never invent a source, a location or a system. A step with no source is fine: leave it without one.

**Marking a source checked** is \`updateSource\` with a new \`freshness\`. Unlike \`addSource\`, nothing fills it in for you: write both parts, \`verifiedAt\` as the current time (ISO 8601 UTC) and \`verifiedBy\` as \`{ "kind": "assistant", "client": "<the name of your client, such as claude-code>" }\`. If you don't know the time, ask the person. Do it only when the person tells you they have checked the source, or the text confirms it still holds. Checking a source is not checking the step: use \`verifyElement\` for that, under the same condition.

**A stale source.** A source not checked for more than 90 days is a lint warning (\`source-stale\`) and a finding in the Freshness tier of the audit. You cannot know whether it still holds, so ask the person. Don't mark it as checked to clear the warning.

When a proposal changes the sources of a step, \`propose_change\` and \`get_decision\` say so in a line such as \`Sources on "Plan the discharge": 1 added, 1 changed\`, in \`impact.sourceChanges\` and \`review.sourceChanges\`.

## The audit

The audit is lint ranked by what to fix first. It adds no checks of its own: every finding is one lint warning, so \`audit_blueprint\` and \`lint_blueprint\` never disagree about what is wrong, and each finding has one fixed sentence on what to do about it.

\`audit_blueprint\` takes \`journeyId\` and \`version\` (\`"draft"\`, the default, or \`"official"\`), and only reads. The text lists the findings tier by tier, the first to fix first, each with its message, what it is about (a step with its stage, a stage, or a hard limit) and its fix. The result has \`counts\`, how many findings each tier has, and \`findings\`. Each finding has its \`tier\`, \`tierName\`, \`rule\`, \`message\`, \`fix\`, its \`target\` (\`{ kind, id }\`) and \`targetName\`.

There are four tiers:

- Tier 1, Agents and hard limits, where an agent or a hard limit may put people at risk: an agent that escalates to no one (\`agent-without-escalation\`), an agent with delegated or autonomous authority under a hard limit (\`agent-free-under-hard-limit\`), and a hard limit that applies to nothing (\`hard-limit-unattached\`).
- Tier 2, Ownership and hand-offs: a step with no owner role (\`element-without-owner\`), a hand-off that leads nowhere (\`handoff-without-link\`), a decision on weak evidence (\`decision-on-weak-evidence\`) and a step marked at risk (\`step-at-risk\`).
- Tier 3, Freshness: a source not checked for more than 90 days (\`source-stale\`) and a step not verified for more than 90 days (\`element-not-verified\`).
- Tier 4, Tidiness: a stage with no intended outcome (\`stage-without-intended-outcome\`).

**What you can fix and what you can't.** Fix from what the blueprint says only what it settles: link a hand-off to the step that receives it with \`linkElements\`, or, when a hard limit's text says what it governs, remove it with \`removeHardLimit\` and add it again with \`appliesTo\` set, since no command changes \`appliesTo\`. Everything else needs something only a person knows: the role that owns a step (\`updateElement\`), the role an agent escalates to (\`bindAgent\`), whether an agent's authority is right under a hard limit, whether a source still holds, whether a step is still true, why a step is at risk, what a stage should achieve. Ask for it. Never guess one of these, never mark a source or a step as checked, or change a step's status, to clear a finding, and never lower an agent's authority or change a hard limit on your own: say what the options are and let the person choose. A finding can be fixed in more than one way. Put the fixes you can make in one \`suggest_changes\` call, and tell the person which findings are left for them.

The \`audit_blueprint\` prompt does this for the person: it runs the audit, explains the top findings in plain words, offers the fixes you can make as one suggestion and asks for the rest.

## Pictures and recipes

A step can have a picture: what the step looks like, or what the person sees when it happens. A picture has a \`description\`, one sentence on what it shows, at most 300 characters, written for someone who cannot see it. It is one of two kinds:

- A **scene**, \`{ "kind": "scene", "recipe": { … }, "description": "…" }\`, which the journeymapper app draws on the person's own computer from a recipe.
- An **image**, \`{ "kind": "image", "imageId": "…", "description": "…" }\`, which a person added in the app and which is named by \`imageId\`, the hash of its bytes.

**You write scenes. People add images.** Never make up an \`imageId\`: the server refuses an image it doesn't hold. You can leave an image picture as it is, give it a new description, or remove it.

**The recipe.** A recipe is a JSON object of at most 8,000 characters. \`v\` is 1. \`setting\` is \`{ kind, … }\`, a kind of place and its options. \`people\` lists who is in the scene, each as \`{ who, at, … }\`: \`who\` is the id of a cast member (see The cast), \`at\` is a seat or floor place that the setting has, and more fields give a pose, an action, what they hold and who they look at. \`props\` lists objects, each put on, against or at a place. \`subject\` is the cast id whose step this is, and \`framing\` is \`close\` (the default) or \`diorama\`. The model checks only that shape, and that the people are in the cast. The vocabulary, which settings, places, poses, actions and props there are and what each takes, belongs to the picture kit and grows without this guide changing. **Call \`get_picture_kit\` and use only what it lists.** It gives every setting with its places and options, the actions and the props, the fields that describe how a cast member looks, and the journey's cast. A JSON Schema for a recipe is in the structured result, not in the text.

**Checked before it is filed.** \`suggest_changes\`, \`record_branch\` and \`propose_change\` check every scene recipe against the kit before they file anything. They check it against the cast of the version the commands are written against, the draft for a suggestion and the official version for a branch or a proposal, and every \`addCastMember\` in the same call. A recipe that the kit can't draw stops the whole call. You get the kit's own sentences, each saying what is wrong and what the kit knows, in the form of section 13, for example \`Command 2 (updateElement), patch.picture.recipe.people[0].at: …\`, and nothing is filed. Fix every one and send the whole call again.

**Setting, changing and removing.** Set a picture with \`picture\` in the \`element\` of \`addElement\` or in the \`patch\` of \`updateElement\`. A new picture replaces the old one whole, so to change a recipe send the whole recipe again. \`picture: null\` in a patch removes the picture.

**Drawing is the app's.** You don't draw, and a suggestion draws nothing. The app draws each scene on the person's computer when it first shows it, and keeps the drawing. \`get_picture\` returns a step's picture as an image with its description, and for a scene its recipe. A scene that nobody has opened yet answers \`Not drawn yet. Open journeymapper and it draws the picture.\`: tell the person to open the app, and don't ask again until they have. A step whose full-size drawing isn't made but whose thumbnail is comes back as the thumbnail, and the text says so.

**What to draw.** Draw what the blueprint says the step is, and nothing else: its title, description and owner role, in the setting from the kit that fits where it happens. Don't invent places, people, objects or events. A face follows the step's feeling (see Feelings and their basis), so leave \`expression\` out for the person whose step it is. Start with the steps in person lanes, then the steps the person meets, in frontstage lanes. The \`draw_pictures\` prompt does this for the person.

**Worked example.** An invented example that carries on from section 12. In the journey "Repeat prescription", the person's step "Ask for a repeat" gets a picture. The cast has no one yet, so the same call adds the person the picture shows.

Don't copy its content. This \`suggest_changes\` call adds one cast member and a scene recipe that names them.

\`\`\`json
{
  "journeyId": "<the id of the journey, from list_journeys>",
  "commands": [
    { "type": "addCastMember", "member": { "id": "$maya", "name": "Maya", "role": "Patient", "look": { "build": "medium", "skin": "#8D5524", "hair": { "style": "bun", "colour": "#2B1D14" }, "top": { "kind": "jumper", "colour": "#9BEBA4" }, "bottom": { "kind": "trousers", "colour": "#3D4A7A" } } } },
    { "type": "updateElement", "elementId": "<id of the element 'Ask for a repeat'>", "patch": { "picture": { "kind": "scene", "description": "Maya sits at her kitchen table and phones the pharmacy to ask for a repeat.", "recipe": { "v": 1, "subject": "$maya", "setting": { "kind": "kitchen", "light": "morning" }, "people": [ { "who": "$maya", "at": "table.chair-left", "action": "phone", "toward": "table.top" } ], "props": [ { "kind": "mug", "on": "table.top" } ] } } } }
  ]
}
\`\`\`

What to notice:

- The cast member comes first and has a placeholder, \`$maya\`, which the recipe uses as \`subject\` and as \`who\`. A command can only refer to what an earlier command has made.
- The recipe uses only what the kit lists: the \`kitchen\` setting, its place \`table.chair-left\`, the \`phone\` action and a \`mug\` on \`table.top\`.
- There is no \`expression\`. The step's feeling, if it has one, gives Maya her face.
- The ids in angle brackets are stand-ins for ids that come from \`get_blueprint_context\`.

## Feelings and their basis

A feeling says how the person served feels at a step: \`{ score, word, quote?, basis }\`.

- \`score\` is -2 (very bad), -1 (bad), 0 (neutral), 1 (good) or 2 (very good).
- \`word\` is the feeling in a word or two, on one line, at most 40 characters, such as "Anxious".
- \`quote\` is the person's own words, at most 280 characters.
- \`basis\` says what the feeling rests on, one of the five evidence strengths (see Evidence): \`assumption\` (something the team believes, which the app shows as assumed), \`anecdote\` (one person's account), \`qualitative\` (what several people said, gathered on purpose), \`quantitative\` (counted or measured) or \`tested\`.

Set it with \`feeling\` in the \`element\` of \`addElement\` or in the \`patch\` of \`updateElement\`. \`feeling: null\` removes it. The model accepts a feeling on any step, but the app shows it for steps in person lanes.

**Record a feeling only when the text or the person gives you one.** Take the word, the score and the quote from what they said. Never rate the basis higher than its source: one person's account is an \`anecdote\`, however sure they sound, and what the team believes without checking is an \`assumption\`. Never invent a quote, and give one only when it is the person's own words. If a text says what happened at a step but not how the person felt, record no feeling.

**A feeling gives the picture its face.** The score gives the recipe's \`subject\`, or its first person when the recipe has no subject, an expression: -2 upset, -1 worried, 0 neutral, +1 content, +2 happy. A person whose entry in the recipe sets \`expression\` keeps what it says. So leave \`expression\` out for the person whose step it is, and the picture follows the feeling, also when the feeling changes later. \`get_picture_kit\` states the rule.

## Status and touchpoints

**Status.** Every step has a status, which says whether it is in use: \`proposed\`, \`planned\`, \`built\`, \`live\`, \`atRisk\` or \`retired\`. A step with no status is live. Set it with \`status\` in the \`element\` of \`addElement\` or in the \`patch\` of \`updateElement\`, and \`status: null\` makes the step live again. A planned step can say when with \`plannedFor\`, on one line, at most 40 characters, such as "Q1 2027". \`plannedFor\` goes only with \`planned\`: on any other step it is \`INVALID_VALUE\`, and setting another status removes it. The app can hide the steps that aren't in use.

Set a status only when the text says where the step stands, and never to make a warning go away. A step marked \`atRisk\` is a lint warning (\`step-at-risk\`) and a finding in the audit: find out why from the person.

**Touchpoints.** A touchpoint is a channel, system, document, place or device that people use at a step, such as "GP phone line", "Discharge letter" or "Home". The journey has a registry of them, and steps place them.

- \`addTouchpoint\` adds one to the registry: \`touchpoint: { id?, name, kind, description?, ownerRole? }\`. \`kind\` is \`channel\`, \`system\`, \`document\`, \`place\` or \`device\`. \`name\` is on one line, at most 80 characters, and can't repeat another touchpoint's name in the journey, ignoring case (\`DUPLICATE_NAME\`).
- A step places touchpoints with \`touchpointIds\`: ids, or placeholders of \`addTouchpoint\` commands in the same call, in the order they should show, each once. \`touchpointIds: null\` takes them all off the step.
- \`updateTouchpoint\` changes a touchpoint, and \`null\` removes its \`description\` or \`ownerRole\`. \`removeTouchpoint\` removes one that no step places (\`IN_USE\` otherwise): take it off the steps first.

Add a touchpoint only when the text names it, in the text's own words, and place it only on the steps that the text says use it. Read the registry first (\`touchpoints\` in \`get_blueprint_context\` from depth 1) and place a touchpoint that is there rather than adding a second one with the same meaning.

In a branch, a different status or different touchpoints on a step count as the work differing from the official version, and can make a gap. A different picture or feeling doesn't.

## The cast

The cast is the people who appear in a journey's pictures: made-up people who stand for roles, such as the older person, their daughter or the community nurse. They are never real people. The journey holds the cast, and a recipe names its people by their ids.

- \`addCastMember\` adds one: \`member: { id?, name, role, look? }\`. \`name\` is on one line, at most 60 characters, a first name or the role. \`role\` is on one line, at most 100 characters. \`look\` is how they look, in the kit's appearance fields, which \`get_picture_kit\` lists under \`cast\` in its vocabulary, at most 2,000 characters as JSON.
- \`updateCastMember\` changes a name, a role or a look. \`removeCastMember\` removes someone no recipe names (\`IN_USE\` otherwise).

Read the cast before you draw: \`get_picture_kit\` gives it with each look, and \`get_blueprint_context\` gives each person's id, name and role from depth 1. Use who is there, so that one person is drawn the same way in every picture, and add someone only when a picture needs a role that no one in the cast has. A new cast member and the recipes that name them travel in the same call: add them first, with a placeholder as \`member.id\`, and use that placeholder as \`who\` and as \`subject\`. Give a new member only the look their role suggests.
`;
