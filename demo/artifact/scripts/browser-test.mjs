/* global window, document, setTimeout, queueMicrotask, Image */
// The hosted demo's browser test (demo/artifact/README.md), in the container's Chromium:
//
//   node demo/artifact/build.mjs && node demo/artifact/scripts/browser-test.mjs --shots <dir>
//
// It serves dist/ on 127.0.0.1, wrapped in the skeleton the Artifact adds at publish, and injects a
// stub `window.claude` before the page's script, as a claude.ai viewer would:
//
// - `use("dictation")` gives a fake that speaks the nurse's account (STORY.md) in partial and final
//   phrases;
// - `use("sample")` gives a fake whose `json()` calls the page's `check_branch` tool once with a
//   broken branch, then with STORY.md's branch, and answers with STORY.md's branch;
// - a second run has `json()` answer with the broken branch first, for the error and Try again;
// - a third run has `use()` give `null` for both: the page still works by typing, and says Claude
//   isn't available.
//
// Each step is screenshotted at 1440 × 900 and at 390 × 844 into --shots. Every request the pages
// make is logged; anything but the page's own files and Google Fonts fails the test. Google Fonts'
// requests are answered here with the same faces from the web app's own font files, so the test
// needs no network and still shows the page in its fonts.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { launch } from '../../linkedin/capture/browser.mjs';
import {
  brokenBranch,
  brokenDeskRecipe,
  nightDeskRecipe,
  PARENT_ACCOUNT,
  PARENT_STEPS,
  parentBranch,
  parentRecipes,
  storyBranch,
} from '../test/story-branch.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEMO = resolve(HERE, '..');
const ROOT = resolve(DEMO, '..', '..');
const DIST = join(DEMO, 'dist');
const DATA = JSON.parse(readFileSync(join(DEMO, 'data', 'night-helpline.json'), 'utf8'));
const FONTS = join(ROOT, 'apps', 'web', 'node_modules', '@fontsource');

const ACCOUNT =
  "On paper I book a time at the night clinic. But a baby under three months with a fever goes straight to children's emergency. That's the rule. And at night I can't open the GP record, so I ask the parents everything again. The booking agent keeps offering clinic times I can't use.";

const DEVICES = [
  { name: 'desktop', width: 1440, height: 900, dpr: 1 },
  { name: 'phone', width: 390, height: 844, dpr: 2, isMobile: true, hasTouch: true },
];

const ALLOWED_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

/** The step STORY.md's branch adds, which gets a picture. */
const NEW_STEP = "Send babies under three months straight to the children's emergency department";

/** How long a picture may take: SwiftShader draws without a GPU, in 15 to 30 s or so. */
const DRAW_WAIT_MS = 180_000;

function say(line) {
  process.stderr.write(`${line}\n`);
}

const failures = [];
function check(ok, what) {
  if (ok) {
    say(`  ok    ${what}`);
  } else {
    say(`  FAIL  ${what}`);
    failures.push(what);
  }
}

// --- Serving dist/ as the Artifact does --------------------------------------------------------

/** The skeleton the Artifact wraps a page in at publish (the Artifact tool's page contract). */
function wrapped(page) {
  return (
    '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
    '<style>:root{color-scheme:light;padding-top:env(safe-area-inset-top,0px);' +
    'padding-bottom:env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui,sans-serif}' +
    'img{max-width:100%}[hidden]{display:none!important}</style></head><body>' +
    `${page}</body></html>`
  );
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.png': 'image/png' };

function serve() {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    const file = normalize(join(DIST, path === '/' ? 'index.html' : path));
    if (!file.startsWith(DIST)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const body = readFileSync(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
      res.end(extname(file) === '.html' ? wrapped(body.toString('utf8')) : body);
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((done) => {
    server.listen(0, '127.0.0.1', () => {
      done({ server, origin: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

// --- Google Fonts, answered from the web app's own font files -----------------------------------

const FACES = [
  ['Libre Franklin', 'normal', 400, 'libre-franklin/files/libre-franklin-latin-400-normal.woff2'],
  ['Libre Franklin', 'normal', 500, 'libre-franklin/files/libre-franklin-latin-500-normal.woff2'],
  ['Libre Franklin', 'normal', 600, 'libre-franklin/files/libre-franklin-latin-600-normal.woff2'],
  ['Libre Franklin', 'normal', 700, 'libre-franklin/files/libre-franklin-latin-700-normal.woff2'],
  ['Lora', 'normal', 400, 'lora/files/lora-latin-400-normal.woff2'],
  ['Lora', 'italic', 400, 'lora/files/lora-latin-400-italic.woff2'],
  ['Geist Mono', 'normal', 400, 'geist-mono/files/geist-mono-latin-400-normal.woff2'],
  ['Geist Mono', 'normal', 500, 'geist-mono/files/geist-mono-latin-500-normal.woff2'],
];

const FONT_CSS = FACES.map(
  ([family, style, weight, file]) =>
    `@font-face{font-family:'${family}';font-style:${style};font-weight:${weight};font-display:swap;src:url(https://fonts.gstatic.com/test/${file}) format('woff2')}`,
).join('\n');

// --- The stub `window.claude` ---------------------------------------------------------------------

/**
 * Runs in the page before its script. `mode` is "full", "broken-first" or "none". The fakes keep
 * what happened on `window.__stub` for the test to read. With `noDraw`, the page has no
 * OffscreenCanvas, so a picture can't be drawn.
 */
function installStub({ mode, account, good, broken, recipe, recipes, brokenRecipe, noDraw }) {
  const log = {
    checks: [],
    calls: 0,
    answered: 0,
    prompts: [],
    started: 0,
    pictureCalls: 0,
    recipeChecks: [],
  };
  window.__stub = log;
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  if (noDraw) {
    Object.defineProperty(window, 'OffscreenCanvas', { value: undefined, configurable: true });
  }

  const dictation = (() => {
    const handlers = { partial: new Set(), final: new Set(), state: new Set() };
    let current = 'idle';
    let run = 0;
    const emit = (kind, event) => handlers[kind].forEach((handler) => handler(event));
    const setState = (state, reason) => {
      current = state;
      emit('state', reason === undefined ? { state } : { state, reason });
    };
    const phrases = account.match(/[^.]+\./g).map((phrase) => phrase.trim());
    async function speak(id) {
      for (const [index, phrase] of phrases.entries()) {
        const words = phrase.split(' ');
        for (let count = 1; count <= words.length; count += 1) {
          if (run !== id || current !== 'listening') return;
          emit('partial', { text: words.slice(0, count).join(' ') });
          await wait(window.__stubWordMs ?? 90);
        }
        emit('partial', { text: '' });
        emit('final', { text: index === 0 ? phrase : ` ${phrase}` });
      }
      log.spoken = true;
    }
    return Object.freeze({
      start() {
        log.started += 1;
        if (current !== 'idle') return Promise.resolve();
        run += 1;
        const id = run;
        setState('starting');
        return wait(150).then(() => {
          setState('listening');
          void speak(id);
        });
      },
      async stop() {
        if (current === 'idle') return;
        run += 1;
        setState('finishing');
        await wait(100);
        setState('idle', 'stopped');
      },
      active: () => current !== 'idle',
      onPartial(handler) {
        handlers.partial.add(handler);
        return () => handlers.partial.delete(handler);
      },
      onFinal(handler) {
        handlers.final.add(handler);
        return () => handlers.final.delete(handler);
      },
      onState(handler) {
        handlers.state.add(handler);
        if (current !== 'idle') queueMicrotask(() => handler({ state: current }));
        return () => handlers.state.delete(handler);
      },
    });
  })();

  function sample() {
    return Promise.reject({ code: 'invalid_request', message: 'The page should use json().' });
  }
  sample.limits = () => Promise.resolve({ maxPromptBytes: 262144, tools: { maxCount: 8 } });
  sample.json = async (input, options = {}) => {
    if (typeof input === 'string' && input.includes('Write the scene recipe for its picture.')) {
      // A picture for the step the branch adds: one check with a broken recipe, then a good one.
      log.pictureCalls += 1;
      log.picturePrompt = input;
      log.pictureOptions = {
        tools: (options.tools ?? []).map((tool) => tool.name),
        cache: options.cache,
      };
      await wait(800);
      // The step's own recipe when the run gives one by title, else the nurse's desk scene.
      const title = Object.keys(recipes ?? {}).find((name) =>
        input.includes(`THE STEP\n{"title":${JSON.stringify(name)}`),
      );
      const answer = title === undefined ? recipe : recipes[title];
      const check = (options.tools ?? []).find((tool) => tool.name === 'check_recipe');
      if (check !== undefined) {
        log.recipeChecks.push(await check.execute({ recipe: brokenRecipe }, {}));
        log.recipeChecks.push(await check.execute({ recipe: answer }, {}));
      }
      await wait(600);
      if (options.signal?.aborted) throw { code: 'cancelled', message: 'Stopped' };
      return {
        recipe: answer,
        description: answer.description,
      };
    }
    log.calls += 1;
    log.prompts.push(input);
    log.options = { tools: (options.tools ?? []).map((tool) => tool.name), cache: options.cache };
    const tool = (options.tools ?? []).find((candidate) => candidate.name === 'check_branch');
    if (typeof input !== 'string' || !input.includes(account.slice(0, 40))) {
      throw { code: 'invalid_request', message: 'The prompt lacks the account.' };
    }
    await wait(1200);
    if (options.signal?.aborted) throw { code: 'cancelled', message: 'Stopped' };
    options.onText?.({ text: 'Checking the branch.', delta: 'Checking the branch.' });
    if (tool !== undefined) {
      log.checks.push(await tool.execute({ commands: broken }, { signal: options.signal }));
      await wait(1500);
      log.checks.push(await tool.execute({ commands: good }, { signal: options.signal }));
      await wait(800);
    }
    if (options.signal?.aborted) throw { code: 'cancelled', message: 'Stopped' };
    const answer = mode === 'broken-first' && log.answered === 0 ? broken : good;
    log.answered += 1;
    return {
      commands: answer,
      summary:
        "Your branch sends babies under three months straight to children's emergency, and marks the GP record as at risk at night.",
    };
  };

  window.claude = Object.freeze({
    use(name) {
      if (mode === 'none') return Promise.resolve(null);
      if (name === 'dictation') return Promise.resolve(dictation);
      if (name === 'sample') return Promise.resolve(sample);
      return Promise.resolve(null);
    },
  });
}

// --- Driving the page -----------------------------------------------------------------------------

async function open(browser, device, origin, mode, log, options = {}, noDraw = false, stub = {}) {
  const context = await browser.newContext({
    ...options,
    viewport: { width: device.width, height: device.height },
    deviceScaleFactor: device.dpr,
    isMobile: device.isMobile === true,
    hasTouch: device.hasTouch === true,
    locale: 'en-GB',
  });
  await context.route('https://fonts.googleapis.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/css', body: FONT_CSS }),
  );
  await context.route('https://fonts.gstatic.com/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/test\//, '');
    try {
      return route.fulfill({
        status: 200,
        contentType: 'font/woff2',
        body: readFileSync(join(FONTS, path)),
      });
    } catch {
      return route.fulfill({ status: 404 });
    }
  });
  context.on('request', (request) => log.push({ device: device.name, mode, url: request.url() }));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.addInitScript(installStub, {
    mode,
    account: ACCOUNT,
    good: storyBranch(DATA.snapshot),
    broken: brokenBranch(DATA.snapshot),
    recipe: nightDeskRecipe(DATA.snapshot),
    brokenRecipe: brokenDeskRecipe(DATA.snapshot),
    noDraw,
    ...stub,
  });
  await page.goto(`${origin}/`);
  await page.waitForFunction(() => document.querySelector('#bp-canvas svg') !== null);
  await page.evaluate(() => document.fonts.ready);
  // Every picture drawn before the first shot.
  await page.waitForFunction(() =>
    [...document.querySelectorAll('#bp-canvas image')].every((image) => {
      const href = image.getAttribute('href') ?? '';
      return href.startsWith('pictures/');
    }),
  );
  await page.waitForTimeout(400);
  return { context, page, errors };
}

async function shot(page, dir, device, name, options = {}) {
  const file = join(dir, `${device.name}-${name}.png`);
  await page.screenshot({ path: file, ...options });
  say(`  shot  ${file}`);
}

async function runFull(browser, device, origin, dir, log) {
  say(`\n${device.name}: the whole flow, with dictation and Claude`);
  const { context, page, errors } = await open(browser, device, origin, 'full', log);
  check(await page.locator('#bp-canvas svg').isVisible(), 'the blueprint shows at once');
  check((await page.locator('#bp-canvas image').count()) === 7, 'the seven pictures are drawn');
  const pictures = await page.evaluate(() =>
    Promise.all(
      [...document.querySelectorAll('#bp-canvas image')].map(
        (image) =>
          new Promise((done) => {
            const probe = new Image();
            probe.onload = () => done(probe.naturalWidth > 0);
            probe.onerror = () => done(false);
            probe.src = image.getAttribute('href');
          }),
      ),
    ),
  );
  check(pictures.every(Boolean), 'every picture loads from pictures/');
  check(
    (await page.locator('#roles input').count()) === 5,
    'the role picker offers the five roles of version 1',
  );
  check(await page.locator('#mic').isVisible(), 'the mic shows when dictation is there');
  check(await page.locator('#turn').isEnabled(), 'Turn it into a branch is ready');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  check(overflow <= 0, `no sideways page scroll (${overflow} px)`);
  await shot(page, dir, device, '1-open');
  if (device.name === 'phone') await shot(page, dir, device, '1-open-full', { fullPage: true });

  await page.getByRole('radio', { name: 'Call nurse' }).click();
  await page.locator('#brief').waitFor({ state: 'visible' });
  check(
    (await page.locator('#brief').textContent()).includes(
      'Answered within three minutes, by a nurse.',
    ),
    "the brief shows What good looks like for the nurse's stages",
  );
  await page.locator('#brief').scrollIntoViewIfNeeded();
  await shot(page, dir, device, '2-role-chosen');

  await page.locator('#mic').scrollIntoViewIfNeeded();
  await page.locator('#mic').click();
  await page.waitForFunction(() => document.querySelector('#account').value.includes('rule.'));
  await page.waitForFunction(() => document.querySelector('#partial').textContent.length > 8);
  check(
    (await page.locator('#mic-label').textContent()) === 'Stop',
    'the mic says Stop while listening',
  );
  check(
    (await page.locator('#mic-note').textContent()) === 'Speech is turned into text by claude.ai.',
    'the dictation note shows',
  );
  await page.locator('#account').scrollIntoViewIfNeeded();
  await shot(page, dir, device, '3-dictating');
  await page.waitForFunction(() => window.__stub.spoken === true);
  await page.locator('#mic').click();
  await page.waitForFunction(() => document.querySelector('#mic-label').textContent === 'Speak');
  check(
    (await page.locator('#account').inputValue()) === ACCOUNT,
    'the account arrives word for word',
  );

  await page.locator('#turn').click();
  await page.waitForFunction(() =>
    /check/i.test(document.querySelector('#working-text').textContent),
  );
  check(await page.locator('#working').isVisible(), 'progress shows while Claude works');
  await page.locator('#working').scrollIntoViewIfNeeded();
  await shot(page, dir, device, '4-claude-working');

  await page.locator('#result').waitFor({ state: 'visible', timeout: 20_000 });
  const stub = await page.evaluate(() => window.__stub);
  check(stub.calls === 1, 'one sample.json call for the branch');
  check(
    stub.options.cache === false && stub.options.tools.includes('check_branch'),
    'the call offers check_branch, uncached',
  );
  check(
    stub.checks[0].startsWith('The branch has 1 problem') &&
      stub.checks[0].includes('Command 4 (updateElement)'),
    'check_branch reports the broken command',
  );
  check(stub.checks[1].startsWith('ok.'), 'check_branch says ok to the fixed branch');
  const lines = await page.locator('#result-lines li').allTextContents();
  check(lines.length === 6, `My step lists six lines (${lines.length})`);
  check(lines[0].startsWith('Add the decision'), 'the first line adds the decision');
  check(
    !(await page.locator('#view-branch').isEnabled()),
    'the blueprint has no branch view before sharing',
  );
  check(
    (await page.locator('#picture-notes').textContent()).startsWith(
      `Claude is sketching a picture for '${NEW_STEP}'`,
    ),
    'a picture for the new step is under way, after the branch shows',
  );
  const sketchStarted = Date.now();
  await page.waitForTimeout(800); // the scroll to the branch settles
  await shot(page, dir, device, '5-changes');

  await page.locator('#share').click();
  await page.waitForFunction(
    () => document.querySelector('#view-branch').getAttribute('aria-pressed') === 'true',
  );
  const tags = await page
    .locator('#bp-canvas .jmd-tag')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-mark')));
  check(
    tags.filter((mark) => mark === 'added').length === 1 &&
      tags.filter((mark) => mark === 'changed').length === 4,
    `the grid marks 1 New and 4 Changed (${tags.join(', ')})`,
  );
  const svgText = await page.locator('#bp-canvas svg').textContent();
  check(svgText.includes('At risk'), 'the GP record card says At risk');
  check(
    svgText.includes("Go straight to children's") || svgText.includes('Go straight'),
    'the renamed step shows',
  );
  check(
    (await page.locator('#bp-status').textContent()).includes('1 new step and 4 changed steps'),
    'the status says what is marked',
  );
  // The picture: Claude's recipe, the kit's check, then the drawing in the page's worker.
  await page.waitForFunction(
    () => /^(Drew|Couldn't)/.test(document.querySelector('#picture-notes li')?.textContent ?? ''),
    null,
    { timeout: DRAW_WAIT_MS },
  );
  const note = await page.locator('#picture-notes li').first().textContent();
  check(note === `Drew a picture for '${NEW_STEP}'.`, `the picture is drawn (${note})`);
  say(`        drawn ${Math.round((Date.now() - sketchStarted) / 1000)} s after the branch showed`);
  const after = await page.evaluate(() => window.__stub);
  check(after.pictureCalls === 1, 'one sample.json call for the picture');
  check(
    after.pictureOptions.cache === false && after.pictureOptions.tools.includes('check_recipe'),
    'the picture call offers check_recipe, uncached',
  );
  check(
    after.recipeChecks[0].startsWith("The kit can't draw this recipe") &&
      after.recipeChecks[0].includes('telephone'),
    'check_recipe reports the prop the kit lacks',
  );
  check(
    after.recipeChecks[1].startsWith('You have had your one check'),
    'check_recipe answers once only',
  );
  const lene = Object.values(DATA.snapshot.cast).find((member) => member.name === 'Lene');
  check(
    after.picturePrompt.includes(lene.id) &&
      after.picturePrompt.includes('Night unless the step says otherwise') &&
      after.picturePrompt.includes('"title":"Assess the baby by phone"'),
    "the picture prompt carries the cast's ids, the night hint and a neighbour's recipe",
  );
  const hrefs = await page
    .locator('#bp-canvas image')
    .evaluateAll((images) => images.map((image) => image.getAttribute('href')));
  check(
    hrefs.length === 8 && hrefs.filter((href) => href.startsWith('blob:')).length === 1,
    `the new card shows its drawn picture (${hrefs.length} pictures)`,
  );
  const drawn = await page.locator('#bp-canvas image[href^="blob:"]').evaluate(
    (image) =>
      new Promise((done) => {
        const probe = new Image();
        probe.onload = () => done(`${probe.naturalWidth}x${probe.naturalHeight}`);
        probe.onerror = () => done('none');
        probe.src = image.getAttribute('href');
      }),
  );
  check(drawn === '192x192', `the drawing is a thumbnail, as the card's lane gives (${drawn})`);
  const withPicture = await page.locator('#result-lines li').allTextContents();
  check(
    withPicture.length === 7 &&
      withPicture[1].startsWith(`Draw a picture for '${NEW_STEP.slice(0, 20)}`),
    'My step lists the picture as a change of the branch',
  );
  const marksAfter = await page
    .locator('#bp-canvas .jmd-tag')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-mark')));
  check(marksAfter.length === 5, 'the marks stay as they were');
  await page.waitForTimeout(600);
  await shot(page, dir, device, '6-shared-overlay');
  if (device.name === 'desktop') {
    await page.locator('#zoom').click();
    await page.locator('#bp-canvas').evaluate((canvas) => canvas.scrollTo(560, 120));
    await page.waitForTimeout(300);
    await shot(page, dir, device, '6b-overlay-zoomed');
    await page.locator('#zoom').click();
  }
  await page.locator('#view-plan').click();
  check(
    (await page.locator('#bp-canvas .jmd-tag').count()) === 0,
    'Plan shows version 1 without marks',
  );
  await page.locator('#restart').click();
  check(await page.locator('#result').isHidden(), 'Start again clears the branch');
  check((await page.locator('#account').inputValue()) === '', 'Start again clears the account');
  check(
    !(await page.locator('#view-branch').isEnabled()),
    'Start again takes the branch off the blueprint',
  );
  check(
    errors.length === 0,
    `no page errors${errors.length === 0 ? '' : `: ${errors.join(' | ')}`}`,
  );
  await context.close();
}

async function runBrokenFirst(browser, device, origin, dir, log) {
  say(`\n${device.name}: a branch that fails the page's own check, then Try again`);
  const { context, page, errors } = await open(
    browser,
    device,
    origin,
    'broken-first',
    log,
    { reducedMotion: 'reduce' },
    true,
  );
  await page.locator('#example').click();
  check(
    (await page.locator('#account').inputValue()) === ACCOUNT,
    "Use an example fills the nurse's account",
  );
  check(await page.locator('#roles input[value="Call nurse"]').isChecked(), 'and picks Call nurse');
  await page.locator('#turn').click();
  await page.locator('#working').waitFor({ state: 'visible' });
  const animation = await page
    .locator('.working__dots i')
    .first()
    .evaluate((dot) => window.getComputedStyle(dot).animationName);
  check(animation === 'none', `with reduced motion the progress dots keep still (${animation})`);
  await page.locator('#stop').click();
  await page.waitForFunction(() =>
    document.querySelector('#claude-status').textContent.startsWith('Stopped.'),
  );
  check(
    await page.locator('#working').isHidden(),
    'Stop ends the call and says nothing was recorded',
  );
  check(await page.locator('#turn').isEnabled(), 'and the button is ready again');
  await page.locator('#turn').click();
  await page.locator('#problems').waitFor({ state: 'visible', timeout: 20_000 });
  const problems = await page.locator('#problems-list li').allTextContents();
  check(
    problems.length === 1 && problems[0].startsWith('Command 4 (updateElement)'),
    'the problem is shown in words',
  );
  check(await page.locator('#retry').isVisible(), 'Try again is offered');
  const calls = await page.evaluate(() => window.__stub.calls);
  await page.waitForTimeout(1500);
  check(
    (await page.evaluate(() => window.__stub.calls)) === calls,
    'nothing calls Claude again by itself',
  );
  await shot(page, dir, device, '7-error-try-again');
  await page.locator('#retry').click();
  await page.locator('#result').waitFor({ state: 'visible', timeout: 20_000 });
  check((await page.evaluate(() => window.__stub.calls)) === calls + 1, 'Try again asks once more');
  check(await page.locator('#problems').isHidden(), 'the problems clear');
  // This page has no OffscreenCanvas: the picture can't be drawn, and says so quietly.
  await page.waitForFunction(
    () => /^(Drew|Couldn't)/.test(document.querySelector('#picture-notes li')?.textContent ?? ''),
    null,
    { timeout: DRAW_WAIT_MS },
  );
  check(
    (await page.locator('#picture-notes li').first().textContent()) ===
      `Couldn't draw a picture for '${NEW_STEP}'.`,
    'a drawing that fails leaves one quiet line',
  );
  check(
    (await page.locator('#result-lines li').count()) === 6,
    'and the branch keeps its six changes',
  );
  await page.locator('#share').click();
  await page.waitForFunction(
    () => document.querySelector('#view-branch').getAttribute('aria-pressed') === 'true',
  );
  check(
    (await page.locator('#bp-canvas image[href^="blob:"]').count()) === 0 &&
      (await page.locator('#bp-canvas .jmd-tag').count()) === 5,
    'the new card stays without a picture, and Share still works',
  );
  await page.locator('#picture-notes').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await shot(page, dir, device, '7b-picture-failed');
  check(
    errors.length === 0,
    `no page errors${errors.length === 0 ? '' : `: ${errors.join(' | ')}`}`,
  );
  await context.close();
}

async function runWithout(browser, device, origin, dir, log) {
  say(`\n${device.name}: no dictation and no Claude`);
  const { context, page, errors } = await open(browser, device, origin, 'none', log);
  await page.waitForFunction(() =>
    document.querySelector('#claude-status').textContent.includes("isn't available"),
  );
  check(await page.locator('#mic').isHidden(), 'the mic stays hidden');
  check(await page.locator('#turn').isDisabled(), 'Turn it into a branch is unavailable');
  // By keyboard alone: Tab to the roles, arrow to the next one, Tab on to the text box and type.
  for (let presses = 0; presses < 20; presses += 1) {
    await page.keyboard.press('Tab');
    if (await page.evaluate(() => document.activeElement?.getAttribute('name') === 'role')) break;
  }
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowRight');
  check(
    await page.locator('#roles input[value="Clinic doctor"]').isChecked(),
    'the roles work by keyboard',
  );
  check(
    (await page.locator('#brief').textContent()).includes('Examine the baby'),
    "the doctor's brief shows",
  );
  await page.getByRole('radio', { name: 'Parent' }).click();
  await page.locator('#account').focus();
  await page.keyboard.type('At night the number is hard to find.');
  check(
    (await page.locator('#account').inputValue()) === 'At night the number is hard to find.',
    'typing works',
  );
  check(await page.locator('#brief').isVisible(), "the parent's brief shows");
  await page.locator('#claude-status').scrollIntoViewIfNeeded();
  await shot(page, dir, device, '8-no-claude');
  check(
    errors.length === 0,
    `no page errors${errors.length === 0 ? '' : `: ${errors.join(' | ')}`}`,
  );
  await context.close();
}

/**
 * Sebastian's case from the real viewer (ID-04): as Parent, a branch that adds two steps in Worry at
 * home between "Notice the baby is hot and crying" and "Find the night helpline number", relinks
 * the flow through them, and draws both pictures: four cards stacked in one cell. Each link
 * between two stacked cards is a straight arrow down the gap between them.
 */
async function runParent(browser, device, origin, dir, log) {
  say(`\n${device.name}: a parent's branch with four steps in one cell`);
  const { context, page, errors } = await open(browser, device, origin, 'parent', log, {}, false, {
    account: PARENT_ACCOUNT,
    good: parentBranch(DATA.snapshot),
    recipes: parentRecipes(DATA.snapshot),
  });
  await page.getByRole('radio', { name: 'Parent' }).click();
  await page.locator('#account').fill(PARENT_ACCOUNT);
  await page.locator('#turn').click();
  await page.locator('#result').waitFor({ state: 'visible', timeout: 20_000 });
  check(
    (await page.locator('#result-lines li').count()) === 6,
    "the parent's branch lists six changes",
  );
  await page.locator('#share').click();
  await page.waitForFunction(
    (count) =>
      [...document.querySelectorAll('#picture-notes li')].filter((note) =>
        /^(Drew|Couldn't)/.test(note.textContent ?? ''),
      ).length === count,
    PARENT_STEPS.length,
    { timeout: 2 * DRAW_WAIT_MS },
  );
  const notes = await page.locator('#picture-notes li').allTextContents();
  check(
    notes.every((note) => note.startsWith('Drew a picture for')),
    `both new steps get their pictures (${notes.join(' | ')})`,
  );
  check(
    (await page.locator('#bp-canvas image[href^="blob:"]').count()) === 2,
    'the two new cards show their drawings',
  );
  const added = await page
    .locator('#bp-canvas .jmd-link[data-mark="added"]')
    .evaluateAll((paths) => paths.map((path) => path.getAttribute('d') ?? ''));
  const straight = added.filter((d) => /^M(\S+) \S+L\1 \S+$/.test(d));
  check(
    added.length === 3 && straight.length === 3,
    `the three new links between stacked cards are straight arrows down the gaps (${straight.length} of ${added.length})`,
  );
  const removed = await page.locator('#bp-canvas .jmd-link[data-mark="removed"]').count();
  check(removed === 1, 'the link the branch removes shows, dashed, on the cards’ right');
  await page.locator('#bp-title').scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(600);
  await shot(page, dir, device, 'parent-fit');
  await page.locator('#zoom').click();
  await page.locator('#bp-canvas').evaluate((canvas) => canvas.scrollTo(110, 40));
  await page.waitForTimeout(400);
  await shot(page, dir, device, 'parent-zoomed');
  check(
    errors.length === 0,
    `no page errors${errors.length === 0 ? '' : `: ${errors.join(' | ')}`}`,
  );
  await context.close();
}

async function main() {
  const { values } = parseArgs({ options: { shots: { type: 'string' } } });
  const dir = resolve(values.shots ?? join(DEMO, 'test-results'));
  mkdirSync(dir, { recursive: true });
  const { server, origin } = await serve();
  const browser = await launch(ROOT);
  const log = [];
  try {
    for (const device of DEVICES) {
      await runFull(browser, device, origin, dir, log);
      await runBrokenFirst(browser, device, origin, dir, log);
      await runWithout(browser, device, origin, dir, log);
      if (device.name === 'desktop') {
        await runParent(browser, device, origin, dir, log);
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  const outside = log.filter(({ url }) => {
    if (url.startsWith(`${origin}/`) || url.startsWith('data:') || url.startsWith('blob:')) {
      return false;
    }
    return !ALLOWED_HOSTS.includes(new URL(url).hostname);
  });
  writeFileSync(join(dir, 'requests.json'), `${JSON.stringify(log, null, 2)}\n`);
  const hosts = [
    ...new Set(log.map(({ url }) => (url.startsWith('data:') ? 'data:' : new URL(url).host))),
  ];
  say(
    `\n${log.length} requests, to: ${hosts.join(', ')} (logged in ${join(dir, 'requests.json')})`,
  );
  check(
    outside.length === 0,
    `no request outside the page's own files and Google Fonts${outside.length === 0 ? '' : `: ${outside.map((r) => r.url).join(', ')}`}`,
  );
  if (failures.length > 0) {
    say(`\n${failures.length} checks failed.`);
    process.exit(1);
  }
  say('\nEvery check passed.');
}

await main();
