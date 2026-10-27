// Sebastian's voice in the LinkedIn video (since version 2): when each subtitle shows, and how
// loud he is at each moment, which moves the ring round his photo. Pure functions of the timeline,
// read by the composer in the browser and by render.mjs in Node (the .srt, --cues and --audio).
//
// Without a recording, the loudness is a speech envelope built from the subtitles' words: a soft
// pulse for each syllable, with pauses at commas and full stops. With one, render.mjs measures the
// recording's loudness with ffmpeg and hands the composer those levels instead. Either way the
// levels are smoothed the same way, so the ring moves gently.

/** Loudness samples per second. */
export const ENVELOPE_RATE = 100;

/** How fast the smoothed level follows the voice: rising, then falling, in seconds. */
const ATTACK = 0.045;
const RELEASE = 0.16;

/**
 * The text envelope's pace: seconds per syllable at most and at least (slower than this and the
 * line is spoken at this pace, then he pauses), how much of a subtitle's time the line takes, and
 * the pauses, in syllables.
 */
const PACE = { slowest: 0.27, fastest: 0.15, share: 0.88, lead: 0.08 };
const PAUSE = { word: 0.35, comma: 1.6, stop: 2.6 };

// --- Subtitles ------------------------------------------------------------------------------

/** How many words a line holds. */
export function wordCount(text) {
  return text.split(/\s+/).filter((word) => word !== '').length;
}

/**
 * The subtitles from the timeline: each beat's voiceover lines share the beat by their word
 * counts, after any line's `extra` seconds (a beat's optional list) are set aside for it, and each
 * shows from the start of its share until `gap` seconds before the next one starts. The video's
 * last line holds to the end.
 */
export function subtitlesFromBeats(beats, gap, duration) {
  const subtitles = [];
  for (const beat of beats) {
    const words = beat.voiceover.map(wordCount);
    const total = words.reduce((sum, n) => sum + n, 0);
    const extra = beat.voiceover.map((_, i) => Number(beat.extra?.[i] ?? 0));
    const spare = beat.end - beat.start - extra.reduce((sum, s) => sum + s, 0);
    let at = beat.start;
    for (const [i, text] of beat.voiceover.entries()) {
      const share = extra[i] + (total > 0 ? (spare * words[i]) / total : 0);
      subtitles.push({ beat: beat.beat, start: round(at), end: round(at + share - gap), text });
      at += share;
    }
  }
  const last = subtitles.at(-1);
  if (last !== undefined) last.end = duration;
  return subtitles;
}

/**
 * The subtitles from a recording's cues (`{ at, text }`, in order): each shows from its `at` until
 * `gap` seconds before the next, and the last to the end. Its beat is the one it starts in.
 */
export function subtitlesFromCues(cues, beats, gap, duration) {
  return cues.map((cue, i) => {
    const next = cues[i + 1];
    const beat = [...beats].reverse().find((b) => cue.at >= b.start) ?? beats[0];
    return {
      beat: beat.beat,
      start: round(cue.at),
      end: next === undefined ? duration : round(Math.max(cue.at, next.at - gap)),
      text: cue.text,
    };
  });
}

/** Problems with a cues file's contents, as sentences; none when it can be used. */
export function checkCues(cues, duration) {
  if (!Array.isArray(cues) || cues.length === 0)
    return ['The cues should be a list of { at, text }.'];
  const problems = [];
  let before = -Infinity;
  for (const [i, cue] of cues.entries()) {
    const at = Number(cue?.at);
    if (!(at >= 0)) problems.push(`Cue ${i + 1} has no time ("at") of 0 seconds or more.`);
    else if (at <= before)
      problems.push(`Cue ${i + 1} at ${at} s doesn't come after the one before.`);
    else if (at >= duration) problems.push(`Cue ${i + 1} at ${at} s is after the video's end.`);
    if (typeof cue?.text !== 'string' || cue.text.trim() === '')
      problems.push(`Cue ${i + 1} has no text.`);
    if (at >= 0) before = at;
  }
  return problems;
}

function round(seconds) {
  return Math.round(seconds * 1000) / 1000;
}

// --- The text's speech envelope --------------------------------------------------------------

/** About how many syllables a word has: its vowel groups, or its letters for a short acronym. */
export function syllables(word) {
  const letters = word.replace(/[^A-Za-z]/g, '');
  if (letters === '') return 0;
  if (letters.length <= 4 && letters === letters.toUpperCase() && letters.length > 1) {
    return letters.length;
  }
  const lower = letters.toLowerCase();
  let count = (lower.match(/[aeiouy]+/g) ?? []).length;
  if (count > 1 && /[^aeiouyl]e$/.test(lower)) count -= 1;
  return Math.max(1, count);
}

/** A number from 0 to 1 that depends only on its two inputs: the same variation every render. */
function wobble(a, b) {
  let h = (Math.imul(a + 1, 0x9e3779b1) ^ Math.imul(b + 7, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  return ((h ^ (h >>> 13)) >>> 0) / 0xffffffff;
}

/**
 * A subtitle's syllables as `{ at, width, peak }` (seconds and 0 to 1): spoken from its start at a
 * calm pace, slowing no further than PACE.slowest, a soft pulse each, a breath at each comma and a
 * longer one at each full stop.
 */
function syllablePulses(subtitle, index) {
  const words = subtitle.text.split(/\s+/).filter((word) => word !== '');
  const plan = [];
  let units = 0;
  for (const [w, word] of words.entries()) {
    const count = syllables(word);
    for (let s = 0; s < count; s += 1) {
      const stressed = s === 0 && (count > 1 || word.replace(/[^A-Za-z]/g, '').length > 3);
      plan.push({ unit: units + 0.5, stressed, key: w * 16 + s });
      units += 1;
    }
    if (w === words.length - 1) break;
    units += /[,;:]$/.test(word) ? PAUSE.comma : /[.?!]$/.test(word) ? PAUSE.stop : PAUSE.word;
  }
  if (units <= 0) return [];
  const window = subtitle.end - subtitle.start;
  const unit = Math.min(
    PACE.slowest,
    Math.max(PACE.fastest, (window * PACE.share - PACE.lead) / units),
  );
  return plan.map(({ unit: u, stressed, key }) => ({
    at: subtitle.start + PACE.lead + u * unit,
    width: unit * 1.35,
    peak: Math.min(1, (stressed ? 0.92 : 0.66) + 0.16 * (wobble(index, key) - 0.5)),
  }));
}

/** The raw speech envelope of the subtitles, sampled at ENVELOPE_RATE from 0 to `duration`. */
export function textEnvelope(subtitles, duration) {
  const levels = new Float32Array(Math.ceil(duration * ENVELOPE_RATE) + 1);
  for (const [i, subtitle] of subtitles.entries()) {
    for (const pulse of syllablePulses(subtitle, i)) {
      const from = Math.max(0, Math.floor((pulse.at - pulse.width / 2) * ENVELOPE_RATE));
      const to = Math.min(
        levels.length - 1,
        Math.ceil((pulse.at + pulse.width / 2) * ENVELOPE_RATE),
      );
      for (let k = from; k <= to; k += 1) {
        const x = (k / ENVELOPE_RATE - (pulse.at - pulse.width / 2)) / pulse.width;
        if (x <= 0 || x >= 1) continue;
        const level = pulse.peak * Math.sin(Math.PI * x) ** 2;
        if (level > levels[k]) levels[k] = level;
      }
    }
  }
  return levels;
}

// --- Smoothing and reading ------------------------------------------------------------------

/** The levels smoothed: quick to rise, slower to fall, so the ring breathes rather than flickers. */
export function smoothEnvelope(levels) {
  const up = 1 - Math.exp(-1 / (ENVELOPE_RATE * ATTACK));
  const down = 1 - Math.exp(-1 / (ENVELOPE_RATE * RELEASE));
  const out = new Float32Array(levels.length);
  let y = 0;
  for (let k = 0; k < levels.length; k += 1) {
    const x = Math.min(1, Math.max(0, Number(levels[k]) || 0));
    y += (x > y ? up : down) * (x - y);
    out[k] = y;
  }
  return out;
}

/** The level at `t` seconds, between samples by straight lines; 0 outside the envelope. */
export function levelAt(levels, t) {
  const x = t * ENVELOPE_RATE;
  if (!(x >= 0) || x > levels.length - 1) return 0;
  const k = Math.floor(x);
  const a = levels[k];
  const b = levels[Math.min(levels.length - 1, k + 1)];
  return a + (b - a) * (x - k);
}

/**
 * A recording's loudness as levels from 0 to 1, from its RMS in decibels per sample period: the
 * loud end is its 95th percentile of the voiced periods, and 36 dB under that is silence. So a quiet
 * phone recording moves the ring as much as a loud one.
 */
export function loudnessLevels(rmsDb) {
  const voiced = [...rmsDb].filter((db) => db > -60).sort((a, b) => a - b);
  if (voiced.length === 0) return new Float32Array(rmsDb.length);
  const top = voiced[Math.min(voiced.length - 1, Math.floor(voiced.length * 0.95))];
  const floor = top - 36;
  return Float32Array.from(rmsDb, (db) => Math.min(1, Math.max(0, (db - floor) / (top - floor))));
}
