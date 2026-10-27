// Renders the LinkedIn video (demo/linkedin/STORY.md): a 60-second, silent, 4:5 vertical MP4 at
// 1080 × 1350 and 30 fps, drawn by the composer in compose/ from still frames of the real app.
//
//   node demo/linkedin/render.mjs --frames <dir> --out <file.mp4>
//   node demo/linkedin/render.mjs --frames <dir> --preview
//
// <dir> holds manifest.json, claude.json and the frames they name (capture.mjs, LI-03, writes
// them). Next to the MP4 it writes cover.png, the frame LinkedIn shows before play, and an .srt of
// the captions and notes for LinkedIn's caption upload, then prints the MP4's facts from ffprobe.
//
// Options:
//   --workers <n>   pages rendering at once (default: up to 4)
//   --cover <s>     the cover's time in seconds (default: the timeline's COVER_TIME)
//   --work <dir>    where the PNG frames go (default: a new temporary folder, removed afterwards)
//   --keep          keep the PNG frames
//   --preview       serve the composer with a scrubber and print its address instead of rendering
//   --port <n>      the port for --preview (default: any free one)
//
// Plain Node with no dependencies of its own. It drives the container's Chromium through
// Playwright (never `playwright install`; name another Chromium with JOURNEYMAPPER_E2E_CHROMIUM)
// and encodes with the system ffmpeg (FFMPEG and FFPROBE name others). The page reaches nothing
// but this script's own server on 127.0.0.1; any other request is refused and stops the render.

import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { availableParallelism, tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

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
} from './compose/timeline.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const COMPOSE_DIR = join(HERE, 'compose');
const STORY = join(HERE, 'STORY.md');
const FONTS_DIR = join(ROOT, 'apps', 'web', 'node_modules', '@fontsource');
const FONT_FAMILIES = new Set(['libre-franklin', 'lora', 'geist-mono']);
const CHROMIUM_ENV = 'JOURNEYMAPPER_E2E_CHROMIUM';
const FFMPEG = process.env.FFMPEG ?? (existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : 'ffmpeg');
const FFPROBE =
  process.env.FFPROBE ?? (existsSync('/usr/bin/ffprobe') ? '/usr/bin/ffprobe' : 'ffprobe');

/** LinkedIn takes up to 5 GB, but a feed video should be small; past these the script says so. */
const MAX_BYTES = 200 * 1024 * 1024;
const AIM_BYTES = 50 * 1024 * 1024;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

function say(line) {
  process.stderr.write(`${line}\n`);
}

class Stop extends Error {}

function stop(message) {
  throw new Stop(message);
}

// --- The words: still Sebastian's, word for word ------------------------------------------------

/**
 * Checks the timeline's captions against STORY.md's "Storyboard and captions" table: each beat's
 * times, caption and note, and beat 8's end card after "Then:". Returns the differences.
 */
export function checkStory(markdown) {
  const lines = markdown.split('\n');
  const start = lines.findIndex((line) => line.startsWith('## Storyboard and captions'));
  if (start === -1) return ["STORY.md has no 'Storyboard and captions' section."];
  const rows = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('## ')) break;
    const cells = line.split('|').map((cell) => cell.trim());
    if (cells.length >= 7 && /^\d+$/.test(cells[1])) {
      rows.push({ beat: Number(cells[1]), time: cells[2], caption: cells[4], note: cells[5] });
    }
  }
  const problems = [];
  if (rows.length !== CAPTIONS.length) {
    problems.push(`STORY.md has ${rows.length} beats; the timeline has ${CAPTIONS.length}.`);
  }
  for (const row of rows) {
    const caption = CAPTIONS.find((c) => c.beat === row.beat);
    if (caption === undefined) {
      problems.push(`Beat ${row.beat} is in STORY.md but not in the timeline.`);
      continue;
    }
    const time = /^(\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) s$/.exec(row.time);
    if (time === null || Number(time[1]) !== caption.start || Number(time[2]) !== caption.end) {
      problems.push(
        `Beat ${row.beat}: STORY.md says "${row.time}", the timeline ${caption.start} to ${caption.end} s.`,
      );
    }
    let text = row.caption;
    let note = row.note;
    if (row.beat === END_CARD.beat) {
      const [before, after] = row.caption.split(' Then: ');
      text = before;
      const end = `${END_CARD.name}. ${END_CARD.line}`;
      if (after !== end)
        problems.push(
          `Beat ${row.beat}'s end card: STORY.md says "${after}", the timeline "${end}".`,
        );
      if (note !== END_CARD.note) {
        problems.push(
          `Beat ${row.beat}'s note: STORY.md says "${note}", the timeline "${END_CARD.note}".`,
        );
      }
      note = '';
    }
    if (text !== caption.text) {
      problems.push(
        `Beat ${row.beat}'s caption: STORY.md says "${text}", the timeline "${caption.text}".`,
      );
    }
    if (note !== caption.note) {
      problems.push(
        `Beat ${row.beat}'s note: STORY.md says "${note}", the timeline "${caption.note}".`,
      );
    }
  }
  return problems;
}

/** Scenes back to back from 0 to the end, each inside one caption's beat. */
function checkScenes() {
  const problems = [];
  let at = 0;
  for (const scene of SCENES) {
    if (scene.start !== at)
      problems.push(`Scene ${scene.id} starts at ${scene.start} s, not ${at} s.`);
    if (scene.end <= scene.start) problems.push(`Scene ${scene.id} ends before it starts.`);
    at = scene.end;
    if (scene.shot !== undefined && SHOTS[scene.shot] === undefined) {
      problems.push(`Scene ${scene.id} uses shot ${scene.shot}, which SHOTS doesn't describe.`);
    }
  }
  if (at !== DURATION) problems.push(`The scenes end at ${at} s, not ${DURATION} s.`);
  return problems;
}

// --- The frames ---------------------------------------------------------------------------------

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    return stop(`Couldn't read ${path}: ${error.message}`);
  }
}

/** Reads and checks the frame folder; returns what's missing, which the video shows as stand-ins. */
function checkFrames(dir) {
  const manifest = readJson(join(dir, 'manifest.json'));
  const claude = readJson(join(dir, 'claude.json'));
  if (!Array.isArray(manifest.shots)) stop('manifest.json has no "shots" list.');
  const problems = [];
  for (const shot of manifest.shots) {
    const name = `Shot ${String(shot.id)}`;
    if (typeof shot.id !== 'string') problems.push('A shot has no id.');
    if (shot.kind !== 'desktop' && shot.kind !== 'phone')
      problems.push(`${name}: kind is "${shot.kind}".`);
    for (const key of ['cssWidth', 'cssHeight', 'dpr']) {
      if (!(Number(shot[key]) > 0)) problems.push(`${name}: ${key} isn't a positive number.`);
    }
    if (!Array.isArray(shot.frames) || shot.frames.length === 0) {
      problems.push(`${name} has no frames.`);
      continue;
    }
    for (const frame of shot.frames) {
      const file = typeof frame.file === 'string' ? resolve(dir, frame.file) : '';
      if (file === '' || !file.startsWith(resolve(dir) + sep) || !existsSync(file)) {
        problems.push(`${name}: frame ${String(frame.file)} isn't in the frames folder.`);
      }
    }
  }
  for (const key of ['tool', 'account', 'answer']) {
    if (typeof claude[key] !== 'string' || claude[key] === '')
      problems.push(`claude.json has no "${key}".`);
  }
  if (
    !Array.isArray(claude.changes) ||
    claude.changes.length < 1 ||
    claude.changes.length > 6 ||
    !claude.changes.every((line) => typeof line === 'string' && line !== '')
  ) {
    problems.push('claude.json should list the changes as one to six lines of text.');
  } else {
    // The card lists the tool's own lines, so its answer ("…with 6 changes…") should count them.
    const counted = /\bwith (\d+) changes?\b/.exec(String(claude.answer));
    if (counted !== null && Number(counted[1]) !== claude.changes.length) {
      say(`claude.json lists ${claude.changes.length} changes, but its answer says ${counted[1]}.`);
    }
  }
  if (problems.length > 0) stop(`The frames folder has problems:\n  ${problems.join('\n  ')}`);
  const have = new Set(manifest.shots.map((s) => s.id));
  return Object.keys(SHOTS).filter((id) => !have.has(id));
}

// --- The local server: the composer, the app's fonts and the frames, nothing else ---------------

function inside(base, path) {
  const full = resolve(base, `.${sep}${path}`);
  return full.startsWith(base + sep) ? full : null;
}

function serve(framesDir, port = 0) {
  const frames = resolve(framesDir);
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    let path = null;
    try {
      const parts = decodeURIComponent(url.pathname)
        .split('/')
        .filter((p) => p !== '');
      if (parts.length === 0) {
        response.writeHead(302, { location: '/compose/index.html?preview' }).end();
        return;
      }
      const [root, ...rest] = parts;
      if (root === 'compose') path = inside(COMPOSE_DIR, rest.join(sep));
      else if (root === 'frames') path = inside(frames, rest.join(sep));
      else if (root === 'fonts' && rest.length === 2 && FONT_FAMILIES.has(rest[0])) {
        path = inside(join(FONTS_DIR, rest[0], 'files'), rest[1]);
      }
    } catch {
      path = null;
    }
    if (path === null || !existsSync(path) || !statSync(path).isFile()) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      'content-type': TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    response.end(readFileSync(path));
  });
  return new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      done({
        origin: `http://127.0.0.1:${address.port}`,
        close: () => new Promise((closed) => server.close(() => closed())),
      });
    });
  });
}

// --- Chromium -----------------------------------------------------------------------------------

/** Playwright's Chromium: the global `playwright`, else the web app's `@playwright/test`. */
function loadChromium() {
  const attempts = [
    () => createRequire(import.meta.url)('playwright'),
    () => createRequire(join(ROOT, 'apps', 'web', 'package.json'))('@playwright/test'),
  ];
  for (const attempt of attempts) {
    try {
      return attempt().chromium;
    } catch {
      // try the next one
    }
  }
  return stop(
    "Playwright isn't installed here, and the video is drawn in Chromium. Run this where Playwright " +
      `is (the cloud container has it), and name a Chromium with ${CHROMIUM_ENV} if it isn't the ` +
      'default. Never run playwright install.',
  );
}

/** A page with the composer loaded, which may reach nothing but `origin`. */
async function openComposer(browser, origin, refused, problems) {
  const context = await browser.newContext({
    viewport: { width: WIDTH, height: HEIGHT },
    deviceScaleFactor: 1,
  });
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(`${origin}/`) || url.startsWith('data:')) return route.continue();
    refused.add(url);
    return route.abort('blockedbyclient');
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  await page.goto(`${origin}/compose/index.html`, { waitUntil: 'load' });
  const report = await page.evaluate('window.composerReady');
  return { page, context, report };
}

async function shoot(page, t, path) {
  await page.evaluate((time) => globalThis.renderAt(time), t);
  await page.screenshot({ path, type: 'png', animations: 'disabled', caret: 'hide', scale: 'css' });
}

// --- Encoding -----------------------------------------------------------------------------------

function run(command, args) {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (err += chunk));
    child.once('error', (error) => fail(new Stop(`Couldn't run ${command}: ${error.message}`)));
    child.once('close', (code) => {
      if (code === 0) done(out);
      else fail(new Stop(`${basename(command)} stopped with code ${code}:\n${err.trim()}`));
    });
  });
}

/** H.264 High, yuv420p tagged BT.709, CRF 18, 30 fps, no audio, the index up front. */
function encode(framesDir, out) {
  return run(FFMPEG, [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-framerate',
    String(FPS),
    '-i',
    join(framesDir, '%05d.png'),
    '-vf',
    'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
    '-c:v',
    'libx264',
    '-profile:v',
    'high',
    '-preset',
    'slow',
    '-crf',
    '18',
    '-pix_fmt',
    'yuv420p',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-colorspace',
    'bt709',
    '-color_range',
    'tv',
    '-r',
    String(FPS),
    '-an',
    '-movflags',
    '+faststart',
    out,
  ]);
}

async function probe(file) {
  const json = JSON.parse(
    await run(FFPROBE, [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_type,codec_name,profile,pix_fmt,width,height,r_frame_rate,nb_frames:format=duration,size',
      '-of',
      'json',
      file,
    ]),
  );
  const video = json.streams.find((s) => s.codec_type === 'video');
  const [num, den] = String(video.r_frame_rate).split('/').map(Number);
  return {
    codec: video.codec_name,
    profile: video.profile,
    pixelFormat: video.pix_fmt,
    size: `${video.width} × ${video.height}`,
    fps: den > 0 ? num / den : num,
    frames: Number(video.nb_frames),
    duration: Number(json.format.duration),
    bytes: Number(json.format.size),
    audioStreams: json.streams.filter((s) => s.codec_type === 'audio').length,
  };
}

// --- Captions file ------------------------------------------------------------------------------

function srtTime(seconds) {
  const ms = Math.round(seconds * 1000);
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

/** The captions and notes with their times; beat 8's end card gets a cue of its own. */
export function buildSrt() {
  const cues = [];
  for (const caption of CAPTIONS) {
    const end = caption.beat === END_CARD.beat ? END_CARD.at : caption.end;
    cues.push({ start: caption.start, end, lines: [caption.text, caption.note] });
  }
  cues.push({
    start: END_CARD.at,
    end: DURATION,
    lines: [`${END_CARD.name}. ${END_CARD.line}`, END_CARD.note],
  });
  return cues
    .map((cue, i) =>
      [
        String(i + 1),
        `${srtTime(cue.start)} --> ${srtTime(cue.end)}`,
        ...cue.lines.filter((line) => line !== ''),
      ].join('\r\n'),
    )
    .join('\r\n\r\n')
    .concat('\r\n');
}

// --- Main ---------------------------------------------------------------------------------------

function options() {
  const { values } = parseArgs({
    options: {
      frames: { type: 'string' },
      out: { type: 'string' },
      workers: { type: 'string' },
      cover: { type: 'string' },
      work: { type: 'string' },
      keep: { type: 'boolean', default: false },
      preview: { type: 'boolean', default: false },
      port: { type: 'string' },
    },
  });
  if (values.frames === undefined) stop('Name the frames folder with --frames <dir>.');
  if (!values.preview && values.out === undefined) stop('Name the video with --out <file.mp4>.');
  const workers =
    values.workers === undefined ? Math.min(4, availableParallelism()) : Number(values.workers);
  if (!(workers >= 1)) stop('--workers takes a number from 1 up.');
  const cover = values.cover === undefined ? COVER_TIME : Number(values.cover);
  if (!(cover >= 0 && cover <= DURATION))
    stop(`--cover takes a time from 0 to ${DURATION} seconds.`);
  return { ...values, workers: Math.floor(workers), cover };
}

/** Says what the composer found, and stops on what would put wrong words or fonts on screen. */
function judge(report) {
  if (report.missingShots.length > 0) {
    say(`Not in the manifest, drawn as stand-ins: ${report.missingShots.join(', ')}.`);
  }
  if (report.missingRegions.length > 0) {
    say(
      `Regions not in the manifest, so the camera shows the whole shot: ${report.missingRegions.join('; ')}.`,
    );
  }
  say(
    `Captions at ${report.captionSize} px, notes at ${report.noteSize} px; ` +
      `the Claude card at ${Math.round(report.cardScale * 100)}%.`,
  );
  const problems = [];
  if (report.missingFonts.length > 0)
    problems.push(`Fonts that didn't load: ${report.missingFonts.join(', ')}.`);
  for (const text of report.captionOverflow)
    problems.push(`This caption takes more than two lines: "${text}"`);
  for (const text of report.noteOverflow)
    problems.push(`This note takes more than two lines: "${text}"`);
  if (report.cardOverflow) problems.push("The Claude card doesn't fit above LinkedIn's controls.");
  if (problems.length > 0) {
    stop(
      `${problems.join('\n')}\nThe words are Sebastian's: propose a shorter version rather than editing them.`,
    );
  }
}

async function main() {
  const opts = options();
  const framesDir = resolve(opts.frames);
  const wrong = [...checkStory(readFileSync(STORY, 'utf8')), ...checkScenes()];
  if (wrong.length > 0) stop(`The timeline and STORY.md disagree:\n  ${wrong.join('\n  ')}`);
  const absent = checkFrames(framesDir);
  if (absent.length > 0) say(`The manifest has no ${absent.join(', ')}.`);

  const server = await serve(framesDir, opts.port === undefined ? 0 : Number(opts.port));
  if (opts.preview) {
    say(`The composer, with a scrubber: ${server.origin}/compose/index.html?preview`);
    say('Add &t=<seconds> to start at a moment. Ctrl+C stops the server.');
    process.once('SIGINT', () => void server.close().then(() => process.exit(0)));
    return;
  }

  const out = resolve(opts.out);
  mkdirSync(dirname(out), { recursive: true });
  const work =
    opts.work === undefined ? mkdtempSync(join(tmpdir(), 'jm-linkedin-')) : resolve(opts.work);
  mkdirSync(work, { recursive: true });

  const chromium = loadChromium();
  const executablePath = process.env[CHROMIUM_ENV];
  const browser = await chromium.launch({
    headless: true,
    args: ['--force-color-profile=srgb', '--font-render-hinting=none', '--hide-scrollbars'],
    ...(executablePath === undefined || executablePath === '' ? {} : { executablePath }),
  });
  const refused = new Set();
  const problems = [];
  const started = Date.now();
  try {
    const pages = [];
    for (let i = 0; i < opts.workers; i += 1)
      pages.push(await openComposer(browser, server.origin, refused, problems));
    judge(pages[0].report);

    const total = Math.round(DURATION * FPS);
    const chunk = Math.ceil(total / pages.length);
    let done = 0;
    let told = 0;
    say(`Rendering ${total} frames with ${pages.length} pages into ${work}`);
    await Promise.all(
      pages.map(async ({ page }, w) => {
        for (let i = w * chunk; i < Math.min(total, (w + 1) * chunk); i += 1) {
          await shoot(page, i / FPS, join(work, `${String(i).padStart(5, '0')}.png`));
          done += 1;
          const tenth = Math.floor((done / total) * 10);
          if (tenth > told) {
            told = tenth;
            say(`  ${tenth * 10}%`);
          }
          if (refused.size > 0 || problems.length > 0) return;
        }
      }),
    );
    if (refused.size > 0)
      stop(`The page asked for something outside 127.0.0.1:\n  ${[...refused].join('\n  ')}`);
    if (problems.length > 0) stop(`The page reported errors:\n  ${problems.join('\n  ')}`);

    const cover = join(dirname(out), 'cover.png');
    await shoot(pages[0].page, opts.cover, cover);
    const late = await pages[0].page.evaluate('window.composerReport');
    if (late !== undefined && late.missingFiles.length > 0) {
      say(`Frames that wouldn't load: ${late.missingFiles.join(', ')}.`);
    }
    for (const { context } of pages) await context.close();
  } finally {
    await browser.close();
    await server.close();
  }
  say(`Drawn in ${Math.round((Date.now() - started) / 1000)} s. Encoding.`);

  await encode(work, out);
  const srt = join(dirname(out), `${basename(out, extname(out))}.srt`);
  writeFileSync(srt, buildSrt());
  if (!opts.keep && opts.work === undefined) rmSync(work, { recursive: true, force: true });

  const facts = await probe(out);
  const mb = (facts.bytes / 1024 / 1024).toFixed(1);
  process.stdout.write(
    [
      `Video: ${out}`,
      `  ${facts.codec} ${facts.profile}, ${facts.pixelFormat}, ${facts.size}, ${facts.fps} fps, ` +
        `${facts.frames} frames, ${facts.duration.toFixed(2)} s, ${mb} MB, ` +
        `${facts.audioStreams === 0 ? 'no audio' : `${facts.audioStreams} audio streams`}`,
      `Cover: ${join(dirname(out), 'cover.png')}`,
      `Captions: ${srt}`,
      opts.keep || opts.work !== undefined ? `Frames: ${work}` : '',
    ]
      .filter((line) => line !== '')
      .join('\n')
      .concat('\n'),
  );
  if (facts.bytes > MAX_BYTES) stop(`The video is ${mb} MB, over the 200 MB this aims under.`);
  if (facts.bytes > AIM_BYTES)
    say(`The video is ${mb} MB: fine for LinkedIn, but more than the 50 MB aimed for.`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    say(error instanceof Stop ? error.message : (error.stack ?? String(error)));
    process.exitCode = 1;
  });
}
