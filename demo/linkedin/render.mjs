// Renders the LinkedIn video (demo/linkedin/STORY.md), version 3: Sebastian presenting an 89-second,
// 4:5 vertical MP4 at 1080 × 1350 and 30 fps, drawn by the composer in compose/ from still frames
// of the real app (with the pointer the capture used, and the phone's pages taken whole so they
// scroll), his photo and his words as subtitles. Silent, until his recording is added.
//
//   node demo/linkedin/render.mjs --frames <dir> --out <file.mp4>
//   node demo/linkedin/render.mjs --frames <dir> --out <file.mp4> --audio <voice.m4a> [--cues <cues.json>]
//   node demo/linkedin/render.mjs --frames <dir> --preview
//
// <dir> holds manifest.json, claude.json and the frames they name (capture.mjs, LI-03, writes
// them). Next to the MP4 it writes cover.png, the frame LinkedIn shows before play, and an .srt of
// the subtitles, one cue each, for LinkedIn's caption upload, then prints the MP4's facts from
// ffprobe.
//
// Options:
//   --audio <file>  Sebastian's recorded voice (any format ffmpeg reads), muxed as AAC at 48 kHz.
//                   Its loudness, measured with ffmpeg, moves the ring round his photo. It starts
//                   with the video; if it runs longer, the end card holds until it ends.
//   --cues <file>   a JSON list of { at, text }, one per subtitle in order, `at` in seconds: the
//                   subtitles' times when his pace differs from the timeline's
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

import { Buffer } from 'node:buffer';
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
  BEATS,
  COVER_TIME,
  DURATION,
  END_CARD,
  FPS,
  HEIGHT,
  SCENES,
  SHOTS,
  SUBTITLE_GAP,
  WIDTH,
} from './compose/timeline.js';
import {
  ENVELOPE_RATE,
  checkCues,
  loudnessLevels,
  subtitlesFromBeats,
  subtitlesFromCues,
} from './compose/voice.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const COMPOSE_DIR = join(HERE, 'compose');
const ASSETS_DIR = join(HERE, 'assets');
const STORY = join(HERE, 'STORY.md');
const FONTS_DIR = join(ROOT, 'apps', 'web', 'node_modules', '@fontsource');
const FONT_FAMILIES = new Set(['libre-franklin', 'lora', 'geist-mono']);
const CHROMIUM_ENV = 'JOURNEYMAPPER_E2E_CHROMIUM';
const FFMPEG = process.env.FFMPEG ?? (existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : 'ffmpeg');
const FFPROBE =
  process.env.FFPROBE ?? (existsSync('/usr/bin/ffprobe') ? '/usr/bin/ffprobe' : 'ffprobe');

/** How long the end card holds after a recording that runs past the timeline. */
const AUDIO_TAIL = 0.5;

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

const STORY_SECTION = '## Storyboard and voiceover';

/**
 * Checks the timeline against STORY.md's "Storyboard and voiceover" section: the video's length,
 * size and frame rate in its heading, and each beat's times, voiceover (split at "/" into
 * subtitles) and small note, where beat 8's note is the end card's name and line. Returns the
 * differences.
 */
export function checkStory(markdown) {
  const lines = markdown.split('\n');
  const start = lines.findIndex((line) => line.startsWith(STORY_SECTION));
  if (start === -1) return [`STORY.md has no '${STORY_SECTION.slice(3)}' section.`];
  const problems = [];
  const facts = /(\d+(?:\.\d+)?) seconds, (\d+) × (\d+), (\d+) fps/.exec(lines[start]);
  if (facts === null) {
    problems.push(
      `STORY.md's heading doesn't give the length, size and frame rate: "${lines[start]}"`,
    );
  } else {
    const [seconds, width, height, fps] = facts.slice(1).map(Number);
    if (seconds !== DURATION || width !== WIDTH || height !== HEIGHT || fps !== FPS) {
      problems.push(
        `STORY.md says ${seconds} s at ${width} × ${height} and ${fps} fps; the timeline ` +
          `${DURATION} s at ${WIDTH} × ${HEIGHT} and ${FPS} fps.`,
      );
    }
  }
  const rows = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('## ')) break;
    const cells = line.split('|').map((cell) => cell.trim());
    if (cells.length >= 7 && /^\d+$/.test(cells[1])) {
      rows.push({ beat: Number(cells[1]), time: cells[2], voiceover: cells[4], note: cells[5] });
    }
  }
  if (rows.length !== BEATS.length) {
    problems.push(`STORY.md has ${rows.length} beats; the timeline has ${BEATS.length}.`);
  }
  for (const row of rows) {
    const beat = BEATS.find((b) => b.beat === row.beat);
    if (beat === undefined) {
      problems.push(`Beat ${row.beat} is in STORY.md but not in the timeline.`);
      continue;
    }
    const time = /^(\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) s$/.exec(row.time);
    if (time === null || Number(time[1]) !== beat.start || Number(time[2]) !== beat.end) {
      problems.push(
        `Beat ${row.beat}: STORY.md says "${row.time}", the timeline ${beat.start} to ${beat.end} s.`,
      );
    }
    const said = row.voiceover.split('/').map((line) => line.trim());
    const count = Math.max(said.length, beat.voiceover.length);
    for (let i = 0; i < count; i += 1) {
      if (said[i] !== beat.voiceover[i]) {
        problems.push(
          `Beat ${row.beat}, subtitle ${i + 1}: STORY.md says "${said[i] ?? ''}", the timeline ` +
            `"${beat.voiceover[i] ?? ''}".`,
        );
      }
    }
    const note = row.beat === END_CARD.beat ? `${END_CARD.name}. ${END_CARD.line}` : beat.note;
    if (row.note !== note) {
      problems.push(
        `Beat ${row.beat}'s note: STORY.md says "${row.note}", the timeline "${note}".`,
      );
    }
  }
  return problems;
}

/** Scenes back to back from 0 to the end, each inside its beat. */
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
    const beat = BEATS.find((b) => b.beat === scene.beat);
    if (beat === undefined || scene.start < beat.start || scene.end > beat.end) {
      problems.push(`Scene ${scene.id} isn't inside beat ${scene.beat}.`);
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
      const pointer = frame.pointer;
      if (
        pointer !== undefined &&
        !(
          Number.isFinite(pointer.x) &&
          Number.isFinite(pointer.y) &&
          ['move', 'click', 'tap'].includes(pointer.action)
        )
      ) {
        problems.push(
          `${name}: frame ${String(frame.file)} has a pointer without x, y and action.`,
        );
      }
      const scroll = frame.scroll;
      if (
        scroll !== undefined &&
        !(Number(scroll.y) >= 0 && Number(scroll.pageHeight) >= Number(shot.cssHeight))
      ) {
        problems.push(
          `${name}: frame ${String(frame.file)} has a scroll without y and pageHeight.`,
        );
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

// --- The local server: the composer, the fonts, the frames, his photo and the voice -----------

function inside(base, path) {
  const full = resolve(base, `.${sep}${path}`);
  return full.startsWith(base + sep) ? full : null;
}

/** Serves the composer; `voice` is the JSON at /voice/voice.json. */
function serve(framesDir, voice, port = 0) {
  const frames = resolve(framesDir);
  const voiceJson = Buffer.from(JSON.stringify(voice));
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
      if (root === 'voice' && rest.length === 1 && rest[0] === 'voice.json') {
        response.writeHead(200, { 'content-type': TYPES['.json'], 'cache-control': 'no-store' });
        response.end(voiceJson);
        return;
      }
      if (root === 'compose') path = inside(COMPOSE_DIR, rest.join(sep));
      else if (root === 'assets') path = inside(ASSETS_DIR, rest.join(sep));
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

/** Runs a command and resolves with its output: text, or a Buffer with `{ binary: true }`. */
function run(command, args, { binary = false } = {}) {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [];
    let err = '';
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => (err += chunk));
    child.once('error', (error) => fail(new Stop(`Couldn't run ${command}: ${error.message}`)));
    child.once('close', (code) => {
      const all = Buffer.concat(out);
      if (code === 0) done(binary ? all : all.toString('utf8'));
      else fail(new Stop(`${basename(command)} stopped with code ${code}:\n${err.trim()}`));
    });
  });
}

/**
 * H.264 High, yuv420p tagged BT.709, CRF 18, 30 fps, the index up front. With his recording, AAC
 * at 48 kHz, padded with silence to the video's end; without one, no audio.
 */
function encode(framesDir, out, audio) {
  const audioIn = audio === null ? [] : ['-i', audio];
  const audioOut =
    audio === null
      ? ['-an']
      : ['-map', '0:v:0', '-map', '1:a:0', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000'];
  const pad = audio === null ? [] : ['-af', 'apad', '-shortest'];
  return run(FFMPEG, [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-framerate',
    String(FPS),
    '-i',
    join(framesDir, '%05d.png'),
    ...audioIn,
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
    ...audioOut,
    ...pad,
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
      'stream=codec_type,codec_name,profile,pix_fmt,width,height,r_frame_rate,nb_frames,sample_rate,channels,duration:format=duration,size',
      '-of',
      'json',
      file,
    ]),
  );
  const video = json.streams.find((s) => s.codec_type === 'video');
  const audio = json.streams.find((s) => s.codec_type === 'audio');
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
    audio:
      audio === undefined
        ? null
        : {
            codec: audio.codec_name,
            profile: audio.profile,
            sampleRate: Number(audio.sample_rate),
            channels: Number(audio.channels),
            duration: Number(audio.duration),
          },
  };
}

// --- His voice ------------------------------------------------------------------------------

/** A recording's length in seconds, from ffprobe. */
async function audioLength(file) {
  const json = JSON.parse(
    await run(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', file]),
  );
  const seconds = Number(json.format?.duration);
  if (!(seconds > 0)) stop(`ffprobe gives no length for ${file}; is it a recording?`);
  return seconds;
}

/**
 * The recording's loudness, ENVELOPE_RATE times a second, as levels from 0 to 1: ffmpeg decodes
 * it to mono 32-bit float samples at 16 kHz, and each period's RMS in decibels is scaled by
 * loudnessLevels.
 */
async function audioEnvelope(file) {
  const rate = 16000;
  const pcm = await run(
    FFMPEG,
    [
      '-v',
      'error',
      '-i',
      file,
      '-map',
      '0:a:0',
      '-ac',
      '1',
      '-ar',
      String(rate),
      '-f',
      'f32le',
      '-',
    ],
    { binary: true },
  );
  const samples = new Float32Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 4));
  const period = rate / ENVELOPE_RATE;
  const db = new Float32Array(Math.ceil(samples.length / period));
  for (let k = 0; k < db.length; k += 1) {
    let sum = 0;
    const from = k * period;
    const to = Math.min(samples.length, from + period);
    for (let i = from; i < to; i += 1) sum += samples[i] * samples[i];
    db[k] = 20 * Math.log10(Math.sqrt(sum / Math.max(1, to - from)) + 1e-9);
  }
  return loudnessLevels(db);
}

/**
 * The voice for the composer and the .srt: the video's length, the subtitles with their times
 * (from --cues, else from the timeline) and, with a recording, its loudness.
 */
async function prepareVoice(audio, cuesFile) {
  let duration = DURATION;
  let levels = null;
  if (audio !== null) {
    const length = await audioLength(audio);
    if (length > DURATION) {
      duration = Math.ceil((length + AUDIO_TAIL) * FPS) / FPS;
      say(
        `The recording runs ${length.toFixed(2)} s: the end card holds to ${duration.toFixed(2)} s.`,
      );
    }
    const loudness = await audioEnvelope(audio);
    levels = Array.from(loudness, (level) => Math.round(level * 1000) / 1000);
    say(`Measured the recording's loudness: ${length.toFixed(2)} s, ${levels.length} levels.`);
  }
  if (cuesFile === null) {
    return {
      source: 'timeline',
      duration,
      subtitles: subtitlesFromBeats(BEATS, SUBTITLE_GAP, duration),
      levels,
    };
  }
  const cues = readJson(cuesFile);
  const wrong = checkCues(cues, duration);
  if (wrong.length > 0) stop(`The cues in ${cuesFile} can't be used:\n  ${wrong.join('\n  ')}`);
  const words = BEATS.flatMap((beat) => beat.voiceover);
  const differ = cues.filter((cue, i) => cue.text !== words[i]).length;
  if (cues.length !== words.length || differ > 0) {
    say(
      `The cues have ${cues.length} lines, STORY.md ${words.length}, and ${differ} differ in ` +
        "their words: the subtitles say what's in the cues.",
    );
  }
  return {
    source: 'cues',
    duration,
    subtitles: subtitlesFromCues(cues, BEATS, SUBTITLE_GAP, duration),
    levels,
  };
}

// --- Subtitles file -----------------------------------------------------------------------------

function srtTime(seconds) {
  const ms = Math.round(seconds * 1000);
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

/** One cue per subtitle, at its time. */
export function buildSrt(subtitles) {
  return subtitles
    .map((subtitle, i) =>
      [
        String(i + 1),
        `${srtTime(subtitle.start)} --> ${srtTime(subtitle.end)}`,
        subtitle.text,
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
      audio: { type: 'string' },
      cues: { type: 'string' },
    },
  });
  if (values.frames === undefined) stop('Name the frames folder with --frames <dir>.');
  if (!values.preview && values.out === undefined) stop('Name the video with --out <file.mp4>.');
  const workers =
    values.workers === undefined ? Math.min(4, availableParallelism()) : Number(values.workers);
  if (!(workers >= 1)) stop('--workers takes a number from 1 up.');
  const cover = values.cover === undefined ? undefined : Number(values.cover);
  if (cover !== undefined && !(cover >= 0)) stop('--cover takes a time in seconds from 0.');
  for (const key of ['audio', 'cues']) {
    const file = values[key];
    if (file !== undefined && !(existsSync(file) && statSync(file).isFile())) {
      stop(`--${key} names ${file}, which isn't a file.`);
    }
  }
  return {
    ...values,
    workers: Math.floor(workers),
    cover,
    audio: values.audio === undefined ? null : resolve(values.audio),
    cues: values.cues === undefined ? null : resolve(values.cues),
  };
}

/**
 * The cover: COVER_TIME (beat 1, his photo and the first subtitle) unless --cover says otherwise,
 * moved into the first subtitle if a recording's cues start it later.
 */
function coverTime(opts, voice) {
  if (opts.cover !== undefined) {
    if (opts.cover > voice.duration)
      stop(`--cover takes a time from 0 to ${voice.duration} seconds.`);
    return opts.cover;
  }
  const first = voice.subtitles[0];
  if (first === undefined || (COVER_TIME >= first.start + 0.5 && COVER_TIME < first.end)) {
    return COVER_TIME;
  }
  return Math.min(first.end - 0.1, Math.max(COVER_TIME, first.start + 0.6));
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
  if (report.untimed.length > 0) {
    say(
      `Scenes whose times don't match their frames, so the frames share the scene by their holds: ` +
        `${report.untimed.join('; ')}.`,
    );
  }
  say(
    `${report.subtitles} subtitles (times from ${report.voice === 'cues' ? 'the cues' : 'the timeline'}, ` +
      `the ring from ${report.loudness === 'audio' ? 'the recording' : 'the words'}) at ` +
      `${report.subtitleSize} px, notes at ${report.noteSize} px, the band down to ` +
      `${report.bandBottom} px, the intro's stage to ${report.stageBottom} px; the Claude card at ` +
      `${Math.round(report.cardScale * 100)}%.`,
  );
  const problems = [];
  if (report.missingFonts.length > 0)
    problems.push(`Fonts that didn't load: ${report.missingFonts.join(', ')}.`);
  if (report.missingPhoto) problems.push("Sebastian's photo didn't load (demo/linkedin/assets).");
  for (const text of report.subtitleOverflow)
    problems.push(
      `This subtitle takes more than two lines at ${report.subtitleSize} px: "${text}"`,
    );
  for (const text of report.noteOverflow)
    problems.push(`This note takes more than one line: "${text}"`);
  if (report.bandOverflow) {
    problems.push("The presenter band runs into the app below it, or the intro's stage too low.");
  }
  if (report.cardOverflow) problems.push("The Claude card doesn't fit above LinkedIn's controls.");
  if (problems.length > 0) {
    stop(
      `${problems.join('\n')}\nThe words are Sebastian's: propose a split or a shorter version rather than editing them.`,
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
  const voice = await prepareVoice(opts.audio, opts.cues);
  const coverAt = coverTime(opts, voice);

  const server = await serve(framesDir, voice, opts.port === undefined ? 0 : Number(opts.port));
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

    const total = Math.round(voice.duration * FPS);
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
    await shoot(pages[0].page, coverAt, cover);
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

  await encode(work, out, opts.audio);
  const srt = join(dirname(out), `${basename(out, extname(out))}.srt`);
  writeFileSync(srt, buildSrt(voice.subtitles));
  if (!opts.keep && opts.work === undefined) rmSync(work, { recursive: true, force: true });

  const facts = await probe(out);
  const mb = (facts.bytes / 1024 / 1024).toFixed(1);
  process.stdout.write(
    [
      `Video: ${out}`,
      `  ${facts.codec} ${facts.profile}, ${facts.pixelFormat}, ${facts.size}, ${facts.fps} fps, ` +
        `${facts.frames} frames, ${facts.duration.toFixed(2)} s, ${mb} MB, ` +
        (facts.audio === null
          ? 'no audio'
          : `audio ${facts.audio.codec} ${facts.audio.profile}, ${facts.audio.sampleRate} Hz, ` +
            `${facts.audio.channels} channel${facts.audio.channels === 1 ? '' : 's'}, ` +
            `${facts.audio.duration.toFixed(2)} s`),
      `Cover: ${join(dirname(out), 'cover.png')} (${coverAt.toFixed(2)} s)`,
      `Subtitles: ${srt} (${voice.subtitles.length} cues)`,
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
