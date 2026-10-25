// Draws the frailty demo's pictures into `seed/renders` (docs/VISUAL-CONTRACT.md 8, B96). Drawing a
// scene takes seconds in software rendering, so the demo carries its pictures as files, one
// `<render key>.png` each, which the seed loads into the `renders` table. Run it when a recipe, a
// look, a feeling or the picture kit's `KIT_VERSION` changes:
//
//   pnpm seed:renders [--force]
//
// It works out which drawings the seed needs, as the app works out each render key; keeps the
// files that are already there under a key it still needs; draws the rest in headless Chromium
// with the picture kit's own `drawScene`, each in a page of its own; removes the files no key
// needs any more; and says what it did. `--force` draws every drawing again. Only files named
// `<render key>.png` are ever written or removed.
//
// Chromium comes from Playwright, which the repo doesn't install: it is looked for the way the
// end-to-end tests find theirs (`JOURNEYMAPPER_E2E_CHROMIUM` names an executable, else Playwright's
// own). Nothing is downloaded: never run `playwright install`. The browser is started with its
// software WebGL2 (SwiftShader), so the drawings come out the same on any machine, and it may
// reach nothing but the small server this script starts on 127.0.0.1 to hand it the kit and
// `three`: any other request is refused and fails the run.

import { Buffer } from 'node:buffer';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve, sep } from 'node:path';
import process from 'node:process';
import { URL, fileURLToPath, pathToFileURL } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Where the drawings are kept, from the repo's root. */
export const RENDERS_PATH = 'seed/renders';

/** Names the end-to-end tests' Chromium (B55); used here for the same reason. */
export const CHROMIUM_ENV = 'JOURNEYMAPPER_E2E_CHROMIUM';

/** The browser's software WebGL2, so the drawings don't depend on the machine's graphics card. */
const CHROMIUM_ARGS = [
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
];

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const FILE_PATTERN = /^([0-9a-f]{64})\.png$/;

// --- What to do with the files -----------------------------------------------------------------

/**
 * What to do about the files in the folder, given the keys the seed needs: `draw` the keys that
 * have no file (or all of them, when `force` is set), `keep` those that have one, and `remove` the
 * files for keys nobody needs. Names that aren't `<64 hex characters>.png` are not touched.
 */
export function planFiles(neededKeys, fileNames, force = false) {
  const needed = new Set(neededKeys);
  const present = new Set();
  const remove = [];
  for (const name of fileNames) {
    const key = FILE_PATTERN.exec(name)?.[1];
    if (key === undefined) {
      continue;
    }
    if (needed.has(key)) {
      present.add(key);
    } else {
      remove.push(name);
    }
  }
  return {
    keep: [...needed].filter((key) => present.has(key) && !force),
    draw: [...needed].filter((key) => !present.has(key) || force),
    remove: remove.toSorted(),
  };
}

/** The options in the command line: only `--force`. Throws a plain message for anything else. */
export function parseArguments(args) {
  const options = { force: false };
  for (const arg of args) {
    if (arg === '--force') {
      options.force = true;
    } else {
      throw new Error(`Unknown option: ${arg}. The only option is --force.`);
    }
  }
  return options;
}

const isPng = (bytes) => PNG_MAGIC.every((byte, index) => bytes[index] === byte);

function sizeText(bytes) {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const shortKey = (key) => `${key.slice(0, 8)}…`;

// --- What the seed needs -----------------------------------------------------------------------

/** The drawings the built seed's pictures need, as `seedRenders` works them out. */
export async function neededFromSeed(root = REPO_ROOT) {
  const entry = join(root, 'seed', 'dist', 'index.js');
  if (!existsSync(entry)) {
    throw new Error(
      "The seed isn't built, so there is no list of drawings. Run pnpm seed:renders, which builds it first.",
    );
  }
  const seed = await import(pathToFileURL(entry).href);
  // The keys don't depend on the time the plan is built at; the plan only needs one.
  const plan = seed.buildFrailtySeed(seed.createSeedContext(new Date().toISOString()));
  return seed.seedRenders(plan);
}

// --- The run -----------------------------------------------------------------------------------

/**
 * Makes `seed/renders` hold exactly the drawings the seed needs, and says what it did through
 * `log`. `needed` (from the built seed unless given) is a list of `{ key, framing, step, input }`;
 * `openDrawer` (Chromium unless given) makes `{ draw(render) -> PNG bytes, close() }`, and is not
 * called when every drawing is already there. New files are written before stale ones go, each
 * through a temporary name, so a run that fails part-way leaves the folder as it was or better.
 */
export async function runSeedRenders({
  root = REPO_ROOT,
  force = false,
  needed,
  openDrawer = openChromiumDrawer,
  log = (line) => process.stdout.write(`${line}\n`),
} = {}) {
  const dir = join(root, RENDERS_PATH);
  const wanted = needed ?? (await neededFromSeed(root));
  const keys = wanted.map((render) => render.key);
  if (new Set(keys).size !== keys.length) {
    throw new Error('Two of the seed’s drawings have the same render key.');
  }
  mkdirSync(dir, { recursive: true });
  const plan = planFiles(keys, readdirSync(dir), force);
  const byKey = new Map(wanted.map((render) => [render.key, render]));
  log(`The demo's pictures need ${wanted.length} ${wanted.length === 1 ? 'drawing' : 'drawings'}.`);

  for (const key of plan.keep) {
    const render = byKey.get(key);
    log(`  Kept   ${shortKey(key)}  ${render.framing}  ${render.step}`);
  }
  const drawn = [];
  if (plan.draw.length > 0) {
    const drawer = await openDrawer({ root });
    try {
      for (const key of plan.draw) {
        const render = byKey.get(key);
        const started = Date.now();
        const png = await drawer.draw(render);
        if (!isPng(png)) {
          throw new Error(`The drawing for "${render.step}" (${render.framing}) isn't a PNG.`);
        }
        const target = join(dir, `${key}.png`);
        writeFileSync(`${target}.tmp`, png);
        renameSync(`${target}.tmp`, target);
        drawn.push(key);
        const seconds = ((Date.now() - started) / 1000).toFixed(1);
        log(
          `  Drew   ${shortKey(key)}  ${render.framing}  ${render.step}  (${sizeText(png.length)}, ${seconds} s)`,
        );
      }
    } finally {
      await drawer.close();
    }
  }
  for (const name of plan.remove) {
    rmSync(join(dir, name));
    log(`  Removed ${shortKey(name)}  (no picture needs it now)`);
  }

  const total = keys.reduce((sum, key) => sum + statSync(join(dir, `${key}.png`)).size, 0);
  log(
    `${RENDERS_PATH} holds ${keys.length} ${keys.length === 1 ? 'drawing' : 'drawings'} (${sizeText(total)}): ` +
      `${drawn.length} drawn, ${plan.keep.length} kept, ${plan.remove.length} removed.`,
  );
  return { drawn, kept: plan.keep, removed: plan.remove, files: keys.length, bytes: total };
}

// --- Drawing in Chromium -----------------------------------------------------------------------

/** The page that draws: an `OffscreenCanvas` and the kit's `drawScene`, as the app's worker uses them. */
const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Seed drawings</title>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
</head><body><script type="module">
import { drawScene } from '/scenes/render/index.js';
import { OUTPUTS } from '/scenes/recipe/index.js';
const canvas = new OffscreenCanvas(1, 1);
globalThis.draw = async (input) => {
  await drawScene(canvas, input);
  const output = OUTPUTS[input.framing];
  if (canvas.width !== output.width || canvas.height !== output.height) {
    throw new Error('The kit drew ' + canvas.width + ' x ' + canvas.height + ', not ' + output.width + ' x ' + output.height + '.');
  }
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
};
globalThis.ready = true;
</script></body></html>
`;

const CONTENT_TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.json': 'application/json',
};

/**
 * The folder `three` is installed in for the kit's package: its entry point is `build/three.cjs`
 * (the package doesn't export its own package.json), so the folder is two levels up.
 */
function threeFolder(root) {
  const require = createRequire(join(root, 'packages', 'scenes', 'package.json'));
  const folder = dirname(dirname(require.resolve('three')));
  if (!existsSync(join(folder, 'build', 'three.module.js'))) {
    throw new Error(`three isn't installed as expected at ${folder}. Run pnpm install.`);
  }
  return folder;
}

/**
 * A server on 127.0.0.1 that hands the page, the built kit (`/scenes/`) and `three` (`/three/`) to
 * the browser, and nothing else.
 */
function serveKit(root) {
  const folders = {
    '/scenes/': join(root, 'packages', 'scenes', 'dist'),
    '/three/': threeFolder(root),
  };
  const server = createServer((request, response) => {
    void (async () => {
      const path = decodeURIComponent(new URL(request.url ?? '/', 'http://127.0.0.1').pathname);
      if (path === '/') {
        response.writeHead(200, { 'content-type': CONTENT_TYPES['.html'] });
        response.end(PAGE);
        return;
      }
      const prefix = Object.keys(folders).find((candidate) => path.startsWith(candidate));
      const base = prefix === undefined ? undefined : folders[prefix];
      if (prefix === undefined || base === undefined) {
        response.writeHead(404).end();
        return;
      }
      const file = resolve(base, path.slice(prefix.length));
      try {
        if (!file.startsWith(base + sep)) {
          throw new Error('outside the folder');
        }
        response.writeHead(200, {
          'content-type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream',
        });
        response.end(await readFile(file));
      } catch {
        response.writeHead(404).end();
      }
    })();
  });
  return new Promise((resolveServer, rejectServer) => {
    server.once('error', rejectServer);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolveServer({
        origin: `http://127.0.0.1:${address.port}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

/** Playwright's Chromium launcher: the global `playwright`, else the web app's `@playwright/test`. */
function loadChromium(root) {
  const attempts = [
    () => createRequire(import.meta.url)('playwright'),
    () => createRequire(join(root, 'apps', 'web', 'package.json'))('@playwright/test'),
  ];
  for (const attempt of attempts) {
    try {
      return attempt().chromium;
    } catch {
      // try the next one
    }
  }
  throw new Error(
    "Playwright isn't installed here, and the drawings need Chromium. Run this where Playwright is " +
      `(the cloud container has it), and name a Chromium with ${CHROMIUM_ENV} if it isn't the default. ` +
      'Never run playwright install.',
  );
}

/**
 * Opens headless Chromium on the built kit and gives back a drawer: `draw(render)` draws one scene
 * and returns its PNG bytes. The kit must be built (`packages/scenes/dist`). Each drawing gets a
 * page of its own. The kit no longer needs that: since M8-12b it draws the same pixels for the same
 * input whatever it drew before, on one canvas or another, and `pnpm test:browser` checks so. The
 * page per drawing stays because it costs little and a page that fails takes only its own drawing
 * with it.
 */
export async function openChromiumDrawer({ root = REPO_ROOT } = {}) {
  if (!existsSync(join(root, 'packages', 'scenes', 'dist', 'render', 'index.js'))) {
    throw new Error("The picture kit isn't built. Run pnpm seed:renders, which builds it first.");
  }
  const chromium = loadChromium(root);
  const server = await serveKit(root);
  const executablePath = process.env[CHROMIUM_ENV];
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      args: CHROMIUM_ARGS,
      ...(executablePath === undefined || executablePath === '' ? {} : { executablePath }),
    });
  } catch (error) {
    await server.close();
    throw error;
  }
  const launched = browser;

  /** A page that has loaded the kit, which may reach nothing but the server above. */
  async function openPage() {
    const page = await launched.newPage();
    const refused = [];
    const problems = [];
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(`${server.origin}/`)) {
        return route.continue();
      }
      refused.push(url);
      return route.abort();
    });
    page.on('pageerror', (error) => problems.push(error.message));
    await page.goto(`${server.origin}/`);
    await page.waitForFunction(() => globalThis.ready === true, null, { timeout: 60_000 });
    return { page, refused, problems };
  }

  return {
    async draw(render) {
      const { page, refused, problems } = await openPage();
      try {
        let text;
        try {
          text = await page.evaluate((input) => globalThis.draw(input), render.input);
        } catch (error) {
          throw new Error(
            `The kit couldn't draw "${render.step}" (${render.framing}): ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
          );
        }
        if (refused.length > 0) {
          throw new Error(`The page asked for something outside this computer: ${refused[0]}`);
        }
        if (problems.length > 0) {
          throw new Error(`The page reported an error: ${problems[0]}`);
        }
        return Buffer.from(text, 'base64');
      } finally {
        await page.close();
      }
    },
    async close() {
      await launched.close();
      await server.close();
    },
  };
}

// --- Run as a script ---------------------------------------------------------------------------

function isMain() {
  const entry = process.argv[1];
  if (entry === undefined) {
    return false;
  }
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  try {
    await runSeedRenders(parseArguments(process.argv.slice(2)));
  } catch (error) {
    process.stderr.write(
      `The seed's drawings stopped: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
