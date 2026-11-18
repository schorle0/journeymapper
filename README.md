# journeymapper

journeymapper is a decision-making tool for people and AI agents, built on a living service blueprint. You map a service as stages across and lanes down. Frontline staff say how the work really goes, Claude drafts and proposes, and you decide. Each decision is logged, and a merge releases a new version of the blueprint that agents read.

It's an early-stage build for one person on one computer. Scope, decisions and the roadmap are in [docs/PLANNING.md](docs/PLANNING.md).

## What you need

- **Windows, macOS or Linux.** The steps are written for Windows (PowerShell or Windows Terminal). Where macOS and Linux differ, they say so.
- **Git**, to clone the repository.
- **Node 22.13 or later.** Install the Node 22 LTS from https://nodejs.org. Check it with `node --version`.
- **pnpm.** Node comes with Corepack, which supplies the right pnpm. Run `corepack enable` once. If that fails, run `npm install --global pnpm` instead. Corepack downloads pnpm the first time you use it.
- **A current browser.** The end-to-end tests run in Microsoft Edge.
- **Claude Desktop or Claude Code**, to connect Claude. Optional: you don't need it for the demo.

## Start the demo

Allow 15 minutes from a fresh clone to the demo. Most of that is waiting for downloads and the first build.

1. Clone the repository and go into its folder. The repository is private, so Git may ask you to sign in to GitHub.

   ```
   git clone https://github.com/schorle0/journeymapper.git C:\path\to\journeymapper
   cd C:\path\to\journeymapper
   ```

   On macOS and Linux, use a path such as `~/journeymapper`.

2. Install the dependencies.

   ```
   pnpm install
   ```

   This downloads the dependencies from the npm registry. It's the only time anything is downloaded, apart from pnpm itself the first time. After it, building and running need no internet.

3. Start journeymapper.

   ```
   pnpm start
   ```

   The first start builds everything and takes about a minute, longer on a slower computer. Every later start builds first too. The build prints many lines, including a note that some chunks are larger than 500 kB. That's normal.

   When journeymapper is ready, it prints these lines:

   ```
   Loaded the demo journey into C:\path\to\journeymapper\data\blueprint.sqlite.
   journeymapper is running at http://127.0.0.1:4280
   Open that address in your browser. Press Ctrl+C to stop.
   Your data is in C:\path\to\journeymapper\data\blueprint.sqlite.
   ```

   The first line appears only when the database was empty. On a database that already holds your work, journeymapper leaves it as it is and prints the last three lines.

4. Open http://127.0.0.1:4280 in your browser. journeymapper doesn't open it for you.

   You see the service **Frailty pathway (demo)** with two journeys: "Frailty pathway, end to end (demo)" and "Medication reconciliation (demo)". Each row shows its stages with their health. The top bar has **Suggestions**, **Branches**, **Decisions**, **Audit**, **My step** and **Board**. The demo data is made up: it holds no real people.

To stop journeymapper, press Ctrl+C in its terminal. It prints `journeymapper stopped.`

## A short tour

Try these on the demo. None of them needs Claude.

- **The grid, down to level 4.** The page opens at the service overview. Double-click a journey to open its grid, with stages across and lanes down. Double-click a card, or select it and press Enter, to zoom in. Press Esc to zoom out. Ctrl with the mouse wheel, `+` and `-` also zoom, and the breadcrumb at the top jumps between levels. The five levels are Service, Journey, Stage, Element and Detail. To reach Detail, open the journey, select **Reconcile the medicines list** (in Cared for), press Enter, then choose **Open detail**.
- **My step.** The **My step** link (`/my-step`) is the page for frontline staff. Pick a journey and your stage or role, read what should happen, and write how it really goes. It's built for a phone-sized screen.
- **Suggestions.** The **Suggestions** button opens what Claude has suggested. Each one shows on the grid before you accept it. The list is empty until you connect Claude.
- **Branches and Gaps.** The **Branches** button opens two tabs. **Branches** lists yours and the ones others shared (the demo has three). **Gaps** shows where shared branches differ from the official version.
- **Decisions and Versions.** The **Decisions** button opens four tabs: **Waiting**, **Decided**, **Versions** and **Investigations**. The demo has one proposal waiting. Read it, then merge it into a new version, decline it or open an investigation. **Versions** compares versions and lists each one's **Exports**. A merge changes your data, and `pnpm seed --reset` brings the demo back.
- **Sources and the Audit.** Select a step and look in its side panel. **Sources** says where the step is written down and when someone last checked it. **Add source** adds one, and **Mark as checked** renews it. A source not checked for 90 days gets a warning. The **Audit** button in the top bar opens a ranked list of what to fix first, from agents and hard limits down to tidying. Choose a finding to go to its step.
- **The board.** The **Board** link (`/board`) shows one journey on one A4 page: the official version, Claude's summary, metrics, top gaps, decisions waiting and open investigations.

## Connect Claude

Claude works on the blueprint through journeymapper's MCP server, a small program that Claude Code or Claude Desktop starts for you. Everything Claude writes arrives as a suggestion in the app's Suggestions panel, a draft branch in My step, or a proposal in the Decisions panel, and nothing changes until you accept, save, share or decide it there. Claude writes three things directly, each marked as its own: evidence, labels on gaps, and the board summary. The MCP server only talks to journeymapper on this computer (`127.0.0.1`), so it sends nothing anywhere else.

1. Start journeymapper as in [Start the demo](#start-the-demo) and leave it running. `pnpm start` builds everything Claude needs: the MCP server (`apps/mcp/dist/index.js`), the Claude Code plugin's copy of it and the Claude Desktop extension (`apps\mcp\dist\journeymapper.mcpb`). It also loads the demo journey into an empty database.

2. Connect Claude. Use the full path to your copy of the repo.

   **Claude Code: the plugin.** Two commands, with no JSON to edit:

   ```
   claude plugin marketplace add C:\path\to\journeymapper
   claude plugin install journeymapper@journeymapper
   ```

   Claude Code loads the plugin from your local clone, so `pnpm start` must have built it first, as in step 1. If you added journeymapper by hand before, with `claude mcp add`, remove that entry with `claude mcp remove journeymapper`. Otherwise Claude Code runs two servers.

   **Claude Desktop: the extension.** Double-click `apps\mcp\dist\journeymapper.mcpb`, or open Settings, Extensions, Advanced settings, Install Extension and choose that file. It asks for journeymapper's address and starts with `http://127.0.0.1:4280`, so keep that unless you run on another port. If you added a `journeymapper` entry to `claude_desktop_config.json` by hand before, remove it first (Settings, Developer, Edit Config), then quit Claude Desktop completely (from the tray too) and open it again.

   The plugin uses `http://127.0.0.1:4280`. On another port, use the extension, or the manual route below.

   **The manual route.** If neither works, point Claude at the MCP server yourself.

   - In Claude Desktop, open `%APPDATA%\Claude\claude_desktop_config.json` and add a `journeymapper` entry under `mcpServers`. In JSON every `\` in a Windows path is written `\\`. Quit Claude Desktop completely and open it again. The Code tab reads the same entry.

     ```json
     {
       "mcpServers": {
         "journeymapper": {
           "command": "node",
           "args": ["C:\\path\\to\\journeymapper\\apps\\mcp\\dist\\index.js"]
         }
       }
     }
     ```

   - In Claude Code, run:

     ```
     claude mcp add --scope user journeymapper -- node "C:\path\to\journeymapper\apps\mcp\dist\index.js"
     ```

   - For another port, add `--server http://127.0.0.1:<port>` after the path, in either app.

3. Ask Claude, for example "Map this document into a journey" with the text, or use the `map_document` prompt. Then open the app, click **Suggestions**, review the lines on the grid, untick any you don't want, and accept.

4. To say how the work really goes, open **My step** (`/my-step`), pick a journey and your stage or role, and save your account. Then ask Claude to "Structure my pending accounts", or use the `structure_account` prompt. Claude records each account as a draft branch of the official version and gives you a link back to My step, where you preview the differences, save the branch privately and share it when you're ready. Claude can record a branch but never save or share it.

5. When enough people say the same thing, a gap is ready for a proposal (**Branches**, then **Gaps**). Ask Claude to "Turn this gap into a proposal", or use the `draft_proposal` prompt. Claude files an open proposal; it never decides. Open **Decisions** in the app, read the proposal with its evidence, the accounts behind it and what it changes, then merge it into a new version, decline it, or open an investigation. A merge releases the next version, and **Versions** compares any two.

6. Ask Claude to "Write the board summary" (`write_board_summary`) or "Group the new gaps" (`group_gaps`). The summary shows on the board page (`/board`), marked as Claude's, and the page prints on one A4 page.

**For other AI agents.** While journeymapper runs, it serves a short guide for AI agents at http://127.0.0.1:4280/journeymapper.md. It says how a blueprint is laid out, lists the tools and prompts, and sets the rules for working with them. It's in the repo at `apps/web/public/journeymapper.md`, and `AGENTS.md` at the top of the repo points any coding agent to it.

For a full check in Claude Code and Claude Desktop, follow [docs/LIVE-CHECK.md](docs/LIVE-CHECK.md).

## Your data

Everything you make lives in one file, `data/blueprint.sqlite`, in the journeymapper folder. The `data/exports/` folder beside it holds files made from it. Git ignores the `data` folder, so updating the code never touches it. `pnpm start` prints the file's full path, and loads the demo only into an empty database.

- **Back up by copying.** Stop journeymapper with Ctrl+C, then copy `data/blueprint.sqlite` somewhere safe.
- **Back up from the app.** In the top bar, open **Export** and choose **Back up everything (JSON)**. Your browser saves `journeymapper-backup-<date>.json`, such as `journeymapper-backup-2026-10-21.json`. It holds everything the database holds, and you can read it in any text editor. It's there even when no journey is open.
- **Restore a JSON backup.** Stop journeymapper. `pnpm restore` never overwrites a database, so if `data/blueprint.sqlite` exists, move or rename it first. Then restore and start again. On a new computer, restore before the first `pnpm start`, so the demo never loads:

  ```
  pnpm restore C:\path\to\journeymapper-backup-2026-10-21.json
  pnpm start
  ```

  `pnpm restore` checks the backup first and writes nothing if it's wrong. It also removes the files journeymapper wrote in `data/exports`, which belonged to the old database, and leaves anything else there alone. journeymapper writes those files again at its next start.

- **Start again with the demo.** Stop journeymapper, then run `pnpm seed --reset`. It deletes `data/blueprint.sqlite` and the files journeymapper wrote in `data/exports`, and loads the demo again. Everything you made is gone, so back up first. Without `--reset`, `pnpm seed` leaves a database that holds a service alone.

## Exports

- **A journey, as a picture or a diagram.** With a journey open, **Export** in the top bar offers **Export as SVG**, **Export as PNG** and **Export as Mermaid**. Each file holds the whole journey, whatever zoom level is on screen, and is named after the journey, such as `frailty-pathway-end-to-end-demo.svg`. The Mermaid file is a text flowchart (`.mmd`) that any Mermaid tool can draw.
- **Everything, as JSON.** **Export**, then **Back up everything (JSON)**. See [Your data](#your-data).
- **A version's files.** Each released version has a diagram (`journey.mmd`), one `SKILL.md` per stage for the AI agents that work in that stage, and one delivery manual per role. In the app, open **Decisions**, then **Versions**, then **Exports** under a version, and choose **Download** beside a file.
- **The same files on disk.** journeymapper writes them to `data/exports/<journey>/version-<number>/` when a version is released: `README.md` as an index, `journey.mmd`, `skills/` and `manuals/`. It never rewrites a version's folder.

## What leaves your machine

**Nothing from journeymapper itself.**

- The server listens on `127.0.0.1` only. No other computer on your network can reach it.
- There is no telemetry and there are no update checks.
- The app loads no fonts or scripts from elsewhere. They are files in the app, and its page only talks to `127.0.0.1`.
- The MCP server talks only to journeymapper on this computer. It refuses any other address.

**What does leave your computer:**

- **Setup.** `corepack` and `pnpm install` download from the npm registry, and `git clone` downloads from GitHub. That is setting up the tool, not the tool running.
- **Your conversations with Claude.** They go through Claude Desktop or Claude Code, which send them to Anthropic. What Claude reads from journeymapper through its tools is part of that conversation.

**How to check:**

- **`pnpm check:network`.** It builds, then runs journeymapper's server, the MCP server and the restore command with a small hook (`scripts/network/hook.mjs`) that records every connection, UDP send and DNS lookup they try, and blocks any that isn't on this computer. It drives a browser through the app and fails on any request that goes anywhere but the app's own address. It fails if the hook logged anything that left the computer. It runs in the browser the end-to-end tests use (see [For developers](#for-developers)). The one exception by design is My step's **Dictate** button (D47): while you dictate, your browser sends the audio to its own speech service (Microsoft's in Edge, Google's in Chrome) to turn it into text. Nothing is sent unless you press it, and the network check never does.
- **Resource Monitor (Windows).** Open it from the Start menu, go to the **Network** tab and tick `node.exe` under Processes with Network Activity. The TCP Connections list should show only `127.0.0.1` or `localhost`.
- **PowerShell (Windows).** Run `Get-NetTCPConnection -OwningProcess (Get-Process node).Id` while journeymapper runs. Every connection's remote address should be `127.0.0.1` or `::1`; the listening entry shows `0.0.0.0` as its remote address, which only means it has no connection yet. Other programs that use Node on your computer appear here too.
- **macOS and Linux.** Run `lsof -a -i -c node`. It lists the internet connections that Node processes hold.

## Commands

Run these from the journeymapper folder.

| Command               | What it does                                                                                                            |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `pnpm start`          | Builds everything and serves the app at http://127.0.0.1:4280. Takes `--port <n>` and `--db <path>`.                    |
| `pnpm dev`            | For developers: the server and Vite's dev server, at http://127.0.0.1:5173. It loads no demo, so run `pnpm seed` first. |
| `pnpm seed`           | Loads the demo into an empty database.                                                                                  |
| `pnpm seed --reset`   | Deletes the database and its exports, then loads the demo.                                                              |
| `pnpm restore <file>` | Restores a JSON backup into a new database. Takes `--db <path>`.                                                        |
| `pnpm check`          | Types, lint, formatting and the unit tests.                                                                             |
| `pnpm test:e2e`       | Builds, then runs the end-to-end tests in the browser.                                                                  |
| `pnpm check:network`  | Builds, then runs the network check.                                                                                    |
| `pnpm test:browser`   | The tests that draw in a browser, which `pnpm check` skips because they take minutes.                                   |
| `pnpm seed:renders`   | Redraws the demo's pictures in `seed/renders` when the picture kit changes.                                             |

## When something goes wrong

- **"Port 4280 is already in use."** Another copy of journeymapper is probably running in another window (`pnpm dev` uses 4280 too). Press Ctrl+C there, or start on another port with `pnpm start --port 4290` and open http://127.0.0.1:4290. If Claude is connected, tell it the new address: in the Claude Desktop extension's settings, or with `--server http://127.0.0.1:4290` after the path in a manual setup. The Claude Code plugin always uses port 4280, so use the manual route for another port.
- **"journeymapper needs Node 22.13 or later; this is Node …"** Install the Node 22 LTS from https://nodejs.org, open a new terminal and run `pnpm start` again.
- **The terminal can't find `pnpm`.** Run `corepack enable`. If that is refused, run `npm install --global pnpm`. Then open a new terminal.
- **"Run pnpm install first, then pnpm start."** Run `pnpm install` in the journeymapper folder.
- **The build fails after you pull new code.** Run `pnpm install` again, then `pnpm start`.
- **The page says "Can't reach the local server."** journeymapper isn't running, or it stopped. Run `pnpm start` again.

## For developers

- **`pnpm dev`** builds the server and the MCP server, then runs the server and Vite's dev server side by side. Open http://127.0.0.1:5173.
- **Checks.** `pnpm check` runs types, lint, formatting and the unit tests. `pnpm test:e2e` runs the end-to-end tests, which drive the Microsoft Edge that Windows already has, so nothing downloads a browser. Never run `playwright install`. Without Edge, set `JOURNEYMAPPER_E2E_CHROMIUM` to the path of a Chromium you already have: `$env:JOURNEYMAPPER_E2E_CHROMIUM = "C:\path\to\chrome.exe"` in PowerShell, or `JOURNEYMAPPER_E2E_CHROMIUM=/path/to/chromium pnpm test:e2e` on macOS and Linux.
- **The docs.** `docs/PLANNING.md` holds the vision, the decisions and the roadmap, and `docs/MVP-BUILD-SPEC.md` the build spec. Each milestone has a contract in `docs/` (`docs/CONTEXT-CONTRACT.md` is the latest). `DECISIONS.md` records the build choices, and `tasks.md` is the task ledger. `CLAUDE.md` holds the working rules.
- **The layout.** `apps/web`, `apps/server` and `apps/mcp` are the three programs. `packages/model` and `packages/exports` are shared, and `seed` holds the demo.

## Licence

Not chosen yet. The `LICENSE` file is a placeholder: no licence is granted, and the repository stays private until one is chosen (D10 in [docs/PLANNING.md](docs/PLANNING.md)).
