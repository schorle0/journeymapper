// drawScene in Chromium: the same input gives the same pixels on one canvas used for drawing after
// drawing, in any order, as it gives drawn first in a fresh page (VISUAL-CONTRACT 3.1 and 3.4,
// M8-12b). The app's worker keeps one canvas for every drawing, and a drawing is stored under its
// render key, so a key's picture must not depend on what the browser drew before.
//
// The page gets the kit's own source, compiled as it is asked for, and `three`, from an address
// that exists only inside the browser (Playwright answers every request; anything else is refused
// and fails the test), so nothing is built first and nothing leaves the computer. Chromium is
// Playwright's (the cloud container has it) or the one JOURNEYMAPPER_E2E_CHROMIUM names, else the
// Edge Windows already has, as the end-to-end tests find theirs (B29, B55). Nothing is downloaded:
// never run `playwright install`. Without any of them, the tests are skipped and say why.
//
// Each drawing takes seconds in software WebGL, so this file takes minutes: three pairs of the
// demo's scenes, each drawn A, B, A and B, A, B, eighteen frames in all. So it runs on demand and in
// each gate run, with `pnpm test:browser` (B105), and does nothing otherwise: `npx vitest run` and
// `pnpm check` skip it without starting a browser. The Node tests in scene.test.ts guard the same
// leak in every check, vertex by vertex and with the material order.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { delimiter, dirname, join, resolve, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import type * as TypeScript from 'typescript';
import { afterAll, describe, expect, it } from 'vitest';
import { DEMO_CAST, DEMO_RECIPES } from '../fixtures/reference.js';
import type { SceneInput, SceneRecipe } from '../recipe/types.js';

// --- The parts of Playwright used here (it isn't a dependency of the kit) ------------------------

interface Route {
  request(): { url(): string };
  fulfill(response: {
    status?: number;
    body?: string;
    path?: string;
    contentType?: string;
  }): Promise<void>;
  abort(): Promise<void>;
}

interface Page {
  route(url: string, handler: (route: Route) => Promise<void>): Promise<void>;
  on(event: 'pageerror', listener: (error: Error) => void): void;
  goto(url: string): Promise<unknown>;
  waitForFunction(check: () => boolean, arg: null, options: { timeout: number }): Promise<unknown>;
  evaluate<R, A>(run: (arg: A) => R | Promise<R>, arg: A): Promise<R>;
  close(): Promise<void>;
}

interface Browser {
  newPage(): Promise<Page>;
  close(): Promise<void>;
}

interface LaunchOptions {
  headless: boolean;
  args: string[];
  executablePath?: string;
  channel?: string;
}

interface Launcher {
  launch(options: LaunchOptions): Promise<Browser>;
}

/** What the page offers the test. */
interface KitPage {
  ready?: boolean;
  /** Draws on the page's one canvas and gives back the PNG, in base64. */
  draw(input: SceneInput): Promise<string>;
  /** How many pixels two PNGs differ in: 0 only when their bytes are the same. */
  differing(pngs: readonly [string, string]): Promise<number>;
}

// --- Finding a browser ---------------------------------------------------------------------------

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const requireHere = createRequire(import.meta.url);

/** The browser's software WebGL2, as `pnpm seed:renders` starts it. */
const CHROMIUM_ARGS = [
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
];

/**
 * Playwright's Chromium launchers, each once: `playwright` as Node finds it from here, then one
 * installed globally in a NODE_PATH folder (pnpm puts its own store first there when it starts
 * Vitest, and that copy's browser may not be installed when the global one's is), then the web
 * app's `@playwright/test`.
 */
function launchers(): Launcher[] {
  const paths: string[] = [];
  const add = (resolveIt: () => string) => {
    try {
      const path = resolveIt();
      if (!paths.includes(path)) paths.push(path);
    } catch {
      // not installed there; try the next place
    }
  };
  add(() => requireHere.resolve('playwright'));
  for (const folder of (process.env['NODE_PATH'] ?? '').split(delimiter).filter(Boolean))
    add(() => requireHere.resolve(join(folder, 'playwright')));
  add(() =>
    createRequire(join(REPO_ROOT, 'apps', 'web', 'package.json')).resolve('@playwright/test'),
  );
  return paths.map((path) => (requireHere(path) as { chromium: Launcher }).chromium);
}

/** A headless browser that can draw, or why there is none. */
async function openBrowser(): Promise<Browser | string> {
  const named = process.env['JOURNEYMAPPER_E2E_CHROMIUM'];
  const choices: Partial<LaunchOptions>[] =
    named !== undefined && named !== '' ? [{ executablePath: named }] : [{}, { channel: 'msedge' }];
  const found = launchers();
  if (!found.length) return 'Playwright is not installed here';
  const why: string[] = [];
  for (const launcher of found) {
    for (const choice of choices) {
      try {
        return await launcher.launch({ headless: true, args: CHROMIUM_ARGS, ...choice });
      } catch (error) {
        // that browser isn't here; try the next
        why.push((error instanceof Error ? error.message : String(error)).split('\n')[0] ?? '');
      }
    }
  }
  return `no Chromium or Edge for Playwright to start: ${why.join('; ')}`;
}

// --- The page ------------------------------------------------------------------------------------

/** An address only the browser knows: Playwright answers for it, and nothing else is reached. */
const ORIGIN = 'http://scenes.invalid';
const SOURCE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const THREE = dirname(dirname(requireHere.resolve('three')));

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Drawing order</title>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
</head><body><script type="module">
import { drawScene } from '/kit/render/index.js';
// One canvas for every drawing, as the app's worker keeps one.
const canvas = new OffscreenCanvas(1, 1);
const base64 = (bytes) => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
};
const pixels = async (png) => {
  const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
  const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const flat = new OffscreenCanvas(image.width, image.height).getContext('2d');
  flat.drawImage(image, 0, 0);
  return flat.getImageData(0, 0, image.width, image.height).data;
};
globalThis.draw = async (input) => {
  await drawScene(canvas, input);
  const png = await canvas.convertToBlob({ type: 'image/png' });
  return base64(new Uint8Array(await png.arrayBuffer()));
};
globalThis.differing = async ([a, b]) => {
  if (a === b) return 0;
  const [x, y] = await Promise.all([pixels(a), pixels(b)]);
  let count = x.length === y.length ? 0 : Math.max(x.length, y.length) / 4;
  for (let i = 0; i < Math.min(x.length, y.length); i += 4)
    if (x[i] !== y[i] || x[i + 1] !== y[i + 1] || x[i + 2] !== y[i + 2] || x[i + 3] !== y[i + 3]) count++;
  return Math.max(count, 1);
};
globalThis.ready = true;
</script></body></html>
`;

/** A file inside `base`, or undefined. */
function inside(base: string, path: string): string | undefined {
  const file = resolve(base, path);
  return file.startsWith(base + sep) && existsSync(file) ? file : undefined;
}

const compiled = new Map<string, string>();
let typescript: typeof TypeScript | undefined;

/** The kit's TypeScript source as a browser module: types taken out, nothing else changed. */
function compile(file: string): string {
  let text = compiled.get(file);
  if (text === undefined) {
    // the repo's own TypeScript, loaded only when the test runs
    const ts = (typescript ??= requireHere('typescript') as typeof TypeScript);
    text = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      fileName: file,
    }).outputText;
    compiled.set(file, text);
  }
  return text;
}

/** Answers the page's requests: the page, the kit's source and three. Anything else is refused. */
async function answer(route: Route, refused: string[]): Promise<void> {
  const url = new URL(route.request().url());
  if (url.origin !== ORIGIN) {
    refused.push(url.href);
    return route.abort();
  }
  const path = decodeURIComponent(url.pathname);
  if (path === '/') return route.fulfill({ body: PAGE, contentType: 'text/html' });
  const javascript = 'text/javascript';
  if (path.startsWith('/three/')) {
    const file = inside(THREE, path.slice('/three/'.length));
    if (file) return route.fulfill({ path: file, contentType: javascript });
  } else if (path.startsWith('/kit/') && path.endsWith('.js')) {
    const file = inside(SOURCE, path.slice('/kit/'.length).replace(/\.js$/, '.ts'));
    if (file) return route.fulfill({ body: compile(file), contentType: javascript });
  }
  return route.fulfill({ status: 404 });
}

/** A fresh page that has loaded the kit, with its own canvas. */
async function openPage(browser: Browser) {
  const page = await browser.newPage();
  const refused: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => answer(route, refused));
  await page.goto(`${ORIGIN}/`);
  await page.waitForFunction(() => (globalThis as unknown as KitPage).ready === true, null, {
    timeout: 60_000,
  });
  return {
    draw: (input: SceneInput) =>
      page.evaluate((arg) => (globalThis as unknown as KitPage).draw(arg), input),
    differing: (a: string, b: string) =>
      page.evaluate((arg) => (globalThis as unknown as KitPage).differing(arg), [a, b] as const),
    async close() {
      await page.close();
      // nothing asked for outside the page's own address, and nothing went wrong in it
      expect({ refused, errors }).toEqual({ refused: [], errors: [] });
    },
  };
}

// --- The tests -----------------------------------------------------------------------------------

/** Set by `pnpm test:browser` (scripts/test-browser.mjs); without it, nothing here runs. */
const WANTED = process.env['JOURNEYMAPPER_BROWSER_TESTS'] === '1';
const browser = WANTED
  ? await openBrowser()
  : 'run it with pnpm test:browser, which sets JOURNEYMAPPER_BROWSER_TESTS=1';
const opened = typeof browser === 'string' ? undefined : browser;

afterAll(async () => {
  await opened?.close();
});

const frame = (key: string): SceneInput => ({
  recipe: DEMO_RECIPES[key] as SceneRecipe,
  cast: DEMO_CAST,
  framing: 'frame',
});

describe.skipIf(opened === undefined)(
  `drawScene in Chromium${typeof browser === 'string' ? ` (skipped: ${browser})` : ''}`,
  () => {
    // The demo's scenes that drew a few pixels differently after another one: Settle back at home
    // and Visit at home each week, and Grace's kitchen in Ask for help, with the scenes before and
    // after it (Keep up daily routines, Review the plan together).
    it.each([
      ['settle-home', 'visit'],
      ['routines', 'ask-for-help'],
      ['ask-for-help', 'plan'],
    ] as const)(
      'draws %s and %s on one canvas, in either order, as each is drawn first in a fresh page',
      async (a, b) => {
        if (!opened) return;
        // x, y, x on one canvas in a fresh page: its first drawing is x drawn first in a fresh page
        const inOnePage = async (x: string, y: string): Promise<[string, string, string]> => {
          const page = await openPage(opened);
          const first = await page.draw(frame(x));
          const second = await page.draw(frame(y));
          const third = await page.draw(frame(x));
          await page.close();
          return [first, second, third];
        };
        const [aFirst, bAfterA, aAgain] = await inOnePage(a, b);
        const [bFirst, aAfterB, bAgain] = await inOnePage(b, a);
        expect(bFirst).not.toBe(aFirst);
        // how many pixels each differs in from the same scene drawn first in a fresh page
        const page = await openPage(opened);
        const differing = {
          [`${b} after ${a}`]: await page.differing(bAfterA, bFirst),
          [`${a} after ${a}, ${b}`]: await page.differing(aAgain, aFirst),
          [`${a} after ${b}`]: await page.differing(aAfterB, aFirst),
          [`${b} after ${b}, ${a}`]: await page.differing(bAgain, bFirst),
        };
        await page.close();
        expect(differing).toEqual(Object.fromEntries(Object.keys(differing).map((k) => [k, 0])));
      },
      15 * 60_000,
    );
  },
);
