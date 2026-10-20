# journeymapper

Early stage. Scope, decisions and roadmap: [docs/PLANNING.md](docs/PLANNING.md).

## Connect Claude

Claude works on the blueprint through journeymapper's MCP server, a small program that Claude Code or Claude Desktop starts for you. Everything Claude writes arrives as a suggestion in the app's Suggestions panel, a draft branch in My step, or a proposal in the Decisions panel, and nothing changes until you accept, save, share or decide it there. Claude writes three things directly, each marked as its own: evidence, labels on gaps, and the board summary. The MCP server only talks to journeymapper on this computer (`127.0.0.1`), so it sends nothing anywhere else.

1. Build everything and start journeymapper:

   ```
   pnpm install
   pnpm seed
   pnpm dev
   ```

   `pnpm seed` loads the demo journey; `pnpm dev` builds the MCP server too, at `apps/mcp/dist/index.js`.

2. Tell Claude where the MCP server is. Use the full path to your copy of the repo.

   **Claude Desktop, chat and Code tab.** Open `%APPDATA%\Claude\claude_desktop_config.json` (Settings, Developer, Edit Config) and add a `journeymapper` entry under `mcpServers`. In JSON every `\` in a Windows path is written `\\`:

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

   Quit Claude Desktop completely (from the tray too) and open it again. The Code tab reads the same entry.

   **Claude Code on the command line.**

   ```
   claude mcp add --scope user journeymapper -- node "C:\path\to\journeymapper\apps\mcp\dist\index.js"
   ```

   journeymapper listens on `http://127.0.0.1:4280`. If you run it on another port, add `--server http://127.0.0.1:<port>` after the path, in either app.

3. Ask Claude, for example "Map this document into a journey" with the text, or use the `map_document` prompt. Then open the app, click **Suggestions**, review the lines on the grid, untick any you don't want, and accept.

4. To say how the work really goes, open **My step** (`/my-step`), pick a journey and your stage or role, and save your account. Then ask Claude to "Structure my pending accounts", or use the `structure_account` prompt. Claude records each account as a draft branch of the official version and gives you a link back to My step, where you preview the differences, save the branch privately and share it when you're ready. Claude can record a branch but never save or share it.

5. When enough people say the same thing, a gap is ready for a proposal (**Branches**, then **Gaps**). Ask Claude to "Turn this gap into a proposal", or use the `draft_proposal` prompt. Claude files an open proposal; it never decides. Open **Decisions** in the app, read the proposal with its evidence, the accounts behind it and what it changes, then merge it into a new version, decline it, or open an investigation. A merge releases the next version, and **Versions** compares any two.

6. Ask Claude to "Write the board summary" (`write_board_summary`) or "Group the new gaps" (`group_gaps`). The summary shows on the board page (`/board`), marked as Claude's, and the page prints on one A4 page.

For a full check in Claude Code and Claude Desktop, follow [docs/LIVE-CHECK.md](docs/LIVE-CHECK.md).
