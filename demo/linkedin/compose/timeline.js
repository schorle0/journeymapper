// The LinkedIn video's script, version 2: the eight beats of demo/linkedin/STORY.md's storyboard,
// Sebastian's voiceover word for word (one subtitle per line), and the scenes that show them. Read
// by the composer in the browser and by render.mjs in Node (for the .srt, the cover and the check
// that the words still match STORY.md), so it holds data only.

export const WIDTH = 1080;
export const HEIGHT = 1350;
export const FPS = 30;
export const DURATION = 72;

/** The moment LinkedIn shows before play: beat 1, his photo, the first subtitle, the blueprint in. */
export const COVER_TIME = 1.2;

/**
 * The beats, word for word from STORY.md's "Storyboard and voiceover" table. `start` and `end` are
 * the beat's times in seconds; `voiceover` is its Voiceover cell split at "/", one subtitle each;
 * `note` is its Small note. Beat 8's note is the end card's name and line, in END_CARD.
 *
 * The lines share their beat by word count. `extra`, where a beat has it, gives a line that many
 * seconds more, taken from the beat's other lines by their word counts.
 */
export const BEATS = [
  {
    beat: 1,
    start: 0,
    end: 6.5,
    voiceover: [
      'Every service has two versions.',
      'The one in the blueprint. And the one at two in the morning.',
    ],
    note: '',
  },
  {
    beat: 2,
    start: 6.5,
    end: 21.5,
    voiceover: [
      'This is journeymapper, a living service blueprint.',
      "Here's the plan for a parent calling the night helpline about a feverish baby.",
      'Every step, who does it, which systems and AI agents help.',
      'And how the parent feels.',
    ],
    // Time for the camera to come close on the feeling curve and pan from Scared to Relieved.
    extra: [0, 0, 0, 2.5],
    note: '',
  },
  {
    beat: 3,
    start: 21.5,
    end: 28,
    voiceover: [
      'This is Lene. She answers that helpline at night.',
      'She opens her step on her phone.',
    ],
    note: '',
  },
  {
    beat: 4,
    start: 28,
    end: 40,
    voiceover: [
      'And says how it really works.',
      'Babies under three months skip the clinic.',
      "At night she can't see the GP record.",
      "She's dictating with her phone's keyboard.",
    ],
    note: '',
  },
  {
    beat: 5,
    start: 40,
    end: 46.5,
    voiceover: [
      'Claude reads what she said and the blueprint, and drafts a branch.',
      'Nothing official changes.',
    ],
    note: 'Through MCP.',
  },
  {
    beat: 6,
    start: 46.5,
    end: 56,
    voiceover: [
      "Here's her branch on top of the plan.",
      'A new rule for the youngest babies. And a gap: no GP record at night.',
    ],
    note: '',
  },
  {
    beat: 7,
    start: 56,
    end: 60,
    voiceover: ['She checks it and shares it with the team.'],
    note: '',
  },
  {
    beat: 8,
    start: 60,
    end: 72,
    voiceover: [
      "Now it's a decision to make, not a complaint in someone's inbox.",
      'The blueprint runs on your own computer.',
      "It's early, and I'd like to hear what you think.",
    ],
    note: '',
  },
];

/** The quiet between two subtitles, in seconds. */
export const SUBTITLE_GAP = 0.25;

/**
 * The presenter: Sebastian, his photo (demo/linkedin/assets, cropped from his portfolio's
 * about-smile.jpg) and his name, which shows once, small, during beat 1.
 */
export const PRESENTER = { name: 'Sebastian Nause-Blüml', photo: 'sebastian.jpg' };

/**
 * Beat 8's end card: his photo comes down from the top band to sit above the logo lockup as the
 * beat begins, and the lockup (the mark, the name and the line) rises in at `at`.
 */
export const END_CARD = {
  beat: 8,
  at: 60.6,
  name: 'journeymapper',
  line: 'A living service blueprint for people and AI agents.',
};

/**
 * The shots the scenes use, with the named regions their cameras move to. LI-03's manifest
 * provides these; a missing region falls back to the whole shot, and render.mjs says so.
 * Desktop shots are captured at 1440 × 1800 CSS pixels; phone shots at the phone's viewport,
 * 390 × 844.
 */
export const SHOTS = {
  'blueprint-l1': {
    kind: 'desktop',
    what: 'Version 1, the official blueprint, at level 1: the working grid with the parent lane, its pictures and the feeling curve.',
    regions: {
      grid: 'The whole grid: stage headers and every lane.',
      'parent-lane':
        "The Parent lane and the feeling row under it, across all five stages, with the lane's label.",
      'feeling-row':
        'The Feeling row: the band under the Parent lane across the grid, with its label, the faces and the curve.',
    },
  },
  'mystep-open': {
    kind: 'phone',
    what: 'My step on the phone: Lene picks the journey, then By role › Call nurse, then reads What good looks like. Several frames.',
    regions: {},
  },
  dictation: {
    kind: 'phone',
    what: 'My step, Tell us how it really works: one frame per burst of two to four words as the account appears, then the settled box.',
    regions: {
      textbox:
        'The How it really works text box (the microphone badge sits above its top right corner).',
    },
  },
  overlay: {
    kind: 'desktop',
    what: "The working grid with Lene's branch overlaid on version 1, at level 1.",
    regions: {
      grid: 'The whole grid.',
      assessment:
        'The Assessment stage from its header down to the Behind the scenes lane, so the new decision and the GP record are both in it.',
      'new-step':
        "The new decision, Send babies under three months straight to the children's emergency department.",
      'gp-record': "Look up the family's GP record, at risk.",
    },
  },
  share: {
    kind: 'phone',
    what: 'My step on the phone: the preview, Save privately, then Share. Several frames.',
    regions: {
      foot: "The lower part of the phone's screen, where My step's preview buttons, its notes and the shared branch sit; the page can't scroll them higher.",
    },
  },
  branches: {
    kind: 'desktop',
    what: "The working grid's top bar, before and after: the Branches count goes up. Two frames or more.",
    regions: {
      'branches-button': 'The Branches button with its count.',
    },
  },
};

/**
 * The scenes, in order and back to back. Each shows a shot (or a card) during [start, end):
 *
 * - `shot`: a shot id from SHOTS, or `card`: 'claude' or 'end'.
 * - `play`: [from, to] in seconds from the scene's start; the shot's frames play over it by
 *   their hold weights, showing the first before and the last after. Default: the whole scene.
 * - `camera`: keys `{ at, region, crop, zoom }`, `at` in seconds from the scene's start. The
 *   camera eases (in_out) from key to key and holds before the first and after the last.
 *   `region` names one of the shot's regions (default: the whole shot); `crop` is
 *   [x0, y0, x1, y1] in fractions of that region; `zoom` scales the fitted view about its centre.
 *   On a phone the camera raises the phone just enough for the region to sit in view, and
 *   `zoom` scales the whole phone about its top centre.
 * - `enter`: how the scene comes in. 'fade' (default) cross-fades from the scene before: within
 *   the same device the screens dissolve; otherwise the old one fades out as the new one rises
 *   in. 'none' continues the same shot without a transition. 'first' fades in from the empty
 *   surface.
 * - `mic`: the dictation badge, its level meter moving while the frames advance.
 * - `highlight`: `{ region, at }`, a ring drawn round a region from `at` seconds in.
 */
export const SCENES = [
  {
    id: 'opening',
    beat: 1,
    start: 0,
    end: 6.5,
    shot: 'blueprint-l1',
    enter: 'first',
    camera: [
      { at: 0, region: 'grid', zoom: 1 },
      { at: 6.5, region: 'grid', zoom: 1.05 },
    ],
  },
  {
    id: 'plan',
    beat: 2,
    start: 6.5,
    end: 21.5,
    shot: 'blueprint-l1',
    enter: 'none',
    // With the subtitles' times (beat 2's `extra`), from the beat's start:
    // - "This is journeymapper" (0 s): the whole grid.
    // - "Here's the plan for a parent" (2.4 s): in to the parent's pictures, and a pan along her
    //   lane, about 1.8 times.
    // - "Every step, who does it, which systems and AI agents help" (7.1 s): back out to the
    //   whole grid, every lane in view.
    // - "And how the parent feels" (10.8 s): down to the feeling curve at the left, its label and
    //   Scared, about 2.1 times, then a pan along it to Relieved by the beat's end.
    camera: [
      { at: 0, region: 'grid', zoom: 1.05 },
      { at: 2.5, region: 'grid', zoom: 1.05 },
      { at: 3.6, region: 'parent-lane', crop: [0, 0, 0.5, 1] },
      { at: 7, region: 'parent-lane', crop: [0.5, 0, 1, 1] },
      { at: 8.3, region: 'grid', zoom: 1.05 },
      { at: 10.4, region: 'grid', zoom: 1.05 },
      { at: 11.3, region: 'feeling-row', crop: [0, 0, 0.42, 1] },
      { at: 14.8, region: 'feeling-row', crop: [0.58, 0, 1, 1] },
    ],
  },
  {
    id: 'open-step',
    beat: 3,
    start: 21.5,
    end: 28,
    shot: 'mystep-open',
    play: [0.6, 5.9],
    camera: [{ at: 0 }],
  },
  {
    id: 'dictate',
    beat: 4,
    start: 28,
    end: 40,
    shot: 'dictation',
    // The frames' holds are seconds of dictation (capture.mjs), about 12 in all: bursts at five
    // words a second, then the whole text held for 1.5 s, to the scene's end.
    play: [0.4, 12],
    mic: true,
    camera: [{ at: 0.3 }, { at: 1.6, region: 'textbox', zoom: 1.35 }],
  },
  {
    id: 'claude',
    beat: 5,
    start: 40,
    end: 46.5,
    card: 'claude',
  },
  {
    id: 'branch',
    beat: 6,
    start: 46.5,
    end: 56,
    shot: 'overlay',
    // The new decision with "A new rule for the youngest babies" (3.3 s in, 49.8 s), then the
    // at-risk GP record with "And a gap: no GP record at night" (about 6.5 s in).
    camera: [
      { at: 0, region: 'grid' },
      { at: 1, region: 'grid' },
      { at: 2.2, region: 'assessment' },
      { at: 2.6, region: 'assessment' },
      { at: 3.7, region: 'new-step' },
      { at: 5.9, region: 'new-step' },
      { at: 7.4, region: 'gp-record' },
    ],
  },
  {
    id: 'share',
    beat: 7,
    start: 56,
    end: 58.4,
    shot: 'share',
    play: [0.3, 2.2],
    // Raised: the preview's buttons, its notes and the shared branch are at the foot of My step.
    camera: [{ at: 0, region: 'foot' }],
  },
  {
    id: 'count',
    beat: 7,
    start: 58.4,
    end: 60,
    shot: 'branches',
    play: [0.7, 0.9],
    camera: [{ at: 0, region: 'branches-button' }],
    highlight: { region: 'branches-button', at: 0.85 },
  },
  {
    id: 'end',
    beat: 8,
    start: 60,
    end: 72,
    card: 'end',
  },
];
