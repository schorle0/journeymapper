# AGENTS.md

journeymapper is a decision-making tool for people and AI agents, built on a living service blueprint. This file is for any coding agent: Codex, Cursor, Claude Code or another.

## Using journeymapper

To read or change a blueprint, read the agent guide first. It is in this repo at `apps/web/public/journeymapper.md`, and the app serves it at http://127.0.0.1:4280/journeymapper.md while it runs. It says how a blueprint is laid out, lists the tools and prompts, and sets the rules for working with them: propose every change and never decide.

To start and connect, from the repo folder:

1. Run `pnpm install`, then `pnpm start`. It builds everything and serves the app at http://127.0.0.1:4280. Leave it running.
2. Connect your agent.
   - **Claude Code:** `claude plugin marketplace add <the full path to this folder>`, then `claude plugin install journeymapper@journeymapper`.
   - **Claude Desktop:** open `apps/mcp/dist/journeymapper.mcpb`.
   - **Any other MCP client:** run `node apps/mcp/dist/index.js` over stdio. Add `--server <address>` if the app isn't on port 4280.

The [README](README.md) has the steps in full.

## Working on this repo

Read these before you change anything:

- `CLAUDE.md`: the working rules.
- `docs/PLANNING.md`: the vision, the decisions and the roadmap.
- `docs/MVP-BUILD-SPEC.md`: the build spec. Read it in full before any build work.
- `tasks.md`: the task ledger. Read it again after a new session.
- `DECISIONS.md`: the build choices.

Milestones are gated: they are built in order, and the next one starts only when the last one's acceptance criteria pass. The work is built through the orchestrator method described in `CLAUDE.md`, under "How we build". Run `pnpm check` before you finish.
