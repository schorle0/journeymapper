/* global document */
// Captures the real app as still frames for the LinkedIn video (demo/linkedin/STORY.md), end to
// end on a fresh scratch database, for render.mjs to compose:
//
//   node demo/linkedin/capture.mjs --out <dir>
//
// It starts the built server on <dir>/work/demo.sqlite (no --seed), builds version 1 with
// build-example.mjs, and drives the container's Chromium through Playwright, on 127.0.0.1 only:
// the working grid on a 1440 × 1800 desktop screen at 2×, and My step on a 390 × 844 phone at 3×,
// as a person uses them. The nurse's account is typed into My step a couple of words at a time and
// saved with the real button; record-branch.mjs then plays Claude's part through the real MCP
// server; and the nurse previews, saves and shares her branch on the phone while the grid's
// Branches button counts it. Every frame waits for a settled screen: the fonts loaded, the
// pictures drawn, nothing busy, no transition running.
//
// It writes <dir>/manifest.json (the shots, their frames and the regions the camera moves to),
// <dir>/claude.json (the Claude card), and the frames as <dir>/<shot>/NNNN.png. The scratch
// database, the ids, the branch and the log of every request the pages made are in <dir>/work.
// At the end it stops the server and checks the MCP server is gone, leaving nothing running.
//
// Run `pnpm build` first. Plain Node with no dependencies of its own; it uses the container's
// Chromium (never `playwright install`; name another with JOURNEYMAPPER_E2E_CHROMIUM).

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import {
  byId,
  DESKTOP,
  joinBoxes,
  launch,
  openDevice,
  PHONE,
  RequestLog,
  scrollToHeading,
  scrollToTop,
  settle,
  Shot,
  unionBox,
  waitForPictures,
  waitUntil,
} from './capture/browser.mjs';
import { endMcp, runScript, say, startServer, stop, Stop } from './capture/processes.mjs';
import { SCENES } from './compose/timeline.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const STORY = join(HERE, 'STORY.md');
const BUILD_EXAMPLE = join(HERE, 'build-example.mjs');
const RECORD_BRANCH = join(HERE, 'record-branch.mjs');
const SERVER_MAIN = join(ROOT, 'apps', 'server', 'dist', 'main.js');
const MCP_ENTRY = join(ROOT, 'apps', 'mcp', 'dist', 'index.js');

/** The desktop for the overlay and the count, at 3×: the camera comes in closer on them. */
const SHARP = { ...DESKTOP, dpr: 3 };

/** The shots, in the order the video shows them (compose/timeline.js, SHOTS). */
const SHOT_ORDER = ['blueprint-l1', 'mystep-open', 'dictation', 'overlay', 'share', 'branches'];

/**
 * How long each frame holds, as relative weights: the composer shares each scene's play window
 * between a shot's frames by these.
 */
const HOLD = {
  open: { journeys: 0.8, journey: 0.45, roles: 0.8, good: 1.5, agents: 1.1, account: 0.9 },
  share: { preview: 1.3, saved: 0.9, confirm: 0.8, shared: 1.2 },
  branches: { before: 1, after: 1 },
};

/**
 * Where the pointer rests after a press, so no frame shows a hover: on the desktop, the empty
 * stretch of the top bar between the breadcrumb and Undo; on the phone, the page's left margin.
 */
const POINTER_REST = { desktop: { x: 780, y: 30 }, phone: { x: 4, y: 4 } };

/**
 * The phone in the share scene: My step's preview buttons, its notes and the shared branch sit at
 * the foot of the page, which can't scroll further, so the camera has to raise the phone to show
 * them. `foot` is the part of the screen from FOOT_TOP down that a raised phone shows, and each
 * share frame puts what matters in it.
 */
const FOOT_TOP = 150;

/**
 * Dictation: the account arrives in bursts of two to four words, a clause at a time, at five
 * words a second, and the whole text then holds for 1.5 s. The dictation frames' holds are these
 * seconds, so the timeline's play window for them is their total.
 */
const DICTATION = { wordsPerBurst: 3, wordsPerSecond: 5, fullHold: 1.5 };

/** Who the nurse is in My step, and the journey she picks (STORY.md). */
const ROLE = 'Call nurse';
const JOURNEY = 'A night call about a feverish baby';

/**
 * The Claude card's lines: one for each command record_branch recorded, in its order, in plain
 * words, so the card agrees with the tool's answer ("...with 6 changes..."). `says` is what the
 * tool's own line at that place must say, checked before the card is written; its lines shorten
 * long titles, so these are the titles' starts.
 */
const CHANGES = [
  {
    line: 'Adds the decision "Send babies under three months straight to the children\'s emergency department" in Assessment.',
    says: [
      "Add the decision 'Send babies under three months",
      'in Helpline and clinic, Assessment',
    ],
  },
  {
    line: 'Links "Assess the baby by phone" to the new decision.',
    says: ["Link 'Assess the baby by phone' to 'Send babies under three months"],
  },
  {
    line: 'Changes "Book a time at the night clinic": it applies to babies over three months.',
    says: ["Change 'Book a time at the night clinic'", "'Applies to babies over three months."],
  },
  {
    line: 'Changes "Look up the family\'s GP record": not available at night, and at risk.',
    says: ["Change 'Look up the family's GP record'", "'Not available at night", 'as at risk'],
  },
  {
    line: 'Changes "Offer the next free clinic time": no clinic time for babies under three months.',
    says: [
      "Change 'Offer the next free clinic time'",
      "'Offers no clinic time for a baby under three months",
    ],
  },
  {
    line: 'Renames "Go to the clinic at the booked time" to "Go straight to children\'s emergency".',
    says: [
      "Change 'Go to the clinic at the booked time'",
      "rename it 'Go straight to children's emergency'",
    ],
  },
];

// --- Small things ---------------------------------------------------------------------------------

function options() {
  const { values } = parseArgs({ options: { out: { type: 'string' } } });
  if (values.out === undefined) stop('Name the frames folder with --out <dir>.');
  return { out: resolve(values.out) };
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    return stop(`Couldn't read ${path}: ${error.message}`);
  }
}

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

/** The nurse's account, word for word from STORY.md's "The nurse's account" quote. */
function readAccount() {
  const lines = readFileSync(STORY, 'utf8').split('\n');
  const start = lines.findIndex((line) => line.startsWith("## The nurse's account"));
  if (start === -1) stop("STORY.md has no section called The nurse's account.");
  const quote = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('## ')) break;
    if (line.startsWith('>')) quote.push(line.replace(/^>\s?/, '').trim());
    else if (quote.length > 0) break;
  }
  const text = quote.join(' ').trim();
  if (text === '') stop("STORY.md's nurse's account has no quote.");
  return text;
}

/**
 * The account as dictation brings it: a clause at a time (up to a comma or a full stop), each
 * clause in bursts of two to four words, as even as they come. Each burst but the first starts
 * with its space.
 */
function dictationBursts(text) {
  const clauses = [];
  let clause = [];
  for (const word of text.split(/\s+/).filter((part) => part !== '')) {
    clause.push(word);
    if (/[.,;:?!]$/.test(word)) {
      clauses.push(clause);
      clause = [];
    }
  }
  if (clause.length > 0) clauses.push(clause);
  const bursts = [];
  for (const [c, words] of clauses.entries()) {
    const count = Math.max(1, Math.round(words.length / DICTATION.wordsPerBurst));
    const base = Math.floor(words.length / count);
    const extra = words.length % count;
    let at = 0;
    for (let i = 0; i < count; i += 1) {
      // The longer bursts come first in one clause and last in the next, for variety.
      const longer = c % 2 === 0 ? i < extra : i >= count - extra;
      const size = base + (longer ? 1 : 0);
      bursts.push(words.slice(at, at + size).join(' '));
      at += size;
    }
  }
  return bursts.map((burst, i) => (i === 0 ? burst : ` ${burst}`));
}

/** How many words a burst holds. */
function wordCount(burst) {
  return burst.split(/\s+/).filter((part) => part !== '').length;
}

/** The first sentence of the tool's answer: up to the first full stop followed by a capital. */
function firstSentence(text) {
  const trimmed = text.trim();
  const match = /^.+?\.(?=\s+[A-Z])/s.exec(trimmed);
  return (match === null ? trimmed : match[0]).replace(/\s+/g, ' ');
}

/** `GET` from the scratch server, as JSON. */
function getJson(origin, path) {
  return new Promise((done, fail) => {
    const req = request(new URL(path, origin), { method: 'GET' }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (text += chunk));
      res.on('end', () => {
        try {
          done({ status: res.statusCode ?? 0, json: JSON.parse(text) });
        } catch {
          done({ status: res.statusCode ?? 0, json: undefined });
        }
      });
    });
    req.on('error', fail);
    req.end();
  });
}

/** Waits until a locator is visible, and stops with `what` if it isn't within 30 seconds. */
async function visible(locator, what) {
  try {
    await locator.waitFor({ state: 'visible', timeout: 30_000 });
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') stop(`Waited 30 s for ${what}.`);
    throw error;
  }
}

/** Moves the pointer where it shows no hover. */
async function restMouse(page) {
  const rest = page.viewportSize().width < 600 ? POINTER_REST.phone : POINTER_REST.desktop;
  await page.mouse.move(rest.x, rest.y);
}

/**
 * Presses a control on the phone. A click, as the app hears from a tap: Chromium's emulated
 * touch leaves its grey tap highlight on the control in every later frame, which a real phone
 * fades at once. Then the pointer rests in the margin.
 */
async function press(page, locator) {
  await locator.click();
  await restMouse(page);
}

// --- The working grid -----------------------------------------------------------------------------

/** Opens the grid at level 1 and waits until it is live and its level has settled. */
async function openGrid(page, url) {
  await page.goto(url);
  await waitUntil(
    page,
    'the app to go live',
    () => document.querySelector('.jm-live--open') !== null,
  );
  await waitUntil(
    page,
    'level 1 to settle',
    () =>
      document.querySelector('.jm-canvas__layer--leaving') === null &&
      document.querySelector('.jm-canvas__layer--current')?.getAttribute('data-level') === '1',
  );
  await restMouse(page);
}

/**
 * Opens level 1 and waits until every picture is drawn and stored on the server: each drawing
 * the server didn't have (its GET answered 204) has been stored with a PUT, so every later shot
 * gets it from the server.
 */
async function drawPictures(page, url) {
  const missing = new Set();
  const stored = new Set();
  const isRender = (response) => /^\/api\/renders\/[^/]+$/.test(new URL(response.url()).pathname);
  const keyOf = (response) => new URL(response.url()).pathname.split('/').at(-1);
  const onResponse = (response) => {
    if (!isRender(response)) return;
    const method = response.request().method();
    // A drawing the server doesn't have answers 204 (B102); the page then draws it and PUTs it.
    if (method === 'GET' && response.status() === 204) missing.add(keyOf(response));
    if (method === 'PUT' && response.ok()) stored.add(keyOf(response));
  };
  page.on('response', onResponse);
  const started = Date.now();
  await openGrid(page, url);
  await waitForPictures(page, 'level 1');
  const unstored = () => [...missing].filter((key) => !stored.has(key));
  while (unstored().length > 0) {
    try {
      await page.waitForResponse(
        (response) => isRender(response) && response.request().method() === 'PUT',
        { timeout: 60_000 },
      );
    } catch {
      stop(`${unstored().length} drawings weren't stored on the server within a minute.`);
    }
  }
  page.off('response', onResponse);
  say(
    `Drew ${missing.size} pictures and stored them on the server in ` +
      `${Math.round((Date.now() - started) / 1000)} s.`,
  );
}

/** The grid's regions: the whole grid with its headers, and parts of it by DOM id. */
const CURRENT = '.jm-canvas__layer--current';

function gridRegion(page) {
  return unionBox(
    page,
    [
      `${CURRENT} .jm-grid`,
      `${CURRENT} [data-entity="stage"]`,
      `${CURRENT} [data-entity="lane"]`,
      `${CURRENT} [data-entity="cell"]`,
      `${CURRENT} [data-entity="element"]`,
      `${CURRENT} .jm-feeling-row`,
    ],
    12,
  );
}

/** Level 1 of version 1, nothing selected: the whole grid, and the parent's lane with feelings. */
async function captureBlueprint(page, out, ids) {
  const shot = new Shot(out, 'blueprint-l1', DESKTOP);
  const parent = ids.lanes.Parent;
  await waitUntil(page, 'the draft to match version 1', () =>
    document.body.textContent.includes('The draft matches version 1.'),
  );
  await shot.frame(page, 1, 'level 1');
  shot.regions.grid = await gridRegion(page);
  shot.regions['parent-lane'] = await unionBox(
    page,
    [
      `${CURRENT} ${byId(`jm-lane-${parent}`)}`,
      `${CURRENT} [id^="jm-cell-"][id$="-${parent}"]`,
      `${CURRENT} .jm-feeling-row`,
    ],
    8,
  );
  // The Feeling row's band across the grid, for the camera's move down to the curve in beat 2.
  shot.regions['feeling-row'] = await unionBox(page, [`${CURRENT} .jm-feeling-row`], 8);
  return shot;
}

/**
 * Her branch on the grid, through the app's own flow: Branches, then her branch under Yours, then
 * Overlay. Version 1 with her changes marked; the new decision and the GP record as regions.
 */
async function captureOverlay(page, out, url, ids, branch) {
  const shot = new Shot(out, 'overlay', SHARP);
  const newId = branch.ids['$send-to-emergency'];
  const gpId = ids.elements["Look up the family's GP record"];
  await openGrid(page, url);
  await page.getByRole('button', { name: /^Branches(, \d+ shared)?$/ }).click();
  const panel = page.getByRole('complementary', { name: 'Branches', exact: true });
  await visible(panel, 'the Branches panel');
  const yours = panel
    .locator('.jm-branches__group')
    .filter({ has: page.getByRole('heading', { name: 'Yours', exact: true }) });
  const item = yours.getByRole('button', { name: new RegExp(`^${ROLE} Draft\\b`) });
  await visible(item, `her draft under Yours`);
  await item.click();
  await visible(
    page.getByText(`Showing ${ROLE}'s branch over version 1.`, { exact: true }),
    'the overlay banner',
  );
  const overlay = page
    .getByRole('group', { name: 'Show the branch', exact: true })
    .getByRole('button', { name: 'Overlay', exact: true });
  await overlay.click();
  await waitUntil(
    page,
    'the overlay to mark the new decision and the GP record',
    ({ added, changed }) =>
      document
        .querySelector(`.jm-canvas__layer--current [id="jm-element-${added}"]`)
        ?.getAttribute('data-mark') === 'added' &&
      document
        .querySelector(`.jm-canvas__layer--current [id="jm-element-${changed}"]`)
        ?.getAttribute('data-mark') === 'changed' &&
      document
        .querySelector('[aria-label="Show the branch"] [aria-pressed="true"]')
        ?.textContent.trim() === 'Overlay',
    { added: newId, changed: gpId },
  );
  await restMouse(page);
  await shot.frame(page, 1, 'the overlay');
  shot.regions.grid = await gridRegion(page);
  const assessment = ids.stages.Assessment;
  const lanes = [
    ids.lanes.Parent,
    ids.lanes['Helpline and clinic'],
    ids.lanes['Behind the scenes'],
  ];
  shot.regions.assessment = await unionBox(
    page,
    [
      `${CURRENT} ${byId(`jm-stage-${assessment}`)}`,
      ...lanes.map((lane) => `${CURRENT} ${byId(`jm-cell-${assessment}-${lane}`)}`),
    ],
    8,
  );
  shot.regions['new-step'] = await unionBox(page, [`${CURRENT} ${byId(`jm-element-${newId}`)}`], 6);
  shot.regions['gp-record'] = await unionBox(page, [`${CURRENT} ${byId(`jm-element-${gpId}`)}`], 6);
  return shot;
}

/** The Branches button on the plain grid, with its count of shared branches. */
async function countFrame(page, shot, shared, what) {
  const button = page.getByRole('button', {
    name: shared === 0 ? 'Branches' : `Branches, ${shared} shared`,
    exact: true,
  });
  await visible(button, `the Branches button to say ${shared} shared`);
  await restMouse(page);
  await shot.frame(page, HOLD.branches[what], `${what} sharing`);
  const box = await unionBox(page, ['.jm-topbar button[aria-label^="Branches"]'], 0);
  shot.regions['branches-button'] =
    shot.regions['branches-button'] === undefined
      ? box
      : joinBoxes(shot.regions['branches-button'], box);
}

// --- My step on the phone --------------------------------------------------------------------------

/** Lene opens My step: the journey, By role, Call nurse, what good looks like, the account form. */
async function captureOpen(page, out, origin) {
  const shot = new Shot(out, 'mystep-open', PHONE);
  await page.goto(`${origin}/my-step`);
  const journey = page.getByRole('link', { name: new RegExp(`^${JOURNEY} Version 1$`) });
  await visible(journey, 'My step to list the journey');
  await shot.frame(page, HOLD.open.journeys, 'the journeys');

  await press(page, journey);
  const byRole = page.getByRole('button', { name: 'By role', exact: true });
  await visible(byRole, 'the choice by stage or role');
  await shot.frame(page, HOLD.open.journey, 'the journey picked');

  await press(page, byRole);
  const role = page
    .getByRole('list', { name: 'Roles', exact: true })
    .getByRole('link', { name: ROLE, exact: true });
  await visible(role, 'the roles');
  await shot.frame(page, HOLD.open.roles, 'the roles');

  await press(page, role);
  await visible(page.getByText(`Role: ${ROLE}`, { exact: true }), 'her role picked');
  await scrollToHeading(page, 'Your step');
  await shot.frame(page, HOLD.open.good, 'what good looks like');

  await scrollToHeading(page, 'Agents involved');
  await shot.frame(page, HOLD.open.agents, 'the agents involved');

  await scrollToHeading(page, 'Tell us how it really works');
  await shot.frame(page, HOLD.open.account, 'tell us how it really works');
  return shot;
}

/**
 * Her account arriving in the box a burst at a time, ending on the whole text. Each frame holds
 * for the seconds until the next burst lands at five words a second; the last holds 1.5 s.
 */
async function captureDictation(page, out, account) {
  const shot = new Shot(out, 'dictation', PHONE);
  const box = page.getByRole('textbox', { name: 'How it really works', exact: true });
  const selector = 'textarea[data-focus="account-text"]';
  const before = await unionBox(page, [selector], 0);
  const bursts = dictationBursts(account);
  const seconds = (burst) => wordCount(burst) / DICTATION.wordsPerSecond;
  await press(page, box);
  await waitUntil(
    page,
    'the text box to take the focus',
    (wanted) => document.activeElement?.matches(wanted),
    selector,
  );
  await shot.frame(page, seconds(bursts[0]), 'the empty box');
  let typed = '';
  for (const [i, burst] of bursts.entries()) {
    await page.keyboard.type(burst);
    typed += burst;
    await waitUntil(
      page,
      'the words to arrive in the box',
      (text) => document.activeElement?.value === text,
      typed,
    );
    const next = bursts[i + 1];
    const hold = next === undefined ? DICTATION.fullHold : seconds(next);
    await shot.frame(page, hold, `burst ${i + 1} of ${bursts.length}`);
  }
  shot.regions.textbox = await unionBox(page, [selector], 0);
  const moved = Object.keys(before).some((key) => before[key] !== shot.regions.textbox[key]);
  if (moved) say('The text box moved while the words came in; its region is where it ended.');
  sayPace(shot, wordCount(account), bursts.length);
  return shot;
}

/** What the timeline makes of the dictation's holds: its pace and how long the text holds. */
function sayPace(shot, words, bursts) {
  const scene = SCENES.find((candidate) => candidate.shot === shot.id);
  if (scene?.play === undefined) return;
  const total = shot.frames.reduce((sum, frame) => sum + frame.hold, 0);
  const scale = (scene.play[1] - scene.play[0]) / total;
  say(
    `Dictation: ${words} words in ${bursts} bursts, at ${(DICTATION.wordsPerSecond / scale).toFixed(1)} ` +
      `words a second in the video, the whole text holding ${(DICTATION.fullHold * scale).toFixed(2)} s.`,
  );
}

/** Saves the account with the real button, and finds it on the server: a pending branch. */
async function saveAccount(page, origin, account) {
  await press(page, page.getByRole('button', { name: 'Save my account', exact: true }));
  await visible(page.getByText(/^Saved\. Ask Claude to structure it/), 'the account to save');
  const { json } = await getJson(origin, '/api/branches?status=pending');
  const saved = (json?.branches ?? []).filter(
    (branch) => branch.authorRole === ROLE && branch.account?.text === account,
  );
  if (saved.length !== 1)
    stop(`Expected her one pending account on the server, found ${saved.length}.`);
  say(`Saved the nurse's account in My step (branch ${saved[0].id}).`);
  return saved[0].id;
}

/** Her draft's preview, then Save privately, then Share and its confirmation, then shared. */
async function captureShare(page, out, branch) {
  const shot = new Shot(out, 'share', PHONE);
  const item = page.locator(`li[data-branch="${branch.branchId}"]`);
  await visible(item.getByText('Draft', { exact: true }), 'her account to become a draft');
  await press(page, item.getByRole('button', { name: 'Preview', exact: true }));
  const preview = page.getByRole('region', { name: 'Your branch over version 1', exact: true });
  await visible(preview, 'the preview');
  await waitUntil(
    page,
    'the preview to list what changes',
    (count) => document.querySelectorAll('.jm-mystep-lines li').length === count,
    branch.lines.length,
  );
  await settle(page, 'the preview');
  // From "What changes": the numbered lines are what she reads to check it, down to the buttons.
  await scrollToTop(page, '.jm-mystep-preview .jm-mystep-preview__subheading', FOOT_TOP);
  await shot.frame(page, HOLD.share.preview, 'the preview');

  await press(page, preview.getByRole('button', { name: 'Save privately', exact: true }));
  await visible(
    page.getByText('Saved privately. Only you can see it.', { exact: true }),
    'the branch to save privately',
  );
  await visible(item.getByText('Private', { exact: true }), 'the branch to say Private');
  // The buttons and the note under them, with the last lines above.
  await scrollToTop(page, '.jm-mystep-preview .jm-mystep-actions', FOOT_TOP + 240);
  await shot.frame(page, HOLD.share.saved, 'saved privately');

  await press(page, preview.getByRole('button', { name: 'Share', exact: true }));
  const dialog = page.getByRole('dialog', { name: 'Share this branch' });
  await visible(dialog, 'the question before sharing');
  await shot.frame(page, HOLD.share.confirm, 'the question');

  await press(page, dialog.getByRole('button', { name: 'Share branch', exact: true }));
  await visible(
    page.getByText('Shared. It shows your role, not your name.', { exact: true }),
    'the branch to be shared',
  );
  await visible(item.getByText('Shared', { exact: true }), 'the branch to say Shared');
  // My branches is the last part of the page, so it can't rise above the foot of the screen.
  await scrollToTop(page, `li[data-branch="${branch.branchId}"]`);
  await shot.frame(page, HOLD.share.shared, 'shared');
  // Not one of the timeline's regions yet: the camera needs it to show these frames (FOOT_TOP).
  shot.regions.foot = { x: 0, y: FOOT_TOP, w: PHONE.width, h: PHONE.height - FOOT_TOP };
  return shot;
}

// --- Claude's part ----------------------------------------------------------------------------------

/** Runs record-branch.mjs on her account, and checks the branch it recorded. */
async function recordBranch(origin, work, branchId) {
  const file = join(work, 'branch.json');
  const { stdout } = await runScript(
    RECORD_BRANCH,
    ['--server', origin, '--branch', branchId, '--out', file],
    'record-branch.mjs',
  );
  await endMcp(MCP_ENTRY, origin);
  const result = readJson(file);
  if (result.branchId !== branchId || typeof result.ids?.['$send-to-emergency'] !== 'string') {
    stop(`record-branch.mjs recorded something else: ${JSON.stringify(result)}`);
  }
  const lines = Array.isArray(result.lines) ? result.lines.map((line) => String(line.text)) : [];
  if (lines.length !== CHANGES.length) {
    stop(
      `record_branch recorded ${lines.length} lines, not ${CHANGES.length}:\n  ${lines.join('\n  ')}`,
    );
  }
  for (const [i, change] of CHANGES.entries()) {
    for (const words of change.says) {
      if (!lines[i].includes(words)) {
        stop(`record_branch's line ${i + 1} doesn't say "${words}":\n  ${lines[i]}`);
      }
    }
  }
  say(`Claude recorded the branch through MCP: ${lines.length} lines.`);
  return { ...result, lines, answer: firstSentence(stdout) };
}

/** claude.json: the tool, her words as saved, its six lines, and the tool's reply sentence. */
async function claudeCard(origin, branch) {
  const { json } = await getJson(origin, `/api/branches/${branch.branchId}`);
  const text = json?.branch?.account?.text;
  if (typeof text !== 'string' || text === '') stop('The server has no account on her branch.');
  return {
    tool: 'record_branch',
    account: text,
    changes: CHANGES.map((change) => change.line),
    answer: branch.answer,
  };
}

// --- Main -------------------------------------------------------------------------------------------

async function main() {
  const { out } = options();
  const work = join(out, 'work');
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  for (const file of ['manifest.json', 'claude.json']) rmSync(join(out, file), { force: true });
  const account = readAccount();
  const started = Date.now();

  let server = null;
  let browser = null;
  let log = null;
  const end = async () => {
    await browser?.close().catch(() => undefined);
    browser = null;
    await server?.stop();
  };
  const interrupted = () => void end().then(() => process.exit(130));
  process.once('SIGINT', interrupted);
  process.once('SIGTERM', interrupted);

  try {
    server = await startServer(SERVER_MAIN, join(work, 'demo.sqlite'));
    const origin = server.url;
    say(`Started a scratch server at ${origin}.`);
    const idsFile = join(work, 'ids.json');
    await runScript(BUILD_EXAMPLE, ['--server', origin, '--out', idsFile], 'build-example.mjs');
    const ids = readJson(idsFile);
    say(`Built the example and released version 1 (${ids.versionId}).`);
    const gridUrl = `${origin}/?level=1&service=${ids.serviceId}&journey=${ids.journeyId}`;

    log = new RequestLog(origin);
    browser = await launch(ROOT);
    const desk = await openDevice(browser, DESKTOP, log);
    const sharp = await openDevice(browser, SHARP, log);
    const phone = await openDevice(browser, PHONE, log);

    await drawPictures(desk, gridUrl);
    const shots = new Map();
    shots.set('blueprint-l1', await captureBlueprint(desk, out, ids));
    shots.set('mystep-open', await captureOpen(phone, out, origin));
    shots.set('dictation', await captureDictation(phone, out, account));
    const pendingId = await saveAccount(phone, origin, account);

    const branch = await recordBranch(origin, work, pendingId);
    writeJson(join(out, 'claude.json'), await claudeCard(origin, branch));

    shots.set('overlay', await captureOverlay(sharp, out, gridUrl, ids, branch));
    const branches = new Shot(out, 'branches', SHARP);
    await openGrid(sharp, gridUrl);
    await countFrame(sharp, branches, 0, 'before');
    shots.set('share', await captureShare(phone, out, branch));
    // The same grid, still open: the app is live, so the count goes up by itself.
    await countFrame(sharp, branches, 1, 'after');
    shots.set('branches', branches);

    writeJson(join(out, 'manifest.json'), {
      shots: SHOT_ORDER.map((id) => shots.get(id).entry()),
    });
    await end();

    const outside = log.outside();
    const frames = SHOT_ORDER.map((id) => `${id} ${shots.get(id).frames.length}`).join(', ');
    process.stdout.write(
      [
        `Frames: ${out}`,
        `  ${frames}`,
        `  manifest.json and claude.json beside them; the scratch database in ${work}`,
        `Requests: ${log.requests.length} (${log.summary()}); ` +
          (outside.length === 0 ? 'none outside 127.0.0.1.' : `${outside.length} outside!`),
        `Took ${Math.round((Date.now() - started) / 1000)} s; the server is stopped.`,
      ]
        .join('\n')
        .concat('\n'),
    );
    if (log.errors.length > 0) say(`The pages reported:\n  ${log.errors.join('\n  ')}`);
    if (outside.length > 0) {
      stop(
        `The pages asked for something outside ${origin}:\n  ${outside.map((r) => r.url).join('\n  ')}`,
      );
    }
  } finally {
    await end();
    if (log !== null) {
      const { origin, requests, refused, errors } = log;
      writeJson(join(work, 'requests.json'), { origin, requests, refused, errors });
    }
    process.off('SIGINT', interrupted);
    process.off('SIGTERM', interrupted);
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!existsSync(join(ROOT, 'apps', 'web', 'dist', 'index.html'))) {
    say("The web app isn't built. Run pnpm build first.");
    process.exitCode = 1;
  } else {
    main().catch((error) => {
      say(error instanceof Stop ? error.message : (error.stack ?? String(error)));
      process.exitCode = 1;
    });
  }
}
