# Live check: Claude Code and Claude Desktop

Sebastian runs this once the MVP is done (D35), with an end-to-end run in Edge. Two milestone gates need a real conversation with Claude, which no automated test can stand in for:

- **M2:** from both Claude Code and Claude Desktop, "map this document into a journey" produces a valid suggestion. Deferred by D26.
- **M3:** an account typed in My step becomes a draft branch through Claude.

Everything else in both gates is proven by the end-to-end tests, which drive the real MCP server without a model. This page runs both checks in one sitting, with M4's steps after them. It takes about 30 minutes.

- **M4** (optional for its gate, which the end-to-end tests prove through the real MCP server): Claude turns a ready gap into a proposal that you merge, writes the board summary and labels the gaps.

## 1. Start journeymapper

In the main folder (`C:\Users\sebas\Documents\GitHub\journeymapper`), stop `pnpm dev` if it's running (Ctrl+C), then:

```
pnpm install
pnpm seed --reset
pnpm start
```

- `pnpm seed --reset` **deletes** `data/blueprint.sqlite` and the files journeymapper wrote in `data/exports/`, and loads the demo again: version 1 of the frailty journey (and version 2 of the medicines journey, from a past decision), three shared branches, one pending account, Claude's open proposal and an open investigation. If you have data you want to keep, skip it. Version 1 of the frailty journey is already released, so branching works at once.
- `pnpm start` builds everything and serves the app and the API together at http://127.0.0.1:4280. Use it instead of `pnpm dev` for this check, so the links Claude gives you open the right page.

## 2. Connect Claude

`pnpm start` in section 1 has already built what both routes use: the plugin's copy of the MCP server and the Desktop extension, `apps\mcp\dist\journeymapper.mcpb`. Use the paths exactly as written.

- **Claude Code: the plugin.** Two commands, no JSON. Claude Code loads the plugin from the local clone, so it needs the build from section 1.

  ```
  claude plugin marketplace add C:\Users\sebas\Documents\GitHub\journeymapper
  claude plugin install journeymapper@journeymapper
  ```

  If you added journeymapper by hand before (`claude mcp add`), run `claude mcp remove journeymapper` first, so Claude Code doesn't run two servers.

- **Claude Desktop: the extension.** Double-click `C:\Users\sebas\Documents\GitHub\journeymapper\apps\mcp\dist\journeymapper.mcpb`, or open Settings, Extensions, Advanced settings, Install Extension and choose that file. It asks for the address: keep the default, `http://127.0.0.1:4280`. If an older `journeymapper` entry is in `claude_desktop_config.json` (Settings, Developer, Edit Config), for a worktree or port 4290 for example, remove it. Then quit Claude Desktop completely (the tray icon, then Quit) and open it again. This stops any Code sessions that are running, so do it when no build is running.

  Then check that a Code tab lists journeymapper's tools. If it doesn't, install the plugin too, or use the manual config below, which the Code tab reads.

- **Fallback: the manual config.** Use it only if an install above fails. In JSON, every `\` is written `\\`.

  Claude Desktop: Settings, Developer, Edit Config. Under `mcpServers`, set the `journeymapper` entry to:

  ```json
  "journeymapper": {
    "command": "node",
    "args": ["C:\\Users\\sebas\\Documents\\GitHub\\journeymapper\\apps\\mcp\\dist\\index.js"]
  }
  ```

  Then quit Claude Desktop completely and open it again. Remove the extension first, or Claude Desktop runs two servers.

  Claude Code on the command line:

  ```
  claude mcp add --scope user journeymapper -- node "C:\Users\sebas\Documents\GitHub\journeymapper\apps\mcp\dist\index.js"
  ```

## 3. M2: map a document into a journey

Do this twice: once in a Claude Code session (a Code tab), once in a Claude Desktop chat.

1. Paste the text of `apps/mcp/fixtures/discharge-document.md` and say: **Map this document into a journey.** You can also pick the `map_document` prompt.
2. Claude reads the blueprint, calls `suggest_changes` once (or again after fixing errors), and gives you a review link.
3. In the app, **Suggestions** shows one waiting from `Claude (claude-code)` or `Claude (claude-desktop)`. Open it: the grid previews a new journey with its lines marked.
4. Untick one stage. The lines that need it untick too. Accept. Only the ticked lines land on the grid.
5. Reject the second suggestion (from the other app) to check that rejecting changes nothing, or accept it too; either is fine.

## 4. M3: an account becomes a branch

Do this in either app; doing it in both is better.

1. Open http://127.0.0.1:4280/my-step in a narrow window, phone width if you can.
2. Pick **Frailty pathway, end to end (demo)**, then **By stage** and a stage, for example Return home. Read the brief.
3. Under **Tell us how it really works**, give a role and write two or three sentences about how the work really goes there. Use `apps/mcp/fixtures/account-nurse.md` if you'd rather not write one. **Save my account.**
4. In Claude, say: **Structure my pending accounts.** You can also pick the `structure_account` prompt with no arguments. The seed's own pending account, from the carer support worker, gets structured too.
5. Claude calls `list_pending_accounts`, reads the official version, calls `record_branch` for each account, and gives you a review link per branch.
6. Open your branch's link. My step shows the preview: the stage with what you said marked (new, changed, removed or moved), and the lines below it.
7. **Save privately**, then **Share**. On the grid (http://127.0.0.1:4280), **Branches**, then **Gaps**: your change appears, counted with the others.
8. Also try telling Claude an account directly in the chat, with no My step: "Here's how discharge really works for me as a ward nurse: …". Claude records it as a new draft branch; open its link.

## 5. M4: a gap becomes a proposal, then a decision

Do this in either app after section 4, so the gaps include your shared branch.

1. On the grid, open **Branches**, then **Gaps**. "Call the pharmacy about medicines" says **Ready for a proposal**: three branches say it.
2. In Claude, say: **Turn the gap about calling the pharmacy into a proposal.** You can also pick the `draft_proposal` prompt with the frailty journey's id. Claude calls `list_gaps` and `list_branches`, reads the official version, and calls `propose_change` once (or again after fixing errors). It gives you a review link and must not decide anything itself.
3. Open the link, or **Decisions**. The proposal is first in **Waiting**, from 3 branches. The grid shows version 2 as it would be with it. Read **Why**, **Evidence**, the accounts behind it and **What it changes**. There should be no conflicts.
4. Choose **Merge into version 2**, write why, keep the suggested loop (double) and **Merge and release version 2**. The grid says **Released version 2.**
5. **Decisions**, **Versions**: version 2 says **Merged: <title>**. **Show changes** marks the new step. Open the decision from there: it shows your reason and links back to version 2.
6. In Claude, say: **Write the board summary for the frailty pathway.** (`write_board_summary`.) Then open http://127.0.0.1:4280/board: the summary shows as Claude's, with the metrics, gaps, decisions and investigation. Print it from the browser (Ctrl+P): one A4 page.
7. Optional: **Group the new gaps** (`group_gaps`). The Gaps tab shows the labels as groups.

## 6. What to tell Claude afterwards

For each app and each check:

- Did the suggestion, branch or proposal appear? With which source name, and how many lines or changes?
- Did Claude get errors back from `suggest_changes` or `record_branch` first, and did it fix them? How many tries?
- Did accepting some lines apply only those? Did the branch preview show what you said?
- Anything that looked wrong or confusing, in the chat or the app.

Paste the answers into the orchestrator session. It records them in `tasks.md` and `DECISIONS.md`, closes the deferred gate criteria, and updates the roadmap tracker.
