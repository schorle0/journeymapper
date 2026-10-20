# Live check: Claude Code and Claude Desktop

Two milestone gates need a real conversation with Claude, which no automated test can stand in for:

- **M2:** from both Claude Code and Claude Desktop, "map this document into a journey" produces a valid suggestion. Deferred by D26.
- **M3:** an account typed in My step becomes a draft branch through Claude.

Everything else in both gates is proven by the end-to-end tests, which drive the real MCP server without a model. This page runs both checks in one sitting. It takes about 20 minutes.

## 1. Start journeymapper

In the main folder (`C:\Users\sebas\Documents\GitHub\journeymapper`), stop `pnpm dev` if it's running (Ctrl+C), then:

```
pnpm install
pnpm seed --reset
pnpm start
```

- `pnpm seed --reset` **deletes** `data/blueprint.sqlite` and loads the demo again: version 1 of each journey, three shared branches and one pending account. If you have data you want to keep, skip it. The app then asks you to release version 1 in My step before anyone can branch.
- `pnpm start` builds everything and serves the app and the API together at http://127.0.0.1:4280. Use it instead of `pnpm dev` for this check, so the links Claude gives you open the right page.

## 2. Connect Claude

Use the paths exactly as written. In JSON, every `\` is written `\\`.

- **Claude Desktop (chat and the Code tab).** Settings, Developer, Edit Config. Under `mcpServers`, set the `journeymapper` entry to:

  ```json
  "journeymapper": {
    "command": "node",
    "args": ["C:\\Users\\sebas\\Documents\\GitHub\\journeymapper\\apps\\mcp\\dist\\index.js"]
  }
  ```

  If an older entry points at a worktree or port 4290, replace it. Then quit Claude Desktop completely (the tray icon, then Quit) and open it again. This stops any Code sessions that are running, so do it when no build is running.
- **Claude Code on the command line** (optional, the same server):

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

## 5. What to tell Claude afterwards

For each app and each check:

- Did the suggestion or branch appear? With which source name, and how many lines or changes?
- Did Claude get errors back from `suggest_changes` or `record_branch` first, and did it fix them? How many tries?
- Did accepting some lines apply only those? Did the branch preview show what you said?
- Anything that looked wrong or confusing, in the chat or the app.

Paste the answers into the orchestrator session. It records them in `tasks.md` and `DECISIONS.md`, closes the deferred gate criteria, and updates the roadmap tracker.
