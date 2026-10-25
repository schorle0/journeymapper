# journeymapper: a guide for AI agents

This guide is served by journeymapper on the person's own computer at http://127.0.0.1:4280/journeymapper.md. It is also in the repo, at `apps/web/public/journeymapper.md`. Read it once, then use the tools.

## What journeymapper is

journeymapper is a decision-making tool for people and AI agents, built on a living service blueprint. A person maps a service, frontline staff say how the work really goes, and you read the blueprint, draft changes and propose them. A person decides: nothing you write changes the official blueprint until they accept, save, share or merge it in the app.

## How a blueprint is laid out

- A **service** holds **journeys**. A journey is a grid: **stages** run across in order, and **lanes** run down (the person served, front stage, back stage, support, data, agents).
- A **step** sits where a stage meets a lane. The tools call it an element. It can have an owner role, an agent (a name, an authority from `assistive` to `autonomous`, the role it escalates to and the role accountable for it), a last-checked date, **detail pages** and a **child journey** that it opens.
- A step can also have a **picture** (a scene the app draws from a recipe, or an image someone added), a **feeling** (how the person feels: a score from -2 to +2, a word and what it rests on), a **status** (proposed, planned, built, live, at risk or retired) and **touchpoints** (channels, systems, documents and places). The people in the pictures are the journey's **cast**.
- A journey's purpose can hold **hard limits**: rules that must always hold.
- **Sources** say where a step is written down: a label, a location, the system it lives in and when someone last checked it. Unchecked for 90 days, a source is stale.
- A journey has one working **draft**. Released **versions** are official and never change. A merged proposal releases the next one.
- A **branch** is one person's account of how the work really goes, written against the official version. Where shared branches agree, they show as **gaps**.
- A **proposal** asks to change the official version. A person merges it, declines it or opens an investigation. Each decision is logged with its reason.
- Each stage has a **brief**: its purpose, who does what, agents, when to escalate, hard limits, hand-offs, sources, status, touchpoints and feelings.

## Set up

The app must be running, or every tool says it can't reach journeymapper. Ask the person to run `pnpm start` in the repo folder. It serves http://127.0.0.1:4280.

- **Claude Code.** Install the plugin from the local clone, after `pnpm start` has built it:

  ```
  claude plugin marketplace add C:\path\to\journeymapper
  claude plugin install journeymapper@journeymapper
  ```

- **Claude Desktop.** Open `apps\mcp\dist\journeymapper.mcpb` in the repo folder (double-click it, or Settings, Extensions, Advanced settings, Install Extension). It asks for the address and starts with http://127.0.0.1:4280.
- **Any other MCP client.** Start `node apps/mcp/dist/index.js` over stdio. `--server <address>` changes the address. Only an address on this computer is accepted.

## Tools

- `list_journeys`: the services and journeys with their ids, and how much waits for a person. Call it first.
- `get_blueprint_context`: reads a journey as JSON at depth 0 to 4, with the brief of the stage or journey you focus on.
- `get_element_detail`: one step's detail pages and child journey.
- `list_suggestions`: the suggestions already filed and what became of each.
- `suggest_changes`: files changes to the draft, or a new journey, as one suggestion for a person to review.
- `lint_blueprint`: the lint warnings for a journey.
- `list_pending_accounts`: accounts that frontline staff saved on the app's My step page, waiting to become branches.
- `record_branch`: records how a person says the work really goes as a draft branch.
- `list_gaps`: where shared branches say the work differs from the official version.
- `list_branches`: the shared branches of a journey, with their authors' roles and accounts.
- `propose_change`: files a change to the official version as an open proposal.
- `list_open_decisions`: the proposals and investigations waiting for a person.
- `get_decision`: one proposal or decision in full, with its conflicts and what was decided.
- `label_gaps`: gives gaps short labels, so related ones show as a group.
- `add_evidence`: adds evidence to a step, stage, gap, proposal, decision or investigation, shown as yours.
- `get_board_data`: what a journey's board page shows.
- `set_board_narrative`: writes the summary at the top of the board page.
- `audit_blueprint`: the lint warnings ranked by what to fix first, in four tiers.
- `get_picture_kit`: the picture kit's vocabulary and recipe schema, and the journey's cast.
- `get_picture`: a step's picture as an image, with its description.

## Prompts

In Claude Code they appear as slash commands.

- `map_document`: turns a document into a suggestion: a new journey, or changes to one.
- `structure_account`: turns accounts of how the work really goes into branches.
- `draft_proposal`: turns a gap into a proposal.
- `group_gaps`: labels the gaps so related ones group.
- `write_board_summary`: writes the board summary for leaders.
- `audit_blueprint`: runs the audit and explains the top findings.
- `draw_pictures`: suggests a scene and cast for the steps that have no picture.

## How to work

1. **Read the brief first.** Call `list_journeys`, then `get_blueprint_context` with a focus on the stage you work in (depth 2, or 3 for sources and evidence). Read the resource `journeymapper://guide/modelling` before you write anything. Take every id from the tools and never guess one.
2. **Answer from the blueprint.** Name the step, and the source behind it, for each claim. Say when a source is stale.
3. **Say what is missing.** When the blueprint doesn't hold the answer, say so plainly. Don't fill the gap with a guess.
4. **Propose, never decide.** Use `suggest_changes` for the draft, `record_branch` for an account of how the work really goes and `propose_change` for the official version. Only a person accepts, saves, shares, merges or declines.
5. **Keep to the brief.** Stay within each agent's authority and every hard limit it gives. When it says a case escalates, tell the person and leave it to the role it names.
6. **Audit before you tidy.** Run `audit_blueprint` before you propose tidying changes. Fix only what the blueprint settles, such as linking a hand-off. Ask the person for what only they know: an owner, who an agent escalates to, whether a source still holds. Never mark a source or a step as checked to clear a finding.
7. **Never invent.** Not evidence, not a source, not a number. Evidence, labels and the board summary are written directly and show as yours.
8. **Pictures and feelings.** Read `get_picture_kit` before you write a recipe, and use only what it lists. A step's feeling gives its person their face. Record a feeling only when a person or a text gives one, and never rate its basis higher than its source. Set a status only when the text says so.

## Example requests

- "Read the brief for the discharge stage. Which steps may an agent do alone?"
- "Which sources behind this journey haven't been checked for 90 days?"
- "Audit this journey and explain the top three findings."
- "Map this document into a journey." (`map_document`)
- "Structure my pending accounts." (`structure_account`)
- "Turn the biggest gap into a proposal." (`draft_proposal`)
- "Draw pictures for this stage." (`draw_pictures`)

## Limits

- journeymapper is for one person on one computer. It has no accounts, no sign-in and no sharing between computers.
- It listens on 127.0.0.1 only, and the MCP server refuses any other address. Nothing leaves the computer except the conversation with Claude.
- You have no reliable clock. To mark a source as checked, ask the person, or have them do it in the app.
- The repository is private. Nothing is published.
