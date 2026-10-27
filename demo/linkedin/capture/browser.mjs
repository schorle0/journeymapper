/* global document, window, requestAnimationFrame */
// The browser side of capture.mjs: the container's Chromium through Playwright, a log of every
// request the pages make (anything that isn't the scratch server is refused), the wait for a
// settled screen before each frame, boxes measured on the page, and the shots' frames on disk.

import { mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import process from 'node:process';

import { stop } from './processes.mjs';

const CHROMIUM_ENV = 'JOURNEYMAPPER_E2E_CHROMIUM';

/** How long the pictures may take to be drawn: SwiftShader is slow (the e2e tests allow 90 s each). */
export const DRAWING_LIMIT_MS = 10 * 60_000;

/** How long anything else may take to settle. */
const SETTLE_LIMIT_MS = 30_000;

/** The two devices: the working grid on a desktop screen, and My step on a phone. */
export const DESKTOP = { kind: 'desktop', width: 1440, height: 1800, dpr: 2 };
export const PHONE = { kind: 'phone', width: 390, height: 844, dpr: 3 };

// --- Chromium -----------------------------------------------------------------------------------

/** Playwright's Chromium: the global `playwright`, else the web app's `@playwright/test`. */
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
  return stop(
    "Playwright isn't installed here, and the app is captured in Chromium. Run this where " +
      `Playwright is (the cloud container has it), and name a Chromium with ${CHROMIUM_ENV} if it ` +
      "isn't the default. Never run playwright install.",
  );
}

/** Headless Chromium in sRGB, with no proxy: everything the pages reach is on 127.0.0.1. */
export function launch(root) {
  const chromium = loadChromium(root);
  const executablePath = process.env[CHROMIUM_ENV];
  return chromium.launch({
    headless: true,
    args: [
      '--force-color-profile=srgb',
      '--font-render-hinting=none',
      '--hide-scrollbars',
      '--no-proxy-server',
    ],
    ...(executablePath === undefined || executablePath === '' ? {} : { executablePath }),
  });
}

/** A page for a device, its requests watched by `log`. */
export async function openDevice(browser, device, log) {
  const context = await browser.newContext({
    viewport: { width: device.width, height: device.height },
    deviceScaleFactor: device.dpr,
    ...(device.kind === 'phone' ? { isMobile: true, hasTouch: true } : {}),
    locale: 'en-GB',
  });
  await log.watch(context, device.kind);
  const page = await context.newPage();
  log.watchPage(page, device.kind);
  return page;
}

// --- Requests -----------------------------------------------------------------------------------

/**
 * Every request the pages make, and the ones refused: anything but the scratch server, or a data
 * or blob URL, is aborted before it is sent and listed. Console errors and page errors are kept
 * too, to report at the end.
 */
export class RequestLog {
  constructor(origin) {
    this.origin = origin;
    this.requests = [];
    this.refused = [];
    this.errors = [];
  }

  allowed(url) {
    return url.startsWith(`${this.origin}/`) || url.startsWith('data:') || url.startsWith('blob:');
  }

  async watch(context, device) {
    await context.route('**/*', (route) => {
      const url = route.request().url();
      if (this.allowed(url)) return route.continue();
      this.refused.push({ device, url });
      return route.abort('blockedbyclient');
    });
    context.on('request', (request) => {
      this.requests.push({ device, method: request.method(), url: request.url() });
    });
  }

  watchPage(page, device) {
    page.on('websocket', (socket) => {
      this.requests.push({ device, method: 'WEBSOCKET', url: socket.url() });
      if (!socket.url().startsWith(this.origin.replace(/^http/, 'ws'))) {
        this.refused.push({ device, url: socket.url() });
      }
    });
    page.on('pageerror', (error) => this.errors.push(`${device}: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      // A drawing the server doesn't have yet answers 404, and Chromium logs it: that is how the
      // app learns it must draw the picture itself.
      const where = message.location().url;
      if (/\/api\/renders\/[^/]+$/.test(where) && /status of 404/.test(message.text())) return;
      this.errors.push(`${device}: ${message.text()}`);
    });
  }

  /** Every request outside the allowed set: the ones refused, and any that got through. */
  outside() {
    const through = this.requests.filter(
      (request) => request.method !== 'WEBSOCKET' && !this.allowed(request.url),
    );
    return [...this.refused, ...through];
  }

  /** The requests by kind of URL, for the summary. */
  summary() {
    const counts = new Map();
    for (const { url } of this.requests) {
      let key = url.split(':')[0];
      if (url.startsWith(`${this.origin}/`)) key = this.origin;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts].map(([key, count]) => `${count} to ${key}`).join(', ');
  }
}

// --- Waits ----------------------------------------------------------------------------------------

/** Waits until `fn` (run in the page with `arg`) returns something truthy, and returns it. */
export async function waitUntil(page, what, fn, arg, timeout = SETTLE_LIMIT_MS) {
  try {
    const handle = await page.waitForFunction(fn, arg, { timeout, polling: 100 });
    return await handle.jsonValue();
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      return stop(`Waited ${Math.round(timeout / 1000)} s for ${what}, in vain.`);
    }
    throw error;
  }
}

/**
 * Whether every picture on the page is shown: `ready` with its image loaded, or `empty` (a step
 * without one). A picture that can't be shown names its state, so the wait stops at once.
 */
function picturesShown() {
  const states = [...document.querySelectorAll('.jm-picture')].map((box) => {
    const state = box.getAttribute('data-state');
    if (state !== 'ready') return state;
    const image = box.querySelector('img');
    return image !== null && image.complete && image.naturalWidth > 0 ? 'ready' : 'loading';
  });
  const wrong = states.find((state) =>
    ['refused', 'unsupported', 'failed', 'missing'].includes(state),
  );
  if (wrong !== undefined) return `wrong:${wrong}`;
  return states.every((state) => state === 'ready' || state === 'empty') ? 'shown' : false;
}

/** Whether the screen is still: no busy part, no level cross-fade, no finite animation running. */
function still() {
  if (document.querySelector('[aria-busy="true"]') !== null) return false;
  if (document.querySelector('.jm-canvas__layer--leaving') !== null) return false;
  const moving = document.getAnimations().filter((animation) => {
    if (animation.playState !== 'running') return false;
    const end = animation.effect?.getComputedTiming().endTime ?? 0;
    // An endless animation never settles; a finite one is waited out.
    return Number.isFinite(Number(end));
  });
  return moving.length === 0;
}

/** Waits for every picture to be shown, and stops the capture if one can't be. */
export async function waitForPictures(page, what, timeout = DRAWING_LIMIT_MS) {
  const shown = await waitUntil(page, `${what}: every picture drawn`, picturesShown, null, timeout);
  if (shown !== 'shown') {
    stop(`${what}: a picture shows "${String(shown).slice(6)}" instead of the drawing.`);
  }
  // Decoded, so the frame shows the picture and not a blank image box.
  await page.evaluate(() =>
    Promise.all(
      [...document.querySelectorAll('.jm-picture img')].map((image) =>
        image.decode().catch(() => undefined),
      ),
    ),
  );
}

/**
 * Waits until the screen is settled: the fonts loaded, every picture shown, nothing busy, no
 * cross-fade or transition under way; then checks again two frames later, so nothing has started
 * in between. Never a fixed sleep.
 */
export async function settle(page, what) {
  for (let tries = 0; tries < 20; tries += 1) {
    await waitUntil(page, `${what}: the fonts`, () => document.fonts.status === 'loaded');
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await waitForPictures(page, what);
    await waitUntil(page, `${what}: a still screen`, still);
    const again = await page.evaluate(
      () =>
        new Promise((done) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              const shown = [...document.querySelectorAll('.jm-picture')].every((box) =>
                ['ready', 'empty'].includes(box.getAttribute('data-state') ?? ''),
              );
              const busy = document.querySelector('[aria-busy="true"]') !== null;
              const moving = document
                .getAnimations()
                .some(
                  (animation) =>
                    animation.playState === 'running' &&
                    Number.isFinite(Number(animation.effect?.getComputedTiming().endTime ?? 0)),
                );
              done(document.fonts.status === 'loaded' && shown && !busy && !moving);
            });
          });
        }),
    );
    if (again) return;
  }
  stop(`${what}: the screen kept changing.`);
}

// --- Boxes ----------------------------------------------------------------------------------------

/**
 * The smallest box holding everything that matches the selectors, in the viewport's CSS pixels,
 * grown by `pad` and kept inside the viewport. Stops if nothing matches.
 */
export async function unionBox(page, selectors, pad = 0) {
  const box = await page.evaluate((list) => {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const selector of list) {
      for (const node of document.querySelectorAll(selector)) {
        const rect = node.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) continue;
        x0 = Math.min(x0, rect.left);
        y0 = Math.min(y0, rect.top);
        x1 = Math.max(x1, rect.right);
        y1 = Math.max(y1, rect.bottom);
      }
    }
    if (x0 === Infinity) return null;
    return { x0, y0, x1, y1, width: window.innerWidth, height: window.innerHeight };
  }, selectors);
  if (box === null) return stop(`Nothing on the page matches ${selectors.join(', ')}.`);
  const x0 = Math.max(0, Math.floor(box.x0 - pad));
  const y0 = Math.max(0, Math.floor(box.y0 - pad));
  const x1 = Math.min(box.width, Math.ceil(box.x1 + pad));
  const y1 = Math.min(box.height, Math.ceil(box.y1 + pad));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Where a pointer acts on an element: a spot inside its box (`spot`, fractions of its width and
 * height; its centre by default), in the viewport's CSS pixels, with the box itself. Stops if the
 * element has no box, or the spot isn't on the screen.
 */
export async function pointAt(page, locator, what, spot = [0.5, 0.5]) {
  const box = await locator.boundingBox();
  if (box === null) return stop(`${what} has no box on the screen.`);
  const x = Math.round(box.x + box.width * spot[0]);
  const y = Math.round(box.y + box.height * spot[1]);
  const view = page.viewportSize();
  if (x < 0 || y < 0 || x >= view.width || y >= view.height) {
    stop(`${what} is off the screen, at ${x}, ${y}.`);
  }
  return {
    x,
    y,
    box: {
      x: Math.floor(box.x),
      y: Math.floor(box.y),
      w: Math.ceil(box.width),
      h: Math.ceil(box.height),
    },
  };
}

/** Two boxes' union. */
export function joinBoxes(a, b) {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(a.x + a.w, b.x + b.w) - x,
    h: Math.max(a.y + a.h, b.y + b.h) - y,
  };
}

/** A DOM id as a selector: ids here start with a digit, so `#` won't do. */
export function byId(id) {
  return `[id="${id}"]`;
}

/**
 * Scrolls the page so that `find` (a CSS selector, or `{ heading }`: the heading with that text)
 * sits `gap` CSS pixels below the top of the viewport, or as near as the page allows, and waits
 * until it has.
 */
async function scrollTo(page, find, gap) {
  const target = await page.evaluate(
    ({ selector, heading, room }) => {
      const node =
        heading === undefined
          ? document.querySelector(selector)
          : [...document.querySelectorAll('h1, h2, h3, h4')].find(
              (candidate) => candidate.textContent.trim() === heading,
            );
      if (node === null || node === undefined) return null;
      const top = node.getBoundingClientRect().top + window.scrollY - room;
      const most = document.documentElement.scrollHeight - window.innerHeight;
      const y = Math.round(Math.max(0, Math.min(most, top)));
      window.scrollTo(0, y);
      return y;
    },
    typeof find === 'string' ? { selector: find, room: gap } : { heading: find.heading, room: gap },
  );
  const what = typeof find === 'string' ? find : `the heading "${find.heading}"`;
  if (target === null) stop(`Nothing on the page is ${what}.`);
  await waitUntil(page, `the page to scroll to ${what}`, (y) => window.scrollY === y, target);
}

/** Scrolls so the first match of a selector sits `gap` CSS pixels below the top. */
export function scrollToTop(page, selector, gap = 12) {
  return scrollTo(page, selector, gap);
}

/** Scrolls so the heading with this text sits `gap` CSS pixels below the top. */
export function scrollToHeading(page, heading, gap = 12) {
  return scrollTo(page, { heading }, gap);
}

// --- Shots ----------------------------------------------------------------------------------------

/** The page's scroll position and height, in CSS pixels. */
function scrollState(page) {
  return page.evaluate(() => ({
    y: Math.round(window.scrollY),
    pageHeight: Math.ceil(document.documentElement.scrollHeight),
  }));
}

/**
 * One shot: a series of frames of one device, written as `<out>/<id>/NNNN.png` at the device's
 * pixel density, and the regions the composer's camera moves to, in the shot's CSS pixels.
 */
export class Shot {
  constructor(out, id, device) {
    this.out = out;
    this.id = id;
    this.device = device;
    this.frames = [];
    this.regions = {};
    rmSync(join(out, id), { recursive: true, force: true });
    mkdirSync(join(out, id), { recursive: true });
  }

  /**
   * Waits for a settled screen, then writes a frame that holds for `hold` (a relative weight).
   *
   * - `pointer`: `{ x, y, action }`, where the click, tap or hover that led to this frame
   *   happened, in the viewport's CSS pixels, and which it was: 'move', 'click' or 'tap'.
   * - `fullPage`: the whole page rather than the viewport, with `scroll: { y, pageHeight }`, the
   *   page's scroll position and height in CSS pixels, so the composer can scroll it smoothly.
   */
  async frame(page, hold, what, { pointer, fullPage = false } = {}) {
    await settle(page, `${this.id}, ${what}`);
    const file = `${this.id}/${String(this.frames.length).padStart(4, '0')}.png`;
    const before = fullPage ? await scrollState(page) : null;
    await page.screenshot({ path: join(this.out, file), type: 'png', caret: 'hide', fullPage });
    if (before !== null) {
      const after = await scrollState(page);
      if (after.y !== before.y) {
        await page.evaluate((y) => window.scrollTo(0, y), before.y);
      }
    }
    this.frames.push({
      file,
      hold,
      ...(pointer === undefined ? {} : { pointer }),
      ...(before === null ? {} : { scroll: before }),
    });
  }

  entry() {
    return {
      id: this.id,
      kind: this.device.kind,
      cssWidth: this.device.width,
      cssHeight: this.device.height,
      dpr: this.device.dpr,
      frames: this.frames,
      regions: this.regions,
    };
  }
}
