// The LinkedIn video's script, version 3: the nine beats of demo/linkedin/STORY.md's storyboard,
// Sebastian's voiceover word for word (one subtitle per line), and the scenes that show them. Read
// by the composer in the browser and by render.mjs in Node (for the .srt, the cover and the check
// that the words still match STORY.md), so it holds data only.

export const WIDTH = 1080;
export const HEIGHT = 1350;
export const FPS = 30;
export const DURATION = 89;

/**
 * The moment LinkedIn shows before play: beat 1, his photo large with his name and role, the
 * first subtitle, and the blueprint faint behind.
 */
export const COVER_TIME = 1.2;

/**
 * The beats, word for word from STORY.md's "Storyboard and voiceover" table. `start` and `end` are
 * the beat's times in seconds; `voiceover` is its Voiceover cell split at "/", one subtitle each;
 * `note` is its Small note. Beat 9's note is the end card's name and line, in END_CARD.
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
      "I'm Sebastian, a service designer. I'm building journeymapper.",
      'A living service blueprint that people and AI agents work from.',
      'Most blueprints go stale in a slide deck. This one stays open to the people doing the work.',
      "Here's the MVP.",
    ],
    // Time for his photo to settle into the corner as the working grid comes forward.
    extra: [0, 0, 0, 1],
    note: '',
  },
  {
    beat: 3,
    start: 21.5,
    end: 34,
    voiceover: [
      "Here's the plan for a parent calling the night helpline about a feverish baby.",
      'Every step, who does it, which systems and AI agents help.',
      'And how the parent feels.',
    ],
    // Time for the camera to come close on the feeling curve and pan from Scared to Relieved.
    extra: [0, 0, 2],
    note: '',
  },
  {
    beat: 4,
    start: 34,
    end: 41,
    voiceover: [
      'This is Lene. She answers that helpline at night.',
      'She opens her step on her phone.',
    ],
    note: '',
  },
  {
    beat: 5,
    start: 41,
    end: 53,
    voiceover: [
      'And says how it really works.',
      'Babies under three months skip the clinic.',
      "At night she can't see the GP record.",
      "She's dictating with her phone's keyboard.",
    ],
    note: '',
  },
  {
    beat: 6,
    start: 53,
    end: 59.5,
    voiceover: [
      'Claude reads what she said and the blueprint, and drafts a branch.',
      'Nothing official changes.',
    ],
    note: 'Through MCP.',
  },
  {
    beat: 7,
    start: 59.5,
    end: 65,
    voiceover: ['She checks it and shares it with the team.'],
    note: '',
  },
  {
    beat: 8,
    start: 65,
    end: 77,
    voiceover: [
      "On the team's screen, her branch sits on top of the plan.",
      'A new rule for the youngest babies. And a gap: no GP record at night.',
    ],
    note: '',
  },
  {
    beat: 9,
    start: 77,
    end: 89,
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
 * about-smile.jpg), his name and his role, which show under his photo while it's large.
 */
export const PRESENTER = {
  name: 'Sebastian Nause-Blüml',
  role: 'Service designer',
  photo: 'sebastian.jpg',
};

/**
 * His photo's three places. Through beats 1 and 2 it's large and centred, his name and role under
 * it, the blueprint faint behind; as beat 2's last line ("Here's the MVP.") starts, it settles
 * into the top corner while the working grid comes forward; as beat 9 starts, it comes down to sit
 * above the end card's lockup.
 */
export const INTRO = { beat: 2, settle: 1 };

/** The last beat's end card: the logo lockup rises in at `at`. */
export const END_CARD = {
  beat: 9,
  at: 77.6,
  name: 'journeymapper',
  line: 'A living service blueprint for people and AI agents.',
};

/**
 * The shots the scenes use, with the named regions their cameras move to. capture.mjs provides
 * these; a missing region falls back to the whole shot, and render.mjs says so. Desktop shots are
 * captured at 1440 × 1800 CSS pixels; phone shots at the phone's viewport, 390 × 844. A frame may
 * say where the pointer acted to bring it (`pointer`) and, for a page taken whole, its scroll
 * position (`scroll`).
 */
export const SHOTS = {
  'blueprint-l1': {
    kind: 'desktop',
    what: 'Version 1 at level 1, then a frame per hover as the pointer drifts over the parent’s five steps, a system, an agent, and the faces for Scared, Calmer and Relieved.',
    frames: 11,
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
    what: 'My step on the phone: the journeys, then a tap each on the journey, By role and Call nurse, then her step taken whole, scrolled to What good looks like and on to Tell us how it really works.',
    frames: 6,
    regions: {},
  },
  dictation: {
    kind: 'phone',
    what: 'My step, Tell us how it really works: the box, her tap in it, then one frame per burst of two to four words as the account appears, then the settled box.',
    regions: {
      textbox:
        'The How it really works text box (the microphone badge sits above its top right corner).',
    },
  },
  share: {
    kind: 'phone',
    what: 'Her draft’s preview taken whole: What changes, a scroll to its buttons, a tap on Save privately, a tap on Share, a tap on Share branch in the question, and her branch, now Shared.',
    frames: 5,
    regions: {
      foot: "The lower part of the phone's screen, where My step's preview buttons, its notes and the shared branch sit; the page can't scroll them higher.",
    },
  },
  team: {
    kind: 'desktop',
    what: 'The team’s working grid with Branches showing 1; the pointer hovers Branches, clicks it, clicks her branch in the panel (her branch shows over version 1), then points at Overlay.',
    frames: 5,
    regions: {
      grid: 'The whole grid.',
      'branches-button': 'The Branches button with its count.',
      'panel-top': 'The Branches button and the top of the open panel, down to her branch.',
      'her-branch': 'Her branch in the panel, under Yours.',
      banner: 'The banner over the grid, Showing Call nurse’s branch over version 1, with Overlay.',
      assessment:
        'The Assessment stage from its header down to the Behind the scenes lane, so the new decision and the GP record are both in it.',
      'new-step':
        "The new decision, Send babies under three months straight to the children's emergency department.",
      'gp-record': "Look up the family's GP record, at risk.",
    },
  },
};

/**
 * The scenes, in order and back to back. Each shows a shot (or a card) during [start, end):
 *
 * - `shot`: a shot id from SHOTS, or `card`: 'claude' or 'end'.
 * - `still`: one frame of the shot, shown throughout.
 * - `at`: when each frame after the first comes, in seconds from the scene's start: a hover lands
 *   then, a click or tap happens then (its frame dissolves in just after), a scroll starts then.
 *   It needs one time per frame after the first (SHOTS' `frames`); otherwise, or without it,
 *   `play`: [from, to] in seconds, which the frames share by their hold weights.
 * - `pointerFrom`: where the desktop's pointer is as the scene starts, in the shot's CSS pixels.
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
 * - `mic`: the dictation badge, its level meter moving while the words come in.
 * - `highlight`: `{ region, at }`, a ring drawn round a region from `at` seconds in.
 */
export const SCENES = [
  {
    id: 'opening',
    beat: 1,
    start: 0,
    end: 6.5,
    shot: 'blueprint-l1',
    still: 0,
    enter: 'first',
    camera: [
      { at: 0, region: 'grid', zoom: 1 },
      { at: 6.5, region: 'grid', zoom: 1.03 },
    ],
  },
  {
    id: 'intro',
    beat: 2,
    start: 6.5,
    end: 21.5,
    shot: 'blueprint-l1',
    still: 0,
    enter: 'none',
    // As "Here's the MVP." starts (13 s in), the grid comes forward at its own size.
    camera: [
      { at: 0, region: 'grid', zoom: 1.03 },
      { at: 12.9, region: 'grid', zoom: 1.03 },
      { at: 14, region: 'grid', zoom: 1 },
    ],
  },
  {
    id: 'plan',
    beat: 3,
    start: 21.5,
    end: 34,
    shot: 'blueprint-l1',
    enter: 'none',
    // The pointer drifts over the parent's five pictures as the camera pans her lane with "Here's
    // the plan…"; over a system and an agent with the whole grid for "Every step… which systems
    // and AI agents help" (4.9 s in); then over Scared, Calmer and Relieved as the camera comes
    // close on the feeling curve and pans along it with "And how the parent feels." (8.75 s in).
    at: [1.5, 2.25, 3, 3.75, 4.5, 6.2, 7.1, 9.3, 10.7, 12],
    pointerFrom: [540, 1010],
    camera: [
      { at: 0, region: 'grid' },
      { at: 0.5, region: 'grid' },
      { at: 1.4, region: 'parent-lane', crop: [0, 0, 0.5, 1] },
      { at: 4.6, region: 'parent-lane', crop: [0.5, 0, 1, 1] },
      { at: 5.9, region: 'grid' },
      { at: 8.3, region: 'grid' },
      { at: 9.2, region: 'feeling-row', crop: [0, 0, 0.42, 1] },
      { at: 12.3, region: 'feeling-row', crop: [0.58, 0, 1, 1] },
    ],
  },
  {
    id: 'open-step',
    beat: 4,
    start: 34,
    end: 41,
    shot: 'mystep-open',
    // Taps on the journey, By role and Call nurse; then scrolls through her step.
    at: [1.1, 1.9, 2.7, 3.5, 4.9],
    camera: [{ at: 0 }],
  },
  {
    id: 'dictate',
    beat: 5,
    start: 41,
    end: 53,
    shot: 'dictation',
    // The box, her tap, then the bursts: their holds are seconds of dictation (capture.mjs),
    // about 12 in all, at five words a second, the whole text held for 1.5 s to the scene's end.
    play: [0.3, 12],
    mic: true,
    camera: [{ at: 1 }, { at: 2.2, region: 'textbox', zoom: 1.35 }],
  },
  {
    id: 'claude',
    beat: 6,
    start: 53,
    end: 59.5,
    card: 'claude',
  },
  {
    id: 'share',
    beat: 7,
    start: 59.5,
    end: 65,
    shot: 'share',
    // A scroll to the buttons, then taps on Save privately, Share and Share branch.
    at: [0.9, 2, 2.9, 3.8],
    // Raised: the preview's buttons, its notes and the shared branch are at the foot of My step.
    camera: [{ at: 0, region: 'foot' }],
  },
  {
    id: 'team',
    beat: 8,
    start: 65,
    end: 77,
    shot: 'team',
    // The pointer hovers Branches, clicks it and her branch as the camera comes close on the
    // panel; then points at Overlay as the camera opens out on her branch over the grid; then
    // into Assessment with "A new rule for the youngest babies" (5.3 s in) and the GP record.
    at: [1.2, 1.65, 2.75, 3.6],
    pointerFrom: [700, 900],
    camera: [
      { at: 0, crop: [0, 0, 1, 0.7] },
      { at: 0.5, crop: [0, 0, 1, 0.7] },
      { at: 1.5, region: 'panel-top', zoom: 0.75 },
      { at: 2.95, region: 'panel-top', zoom: 0.75 },
      // Her branch over the grid at about 0.8×: the banner down to the GP record's row, so New,
      // Changed and At risk register before the camera comes close.
      { at: 3.9, crop: [0.01, 0.051, 0.74, 0.663] },
      { at: 5.2, crop: [0.01, 0.051, 0.74, 0.663] },
      { at: 6.2, region: 'assessment' },
      { at: 7, region: 'new-step' },
      { at: 8.5, region: 'new-step' },
      { at: 9.7, region: 'gp-record' },
    ],
  },
  {
    id: 'end',
    beat: 9,
    start: 77,
    end: 89,
    card: 'end',
  },
];
