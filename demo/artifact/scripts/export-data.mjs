/* global document */
// Exports the hosted demo's data from the real app (demo/artifact/README.md): the night-helpline
// journey's version 1, exactly as the server holds it, and the drawings of its pictures.
//
//   node demo/artifact/scripts/export-data.mjs [--work <dir>]
//
// It starts the built server on a new scratch database with no seed, on 127.0.0.1, builds the
// example with demo/linkedin/build-example.mjs (STORY.md), and reads version 1 from
// `GET /api/state`. Then it opens level 1 in the container's Chromium so the app draws the seven
// pictures and stores them on the server, and fetches each drawing from `/api/renders/<key>` in
// the framing level 1 gives its card (a frame in the person lane, a thumbnail elsewhere), with the
// key worked out as the app's SVG export works it out.
//
// It writes demo/artifact/data/night-helpline.json and demo/artifact/pictures/*.png, and stops the
// server. Run `pnpm build` first (the server, the web app, the model and the picture kit); the
// pages it opens may reach nothing but the scratch server.

import { Buffer } from 'node:buffer';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { URL, fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import {
  DESKTOP,
  launch,
  openDevice,
  RequestLog,
  waitForPictures,
  waitUntil,
} from '../../linkedin/capture/browser.mjs';
import { runScript, say, startServer, stop, Stop } from '../../linkedin/capture/processes.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEMO = resolve(HERE, '..');
const ROOT = resolve(DEMO, '..', '..');
const SERVER_MAIN = join(ROOT, 'apps', 'server', 'dist', 'main.js');
const BUILD_EXAMPLE = join(ROOT, 'demo', 'linkedin', 'build-example.mjs');
const DATA_FILE = join(DEMO, 'data', 'night-helpline.json');
const PICTURES = join(DEMO, 'pictures');

/** A short, readable name for each pictured step's file, by its title in STORY.md. */
const PICTURE_NAMES = {
  'Notice the baby is hot and crying': 'notice',
  'Call the helpline': 'call',
  "Answer the nurse's questions": 'questions',
  'Go to the clinic at the booked time': 'clinic',
  'Settle back at home': 'settle',
  'Assess the baby by phone': 'assess',
  'Examine the baby': 'examine',
};

async function loadBuilt() {
  try {
    const [model, kit] = await Promise.all([
      import(pathToFileURL(join(ROOT, 'packages/model/dist/index.js')).href),
      import(pathToFileURL(join(ROOT, 'packages/scenes/dist/recipe/index.js')).href),
    ]);
    return { model, kit };
  } catch (error) {
    return stop(`The model and the picture kit aren't built (${error.message}). Run pnpm build.`);
  }
}

/** One GET to the scratch server: the status and the body as a Buffer. */
function get(base, path) {
  return new Promise((done, fail) => {
    const req = request(new URL(path, base), { method: 'GET' }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => done({ status: res.statusCode ?? 0, body: Buffer.concat(chunks) }));
    });
    req.on('error', fail);
    req.end();
  });
}

/**
 * The render key of a step's scene in a framing, as apps/web/src/export/pictures.ts works it out:
 * the recipe, the cast members it names, the framing and the expression its feeling gives.
 */
async function sceneKey(kit, snapshot, element, framing) {
  const picture = element.picture;
  if (picture?.kind !== 'scene') return null;
  const cast = Object.values(snapshot.cast ?? {});
  if (kit.validateRecipe(picture.recipe, cast).length > 0) return null;
  const named = new Set(picture.recipe.people.map((person) => person.who));
  const expression =
    element.feeling === undefined ? undefined : kit.expressionFor(element.feeling.score);
  return kit.renderKey({
    recipe: picture.recipe,
    cast: cast.filter((member) => named.has(member.id)),
    framing,
    ...(expression === undefined ? {} : { expression }),
  });
}

/** Opens level 1 and waits until every picture is drawn and stored on the server. */
async function drawPictures(page, url) {
  const missing = new Set();
  const stored = new Set();
  const isRender = (response) => /^\/api\/renders\/[^/]+$/.test(new URL(response.url()).pathname);
  const keyOf = (response) => new URL(response.url()).pathname.split('/').at(-1);
  page.on('response', (response) => {
    if (!isRender(response)) return;
    const method = response.request().method();
    if (method === 'GET' && response.status() === 204) missing.add(keyOf(response));
    if (method === 'PUT' && response.ok()) stored.add(keyOf(response));
  });
  await page.goto(url);
  await waitUntil(page, 'the app to go live', () => document.querySelector('.jm-live--open'));
  await waitUntil(
    page,
    'level 1',
    () => document.querySelector('.jm-canvas__layer--current')?.getAttribute('data-level') === '1',
  );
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
  say(`The app drew ${missing.size} pictures and stored them on the server.`);
}

async function main() {
  const { values } = parseArgs({ options: { work: { type: 'string' } } });
  const work = values.work ?? mkdtempSync(join(tmpdir(), 'jm-artifact-'));
  mkdirSync(work, { recursive: true });
  const { model, kit } = await loadBuilt();

  let server;
  let browser;
  try {
    server = await startServer(SERVER_MAIN, join(work, 'demo.sqlite'));
    const origin = server.url;
    say(`Started a scratch server at ${origin}.`);
    const idsFile = join(work, 'ids.json');
    await runScript(BUILD_EXAMPLE, ['--server', origin, '--out', idsFile], 'build-example.mjs');
    const ids = JSON.parse(readFileSync(idsFile, 'utf8'));

    const answer = await get(origin, '/api/state');
    if (answer.status !== 200) stop(`GET /api/state answered ${answer.status}.`);
    const { state } = JSON.parse(answer.body.toString('utf8'));
    const version = Object.values(state.versions).find((v) => v.journeyId === ids.journeyId);
    if (version === undefined) stop('The server holds no version of the journey.');
    const journey = state.journeys[ids.journeyId];
    const service = state.services[ids.serviceId];
    const { snapshot } = version;
    say(`Read version ${version.number} of "${snapshot.journey.name}".`);

    const log = new RequestLog(origin);
    browser = await launch(ROOT);
    const page = await openDevice(browser, DESKTOP, log);
    await drawPictures(
      page,
      `${origin}/?level=1&service=${ids.serviceId}&journey=${ids.journeyId}`,
    );
    const outside = log.outside();
    if (outside.length > 0) {
      stop(`The app asked for ${outside.length} things outside the scratch server.`);
    }

    // The framing each card gets at level 1, as the SVG export draws it.
    const layout = model.layoutGrid(snapshot, { metrics: model.LEVEL_METRICS[1] });
    rmSync(PICTURES, { recursive: true, force: true });
    mkdirSync(PICTURES, { recursive: true });
    const pictures = {};
    for (const card of layout.cards) {
      const element = snapshot.elements[card.elementId];
      if (card.picture === undefined || element?.picture === undefined) continue;
      const key = await sceneKey(kit, snapshot, element, card.picture.kind);
      if (key === null) stop(`The kit can't draw the picture of "${element.title}".`);
      const drawing = await get(origin, `/api/renders/${key}`);
      if (drawing.status !== 200) {
        stop(`The drawing of "${element.title}" isn't on the server (${drawing.status}).`);
      }
      const name = PICTURE_NAMES[element.title] ?? element.id.toLowerCase();
      const file = `${name}-${card.picture.kind}.png`;
      writeFileSync(join(PICTURES, file), drawing.body);
      pictures[element.id] = `pictures/${file}`;
      say(`Saved ${file} (${Math.round(drawing.body.length / 1024)} KB).`);
    }

    const data = {
      about:
        'The night-helpline example (demo/linkedin/STORY.md), version 1 as the real app holds ' +
        'it. Written by demo/artifact/scripts/export-data.mjs; rerun it rather than editing.',
      exportedAt: new Date().toISOString(),
      serviceName: service.name,
      journeyName: snapshot.journey.name,
      version: {
        id: version.id,
        number: version.number,
        note: version.note,
        releasedAt: version.releasedAt,
      },
      snapshot,
      records: journey.records,
      pictures,
    };
    mkdirSync(dirname(DATA_FILE), { recursive: true });
    writeFileSync(DATA_FILE, `${JSON.stringify(data, null, 2)}\n`);
    const files = readdirSync(PICTURES).length;
    say(`Wrote ${DATA_FILE} and ${files} pictures.`);
  } finally {
    await browser?.close().catch(() => undefined);
    await server?.stop();
    if (values.work === undefined) rmSync(work, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (error) {
  if (error instanceof Stop) {
    say(error.message);
    process.exit(1);
  }
  throw error;
}
