# Context contract (M7)

The exact contract for M7, the four ideas borrowed from Uno Blueprint (D38): sources on steps, a ranked audit, a one-step install for Claude, and a local agent guide. Sebastian's choices are D38 in [PLANNING.md](PLANNING.md); build choices are B84 onwards in [DECISIONS.md](../DECISIONS.md). Earlier contracts still hold, especially [MODEL-CONTRACT.md](MODEL-CONTRACT.md) for commands, [MCP-CONTRACT.md](MCP-CONTRACT.md) for tools and the guide, and [DEPTH-CONTRACT.md](DEPTH-CONTRACT.md) for briefs and exports.

M7 comes after the MVP's seven milestones. Its gate:

1. A step's sources can be added, edited, marked as checked and removed, by a person in the app and by Claude through a suggestion, and a source unchecked for 90 days is flagged.
2. The audit ranks every finding by what to fix first, in the app and through MCP, and each finding leads to its step.
3. Claude Code installs journeymapper with two commands and Claude Desktop with one file, with no JSON to edit.
4. A coding agent finds how to use journeymapper: the guide is served at http://127.0.0.1:4280/journeymapper.md, `AGENTS.md` points to it, and its list of tools matches the MCP server's.

## 1. Code map

```
packages/model/src/
  types.ts, schemas/       Source; Element.sources                                    (2.1)
  apply/, invariants.ts    addSource, updateSource, removeSource; addElement and removeElement with sources (2.2)
  suggestions/describe.ts  one line per source command                                (2.2)
  diff.ts, impact.ts       sources compared and described                             (2.3)
  lint.ts                  two new rules                                              (3.1)
  audit.ts                 audit(): the ranked findings                               (3.2)
  context/                 sources at depth 3                                         (2.4)
  brief/                   a Sources section in the stage brief                       (2.5)
packages/exports/src/      sources in the delivery manual                             (2.5)
seed/                      sources on the demo's steps, one stale                     (2.6)
apps/mcp/src/              audit_blueprint tool and prompt, the guide v5, 0.6.0       (3.3)
apps/web/src/
  panel/                   Sources in the element panel                               (2.7)
  details/                 Sources on the expanded card                               (2.7)
  audit/, shell/           the Audit panel and its top-bar button                     (3.4)
  public/journeymapper.md  the agent guide                                            (5)
plugins/journeymapper/, .claude-plugin/marketplace.json, scripts/package-claude.mjs   (4)
AGENTS.md                                                                              (5)
```

## 2. Sources on steps (D38, a data model change)

### 2.1 The type

```ts
interface Source {
  id: Id;                 // ULID
  label: string;          // non-blank, at most 200 characters, one line
  url?: string;           // non-blank, at most 2,000 characters; any text (a web address, a SharePoint path, a file path)
  system?: string;        // non-blank, at most 100 characters, one line: where it lives, e.g. "Notion", "SharePoint"
  freshness: Freshness;   // when someone last checked it, and who
}
interface Element { …; sources?: Source[] }   // present only when the element has sources, in the order shown
```

The build spec's data model gains these lines. Older snapshots have no `sources` and stay valid. Source ids are unique across the journey snapshot.

### 2.2 Commands

| Command | Payload | Errors | Effect | Inverse |
| --- | --- | --- | --- | --- |
| `addSource` | `elementId, source: Source, index?` | `NOT_FOUND` for the element; `DUPLICATE_ID` if any element of the snapshot has a source with that id; `INVALID_POSITION` if `index` > the element's source count | Insert at `index` (default: the end) | `removeSource` |
| `updateSource` | `sourceId, patch: { label?, url?: string \| null, system?: string \| null, freshness? }`, at least one key; `null` removes | `NOT_FOUND` | Set fields | `updateSource` with the old values |
| `removeSource` | `sourceId` | `NOT_FOUND` | Remove it (remove `sources` when it empties) | `addSource` at the old index |

- `addElement` may carry `sources` (ids checked as `addSource` checks them); `removeElement`'s inverse `addElement` carries the element's sources as they were. Marking a source checked is `updateSource` with a new `freshness`.
- All three are blueprint commands: Claude may use them in `suggest_changes`, `record_branch` and `propose_change` (the draft-command rules), and they diff, branch and merge like any other.
- Each emits a `changed` event for its element.
- **Describe** (one line in a suggestion or a proposal, quoting with single quotes and cutting long text as every other line does, MCP-CONTRACT 3.4): `Add the source '<label>' to '<step>'`, `Change the source '<label>' on '<step>'` (`Mark the source '<label>' on '<step>' as checked` when only `freshness` changes), `Remove the source '<label>' from '<step>'`.

### 2.3 Diff and impact

Sources compare deeply inside their element: an element whose sources differ is `changed`. The impact summary names them: `Sources on "<step>": 1 added, 1 removed, 2 changed`.

### 2.4 In the context

`get_blueprint_context` at depth 3 gives each element `sources: { id, label, url?, system?, freshness: ContextFreshness, stale: boolean }[]` (`[]` when none), `stale` as `isStale` decides (more than 90 × 24 hours), so the context, lint and the app agree.

### 2.5 In the brief and the manual

- **Stage brief:** an eighth section, `## Sources`, after `## Hand-offs`: one line per step that has sources, in the brief's step order: `- "<step>": <label> (<system>, <url>)`, sources joined with `; `, `(<system>)` or `(<url>)` alone when one is missing, nothing in brackets when both are; a stale source ends `, not checked for <n> days` when the brief has a clock: `stageBrief(snapshot, stageId, now?)` takes an optional `now`; `get_blueprint_context` passes its own, and `stageSkill` passes the version's `releasedAt`, so a SKILL.md says what was stale when it was released. Without `now`, no suffix. Empty: `No sources are recorded.` The journey brief doesn't change. `SKILL.md` follows the brief, so it gains the section too; the MCP guide's section list and its drift test follow.
- **Delivery manual:** each step block gains `- Sources: <label> (<system>, <url>); …` after `- Hard limits:`, or `- Sources: none recorded`.

### 2.6 The seed

The frailty journey's version 1 gives sources to four or more steps across at least three stages, with realistic labels and systems (a local discharge policy on SharePoint, the frailty register guidance, the shared care record's information-sharing agreement, a medicines reconciliation standard operating procedure), all with `example.org` or plain-text locations, never a real address. One source is stale (checked more than 90 days before the seed's clock). The seed's deterministic ids follow its existing scheme.

### 2.7 In the app

- **Element panel:** a `Sources` section under the existing fields: each source as its label (a link, opening in a new tab with `rel="noopener noreferrer"`, only when `url` starts with `http://` or `https://`; otherwise the text with the location after it), its system, and `Checked <date>` with the same stale treatment as an element's freshness. Buttons per source: `Mark as checked` (now, by the local user), `Edit`, `Remove` (asks first). Then `Add source`, a small form: label (required), link or location, system. Each action is one command through the store, so undo works. Read-only where the panel is read-only.
- **Expanded card (level 3):** a `Sources` list with the same lines, read-only.

## 3. The ranked audit (D38)

### 3.1 Two new lint rules

| Rule | Warns when | Target |
| --- | --- | --- |
| `source-stale` | A source's `freshness.verifiedAt` is more than `notVerifiedDays` × 24 hours before `now` | the element (the message names the source) |
| `agent-free-under-hard-limit` | An element whose agent's authority is `delegated` or `autonomous` has a hard limit applying to it or to its stage | the element |

They join `LINT_RULES` after the existing rules, and the MCP `lint_blueprint` tool returns them too.

### 3.2 `audit(snapshot, records, now): AuditFinding[]`

```ts
interface AuditFinding {
  tier: 1 | 2 | 3 | 4;
  tierName: 'Agents and hard limits' | 'Ownership and hand-offs' | 'Freshness' | 'Tidiness';
  rule: LintRule;
  message: string;            // lint's message
  fix: string;                // one plain sentence on what to do about it
  target: { kind: LintIssue['targetKind']; id: Id };
}
```

- Tier 1: `agent-without-escalation`, `agent-free-under-hard-limit`, `hard-limit-unattached`. Tier 2: `element-without-owner`, `handoff-without-link`, `decision-on-weak-evidence`. Tier 3: `source-stale`, `element-not-verified`. Tier 4: `stage-without-intended-outcome`.
- Findings by tier, then by the rule's order in that list, then in lint's own order. Pure and deterministic. The `fix` sentence is fixed per rule (written in the model, tested).

### 3.3 Through MCP

- **Tool `audit_blueprint`:** `{ journeyId?, version?: 'draft' | 'official' }`, read-only. Returns the findings with each target's name (the step's title and stage, or the stage's name), grouped by tier in the text block, and `{ journeyId, version, counts: { 1, 2, 3, 4 }, findings }` as structured content.
- **Prompt `audit_blueprint`** (v1): run the tool, explain the top findings in plain words, and offer to file the fixes Claude can make from what it knows as one suggestion (`suggest_changes`), asking the person for what only they know (an owner, an escalation role). Never decides.
- The modelling guide becomes v5: sources (what they are, the three commands, when to add one), the audit and its tiers. The server's version becomes `0.6.0`. Content hashes re-recorded.

### 3.4 In the app

- A top-bar button `Audit` after `Decisions`, with a badge counting tier 1 and 2 findings for the focus journey's draft (no badge at zero), opening an `Audit` panel in the side panel's place, like Decisions.
- The panel: the journey's name, then one section per tier that has findings (`Agents and hard limits`, …), each finding as a button showing the message and the fix sentence; choosing it goes to the step (level 3, selected) or the stage (level 2). `Nothing to fix.` when there are no findings. It updates live with the draft.
- The journey panel's lint list is replaced by one line, `Audit: <n> findings`, as a button that opens the panel.
- The top bar must still fit at 1280 px and cut nothing off down to 1024 px (B82).

## 4. One-step install for Claude (D38)

Formats as documented on 23 Oct 2026: Claude Code plugins and marketplaces (code.claude.com/docs/en/plugins), Claude Desktop extensions (MCPB, github.com/modelcontextprotocol/mcpb, `manifest_version` 0.3). B85 records the design.

### 4.1 The bundled server

- `pnpm build` also writes **`plugins/journeymapper/server/journeymapper-mcp.mjs`**: the MCP server as one ESM file with every dependency inlined (the MCP SDK, zod, the model package), Node's built-ins left external, for Node 22. Built with `rolldown` (already in the workspace through Vite; added to `apps/mcp`'s devDependencies at the same version). It takes the same arguments as `apps/mcp/dist/index.js` and behaves the same. Git ignores it.
- It needs no `package.json` beside it (the `.mjs` extension makes it ESM), so Claude Code never tries to install anything for the plugin.

### 4.2 The Claude Code plugin

- **`.claude-plugin/marketplace.json`** at the repo root: `{ "name": "journeymapper", "owner": { "name": "Sebastian Nause-Blüml" }, "plugins": [{ "name": "journeymapper", "source": "./plugins/journeymapper", "description": "…" }] }`.
- **`plugins/journeymapper/.claude-plugin/plugin.json`**: `name` `journeymapper`, `description`, `author`, `version` equal to the MCP server's version (a test keeps them equal).
- **`plugins/journeymapper/.mcp.json`**: `{ "mcpServers": { "journeymapper": { "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/server/journeymapper-mcp.mjs"] } } }`. The server's own default address, http://127.0.0.1:4280, applies.
- No commands or skills: Claude Code already offers the server's prompts as slash commands.
- **Install**, from the local clone, which Claude Code loads in place, so the bundle `pnpm build` wrote is the one it runs:
  ```
  claude plugin marketplace add C:\path\to\journeymapper
  claude plugin install journeymapper@journeymapper
  ```
  A GitHub install would copy only committed files, which the bundle isn't, so the README gives the local one only.

### 4.3 The Claude Desktop extension

- `pnpm build` also writes **`apps/mcp/dist/journeymapper.mcpb`**: a zip (deflate, forward-slash entry names) holding `manifest.json` and `server/journeymapper-mcp.mjs`, written by `scripts/package-claude.mjs` with Node's own `zlib` (no new dependency).
- **`manifest.json`**: `manifest_version` `"0.3"`, `name` `journeymapper`, `display_name` `journeymapper`, `version` equal to the MCP server's, `description`, `author: { name: "Sebastian Nause-Blüml" }`, `server: { type: "node", entry_point: "server/journeymapper-mcp.mjs", mcp_config: { command: "node", args: ["${__dirname}/server/journeymapper-mcp.mjs", "--server", "${user_config.server_url}"] } }`, and `user_config: { server_url: { type: "string", title: "journeymapper address", description: "Where journeymapper runs on this computer.", default: "http://127.0.0.1:4280", required: false } }`.
- **Install:** double-click the file, or in Claude Desktop Settings, Extensions, Advanced settings, Install Extension. Claude Desktop brings its own Node.
- The extension must pass the official checker: `npx @anthropic-ai/mcpb@2.1.2 validate` on its `manifest.json` (run at review and at the gate; not a dependency).

### 4.4 What doesn't change

`apps/mcp/dist/index.js` and the manual `claude mcp add` and config-file routes stay, as the fallback the README gives last. The bundle, the plugin and the extension change nothing in the MCP server's behaviour or its tests.

## 5. The agent guide (D38)

- **`apps/web/public/journeymapper.md`**, copied into the built app, so the server serves it at `/journeymapper.md` with `Content-Type: text/markdown; charset=utf-8` (the static handler gains `.md`). At most about 8 KB, plain British English, for an AI agent that has never seen journeymapper:
  1. What journeymapper is, in three sentences.
  2. How a blueprint is laid out: service, journey, stage, lane, step; detail pages and child journeys; versions; branches, proposals and decisions; sources.
  3. How to connect: the plugin, the Desktop extension, or `node apps/mcp/dist/index.js`; the app at http://127.0.0.1:4280.
  4. The tools and prompts, one line each, in the server's order.
  5. How to work: read the stage's brief first; answer from the blueprint and name the step and source behind each claim; when the blueprint has nothing, say what's missing; propose every change as a suggestion, branch or proposal and never decide; keep within the agent authority and hard limits the brief gives.
  6. Example requests.
  7. Limits: local, one person, nothing leaves the machine but the conversation with Claude.
- **`AGENTS.md`** at the repo root: for any coding agent (Codex, Cursor, Claude Code). Two parts: "Using journeymapper", which points to the guide (the file and the served address) and says how to start the app and connect; and "Working on this repo", which points to `CLAUDE.md`, `docs/PLANNING.md`, `docs/MVP-BUILD-SPEC.md` and `tasks.md`.
- **A drift test** in `apps/mcp`: the tool and prompt names the guide lists, in order, equal the server's `tools/list` and `prompts/list`.

## 6. Testing and the gate

- **Model:** every command's payload checks, errors, effects and inverses (including `removeElement` with sources and undo); describe lines; diff and impact; the two lint rules; `audit` tiers and order; context depth 3; the brief's Sources section; properties: random source commands then their inverses give the snapshot back.
- **Exports and seed:** the manual's Sources lines; the hand-written oracles updated by hand; the seed's sources and the stale one.
- **MCP:** the tool and prompt, the guide's hash and section list, the drift test.
- **Web:** the Sources section (every action, undo, read-only, links only for web addresses), the expanded card, the Audit button, badge and panel, going to a step, the top bar's fit.
- **Install:** the artefacts' structure and contents, and the bundled server answering over stdio.
- **End to end:** add, check, edit and remove a source in the app; Claude's suggestion adding one through the real MCP server; the audit in the app and through MCP; `/journeymapper.md` served; axe on the new views.

| Criterion | Proven by |
| --- | --- |
| Sources: added, edited, checked and removed by a person and by Claude; stale ones flagged | The end-to-end sources test and the MCP suggestion test; the lint rule's tests |
| The audit ranks findings in the app and through MCP, each leading to its step | The audit's tests and the end-to-end audit test |
| Two commands for Claude Code, one file for Claude Desktop, no JSON | The install artefacts' tests and the bundled server's stdio test; Sebastian's own install at the end-of-MVP sitting (D35) |
| A coding agent finds the guide, which matches the tools | The served file's test, `AGENTS.md`, and the drift test |
