// Claude's part of the LinkedIn demo (demo/linkedin/STORY.md): reads the call nurse's pending account
// and the official version through the real MCP server, and records the branch it makes of them.
//
//   node demo/linkedin/record-branch.mjs --server http://127.0.0.1:4610 [--branch <id>] [--out <file>]
//
// It starts the built MCP server (`apps/mcp/dist`) over stdio, the way Claude Code starts it, and
// calls `list_pending_accounts`, `get_blueprint_context` and `record_branch` with a real MCP client,
// as a model would: every id comes from what the tools return, and the draft commands use a
// placeholder for the step they add. The branch becomes a draft that the nurse reviews in My step.
// The journey's draft and its official version must not change, and the script checks they don't.
// The answer of `record_branch` goes to stdout; progress and the checks go to stderr.
//
// Run `pnpm build` first, start the server (see README.md), run build-example.mjs, and save the
// nurse's account in My step.

import { existsSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { URL, fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MCP_ENTRY = resolve(ROOT, 'apps/mcp/dist/index.js');
const CLIENT_DIST = resolve(ROOT, 'apps/mcp/node_modules/@modelcontextprotocol/client/dist');

const HELP = `Records the call nurse's branch through the built MCP server, as Claude does.

  node demo/linkedin/record-branch.mjs --server http://127.0.0.1:<port> [--branch <id>] [--out <file>]

  --server  the running server, on this computer (required)
  --branch  the pending account's branch id; without it, the first pending account
  --out     also write the tool's result (branch id, lines, review link) to this file as JSON
`;

function say(line) {
  process.stderr.write(`${line}\n`);
}

function stop(message) {
  say(message);
  process.exit(1);
}

// --- What the nurse said, and what Claude changes (STORY.md) ------------------------------------

const ACCOUNT_ROLE = 'Call nurse';
const ACCOUNT_MARK = 'under three months';

const NEW_DECISION = {
  title: "Send babies under three months straight to the children's emergency department",
  description:
    "When a baby under three months has a fever, the nurse doesn't book anything. She sends them " +
    'straight to the children\'s emergency department, "because that\'s the rule."',
};
const BOOK_NOTE = 'Applies to babies over three months.';
const GP_NOTE = 'Not available at night: the nurse asks the parents everything again.';
const OFFER_NOTE =
  "Offers no clinic time for a baby under three months, because the nurse sends those babies to children's emergency.";
const GO_TITLE = "Go straight to children's emergency";

// --- The MCP client ----------------------------------------------------------------------------

async function loadClient() {
  try {
    const [{ Client }, { StdioClientTransport }] = await Promise.all([
      import(pathToFileURL(resolve(CLIENT_DIST, 'index.mjs')).href),
      import(pathToFileURL(resolve(CLIENT_DIST, 'stdio.mjs')).href),
    ]);
    return { Client, StdioClientTransport };
  } catch (error) {
    return stop(`The MCP client isn't installed (${error.message}). Run pnpm install.`);
  }
}

/** One tool call: the text block, and the structured result. */
async function call(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  const block = result.content.at(-1);
  const text = block?.type === 'text' ? block.text : '';
  if (result.isError === true) {
    stop(`${name} answered with an error:\n${text}`);
  }
  return { text, data: result.structuredContent };
}

// --- The server's own state, to check nothing else changed --------------------------------------

function get(base, path) {
  return new Promise((resolvePromise, rejectPromise) => {
    const req = request(new URL(path, base), { method: 'GET' }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        text += chunk;
      });
      res.on('end', () => {
        try {
          resolvePromise({ status: res.statusCode ?? 0, json: JSON.parse(text) });
        } catch {
          resolvePromise({ status: res.statusCode ?? 0, json: undefined });
        }
      });
    });
    req.on('error', rejectPromise);
    req.end();
  });
}

/** The parts of the state a branch must never change: every journey's draft, every version, the log. */
async function frozenState(base) {
  let answer;
  try {
    answer = await get(base, '/api/state');
  } catch (error) {
    return stop(`No journeymapper server answers at ${base.origin} (${error.message}).`);
  }
  if (answer.status !== 200 || answer.json === undefined) {
    return stop(`GET /api/state answered ${answer.status}.`);
  }
  const { seq, state } = answer.json;
  return {
    seq,
    drafts: Object.fromEntries(
      Object.entries(state.journeys).map(([id, journey]) => [id, journey.draft]),
    ),
    versions: state.versions,
  };
}

// --- Main --------------------------------------------------------------------------------------

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      process.stdout.write(HELP);
      process.exit(0);
    } else if (arg === '--server' || arg === '--branch' || arg === '--out') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        stop(`${arg} needs a value.\n\n${HELP}`);
      }
      args[arg.slice(2)] = value;
      index += 1;
    } else {
      stop(`Unknown option ${arg}.\n\n${HELP}`);
    }
  }
  if (args.server === undefined) {
    stop(`Give the server with --server.\n\n${HELP}`);
  }
  let base;
  try {
    base = new URL(args.server);
  } catch {
    return stop(`--server isn't an address: ${args.server}`);
  }
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) {
    stop(`The server must be on this computer (127.0.0.1), not ${base.hostname}.`);
  }
  return { base, branch: args.branch, out: args.out };
}

/** The one element of the context with this title in this stage, or stops. */
function elementIn(context, title, stageId) {
  const found = context.elements.filter(
    (element) => element.title === title && (stageId === undefined || element.stageId === stageId),
  );
  if (found.length !== 1) {
    stop(`Expected one step titled "${title}" in the official version, found ${found.length}.`);
  }
  return found[0];
}

function named(list, key, value, what) {
  const found = list.find((item) => item[key] === value);
  if (found === undefined) {
    stop(`The official version has no ${what} "${value}".`);
  }
  return found;
}

async function main() {
  const { base, branch: wanted, out } = parseArgs(process.argv.slice(2));
  if (!existsSync(MCP_ENTRY)) {
    stop(`The MCP server isn't built (${MCP_ENTRY}). Run pnpm build.`);
  }
  const { Client, StdioClientTransport } = await loadClient();

  const before = await frozenState(base);

  // Claude Code starts the MCP server like this and names itself `claude-code`.
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [MCP_ENTRY, '--server', base.origin],
    stderr: 'pipe',
  });
  const client = new Client({ name: 'claude-code', version: '1.0.0' });
  await client.connect(transport);
  try {
    // 1. The accounts waiting in My step.
    const pending = await call(client, 'list_pending_accounts', {});
    say(pending.text);
    const accounts = pending.data?.accounts ?? [];
    const account =
      wanted === undefined ? accounts[0] : accounts.find((a) => a.branchId === wanted);
    if (account === undefined) {
      stop(
        wanted === undefined
          ? "There is no pending account. Save the nurse's account in My step first."
          : `No pending account has the branch id ${wanted}.`,
      );
    }
    if (account.authorRole !== ACCOUNT_ROLE || !account.text.includes(ACCOUNT_MARK)) {
      stop(
        `The account ${account.branchId} isn't the call nurse's (role "${account.authorRole}"). ` +
          "This script writes the branch for the nurse's account in STORY.md.",
      );
    }
    say(`Reading the account of the ${account.authorRole} on "${account.journeyName}".`);

    // 2. The official version, which a branch is written against: depth 2 for every id, then the
    // stage the changes fall in at depth 3, to read the descriptions it changes.
    const overview = await call(client, 'get_blueprint_context', {
      journeyId: account.journeyId,
      version: 'official',
      depth: 2,
    });
    const { data: official } = overview;
    const assessment = named(official.stages, 'name', 'Assessment', 'stage');
    const seen = named(official.stages, 'name', 'Seen at night', 'stage');
    const helpline = named(official.lanes, 'name', 'Helpline and clinic', 'lane');
    const detail = await call(client, 'get_blueprint_context', {
      journeyId: account.journeyId,
      version: 'official',
      depth: 3,
      focus: { kind: 'stage', id: assessment.id },
    });

    const assess = elementIn(official, 'Assess the baby by phone', assessment.id);
    const book = elementIn(detail.data, 'Book a time at the night clinic', assessment.id);
    const lookup = elementIn(official, "Look up the family's GP record", assessment.id);
    const offer = elementIn(detail.data, 'Offer the next free clinic time', assessment.id);
    const go = elementIn(official, 'Go to the clinic at the booked time', seen.id);

    // 3. The branch: five changes, written as draft commands against version 1.
    const commands = [
      {
        // 1. The rule she described, as a decision after the assessment.
        type: 'addElement',
        element: {
          id: '$send-to-emergency',
          stageId: assessment.id,
          laneId: helpline.id,
          type: 'decision',
          title: NEW_DECISION.title,
          description: NEW_DECISION.description,
          ownerRole: ACCOUNT_ROLE,
        },
      },
      {
        type: 'linkElements',
        link: { from: assess.id, to: '$send-to-emergency', kind: 'flow' },
      },
      {
        // 2. Booking applies to babies over three months.
        type: 'updateElement',
        elementId: book.id,
        patch: { description: `${BOOK_NOTE} ${book.description}` },
      },
      {
        // 3. The GP record is there on paper, but not at night.
        type: 'updateElement',
        elementId: lookup.id,
        patch: { status: 'atRisk', description: GP_NOTE },
      },
      {
        // 4. The booking agent offers no clinic time for these babies.
        type: 'updateElement',
        elementId: offer.id,
        patch: { description: `${OFFER_NOTE} ${offer.description}` },
      },
      {
        // 5. The parent goes straight to emergency; their feeling stays as it is.
        type: 'updateElement',
        elementId: go.id,
        patch: { title: GO_TITLE },
      },
    ];

    // 4. Record it. The server checks every command against version 1.
    const recorded = await call(client, 'record_branch', {
      branchId: account.branchId,
      commands,
    });
    process.stdout.write(`${recorded.text}\n`);

    // 5. Checks: a draft with the commands, and nothing else moved.
    const after = await frozenState(base);
    const unchanged =
      isDeepStrictEqual(before.drafts, after.drafts) &&
      isDeepStrictEqual(before.versions, after.versions) &&
      before.seq === after.seq;
    const stored = (await get(base, `/api/branches/${account.branchId}`)).json?.branch;
    if (!unchanged) {
      stop("CHECK FAILED: the journey's draft, a version or the log changed.");
    }
    if (stored === undefined || stored.status !== 'draft' || stored.commands.length === 0) {
      stop(`CHECK FAILED: the branch isn't a draft with commands (${JSON.stringify(stored)}).`);
    }
    say(
      `Checked: the branch is a draft with ${stored.commands.length} commands; the draft, ` +
        `version ${account.baseVersion.number} and the log are unchanged.`,
    );
    if (out !== undefined) {
      writeFileSync(out, `${JSON.stringify(recorded.data, null, 2)}\n`);
      say(`Wrote the result to ${out}.`);
    }
  } finally {
    await client.close();
  }
}

await main();
