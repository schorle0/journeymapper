/* global window, document, location, fetch, Image, URL, URLSearchParams, setTimeout */
// The LinkedIn video's composer: lays out one 1080 × 1350 frame for a time t. render.mjs calls
// window.renderAt(t) for every frame and screenshots the page; with ?preview the page plays itself
// with a scrubber, and with ?t=12.5 it draws that one moment.
//
// Version 3 is Sebastian presenting. Through the first two beats his photo is large and centred,
// his name and role under it, the blueprint faint behind; as he says "Here's the MVP." the photo
// settles into the top corner and the working grid comes forward. From then on the line he's saying
// sits beside his photo as a subtitle, and a soft ring round the photo moves with his voice. The
// app moves as a person drives it: a pointer glides to each real click or hover the capture made,
// the camera follows with eased moves and comes close around clicks, each response dissolves in,
// and the phone's pages scroll smoothly. The voice's timing comes from render.mjs
// (../voice/voice.json: the subtitles' times, the video's length and, with a recording, its
// loudness), or else from the timeline.
//
// A frame depends on t alone: everything below is computed from t, the timeline, the voice and the
// frames, with the design system's easings as plain functions. Nothing reads a clock while
// drawing, and nothing animates by itself.

import {
  along,
  desktopState,
  keyRect,
  mixDesktop,
  mixPhone,
  phoneState,
  placement,
} from './camera.js';
import { frameLayers, frameTimes } from './frames.js';
import { DUR, EASE, SLIDE, clamp, fadeOutBy, lerp, progress, riseIn } from './motion.js';
import { drawArrow, drawRipple, drawTap, pointerAt, pointerSchedule, tapsAt } from './pointer.js';
import {
  BEATS,
  COVER_TIME,
  DURATION,
  END_CARD,
  FPS,
  HEIGHT,
  INTRO,
  PRESENTER,
  SCENES,
  SHOTS,
  SUBTITLE_GAP,
  WIDTH,
} from './timeline.js';
import { levelAt, smoothEnvelope, subtitlesFromBeats, textEnvelope } from './voice.js';

// --- Layout (video pixels) -------------------------------------------------------------------

const MARGIN = 64;
const CONTENT_W = WIDTH - 2 * MARGIN;
/** LinkedIn's player controls cover the bottom 140 px: nothing that matters goes below this. */
const SAFE_BOTTOM = HEIGHT - 140;

/**
 * The presenter band: his photo at the top left, `photo` across, with `edge` to the frame's sides
 * and top, and the subtitle beside it, `gap` from the photo, to the right edge. A two-line
 * subtitle sits level with the photo's middle; a beat's small note goes under two lines.
 */
const BAND = { edge: 52, photo: 128, gap: 28, noteGap: 14 };
const TEXT_X = BAND.edge + BAND.photo + BAND.gap;
const TEXT_W = WIDTH - BAND.edge - TEXT_X;
/** Centred lines (the intro's, the end card's) run across the frame inside the band's edges. */
const WIDE_W = WIDTH - 2 * BAND.edge;
/**
 * The intro's stage: his photo `photo` across, centred, its top at `top`; his name and role
 * `nameGap` under it; the subtitle `textGap` under them.
 */
const STAGE = { photo: 300, top: 292, nameGap: 30, textGap: 40 };
const SUBTITLE_LINE = 1.15;
/** The subtitle's size: the largest at which every subtitle takes two lines at most. */
const SUBTITLE_SIZES = [54, 53, 52, 51, 50, 49, 48, 47, 46];
const SUBTITLE_LINES = 2;
const NOTE_SIZES = [32, 31, 30, 29, 28];
const NOTE_LINE = 1.4;
const NOTE_LINES = 1;

/** Where the app's window, phone and cards start: under the band, its note and 32 px more. */
const AREA_TOP = 256;

/** The ring round the photo: its gap and stroke as shares of the photo, and how far it swells. */
const RING = { gap: 0.07, width: 0.022, swell: 0.07, haloSwell: 0.22 };

/** The browser's top bar: its tab strip and its toolbar (compose.css draws them). */
const BROWSER = { tabs: 40, toolbar: 48 };
const WINDOW = {
  x: MARGIN,
  y: AREA_TOP,
  w: CONTENT_W,
  h: HEIGHT - MARGIN - AREA_TOP,
  bar: BROWSER.tabs + BROWSER.toolbar,
};
const SCREEN = {
  w: WINDOW.w,
  h: WINDOW.h - WINDOW.bar,
  safe: { x: 0, y: 0, w: WINDOW.w, h: SAFE_BOTTOM - (WINDOW.y + WINDOW.bar) },
  pad: 20,
  // The closest the camera goes: the team's close-ups, whose frames capture.mjs takes at 3×.
  maxScale: 3.2,
};
/** Through the intro the window is held back, faint and a little small, until it comes forward. */
const HELD_BACK = { opacity: 0.2, scale: 0.955 };

const PHONE_VIEWPORT = { w: 390, h: 844 };
const PHONE_SCREEN_W = 540;
const PHONE_BEZEL = 16;
const PHONE_STATUS = 60;
/** The strip under the picture with the home indicator, so the bar never covers the app. */
const PHONE_HOME = 34;
const PHONE_K = PHONE_SCREEN_W / PHONE_VIEWPORT.w;
const PHONE_PICTURE_H = Math.round(PHONE_VIEWPORT.h * PHONE_K);
const PHONE_W = PHONE_SCREEN_W + 2 * PHONE_BEZEL;
const PHONE_H = PHONE_PICTURE_H + PHONE_STATUS + PHONE_HOME + 2 * PHONE_BEZEL;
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

/**
 * The pointer's size in video pixels, from the overview to the closest zoom (a real cursor grows
 * a little with the screen's zoom), its ripple's reach, and a tap circle's radius in CSS pixels.
 */
const CURSOR = { small: 28, large: 38, from: 0.66, to: 2.2, ripple: 26, tap: 21 };

// --- Timing (seconds) ------------------------------------------------------------------------

/** The cross-fade between two scenes on the same device: the screens dissolve. */
const TRANSITION = DUR.slow;
/**
 * Between different devices (the window, the phone, a card) a dip instead, so that two devices
 * never sit on top of each other: the old one fades out, and the new one rises in just after.
 */
const DIP = { out: DUR.normal, inAt: 0.2, in: SLIDE.duration };
const DIP_END = DIP.inAt + DIP.in;
/** A beat's small note rises in this long after the beat starts. */
const NOTE_DELAY = 0.45;
/** The opening blueprint fades in from the empty surface; his photo fades in at once. */
const FIRST_FADE = { at: 0.3, duration: DUR.slowest };
const PHOTO_FADE = DUR.normal;
/** His name and role rise in just after his photo, and fade as the photo starts to settle. */
const NAME_IN = 0.2;
/**
 * The settle, in shares of INTRO.settle. The intro's last line shows in its place beside the
 * corner from the start, above the window, and the photo comes to it: across and smaller first
 * (`across`), then up into the corner (`up`), so it's clear of the line before it reaches the
 * line's height. The window comes forward meanwhile.
 */
const SETTLE = { across: [0, 0.5], up: [0.25, 0.5], window: [0.3, 0.7] };
/** A scene's pointer fades in as the scene starts. */
const POINTER_IN = DUR.normal;
/**
 * As the last beat begins, his photo moves from the band to above the end card's lockup: down
 * first, then across, so it passes under that beat's first subtitle rather than through it,
 * growing as it goes.
 */
const PHOTO_MOVE = {
  at: BEATS[BEATS.length - 1].start,
  down: [0, 0.55],
  across: [0.3, 0.6],
  grow: [0.15, 0.75],
  size: 176,
};
/** The Claude card's steps, from the start of its scene. */
const CLAUDE_STEPS = { reads: 0.4, call: 1, changes: 1.5, changeEvery: 0.4, answer: 4.1 };
/** The end card's lockup, after END_CARD.at. */
const END_STEPS = { mark: 0, name: 0.15, line: 0.35 };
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
  presenter: $('presenter'),
  presenterRing: $('presenter-ring'),
  presenterHalo: $('presenter-halo'),
  presenterPhoto: $('presenter-photo'),
  stageName: $('stage-name'),
  subtitle: $('subtitle'),
  subtitleText: $('subtitle-text'),
  note: $('note'),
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
  endcardPresenter: $('endcard-presenter'),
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
  missingPhoto: false,
  untimed: [],
  voice: 'timeline',
  loudness: 'text',
  duration: DURATION,
  subtitles: 0,
  subtitleSize: 0,
  noteSize: 0,
  subtitleOverflow: [],
  noteOverflow: [],
  bandBottom: 0,
  bandOverflow: false,
  stageBottom: 0,
  cardScale: 1,
  cardOverflow: false,
};

/**
 * The voice: how long the video runs, the subtitles with their times, and the smoothed loudness
 * that moves the ring, sampled at ENVELOPE_RATE.
 */
let track = { duration: DURATION, subtitles: [], levels: new Float32Array(1) };
/** When his photo starts to settle into the corner: as the intro's last line starts. */
let settleAt = BEATS[INTRO.beat - 1].end - INTRO.settle;
/** Where the subtitles and the note sit, once the subtitle's size is known. */
const band = { textTop: 0, noteTop: 0, stageTextTop: 0 };
/** His photo's box on the intro's stage, in the band and on the end card: left, top, diameter. */
const photoBox = {
  stage: { x: (WIDTH - STAGE.photo) / 2, y: STAGE.top, d: STAGE.photo },
  band: { x: BAND.edge, y: BAND.edge, d: BAND.photo },
  end: { x: (WIDTH - PHOTO_MOVE.size) / 2, y: AREA_TOP, d: PHOTO_MOVE.size },
};

/** The manifest's shots by id, with stand-ins for any the manifest lacks. */
const shots = new Map();
/** Each scene's frame times and pointer, worked out once the manifest is in. */
const sceneData = new Map();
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
  setBox(el.window, { left: WINDOW.x, top: WINDOW.y, width: WINDOW.w, height: WINDOW.h });
  setBox(el.window.querySelector('.window__tabs'), { height: BROWSER.tabs });
  setBox(el.window.querySelector('.window__toolbar'), { height: BROWSER.toolbar });
  el.windowScreen.width = SCREEN.w;
  el.windowScreen.height = SCREEN.h;

  setBox(el.phoneClip, { top: PHONE_CLIP_TOP, height: HEIGHT - PHONE_CLIP_TOP });
  setBox(el.phone, { left: PHONE.x, width: PHONE_W, height: PHONE_H, borderRadius: 78 });
  const screen = el.phone.querySelector('.phone__screen');
  setBox(screen, {
    left: PHONE_BEZEL,
    top: PHONE_BEZEL,
    width: PHONE_SCREEN_W,
    height: PHONE_STATUS + PHONE_PICTURE_H + PHONE_HOME,
    borderRadius: 62,
  });
  setBox(el.phone.querySelector('.phone__status'), { height: PHONE_STATUS });
  setBox(el.phoneScreen, { width: PHONE_SCREEN_W, height: PHONE_PICTURE_H });
  setBox(el.phone.querySelector('.phone__home'), { height: PHONE_HOME });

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
  // Every region a camera or the badge names, checked once; and each scene's frame times.
  const missing = new Set();
  for (const scene of SCENES) {
    if (scene.shot === undefined) continue;
    const shot = shots.get(scene.shot);
    const times = frameTimes(shot, scene);
    const from = Array.isArray(scene.pointerFrom)
      ? { x: scene.pointerFrom[0], y: scene.pointerFrom[1] }
      : undefined;
    const schedule = scene.still === undefined ? pointerSchedule(shot, times, from) : null;
    sceneData.set(scene, { times, schedule });
    if (shot.missing === true) continue;
    if (Array.isArray(scene.at) && scene.at.length !== shot.frames.length - 1) {
      report.untimed.push(
        `${scene.id} (${scene.at.length + 1} times for ${shot.frames.length} frames)`,
      );
    }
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

/**
 * The largest size at which every text takes at most `maxLines` lines in the width it shows at
 * (`texts` are `{ text, width }`), and which ones don't fit.
 */
function fitSize(className, texts, sizes, lineHeight, maxLines) {
  const box = document.createElement('div');
  box.className = 'measure';
  const node = document.createElement('p');
  node.className = className;
  node.style.margin = '0';
  node.style.position = 'static';
  box.append(node);
  el.stage.append(box);
  const lines = (item, size) => {
    box.style.width = `${item.width}px`;
    node.textContent = smart(item.text);
    return linesOf(node, size, lineHeight);
  };
  let chosen = sizes[sizes.length - 1];
  for (const size of sizes) {
    if (texts.every((item) => lines(item, size) <= maxLines)) {
      chosen = size;
      break;
    }
  }
  const overflow = texts.filter((item) => lines(item, chosen) > maxLines).map((item) => item.text);
  box.remove();
  return { size: chosen, overflow };
}

/** Where a subtitle shows: centred on the intro's stage or the end card, or beside his photo. */
function widthOf(subtitle) {
  if (subtitle.beat === END_CARD.beat) return WIDE_W;
  if (subtitle.beat <= INTRO.beat && subtitle.start < settleAt - 0.01) return WIDE_W;
  return TEXT_W;
}

/**
 * Sizes the subtitles and the notes; places them beside his photo, and the intro's on the stage
 * under his name and role; and measures each line's width on one line.
 */
function fitBand() {
  const subtitles = fitSize(
    'subtitle__text',
    track.subtitles.map((s) => ({ text: s.text, width: widthOf(s) })),
    SUBTITLE_SIZES,
    SUBTITLE_LINE,
    SUBTITLE_LINES,
  );
  const notes = fitSize(
    'note',
    BEATS.filter((b) => b.note !== '').map((b) => ({ text: b.note, width: TEXT_W })),
    NOTE_SIZES,
    NOTE_LINE,
    NOTE_LINES,
  );
  report.subtitleSize = subtitles.size;
  report.noteSize = notes.size;
  report.subtitleOverflow = subtitles.overflow;
  report.noteOverflow = notes.overflow;
  el.subtitleText.style.fontSize = `${subtitles.size}px`;
  el.note.style.fontSize = `${notes.size}px`;

  const twoLines = SUBTITLE_LINES * subtitles.size * SUBTITLE_LINE;
  band.textTop = Math.round(BAND.edge + BAND.photo / 2 - twoLines / 2);
  band.noteTop = Math.round(band.textTop + twoLines + BAND.noteGap);
  setBox(el.note, { left: TEXT_X, top: band.noteTop, width: TEXT_W });

  // The stage: his name and role under the large photo, then the subtitle.
  el.stageName.querySelector('.stage-name__name').textContent = PRESENTER.name;
  el.stageName.querySelector('.stage-name__role').textContent = PRESENTER.role;
  const nameTop = STAGE.top + STAGE.photo + STAGE.nameGap;
  setBox(el.stageName, { left: BAND.edge, top: nameTop, width: WIDE_W });
  band.stageTextTop = Math.round(
    nameTop + el.stageName.getBoundingClientRect().height + STAGE.textGap,
  );
  report.stageBottom = Math.round(band.stageTextTop + twoLines);

  // The band's lowest point: the note, or the photo's ring.
  const ring = BAND.photo * (RING.gap + RING.haloSwell / 2);
  report.bandBottom = Math.round(
    Math.max(band.noteTop + NOTE_LINES * notes.size * NOTE_LINE, BAND.edge + BAND.photo + ring),
  );
  report.bandOverflow = report.bandBottom > AREA_TOP - 16 || report.stageBottom > SAFE_BOTTOM - 40;
}

/** The voice from render.mjs, or else the timeline's subtitles and their text's envelope. */
async function loadVoice() {
  let data = null;
  try {
    const response = await fetch(new URL('../voice/voice.json', location.href));
    if (response.ok) data = await response.json();
  } catch {
    data = null;
  }
  const duration = Number(data?.duration) >= DURATION ? Number(data.duration) : DURATION;
  const subtitles = Array.isArray(data?.subtitles)
    ? data.subtitles.map((s) => ({
        beat: Number(s.beat),
        start: Number(s.start),
        end: Number(s.end),
        text: String(s.text),
      }))
    : subtitlesFromBeats(BEATS, SUBTITLE_GAP, duration);
  const raw = Array.isArray(data?.levels)
    ? Float32Array.from(data.levels)
    : textEnvelope(subtitles, duration);
  track = { duration, subtitles, levels: smoothEnvelope(raw) };
  report.voice = data?.source === 'cues' ? 'cues' : 'timeline';
  report.loudness = Array.isArray(data?.levels) ? 'audio' : 'text';
  report.duration = duration;
  report.subtitles = subtitles.length;
  // His photo settles as the intro's last line starts ("Here's the MVP.").
  const intro = subtitles.filter((s) => s.beat === INTRO.beat);
  if (intro.length > 0) settleAt = intro[intro.length - 1].start;
}

/** His photo, from demo/linkedin/assets. */
async function loadPhoto() {
  const img = el.presenterPhoto;
  img.alt = PRESENTER.name;
  img.src = new URL(`../assets/${PRESENTER.photo}`, location.href).href;
  try {
    await img.decode();
  } catch {
    report.missingPhoto = true;
    report.missingFiles.push(img.src);
  }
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
  // The space his photo comes down into, above the mark; offsets ignore the preview's scaling.
  setBox(el.endcardPresenter, { width: PHOTO_MOVE.size, height: PHOTO_MOVE.size });
  photoBox.end = {
    x: el.endcard.offsetLeft + el.endcardPresenter.offsetLeft,
    y: el.endcard.offsetTop + el.endcardPresenter.offsetTop,
    d: PHOTO_MOVE.size,
  };
}

async function init() {
  layOut();
  const [manifest, claudeData] = await Promise.all([
    loadJson('manifest.json'),
    loadJson('claude.json'),
    loadFonts(),
    loadVoice(),
    loadPhoto(),
  ]);
  indexShots(manifest);
  fitBand();
  buildClaude(claudeData);
  buildEndCard();
  const micBox = el.mic.getBoundingClientRect();
  micSize = { w: micBox.width, h: micBox.height };
  return report;
}

// --- Images ----------------------------------------------------------------------------------

const IMAGE_CACHE_SIZE = 32;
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

/**
 * A scene as it looks at t (which may be past its end while it fades out): the frames showing,
 * each with its opacity and scroll, where the camera puts them, and the pointer.
 */
function viewOf(scene, t) {
  const local = t - scene.start;
  if (scene.card !== undefined) return { container: scene.card, scene, local };
  const shot = shots.get(scene.shot);
  const data = sceneData.get(scene);
  const layers = shot.frames.length === 0 ? [] : frameLayers(shot, scene, data.times, local);
  const pictures = layers.map((layer) => ({
    url: new URL(shot.frames[layer.index].file, framesBase).href,
    alpha: layer.alpha,
    scroll: layer.scroll,
  }));
  const view = { scene, shot, local, pictures, times: data.times, schedule: data.schedule };
  if (shot.kind === 'phone') {
    const phone = along(scene.camera, local, (key) => phoneState(shot, key, PHONE), mixPhone);
    return { ...view, container: 'phone', phone };
  }
  const state = along(scene.camera, local, (key) => desktopState(shot, key, SCREEN), mixDesktop);
  return { ...view, container: 'desktop', place: placement(shot, state, SCREEN) };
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

// --- The presenter ---------------------------------------------------------------------------

function show(node, opacity, y = 0) {
  node.style.opacity = String(opacity);
  node.style.visibility = opacity > 0.001 ? 'visible' : 'hidden';
  node.style.transform = y === 0 ? '' : `translateY(${y.toFixed(2)}px)`;
}

/** How far the photo, its line or the window has settled from the intro's stage, eased: 0 to 1. */
function settled(t, which) {
  const [from, length] = SETTLE[which];
  return EASE.inOut(progress(t, settleAt + from * INTRO.settle, length * INTRO.settle));
}

/** The subtitle at t: the last to have started (the first before any has). */
function subtitleAt(t) {
  let current = track.subtitles[0];
  for (const subtitle of track.subtitles) {
    if (t < subtitle.start) break;
    current = subtitle;
  }
  return current;
}

/**
 * Where a subtitle sits: centred on the intro's stage under his name, beside his photo in the
 * band, or centred across the top on the end card. The intro's last line, which starts as his
 * photo settles, shows beside the corner the photo is settling into: it never crosses the window.
 */
function placeOf(subtitle) {
  const stage = { left: BAND.edge, top: band.stageTextTop, width: WIDE_W, centred: true };
  const beside = { left: TEXT_X, top: band.textTop, width: TEXT_W, centred: false };
  if (subtitle.beat === END_CARD.beat) {
    return { left: BAND.edge, top: band.textTop, width: WIDE_W, centred: true };
  }
  if (subtitle.beat > INTRO.beat) return beside;
  return subtitle.start < settleAt - 0.01 ? stage : beside;
}

let shownSubtitle = null;

/** The line he's saying: it rises in at its time and fades out just before the next. */
function drawSubtitle(t) {
  const subtitle = subtitleAt(t);
  if (subtitle === undefined) {
    show(el.subtitle, 0);
    return;
  }
  show(el.subtitle, 1);
  if (subtitle !== shownSubtitle) {
    shownSubtitle = subtitle;
    el.subtitleText.textContent = smart(subtitle.text);
  }
  const place = placeOf(subtitle);
  el.subtitle.classList.toggle('is-centred', place.centred);
  setBox(el.subtitle, { left: place.left, top: place.top, width: place.width });
  const last = subtitle === track.subtitles[track.subtitles.length - 1];
  const text = riseIn(t, subtitle.start);
  show(el.subtitleText, text.opacity * (last ? 1 : fadeOutBy(t, subtitle.end)), text.y);
}

let shownNote = null;

/** A beat's small note, under the subtitle, through its beat. */
function drawNote(t) {
  const beat = BEATS.find((b) => t >= b.start && t < b.end) ?? BEATS[BEATS.length - 1];
  if (beat.note === '') {
    show(el.note, 0);
    return;
  }
  if (beat !== shownNote) {
    shownNote = beat;
    el.note.textContent = smart(beat.note);
  }
  const rise = riseIn(t, beat.start + NOTE_DELAY);
  show(el.note, rise.opacity * fadeOutBy(t, beat.end), rise.y);
}

/**
 * His photo: large on the intro's stage, settling into the band's corner as the intro's last line
 * starts (across and smaller, then up), then, as the last beat begins, moving to above the end
 * card's lockup (down, then across, growing). The ring round it
 * swells and darkens with his voice, and the halo behind it glows a little. His name and role sit
 * under it on the stage and fade as it starts to settle.
 */
function drawPresenter(t) {
  const { stage, band: corner, end } = photoBox;
  const across = settled(t, 'across');
  let box = {
    x: lerp(stage.x, corner.x, across),
    y: lerp(stage.y, corner.y, settled(t, 'up')),
    d: lerp(stage.d, corner.d, across),
  };
  if (t >= PHOTO_MOVE.at) {
    const move = PHOTO_MOVE;
    const part = ([from, duration]) => EASE.inOut(progress(t, move.at + from, duration));
    box = {
      x: lerp(corner.x, end.x, part(move.across)),
      y: lerp(corner.y, end.y, part(move.down)),
      d: lerp(corner.d, end.d, part(move.grow)),
    };
  }
  setBox(el.presenter, { left: box.x, top: box.y, width: box.d, height: box.d });
  show(el.presenter, EASE.out(progress(t, 0, PHOTO_FADE)));
  const level = clamp(levelAt(track.levels, t), 0, 1);
  const style = el.presenter.style;
  style.setProperty('--level', level.toFixed(4));
  style.setProperty('--ring-gap', `${(box.d * RING.gap).toFixed(2)}px`);
  style.setProperty('--ring-width', `${Math.max(2, box.d * RING.width).toFixed(2)}px`);
  el.presenterRing.style.transform = `scale(${(1 + RING.swell * level).toFixed(4)})`;
  el.presenterHalo.style.transform = `scale(${(1 + RING.haloSwell * level).toFixed(4)})`;

  const name = riseIn(t, NAME_IN);
  show(el.stageName, name.opacity * (1 - EASE.in(progress(t, settleAt, DUR.normal))), name.y);
}

// --- The app's screens -----------------------------------------------------------------------

function drawMissing(ctx, width, height, view) {
  ctx.fillStyle = '#fafafa';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#6b6b6b';
  ctx.font = '500 28px "Libre Franklin"';
  ctx.textAlign = 'center';
  ctx.fillText(`Shot ${view.shot.id}: no frame`, width / 2, height / 2);
}

/**
 * The window: held back through the intro (faint and a little small), coming forward as his photo
 * settles; its screen draws the camera's view of the frames, then the pointer over them.
 */
function drawWindow(plan, loaded, t) {
  const forward = settled(t, 'window');
  const opacity = plan.opacity.desktop * lerp(HELD_BACK.opacity, 1, forward);
  const scale = lerp(HELD_BACK.scale, 1, forward);
  el.window.style.opacity = String(opacity);
  el.window.style.visibility = opacity > 0.001 ? 'visible' : 'hidden';
  const rise = plan.rise.desktop;
  el.window.style.transform =
    rise === 0 && scale === 1 ? '' : `translateY(${rise.toFixed(2)}px) scale(${scale.toFixed(5)})`;
  if (opacity <= 0) return;
  const ctx = windowCtx;
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, SCREEN.w, SCREEN.h);
  for (const { view, alpha } of plan.layers.desktop) {
    if (alpha <= 0) continue;
    if (view.pictures.length === 0) {
      ctx.globalAlpha = alpha;
      drawMissing(ctx, SCREEN.w, SCREEN.h, view);
      continue;
    }
    const { s, tx, ty } = view.place;
    for (const picture of view.pictures) {
      const img = loaded.get(picture.url);
      ctx.globalAlpha = alpha * picture.alpha;
      if (img === null || img === undefined) {
        drawMissing(ctx, SCREEN.w, SCREEN.h, view);
        continue;
      }
      ctx.drawImage(img, tx, ty, view.shot.cssWidth * s, view.shot.cssHeight * s);
    }
    ctx.globalAlpha = alpha;
    drawHighlight(ctx, view, alpha);
    drawPointer(ctx, view, alpha);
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

/** The desktop's pointer over the screen: the arrow where the capture's was, and its ripples. */
function drawPointer(ctx, view, alpha) {
  const schedule = view.schedule;
  if (schedule === null || schedule.events.length === 0) return;
  const state = pointerAt(schedule, view.local);
  if (state === null) return;
  const { s, tx, ty } = view.place;
  const shown = alpha * EASE.out(progress(view.local, 0, POINTER_IN));
  if (shown <= 0) return;
  const zoom = clamp((s - CURSOR.from) / (CURSOR.to - CURSOR.from), 0, 1);
  const size = lerp(CURSOR.small, CURSOR.large, zoom);
  for (const ripple of state.ripples) {
    drawRipple(ctx, tx + ripple.x * s, ty + ripple.y * s, ripple.p, CURSOR.ripple, shown);
  }
  drawArrow(ctx, tx + state.x * s, ty + state.y * s, size, state.press, shown);
}

/**
 * The phone: raised or pushed in by the camera; its screen draws the frames (a page taken whole at
 * its scroll position), then her taps over them.
 */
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
  const k = width / PHONE_VIEWPORT.w;
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  for (const { view, alpha } of plan.layers.phone) {
    if (alpha <= 0) continue;
    if (view.pictures.length === 0) {
      ctx.globalAlpha = alpha;
      drawMissing(ctx, width, height, view);
      continue;
    }
    for (const picture of view.pictures) {
      const img = loaded.get(picture.url);
      ctx.globalAlpha = alpha * picture.alpha;
      if (img === null || img === undefined) {
        drawMissing(ctx, width, height, view);
        continue;
      }
      // The frame's pixels per CSS pixel; a page taken whole shows from its scroll position.
      const density = img.naturalWidth / PHONE_VIEWPORT.w;
      const sy = clamp((picture.scroll ?? 0) * density, 0, img.naturalHeight - 1);
      const sh = Math.min(img.naturalHeight - sy, PHONE_VIEWPORT.h * density);
      ctx.drawImage(img, 0, sy, img.naturalWidth, sh, 0, 0, width, sh * (width / img.naturalWidth));
    }
    if (view.schedule !== null) {
      for (const tap of tapsAt(view.schedule, view.local)) {
        drawTap(ctx, tap.x * k, tap.y * k, CURSOR.tap * k, tap.alpha * alpha, tap.scale);
      }
    }
  }
  ctx.globalAlpha = 1;
}

function drawMic(plan, t) {
  const view = plan.mic;
  if (view === null || view.container !== 'phone') {
    show(el.mic, 0);
    return;
  }
  // After her tap (frame 1) the words come (frame 2 on); the last frame is the settled box.
  const times = view.times;
  const tapped = times[1] ?? 0;
  const words = times[2] ?? tapped;
  const settledAt = times[times.length - 1] ?? words;
  const appear = riseIn(view.local, tapped + 0.15);
  const gone = EASE.in(progress(view.local, settledAt + 1, DUR.normal));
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
    EASE.out(progress(view.local, words, DUR.normal)) *
    (1 - EASE.inOut(progress(view.local, settledAt, DUR.slower)));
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
Object.defineProperty(window, 'DURATION', { get: () => track.duration });
window.FPS = FPS;
window.COVER_TIME = COVER_TIME;
window.composerReady = ready;
/** The same report, which also gathers frames that fail to load while rendering. */
window.composerReport = report;

/** Draws the frame for time t (seconds) and resolves once it's fully drawn. */
window.renderAt = async (time) => {
  await ready;
  const t = clamp(Number(time), 0, track.duration);
  const plan = planAt(t);
  const urls = [...plan.layers.desktop, ...plan.layers.phone].flatMap(({ view }) =>
    view.pictures.map((picture) => picture.url),
  );
  const loaded = new Map(await Promise.all(urls.map(async (url) => [url, await image(url)])));
  drawSubtitle(t);
  drawNote(t);
  drawPresenter(t);
  drawWindow(plan, loaded, t);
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
  range.max = String(track.duration);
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
    let t = Number(range.value) >= track.duration ? 0 : Number(range.value);
    while (playing && t <= track.duration) {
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
