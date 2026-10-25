# Packaging contract (M6)

The exact contract for M6 Local packaging: the one-command start, the JSON backup and its restore, the Mermaid export, the network check and the README. Sebastian's choices are D37 in [PLANNING.md](PLANNING.md); build choices are B78 onwards in [DECISIONS.md](../DECISIONS.md). Earlier contracts still hold: [APP-CONTRACT.md](APP-CONTRACT.md) for the server and the web app, [DEPTH-CONTRACT.md](DEPTH-CONTRACT.md) for the exports package.

The gate (build spec): on a fresh clone the README gets you to a working demo in under 15 minutes, and a network capture shows no outbound calls from the tool.

## 1. Code map

```
package.json              scripts: start, restore, check:network                      (2, 3.4, 5.3)
scripts/preflight.mjs     Node and install checks before `pnpm start`                   (2)
scripts/network/hook.mjs  records, and can block, every connection a Node process tries (5.1)
apps/server/src/
  store/backup.ts         exportBackup, restoreBackup, the Backup type and its checks   (3.1, 3.2)
  http/backup.ts          GET /api/backup                                                (3.3)
  restore/cli.ts          `pnpm restore <file>`                                          (3.4)
  main.ts                 seeding an empty database quietly, the start lines             (2)
packages/exports/src/
  mermaid.ts              journeyMermaid                                                 (4.1)
  export.ts               journey.mmd in each version's exports                          (4.2)
apps/web/src/
  shell/                  the Export menu: Mermaid, and Everything as JSON (backup)      (3.5, 4.3)
  api/                    fetchBackup; ExportFile's kind gains 'diagram'                 (3.5, 4.2)
apps/web/e2e/network.spec.ts  the network check                                           (5.2)
README.md                 the README                                                     (6)
```

## 2. One command to start (D37)

- `pnpm start` runs `node scripts/preflight.mjs && pnpm build && node --disable-warning=ExperimentalWarning apps/server/dist/main.js --seed`.
- **`scripts/preflight.mjs`**, plain Node, no dependencies, exits 1 with one plain line on failure:
  - Node older than the root `package.json`'s `engines.node` (`>=22.13`): `journeymapper needs Node 22.13 or later; this is Node <version>. Install the current Node 22 LTS from nodejs.org and run pnpm start again.`
  - No `node_modules` at the repo root: `Run pnpm install first, then pnpm start.`
  - Otherwise it prints nothing and exits 0. Its checks are a pure, exported function tested on its own.
- **`main.ts` with `--seed`:** an empty database gets the demo seed and the line `Loaded the demo journey into <db>.`; a database that holds a service is used as it is, with no line about seeding (B81).
- **The start lines**, after the server listens, each on its own line:
  ```
  journeymapper is running at http://127.0.0.1:4280
  Open that address in your browser. Press Ctrl+C to stop.
  Your data is in <db>.
  ```
  No browser is opened. `pnpm dev` and `pnpm seed` don't change.

## 3. The JSON backup and restore (D37)

### 3.1 The file

One JSON document holding every row of every table, so it restores to the same database:

```ts
interface Backup {
  format: 'journeymapper-backup';
  formatVersion: 2;               // 2 since M8, which added `pictures`; a version 1 file still restores
  schemaVersion: number;          // the store's SCHEMA_VERSION when it was written
  exportedAt: string;             // ISO datetime
  tables: {
    meta: { key: string; value: string }[];      // every row, schema_version included
    command_log: Row[];  services: Row[];  journeys: Row[];  suggestions: Row[];
    versions: Row[];  branches: Row[];  branch_discards: Row[];  proposals: Row[];
    decisions: Row[];  investigations: Row[];  board_narratives: Row[];  gap_labels: Row[];
    pictures: Row[];                 // M8 (VISUAL-CONTRACT 4.3, B90): `bytes` as base64; `renders` is never backed up
  };
}
type Row = Record<string, string | number | null | JsonValue>;
```

- Each row has every column of its table under the column's name. A column that holds JSON text (`command_log.actor`, `commands`, `inverse`, `source`; `services.data`; `journeys.draft`, `records`; and every table's `data`) holds the parsed JSON value, so the file is readable; a NULL stays `null`. Restoring writes `JSON.stringify` of that value, which is the text the store wrote.
- Rows are in primary key order (`seq`, `id`, `key`, `journey_id` or `gap_id`). Tables in the order above. Written with two-space indentation and a final newline.
- The file name is `journeymapper-backup-<YYYY-MM-DD>.json` from `exportedAt` (UTC).

### 3.2 The store

- `BlueprintStore.exportBackup(at: string): Backup` reads every table inside one read transaction, so a write from another connection can't land halfway.
- `restoreBackup(backup: unknown, path: string): RestoreResult`, a function beside the store, with a result of its own so the model's error codes don't change: `{ ok: true; value: RestoreSummary } | { ok: false; error: { code: 'BAD_BACKUP' | 'EXISTS'; message: string } }`:
  - Checks the document first, with plain messages, and writes nothing when it fails: not JSON-shaped as above → `BAD_BACKUP` (`This file isn't a journeymapper backup: <what is wrong>.`); `formatVersion` above 2 or `schemaVersion` above the store's → `BAD_BACKUP` (`This backup comes from a newer journeymapper (schema <n>). Update journeymapper, then restore it.`).
  - `path` must not exist: else `EXISTS`.
  - Builds the database in `<path>.restoring-<pid>`: creates the schema at the backup's `schemaVersion`, inserts every row in one transaction, then migrates to the current version the way opening an older file does. A backup from an older journeymapper therefore restores too.
  - **Verifies** before it keeps anything: replaying the restored log gives exactly the state the restored tables hold (`rebuild()` deep-equals `state()`, the versions included). If not → `BAD_BACKUP` (`The backup's command log doesn't give the state it holds, so nothing was restored.`).
  - Then closes the file and renames it to `path`; any failure removes the temporary file. Returns `{ path, counts }`, `counts` being the number of journeys, versions, branches, suggestions, proposals, decisions and investigations.

### 3.3 The route

`GET /api/backup` (same rules as the other GETs): `200` with the `Backup` as JSON, `Content-Type: application/json; charset=utf-8` and `Content-Disposition: attachment; filename="journeymapper-backup-<YYYY-MM-DD>.json"`.

### 3.4 `pnpm restore <file>`

- Root script: `pnpm -r build && node --disable-warning=ExperimentalWarning apps/server/dist/restore/cli.js`, as `pnpm seed` builds. Arguments: the backup file, then `--db <path>` (default `data/blueprint.sqlite`, resolved like the server's default).
- An existing database is never overwritten: `<db> already exists. Stop journeymapper, then move or rename that file and run pnpm restore again, or restore to another file with --db <path>.` (exit 1).
- After a successful restore, clears the exports folder beside the target database, since its files belong to another database; the new server writes them again at its first start (B78, as B77 for `seed --reset`). Clearing removes only what the writer makes (B83): each journey folder's `version-<n>` and `version-<n>.partial-<pid>` folders, then folders left empty; anything else stays.
- Prints `Restored <counts in words> into <db>. Start journeymapper with pnpm start.` and exits 0, or the error's message and exit 1. Never prints a stack trace for a plain error.

### 3.5 In the app

The top bar's export buttons become one **Export menu** (B82): a button `Export` (a disclosure: `aria-expanded`, `aria-controls`) that opens a small panel just below it, holding, in order, `Export as SVG`, `Export as PNG`, `Export as Mermaid` (4.3), shown when a journey is open as today, and `Back up everything (JSON)`, always. The `Export` button is there whenever the top bar is. Choosing an item closes the panel, runs it and puts focus back on `Export`; Esc and a click outside close it, Esc also putting focus back; Tab moves through the items and Tab past the last one closes it. With a journey open at 1280 px wide every top bar control fits inside the window, and none is ever cut off down to 1024 px (the bar may wrap there).

`Export as Mermaid` and `Back up everything (JSON)` are new. The backup item fetches `GET /api/backup` (`fetchBackup()` in `src/api/client.ts`, which checks `format`, `formatVersion` and that `tables` is an object; anything else is `BAD_RESPONSE`), and saves it through the shared `downloadBlob` under the file name in 3.1. The backup item is shown even when no journey is open. A failure shows in the status area like the other exports.

## 4. Mermaid (D37)

### 4.1 `journeyMermaid(snapshot: JourneySnapshot): string`

In `@journeymapper/exports`, pure, deterministic. A Mermaid flowchart of the whole journey:

```
%% <journey name>, from journeymapper
flowchart LR
  subgraph s1 ["<stage 1>"]
    direction TB
    subgraph s1l1 ["<lane>"]
      e1["<title>"]
      e2{"<title>"}
    end
  end
  e1 --> e2
  e2 -->|hand-off| e3
  e3 -.->|escalation| e4
```

- Stages in order, each a subgraph `s<i>` labelled with its name; inside, each lane that has elements in that stage, in lane order, a subgraph `s<i>l<j>` labelled with the lane's name (`j` is the lane's position in the journey); inside, its elements by slot. Empty stages are still drawn (an empty subgraph); empty lanes in a stage are left out.
- Elements are numbered `e1`, `e2`, … in that same order. Shapes by type: action `["…"]`, touchpoint `(["…"])`, handoff `[/"…"/]`, decision `{"…"}`, system `[("…")]`, agentTask `[["…"]]`.
- Links after all subgraphs, in the order of the journey's links by id: flow `-->`, handoff `-->|hand-off|`, escalation `-.->|escalation|`. A link whose end isn't drawn is left out.
- Text in labels and in the first line's comment: line breaks become one space, then `#` → `#35;`, `"` → `#34;`, `<` → `#60;`, `>` → `#62;`, `` ` `` → `#96;`, `|` → `#124;`, in that order. No other change. The comment line also turns `%%` into `% %`.
- A journey with no stages is the comment line, `flowchart LR` and `  %% No stages are recorded.`
- Two-space indentation, a final newline. No ids from the model anywhere.

### 4.2 In each version's exports

`exportVersion` adds `journey.mmd`, `kind: 'diagram'`, `title: 'Journey diagram (Mermaid)'`, the `journeyMermaid` of the version's snapshot, right after `README.md`. The index links it under `## Diagram`. `ExportFile.kind` becomes `'index' | 'diagram' | 'skill' | 'manual'` in the package and in the web app's `api/types.ts` and its response check. The writer and the route need no change.

### 4.3 In the app

`Export as Mermaid` in the Export menu saves `journeyMermaid` of the focus journey's draft as `<exportFilename(journey name)>.mmd`, `text/vnd.mermaid;charset=utf-8`, through `downloadBlob`, like the SVG and PNG. Shown when they are.

## 5. The network check (D37)

### 5.1 The hook

`scripts/network/hook.mjs`, plain Node, no dependencies, loaded with `node --import <its absolute file URL>`. In the process it is loaded into it wraps every way out: `net.Socket.prototype.connect` (which `net.connect`, `http`, `https`, `tls` and `fetch` all reach), `tls.connect`, `dgram.Socket.prototype.send` and `connect`, and `dns.lookup`, `dns.resolve*`, `dns.promises.*` and `dns.Resolver`.

- Each attempt is one JSON line appended to the file named by `JOURNEYMAPPER_NETWORK_LOG`: `{ pid, script, kind: 'tcp' | 'udp' | 'dns' | 'ipc', host, port, local }`. `local` is true for `localhost`, `127.0.0.0/8`, `::1`, `::ffff:127.*`, and a pipe or socket path (`ipc`).
- With `JOURNEYMAPPER_NETWORK_BLOCK=1`, an attempt that isn't local fails at once with an error whose code is `EJOURNEYMAPPER_BLOCKED`, after it is logged, so nothing leaves during a check.
- Without `JOURNEYMAPPER_NETWORK_LOG` it does nothing. It never changes local connections.
- Its own test starts child processes with the hook and proves each way out is logged and blocked (TCP to `192.0.2.1`, TLS, `fetch`, UDP, a DNS lookup of `example.invalid`) and that loopback connections work and are logged as local.

### 5.2 The check

`apps/web/e2e/network.spec.ts`, part of the end-to-end suite:

1. Starts the **built server** as a child process with the hook, blocking on, a temporary database, `--seed`, `--port 0`.
2. Drives the **browser** through the main flows: levels 0 to 4, Suggestions, My step, Branches and Gaps, Decisions with every tab and a version's Exports open and a file downloaded, the board, and every item of the Export menu. Every request must be to the app's own origin (the fixture's guards).
3. Starts the **MCP server** with the hook, calls every read tool and `suggest_changes` once.
4. Runs **`restore`** with the hook on the backup the browser downloaded, into another temporary file.
5. Stops everything and reads the logs: no entry is non-local. The hook was really there: the MCP server's log holds its local connections to the server, and the server's log file (which the hook creates as it loads) didn't exist before the server started and does after, since the server itself connects to nothing.

### 5.3 `pnpm check:network`

Root script: `pnpm build && pnpm --filter @journeymapper/web exec playwright test e2e/network.spec.ts`. The README's section says how to run it, and how to watch connections yourself on Windows (6).

## 6. The README

`README.md`, plain British English, short sentences, for someone who has never seen the repo. Sections, in order:

1. `# journeymapper` and two or three sentences on what it is, with the link to `docs/PLANNING.md`.
2. **What you need:** Windows, macOS or Linux; Node 22.13 or later (the LTS from nodejs.org); pnpm through `corepack enable` (with the fallback `npm install --global pnpm`); a current browser; Claude Desktop or Claude Code to connect Claude (optional).
3. **Start the demo:** clone, `pnpm install`, `pnpm start`, open http://127.0.0.1:4280. What you see first, and that the first start takes a few minutes because it builds everything.
4. **A short tour:** the grid and zooming to level 4, My step, Suggestions, Branches and Gaps, Decisions and Versions, the board. One line each.
5. **Connect Claude:** today's section, kept.
6. **Your data:** `data/blueprint.sqlite`; backing up (copy the file while journeymapper is stopped, or Export, `Back up everything (JSON)`); restoring with `pnpm restore`; starting again with `pnpm seed --reset`; `data/exports/`.
7. **Exports:** SVG, PNG and Mermaid from the Export menu; each version's SKILL.md files, delivery manuals and diagram under Decisions, Versions, Exports, and in `data/exports/`.
8. **What leaves your machine** (this title, from the build spec): nothing from journeymapper; the server listens on 127.0.0.1 only; no telemetry, no update checks, no fonts or scripts from elsewhere; the MCP server talks only to journeymapper on this computer; what does leave is your own conversation with Claude, through Claude's apps. How to check: `pnpm check:network`, and on Windows, Resource Monitor's Network tab for `node.exe`, or PowerShell `Get-NetTCPConnection -OwningProcess (Get-Process node).Id`.
9. **Commands:** a table of `pnpm start`, `pnpm dev`, `pnpm seed`, `pnpm seed --reset`, `pnpm restore <file>`, `pnpm check`, `pnpm test:e2e`, `pnpm check:network`.
10. **When something goes wrong:** port 4280 in use (`--port`), an old Node, `pnpm` not found, a build that fails after pulling (`pnpm install` again).
11. **For developers:** `pnpm dev`, the checks, the docs (`docs/`, `DECISIONS.md`, `tasks.md`), and that the end-to-end tests drive the installed Edge (or `JOURNEYMAPPER_E2E_CHROMIUM`).
12. **Licence:** a placeholder; the repo stays private until one is chosen.

Every command and menu name in it must match the app. The gate run follows it word for word on a fresh clone.

## 7. Testing and the gate

- **Preflight and start:** the check function for each case; `main.ts` seeds only an empty database and prints the start lines.
- **Backup:** every table's rows round-trip exactly (`exportBackup` → `restoreBackup` → `exportBackup` equal apart from `exportedAt`), for the seed and after branches, proposals, decisions, investigations, labels and summaries; a backup at schema 3 restores and migrates; every refusal (bad shape, newer, existing path, a log that doesn't give its state) writes nothing; a failure mid-write leaves no file; the route; the CLI's messages and exit codes.
- **Mermaid:** the seed journey's diagram written out by hand as an oracle; every shape and link kind; escaping hostile names; the empty journey; determinism; `journey.mmd` in each version's exports.
- **Web:** both new menu items, their file names and contents, failure messages.
- **Network:** the hook's own tests (5.1) and the end-to-end check (5.2).
- **End to end:** download the backup from the app, restore it with the CLI, start a server on it, and the state matches; `Export as Mermaid` saves the diagram.
- **The M6 gate:**

| Criterion | Proven by |
| --- | --- |
| On a fresh clone the README gets you to a working demo in under 15 minutes | A timed run at the gate: a fresh `git clone` into an empty folder, then the README's steps word for word, until the demo shows in a browser. Sebastian's own run in Edge at the end of the MVP (D35) |
| A network capture shows no outbound calls from the tool | `pnpm check:network` (5.2), and the fixture's request guards in every end-to-end test |
