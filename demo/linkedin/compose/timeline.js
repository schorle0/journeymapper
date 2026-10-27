// The LinkedIn video's script: the eight beats of demo/linkedin/STORY.md's storyboard, their
// captions word for word, and the scenes that show them. Read by the composer in the browser and by
// render.mjs in Node (for the .srt, the cover and the check that the captions still match
// STORY.md), so it holds data only.

export const WIDTH = 1080;
export const HEIGHT = 1350;
export const FPS = 30;
export const DURATION = 60;

/** The moment LinkedIn shows before play: beat 1, title and blueprint both settled. */
export const COVER_TIME = 3.2;

/**
 * The captions, one per beat, word for word from STORY.md's "Storyboard and captions" table.
 * `start` and `end` are the beat's times in seconds. Beat 8's caption cell goes on, after
 * "Then:", with the end card's name and line, which are in END_CARD.
 */
export const CAPTIONS = [
  {
    beat: 1,
    start: 0,
    end: 4,
    text: 'The blueprint says one thing. The night shift says another.',
    note: '',
  },
  {
    beat: 2,
    start: 4,
    end: 14,
    text: 'This is the plan for a night call about a feverish baby.',
    note: 'Every step, who does it, which systems and AI agents help, and how the parent feels.',
  },
  {
    beat: 3,
    start: 14,
    end: 20,
    text: 'Lene answers the helpline at night. She opens her step on her phone.',
    note: '',
  },
  {
    beat: 4,
    start: 20,
    end: 32,
    text: 'And says how it really goes.',
    note: "Dictated with the phone's keyboard.",
  },
  {
    beat: 5,
    start: 32,
    end: 38,
    text: 'Claude turns her words into a branch of the blueprint.',
    note: "Through MCP. The official version doesn't change.",
  },
  {
    beat: 6,
    start: 38,
    end: 49,
    text: 'Her branch, on top of the plan.',
    note: "Babies under three months skip the clinic. The GP record isn't there at night.",
  },
  {
    beat: 7,
    start: 49,
    end: 55,
    text: 'She checks it and shares it with the team.',
    note: '',
  },
  {
    beat: 8,
    start: 55,
    end: 60,
    text: "Now it's a decision to make, not a complaint in someone's inbox.",
    note: '',
  },
];

/** Beat 8's end card: the logo mark, the name, the line and the small note. */
export const END_CARD = {
  beat: 8,
  /** When the lockup rises in, after the caption has had time to be read. */
  at: 57,
  name: 'journeymapper',
  line: 'A living service blueprint for people and AI agents.',
  note: 'The blueprint runs on your own computer.',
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
    end: 4,
    shot: 'blueprint-l1',
    enter: 'first',
    camera: [
      { at: 0, region: 'grid', zoom: 1 },
      { at: 4, region: 'grid', zoom: 1.05 },
    ],
  },
  {
    id: 'plan',
    beat: 2,
    start: 4,
    end: 14,
    shot: 'blueprint-l1',
    enter: 'none',
    camera: [
      { at: 0, region: 'grid', zoom: 1.05 },
      { at: 1.2, region: 'grid', zoom: 1.05 },
      { at: 3.8, region: 'parent-lane', crop: [0, 0, 0.42, 1] },
      { at: 9.4, region: 'parent-lane', crop: [0.58, 0, 1, 1] },
    ],
  },
  {
    id: 'open-step',
    beat: 3,
    start: 14,
    end: 20,
    shot: 'mystep-open',
    play: [0.6, 5.4],
    camera: [{ at: 0 }],
  },
  {
    id: 'dictate',
    beat: 4,
    start: 20,
    end: 32,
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
    start: 32,
    end: 38,
    card: 'claude',
  },
  {
    id: 'branch',
    beat: 6,
    start: 38,
    end: 49,
    shot: 'overlay',
    // Close on the new decision, with the at-risk GP record under it, from 4.6 s (42.6 s).
    camera: [
      { at: 0, region: 'grid' },
      { at: 1.3, region: 'grid' },
      { at: 2.8, region: 'assessment' },
      { at: 3.3, region: 'assessment' },
      { at: 4.6, region: 'new-step' },
      { at: 6.8, region: 'new-step' },
      { at: 8.6, region: 'gp-record' },
    ],
  },
  {
    id: 'share',
    beat: 7,
    start: 49,
    end: 52.6,
    shot: 'share',
    play: [0.4, 3.2],
    // Raised: the preview's buttons, its notes and the shared branch are at the foot of My step.
    camera: [{ at: 0, region: 'foot' }],
  },
  {
    id: 'count',
    beat: 7,
    start: 52.6,
    end: 55,
    shot: 'branches',
    play: [0.5, 1.4],
    camera: [{ at: 0, region: 'branches-button' }],
    highlight: { region: 'branches-button', at: 0.6 },
  },
  {
    id: 'end',
    beat: 8,
    start: 55,
    end: 60,
    card: 'end',
  },
];
