/* global window, document, location, fetch, Image, URL, URLSearchParams, setTimeout */
// The LinkedIn video's composer: lays out one 1080 × 1350 frame for a time t. render.mjs calls
// window.renderAt(t) for every frame and screenshots the page; with ?preview the page plays itself
// with a scrubber, and with ?t=12.5 it draws that one moment.
//
// A frame depends on t alone: everything below is computed from t, the timeline and the frames,
// with the design system's easings as plain functions. Nothing reads a clock while drawing, and
// nothing animates by itself.

import {
  along,
  desktopState,
  frameAt,
  keyRect,
  mixDesktop,
  mixPhone,
  phoneState,
  placement,
} from './camera.js';
import { DUR, EASE, SLIDE, clamp, fadeOutBy, progress, riseIn } from './motion.js';
import {
  CAPTIONS,
  COVER_TIME,
  DURATION,
  END_CARD,
  FPS,
  HEIGHT,
  SCENES,
  SHOTS,
  WIDTH,
} from './timeline.js';

// --- Layout (video pixels) -------------------------------------------------------------------

const MARGIN = 64;
const CONTENT_W = WIDTH - 2 * MARGIN;
/** LinkedIn's player controls cover the bottom 140 px: nothing that matters goes below this. */
const SAFE_BOTTOM = HEIGHT - 140;

const CAPTION_TOP = MARGIN;
const CAPTION_LINE = 1.12;
const CAPTION_SIZES = [58, 57, 56, 55, 54, 53, 52, 51, 50];
const NOTE_SIZES = [34, 33, 32, 31, 30, 29, 28];
const NOTE_LINE = 1.4;
const MAX_LINES = 2;

/**
 * Where the app's window, phone and cards start: under two lines of caption and two of note at
 * their largest sizes, and 32 px more.
 */
const AREA_TOP = 340;

const WINDOW = { x: MARGIN, y: AREA_TOP, w: CONTENT_W, h: HEIGHT - MARGIN - AREA_TOP, bar: 48 };
const SCREEN = {
  w: WINDOW.w,
  h: WINDOW.h - WINDOW.bar,
  safe: { x: 0, y: 0, w: WINDOW.w, h: SAFE_BOTTOM - (WINDOW.y + WINDOW.bar) },
  pad: 20,
  // The closest the camera goes: the overlay's close-ups, whose frames capture.mjs takes at 3×.
  maxScale: 3.2,
};

const PHONE_VIEWPORT = { w: 390, h: 844 };
const PHONE_SCREEN_W = 540;
const PHONE_BEZEL = 14;
const PHONE_STATUS = 60;
const PHONE_K = PHONE_SCREEN_W / PHONE_VIEWPORT.w;
const PHONE_PICTURE_H = Math.round(PHONE_VIEWPORT.h * PHONE_K);
const PHONE_W = PHONE_SCREEN_W + 2 * PHONE_BEZEL;
const PHONE_H = PHONE_PICTURE_H + PHONE_STATUS + 2 * PHONE_BEZEL;
const PHONE_CLIP_TOP = AREA_TOP - 48;
const PHONE = {
  x: (WIDTH - PHONE_W) / 2,
  restTop: AREA_TOP,
  height: PHONE_H,
  floor: HEIGHT,
  screenTop: PHONE_BEZEL + PHONE_STATUS,
  k: PHONE_K,
  viewTop: AREA_TOP + 24,
  viewBottom: SAFE_BOTTOM - 24,
};

// --- Timing (seconds) ------------------------------------------------------------------------

/** The cross-fade between two scenes on the same device: the screens dissolve. */
const TRANSITION = DUR.slow;
/**
 * Between different devices (the window, the phone, a card) a dip instead, so that two devices
 * never sit on top of each other: the old one fades out, and the new one rises in just after.
 */
const DIP = { out: DUR.normal, inAt: 0.2, in: SLIDE.duration };
const DIP_END = DIP.inAt + DIP.in;
/** A caption rises in this long after its beat starts, and its note this long after it. */
const CAPTION_DELAY = 0.15;
const NOTE_DELAY = 0.3;
/** Beat 1's dark band gives way to the light surface as beat 2 begins. */
const BAND_FADE_START = CAPTIONS[0].end - 0.15;
/** The opening blueprint fades in from the empty surface. */
const FIRST_FADE = { at: 0.3, duration: DUR.slowest };
/** The Claude card's steps, from the start of its scene. */
const CLAUDE_STEPS = { reads: 0.4, call: 1, changes: 1.5, changeEvery: 0.4, answer: 4.1 };
/** The end card's lockup, after END_CARD.at. */
const END_STEPS = { mark: 0, name: 0.15, line: 0.35, note: 0.6 };
/** How each of the microphone badge's bars moves: cycles per second and phase. */
const BAR_MOTION = [
  [1.7, 0.0, 0.62],
  [2.3, 0.37, 0.86],
  [1.3, 0.71, 1],
  [2.9, 0.19, 0.86],
  [1.9, 0.53, 0.62],
];

// --- Elements --------------------------------------------------------------------------------

const $ = (id) => {
  const el = document.getElementById(id);
  if (el === null) throw new Error(`The page has no #${id}.`);
  return el;
};

const el = {
  stage: $('stage'),
  band: $('band'),
  caption: $('caption'),
  captionText: $('caption-text'),
  captionNote: $('caption-note'),
  window: $('window'),
  windowScreen: $('window-screen'),
  phoneClip: $('phone-clip'),
  phone: $('phone'),
  phoneScreen: $('phone-screen'),
  mic: $('mic'),
  micBars: $('mic-bars'),
  claude: $('claude'),
  claudeCard: $('claude-card'),
  claudeQuote: $('claude-quote'),
  claudeTool: $('claude-tool'),
  claudeChanges: $('claude-changes'),
  claudeAnswer: $('claude-answer'),
  endcard: $('endcard'),
};

const params = new URLSearchParams(location.search);
const framesBase = new URL(params.get('frames') ?? '../frames/', location.href);

// --- Words -----------------------------------------------------------------------------------

/** Typographic quotes and apostrophes for display; the words stay as written. */
function smart(text) {
  return text
    .replace(/(^|[\s([{])"/g, '$1“')
    .replace(/"/g, '”')
    .replace(/(^|[\s([{])'/g, '$1‘')
    .replace(/'/g, '’');
}

/** The account's first sentence. */
function firstSentence(text) {
  const trimmed = text.trim();
  const match = /^.+?[.!?](?=\s|$)/s.exec(trimmed);
  return (match === null ? trimmed : match[0]).replace(/\s+/g, ' ');
}

// --- Setup -----------------------------------------------------------------------------------

/** What render.mjs reports: what's missing, and how the words fitted. */
const report = {
  shots: [],
  missingShots: [],
  missingRegions: [],
  missingFiles: [],
  missingFonts: [],
  captionSize: 0,
  noteSize: 0,
  captionOverflow: [],
  noteOverflow: [],
  cardScale: 1,
  cardOverflow: false,
};

/** The manifest's shots by id, with stand-ins for any the manifest lacks. */
const shots = new Map();
let claude = { tool: 'record_branch', account: '', changes: [], answer: '' };

let windowCtx = null;
let phoneCtx = null;
let micSize = { w: 0, h: 0 };

async function loadJson(name) {
  const response = await fetch(new URL(name, framesBase));
  if (!response.ok)
    throw new Error(`Couldn't load ${name} from the frames folder (${response.status}).`);
  return response.json();
}

function setBox(node, box) {
  for (const [key, value] of Object.entries(box)) node.style[key] = `${value}px`;
}

function layOut() {
  setBox(el.caption, { top: CAPTION_TOP });
  setBox(el.window, { left: WINDOW.x, top: WINDOW.y, width: WINDOW.w, height: WINDOW.h });
  el.windowScreen.width = SCREEN.w;
  el.windowScreen.height = SCREEN.h;

  setBox(el.phoneClip, { top: PHONE_CLIP_TOP, height: HEIGHT - PHONE_CLIP_TOP });
  setBox(el.phone, { left: PHONE.x, width: PHONE_W, height: PHONE_H, borderRadius: 76 });
  const screen = el.phone.querySelector('.phone__screen');
  setBox(screen, {
    left: PHONE_BEZEL,
    top: PHONE_BEZEL,
    width: PHONE_SCREEN_W,
    height: PHONE_STATUS + PHONE_PICTURE_H,
    borderRadius: 62,
  });
  setBox(el.phone.querySelector('.phone__status'), { height: PHONE_STATUS });
  setBox(el.phoneScreen, { width: PHONE_SCREEN_W, height: PHONE_PICTURE_H });

  for (const node of [el.claude, el.endcard]) {
    setBox(node, { top: AREA_TOP, height: SAFE_BOTTOM - AREA_TOP });
  }
  windowCtx = el.windowScreen.getContext('2d');
  phoneCtx = el.phoneScreen.getContext('2d');
  smooth(windowCtx);
  sizePhoneCanvas(1);
}

function smooth(ctx) {
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
}

/** The phone's picture is drawn at the size it shows, so a push in stays sharp. */
function sizePhoneCanvas(z) {
  const width = Math.round(PHONE_SCREEN_W * z);
  const height = Math.round(PHONE_PICTURE_H * z);
  if (el.phoneScreen.width === width && el.phoneScreen.height === height) return;
  el.phoneScreen.width = width;
  el.phoneScreen.height = height;
  smooth(phoneCtx);
}

function indexShots(manifest) {
  const list = Array.isArray(manifest.shots) ? manifest.shots : [];
  for (const shot of list) shots.set(shot.id, shot);
  report.shots = list.map((s) => s.id);
  for (const scene of SCENES) {
    if (scene.shot === undefined || shots.has(scene.shot)) continue;
    const kind = SHOTS[scene.shot]?.kind ?? 'desktop';
    const size = kind === 'phone' ? PHONE_VIEWPORT : { w: 1440, h: 1800 };
    shots.set(scene.shot, {
      id: scene.shot,
      kind,
      cssWidth: size.w,
      cssHeight: size.h,
      dpr: 1,
      frames: [],
      regions: {},
      missing: true,
    });
    if (!report.missingShots.includes(scene.shot)) report.missingShots.push(scene.shot);
  }
  // Every region a camera or the badge names, checked once.
  const missing = new Set();
  for (const scene of SCENES) {
    if (scene.shot === undefined) continue;
    const shot = shots.get(scene.shot);
    if (shot.missing === true) continue;
    const keys = [...(scene.camera ?? [])];
    if (scene.mic === true) keys.push({ region: 'textbox' });
    if (scene.highlight !== undefined) keys.push({ region: scene.highlight.region });
    for (const key of keys) keyRect(shot, key, (name) => missing.add(`${scene.shot}: ${name}`));
  }
  report.missingRegions = [...missing];
}

const FACES = [
  '400 30px "Libre Franklin"',
  '500 30px "Libre Franklin"',
  '600 30px "Libre Franklin"',
  '700 30px "Libre Franklin"',
  '400 30px Lora',
  'italic 400 30px Lora',
  '400 30px "Geist Mono"',
];

async function loadFonts() {
  await Promise.all(FACES.map((face) => document.fonts.load(face).catch(() => [])));
  await document.fonts.ready;
  for (const face of document.fonts) {
    if (face.status !== 'loaded')
      report.missingFonts.push(`${face.family} ${face.weight} ${face.style}`);
  }
}

/** How many lines a paragraph takes at a size. */
function linesOf(node, size, lineHeight) {
  node.style.fontSize = `${size}px`;
  return Math.round(node.getBoundingClientRect().height / (size * lineHeight));
}

/** The largest size at which every text takes at most two lines, and which ones don't fit. */
function fitSize(className, texts, sizes, lineHeight) {
  const box = document.createElement('div');
  box.className = 'measure';
  const node = document.createElement('p');
  node.className = className;
  node.style.marginTop = '0';
  box.append(node);
  el.stage.append(box);
  let chosen = sizes[sizes.length - 1];
  for (const size of sizes) {
    const fits = texts.every((text) => {
      node.textContent = smart(text);
      return linesOf(node, size, lineHeight) <= MAX_LINES;
    });
    if (fits) {
      chosen = size;
      break;
    }
  }
  const overflow = texts.filter((text) => {
    node.textContent = smart(text);
    return linesOf(node, chosen, lineHeight) > MAX_LINES;
  });
  box.remove();
  return { size: chosen, overflow };
}

function fitCaptions() {
  const captions = fitSize(
    'caption__text',
    CAPTIONS.map((c) => c.text),
    CAPTION_SIZES,
    CAPTION_LINE,
  );
  const notes = fitSize(
    'caption__note',
    CAPTIONS.map((c) => c.note).filter((n) => n !== ''),
    NOTE_SIZES,
    NOTE_LINE,
  );
  report.captionSize = captions.size;
  report.noteSize = notes.size;
  report.captionOverflow = captions.overflow;
  report.noteOverflow = notes.overflow;
  el.captionText.style.fontSize = `${captions.size}px`;
  el.captionNote.style.fontSize = `${notes.size}px`;

  // Beat 1's dark band holds its caption with the same space below as above.
  el.captionText.textContent = smart(CAPTIONS[0].text);
  const height = el.captionText.getBoundingClientRect().height;
  el.band.style.height = `${Math.round(CAPTION_TOP * 2 + height)}px`;
}

function buildClaude(data) {
  claude = {
    tool: typeof data.tool === 'string' ? data.tool : 'record_branch',
    account: typeof data.account === 'string' ? data.account : '',
    changes: Array.isArray(data.changes) ? data.changes.map(String) : [],
    answer: typeof data.answer === 'string' ? data.answer : '',
  };
  el.claudeQuote.textContent = `“${smart(firstSentence(claude.account))}”`;
  el.claudeTool.textContent = claude.tool;
  el.claudeChanges.replaceChildren(
    ...claude.changes.map((change, i) => {
      const item = document.createElement('li');
      item.dataset.step = `change-${i}`;
      const number = document.createElement('span');
      number.textContent = String(i + 1);
      const text = document.createElement('span');
      text.textContent = smart(change);
      item.append(number, text);
      return item;
    }),
  );
  el.claudeAnswer.textContent = smart(claude.answer);

  // Shrink the card evenly until it fits the space between the band and the safe line.
  const room = SAFE_BOTTOM - AREA_TOP;
  let scale = 1;
  el.claude.style.setProperty('--u', String(scale));
  while (el.claudeCard.getBoundingClientRect().height > room && scale > 0.7) {
    scale = Math.round((scale - 0.02) * 100) / 100;
    el.claude.style.setProperty('--u', String(scale));
  }
  report.cardScale = scale;
  report.cardOverflow = el.claudeCard.getBoundingClientRect().height > room;
}

function buildEndCard() {
  $('endcard-name').textContent = END_CARD.name;
  $('endcard-line').textContent = smart(END_CARD.line);
  $('endcard-note').textContent = smart(END_CARD.note);
}

async function init() {
  layOut();
  const [manifest, claudeData] = await Promise.all([
    loadJson('manifest.json'),
    loadJson('claude.json'),
    loadFonts(),
  ]);
  indexShots(manifest);
  fitCaptions();
  buildClaude(claudeData);
  buildEndCard();
  const micBox = el.mic.getBoundingClientRect();
  micSize = { w: micBox.width, h: micBox.height };
  return report;
}

// --- Images ----------------------------------------------------------------------------------

const IMAGE_CACHE_SIZE = 48;
/** Decoded frames by URL, most recently used last. */
const images = new Map();

function image(url) {
  let entry = images.get(url);
  if (entry !== undefined) {
    images.delete(url);
    images.set(url, entry);
    return entry;
  }
  const img = new Image();
  img.src = url;
  entry = img.decode().then(
    () => img,
    () => {
      if (!report.missingFiles.includes(url)) report.missingFiles.push(url);
      return null;
    },
  );
  images.set(url, entry);
  while (images.size > IMAGE_CACHE_SIZE) images.delete(images.keys().next().value);
  return entry;
}

// --- What shows at t -------------------------------------------------------------------------

function sceneIndexAt(t) {
  let i = 0;
  while (i + 1 < SCENES.length && t >= SCENES[i + 1].start) i += 1;
  return i;
}

/** A scene as it looks at t (which may be past its end while it fades out). */
function viewOf(scene, t) {
  const local = t - scene.start;
  if (scene.card !== undefined) return { container: scene.card, scene, local };
  const shot = shots.get(scene.shot);
  const play = scene.play ?? [0, scene.end - scene.start];
  const { index, settledAt } = frameAt(shot, play, local);
  const frame = shot.frames[index];
  const url = frame === undefined ? null : new URL(frame.file, framesBase).href;
  if (shot.kind === 'phone') {
    const phone = along(scene.camera, local, (key) => phoneState(shot, key, PHONE), mixPhone);
    return { container: 'phone', scene, shot, local, url, phone, play, settledAt };
  }
  const state = along(scene.camera, local, (key) => desktopState(shot, key, SCREEN), mixDesktop);
  return { container: 'desktop', scene, shot, local, url, place: placement(shot, state, SCREEN) };
}

/** Everything that shows at t: each container's opacity and rise, and the layers in each. */
function planAt(t) {
  const i = sceneIndexAt(t);
  const scene = SCENES[i];
  const now = viewOf(scene, t);
  const enter = scene.enter ?? 'fade';
  const plan = {
    opacity: { desktop: 0, phone: 0, claude: 0, end: 0 },
    rise: { desktop: 0, phone: 0, claude: 0, end: 0 },
    layers: { desktop: [], phone: [] },
    phone: { top: PHONE.restTop, z: 1 },
    claude: null,
    mic: null,
  };
  const add = (view, alpha) => {
    if (view.container === 'desktop' || view.container === 'phone') {
      plan.layers[view.container].push({ view, alpha });
    }
    if (view.container === 'phone') plan.phone = view.phone;
    if (view.container === 'claude') plan.claude = view;
    if (view.scene.mic === true) plan.mic = view;
  };

  const local = t - scene.start;
  if (enter === 'fade' && i > 0 && local < Math.max(TRANSITION, DIP_END)) {
    const before = viewOf(SCENES[i - 1], t);
    if (before.container === now.container) {
      const p = EASE.inOut(progress(local, 0, TRANSITION));
      add(before, 1);
      add(now, p);
      plan.opacity[now.container] = 1;
      if (now.container === 'phone') plan.phone = mixPhone(before.phone, now.phone, p);
    } else {
      const shown = EASE.out(progress(local, DIP.inAt, DIP.in));
      add(before, 1);
      add(now, 1);
      plan.opacity[before.container] = 1 - EASE.in(progress(local, 0, DIP.out));
      plan.opacity[now.container] = shown;
      plan.rise[now.container] = (1 - shown) * SLIDE.distance;
    }
  } else {
    add(now, 1);
    plan.opacity[now.container] =
      enter === 'first' ? EASE.out(progress(local, FIRST_FADE.at, FIRST_FADE.duration)) : 1;
  }
  return plan;
}

// --- Drawing ---------------------------------------------------------------------------------

function show(node, opacity, y = 0) {
  node.style.opacity = String(opacity);
  node.style.visibility = opacity > 0.001 ? 'visible' : 'hidden';
  node.style.transform = y === 0 ? '' : `translateY(${y.toFixed(2)}px)`;
}

let shownCaption = null;

function drawCaption(t) {
  const caption = CAPTIONS.find((c) => t >= c.start && t < c.end) ?? CAPTIONS[CAPTIONS.length - 1];
  if (caption !== shownCaption) {
    shownCaption = caption;
    el.captionText.textContent = smart(caption.text);
    el.captionNote.textContent = smart(caption.note);
    el.captionNote.style.display = caption.note === '' ? 'none' : '';
    el.captionText.classList.toggle('is-inverse', caption === CAPTIONS[0]);
  }
  const last = caption === CAPTIONS[CAPTIONS.length - 1];
  const out = last ? 1 : fadeOutBy(t, caption.end);
  const text = riseIn(t, caption.start + CAPTION_DELAY);
  const note = riseIn(t, caption.start + CAPTION_DELAY + NOTE_DELAY);
  show(el.captionText, text.opacity * out, text.y);
  show(el.captionNote, note.opacity * out, note.y);
  show(el.band, 1 - EASE.inOut(progress(t, BAND_FADE_START, DUR.slow)));
}

function drawMissing(ctx, width, height, view) {
  ctx.fillStyle = '#fafafa';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#6b6b6b';
  ctx.font = '500 28px "Libre Franklin"';
  ctx.textAlign = 'center';
  ctx.fillText(`Shot ${view.shot.id}: no frame`, width / 2, height / 2);
}

function drawWindow(plan, loaded) {
  show(el.window, plan.opacity.desktop, plan.rise.desktop);
  if (plan.opacity.desktop <= 0) return;
  const ctx = windowCtx;
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, SCREEN.w, SCREEN.h);
  for (const { view, alpha } of plan.layers.desktop) {
    if (alpha <= 0) continue;
    ctx.globalAlpha = alpha;
    const img = view.url === null ? null : loaded.get(view.url);
    if (img === null || img === undefined) {
      drawMissing(ctx, SCREEN.w, SCREEN.h, view);
      continue;
    }
    const { s, tx, ty } = view.place;
    ctx.drawImage(img, tx, ty, view.shot.cssWidth * s, view.shot.cssHeight * s);
    drawHighlight(ctx, view, alpha);
  }
  ctx.globalAlpha = 1;
}

/** A scene's highlight: the design system's focus ring, drawn round a region as it comes in. */
function drawHighlight(ctx, view, alpha) {
  const highlight = view.scene.highlight;
  const rect = highlight === undefined ? undefined : view.shot.regions?.[highlight.region];
  if (rect === undefined) return;
  const shown = EASE.out(progress(view.local, highlight.at, DUR.normal)) * alpha;
  if (shown <= 0) return;
  const { s, tx, ty } = view.place;
  const pad = 8;
  ctx.globalAlpha = shown;
  ctx.strokeStyle = '#0a0a0a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(
    tx + rect.x * s - pad,
    ty + rect.y * s - pad,
    rect.w * s + 2 * pad,
    rect.h * s + 2 * pad,
    6,
  );
  ctx.stroke();
  ctx.globalAlpha = alpha;
}

function drawPhone(plan, loaded) {
  show(el.phoneClip, plan.opacity.phone);
  if (plan.opacity.phone <= 0) return;
  const { top, z } = plan.phone;
  el.phone.style.top = `${(top + plan.rise.phone - PHONE_CLIP_TOP).toFixed(2)}px`;
  el.phone.style.transform = z === 1 ? '' : `scale(${z.toFixed(5)})`;
  sizePhoneCanvas(z);
  const ctx = phoneCtx;
  const width = el.phoneScreen.width;
  const height = el.phoneScreen.height;
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  for (const { view, alpha } of plan.layers.phone) {
    if (alpha <= 0) continue;
    ctx.globalAlpha = alpha;
    const img = view.url === null ? null : loaded.get(view.url);
    if (img === null || img === undefined) {
      drawMissing(ctx, width, height, view);
      continue;
    }
    ctx.drawImage(img, 0, 0, width, (width * img.naturalHeight) / img.naturalWidth);
  }
  ctx.globalAlpha = 1;
}

function drawMic(plan, t) {
  const view = plan.mic;
  if (view === null || view.container !== 'phone') {
    show(el.mic, 0);
    return;
  }
  const [from] = view.play;
  const appear = riseIn(view.local, from - 0.5);
  const gone = EASE.in(progress(view.local, view.settledAt + 1, DUR.normal));
  const opacity = plan.opacity.phone * appear.opacity * (1 - gone);
  show(el.mic, opacity, appear.y + plan.rise.phone);
  if (opacity <= 0) return;

  // Above the text box's top right corner, wherever the phone has slid to.
  const rect = view.shot.regions?.textbox ?? {
    x: 16,
    y: PHONE_VIEWPORT.h * 0.4,
    w: PHONE_VIEWPORT.w - 32,
    h: 120,
  };
  const { top, z } = plan.phone;
  const screenLeft = WIDTH / 2 + z * (PHONE_BEZEL - PHONE_W / 2);
  const right = screenLeft + z * Math.min((rect.x + rect.w) * PHONE.k, PHONE_SCREEN_W - 12);
  const bottom = top + z * (PHONE.screenTop + rect.y * PHONE.k) - 8;
  el.mic.style.left = `${(right - micSize.w).toFixed(2)}px`;
  el.mic.style.top = `${(bottom - micSize.h).toFixed(2)}px`;

  // The level meter: busy while the words come in, settling once they stop.
  const speaking =
    EASE.out(progress(view.local, from, DUR.normal)) *
    (1 - EASE.inOut(progress(view.local, view.settledAt, DUR.slower)));
  const bars = el.micBars.children;
  for (let i = 0; i < bars.length; i += 1) {
    const [rate, phase, shape] = BAR_MOTION[i];
    const wave = 0.5 + 0.5 * Math.sin(2 * Math.PI * (rate * t + phase));
    const swell = 0.6 + 0.4 * Math.sin(2 * Math.PI * (0.45 * t + i * 0.21));
    const level = clamp(speaking * shape * wave * swell, 0, 1);
    bars[i].style.height = `${(6 + 24 * level).toFixed(2)}px`;
  }
}

function drawClaude(plan) {
  show(el.claude, plan.opacity.claude, plan.rise.claude);
  if (plan.opacity.claude <= 0 || plan.claude === null) return;
  const local = plan.claude.local;
  for (const node of el.claudeCard.querySelectorAll('[data-step]')) {
    const step = node.dataset.step;
    let at = 0;
    if (step === 'reads') at = CLAUDE_STEPS.reads;
    else if (step === 'call') at = CLAUDE_STEPS.call;
    else if (step === 'answer') at = CLAUDE_STEPS.answer;
    else if (step.startsWith('change-')) {
      at = CLAUDE_STEPS.changes + Number(step.slice(7)) * CLAUDE_STEPS.changeEvery;
    }
    const rise = riseIn(local, at);
    show(node, rise.opacity, rise.y);
  }
}

function drawEndCard(t) {
  const local = t - END_CARD.at;
  show(el.endcard, local >= 0 ? 1 : 0);
  if (local < 0) return;
  for (const node of el.endcard.querySelectorAll('[data-step]')) {
    const rise = riseIn(local, END_STEPS[node.dataset.step] ?? 0, DUR.slow);
    show(node, rise.opacity, rise.y);
  }
}

// --- The API render.mjs uses -----------------------------------------------------------------

const ready = init();
window.DURATION = DURATION;
window.FPS = FPS;
window.COVER_TIME = COVER_TIME;
window.composerReady = ready;
/** The same report, which also gathers frames that fail to load while rendering. */
window.composerReport = report;

/** Draws the frame for time t (seconds) and resolves once it's fully drawn. */
window.renderAt = async (time) => {
  await ready;
  const t = clamp(Number(time), 0, DURATION);
  const plan = planAt(t);
  const urls = [...plan.layers.desktop, ...plan.layers.phone]
    .map(({ view }) => view.url)
    .filter((url) => url !== null);
  const loaded = new Map(await Promise.all(urls.map(async (url) => [url, await image(url)])));
  drawCaption(t);
  drawWindow(plan, loaded);
  drawPhone(plan, loaded);
  drawMic(plan, t);
  drawClaude(plan);
  drawEndCard(t);
  return t;
};

// --- Preview (?preview): a scrubber and a play button, outside any rendered frame -------------

function preview() {
  document.documentElement.classList.add('is-preview');
  const bar = $('preview');
  const button = $('preview-play');
  const range = $('preview-time');
  const readout = $('preview-readout');
  bar.hidden = false;
  range.max = String(DURATION);
  const fit = () => {
    const scale = Math.min(1, (window.innerHeight - 88) / HEIGHT, window.innerWidth / WIDTH);
    el.stage.style.transform = `scale(${scale})`;
  };
  fit();
  window.addEventListener('resize', fit);

  let playing = false;
  const draw = async (t) => {
    range.value = String(t);
    readout.value = `${t.toFixed(1)} s`;
    await window.renderAt(t);
  };
  const play = async () => {
    let t = Number(range.value) >= DURATION ? 0 : Number(range.value);
    while (playing && t <= DURATION) {
      await Promise.all([draw(t), new Promise((done) => setTimeout(done, 1000 / FPS))]);
      t += 1 / FPS;
    }
    playing = false;
    button.textContent = 'Play';
  };
  button.addEventListener('click', () => {
    playing = !playing;
    button.textContent = playing ? 'Pause' : 'Play';
    if (playing) void play();
  });
  range.addEventListener('input', () => {
    playing = false;
    void draw(Number(range.value));
  });
  void draw(Number(params.get('t') ?? COVER_TIME));
}

if (params.has('preview')) void ready.then(preview);
else if (params.has('t')) void window.renderAt(Number(params.get('t')));
