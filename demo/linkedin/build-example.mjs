// Builds the LinkedIn demo's example, "A night call about a feverish baby", on a scratch journeymapper
// server, and releases version 1 (demo/linkedin/STORY.md). It talks to the server's own JSON API
// with the same commands the app sends, and nothing else: no database file is touched.
//
//   node demo/linkedin/build-example.mjs --server http://127.0.0.1:4610 [--out ids.json]
//
// The server must be running with an empty database (no `--seed`). Run `pnpm build` first: the script
// checks every picture recipe with the built picture kit before it sends anything, and stops with the
// kit's own message if one fails. Ids come from a seeded generator, so a rerun on an empty database
// gives the same ids (version 1's id is the one exception: the server makes it). The ids by name go
// to stdout, or to `--out`, as JSON; progress goes to stderr.

import { writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { URL, fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const HELP = `Builds the LinkedIn demo's example on a scratch journeymapper server.

  node demo/linkedin/build-example.mjs --server http://127.0.0.1:<port> [--out <file>]

  --server  the running server, on this computer, with an empty database (required)
  --out     write the ids JSON to this file instead of stdout
`;

function say(line) {
  process.stderr.write(`${line}\n`);
}

function stop(message) {
  say(message);
  process.exit(1);
}

// --- The built packages ------------------------------------------------------------------------

async function loadBuilt() {
  try {
    const [kit, model] = await Promise.all([
      import(pathToFileURL(resolve(ROOT, 'packages/scenes/dist/recipe/index.js')).href),
      import(pathToFileURL(resolve(ROOT, 'packages/model/dist/index.js')).href),
    ]);
    return { kit, model };
  } catch (error) {
    return stop(
      `The picture kit and the model aren't built (${error.message}). Run pnpm build, then try again.`,
    );
  }
}

// --- Ids: seeded, so the same empty database always gets the same ids --------------------------

const ID_SEED = 0x4a6d27;
const ID_TIME = Date.UTC(2026, 9, 27, 21, 0, 0);

function seededBytes(seed) {
  // mulberry32
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return (count) => Uint8Array.from({ length: count }, () => Math.floor(next() * 256));
}

function idMaker(model) {
  const bytes = seededBytes(ID_SEED);
  let count = 0;
  const names = [];
  const mint = (name) => {
    count += 1;
    names.push(name);
    return model.encodeUlid(ID_TIME + count, bytes(10));
  };
  return { mint, names };
}

// --- The example (STORY.md) --------------------------------------------------------------------

const SERVICE = {
  name: 'Out-of-hours medical help',
  audience: 'Families who need medical help for a child at night.',
};
const JOURNEY_NAME = 'A night call about a feverish baby';

const PURPOSE = {
  identity:
    'We help families get the right care at night, first time, without making them tell their story twice.',
  intent: '',
  operations: '',
};

const STAGES = [
  ['Worry at home', 'The parent knows who to call.'],
  ['Call the helpline', 'Answered within three minutes, by a nurse.'],
  ['Assessment', 'The right level of care, first time.'],
  ['Seen at night', 'The baby is examined and the family has a plan.'],
  ['Home again', 'The family knows what to watch for, and the GP knows what happened.'],
];

const LANES = [
  ['Parent', 'person'],
  ['Helpline and clinic', 'frontstage'],
  ['Behind the scenes', 'backstage'],
  ['Records', 'data'],
  ['AI agents', 'agent'],
];

// Cast: the people in the pictures. `look` is the kit's appearance fields.
const CAST = [
  {
    key: 'maja',
    name: 'Maja',
    role: 'Parent',
    look: {
      about:
        'Woman of about 30. Dark brown hair in a loose bun, light brown skin, a grey sweatshirt over pyjamas.',
      height: 1,
      build: 'medium',
      stoop: 0.05,
      skin: '#C68642',
      hair: { style: 'bun', colour: '#3B2A20' },
      glasses: false,
      top: { kind: 'jumper', colour: '#B4B4BC' },
      bottom: { kind: 'trousers', colour: '#7C86B0' },
      shoes: '#8C7B6B',
    },
  },
  {
    key: 'lene',
    name: 'Lene',
    role: 'Call nurse (nights)',
    look: {
      about: 'Woman of about 50. Short grey-blond hair, light skin, glasses, a navy top.',
      height: 1,
      build: 'medium',
      stoop: 0.05,
      skin: '#F1C27D',
      hair: { style: 'short', colour: '#CDBFA3' },
      glasses: { colour: '#2B2B33' },
      top: { kind: 'jumper', colour: '#1F2D5A' },
      bottom: { kind: 'trousers', colour: '#2B2F3E' },
      shoes: '#141414',
    },
  },
  {
    key: 'omar',
    name: 'Omar',
    role: "Children's emergency doctor",
    look: {
      about: 'Man of about 40. Short black hair and beard, brown skin, light blue scrubs.',
      height: 1.05,
      build: 'medium',
      stoop: 0,
      skin: '#8D5524',
      hair: { style: 'short', colour: '#1A1514' },
      beard: { colour: '#1A1514' },
      glasses: false,
      top: { kind: 'tunic', colour: '#9CC7F2' },
      bottom: { kind: 'trousers', colour: '#9CC7F2' },
      shoes: '#F2F2F2',
    },
  },
];

const TOUCHPOINTS = [
  { name: 'Night helpline number', kind: 'channel' },
  { name: 'Booking text', kind: 'channel' },
  { name: 'GP record', kind: 'system' },
  { name: 'After-care leaflet', kind: 'document' },
];

// The picture recipes, written against the picture kit with `baby`, `cot` and `night` (B106). People
// are named by cast key here, and by their ids once the cast is made. Each `description` is also the
// picture's description.
const RECIPES = {
  notice: {
    v: 1,
    frame: 'notice',
    step: 'Notice the baby is hot and crying',
    description:
      'In the middle of the night, Maja sits on the edge of her bed holding her hot, crying baby in one arm. The bedside lamp is on and she looks scared.',
    subject: 'maja',
    setting: { kind: 'bedroom', light: 'night' },
    people: [{ who: 'maja', at: 'bed.edge', holds: ['baby'] }],
    props: [{ kind: 'table-lamp', on: 'bedside.top' }],
  },
  call: {
    v: 1,
    frame: 'call',
    step: 'Call the helpline',
    description:
      'Maja stands in the living room at night with the phone to her ear and her baby in the other arm, anxious, waiting for the nurse.',
    subject: 'maja',
    setting: { kind: 'living-room', light: 'night' },
    people: [
      {
        who: 'maja',
        at: 'corner',
        action: 'phone',
        device: 'handset',
        bubble: 'worry',
        holds: ['baby'],
      },
    ],
    props: [{ kind: 'table-lamp', on: 'sideboard.top' }],
  },
  questions: {
    v: 1,
    frame: 'questions',
    step: "Answer the nurse's questions",
    description:
      "Maja sits in the armchair at night with the baby in her arm and the phone to her ear, answering the nurse's questions, a little calmer.",
    subject: 'maja',
    setting: { kind: 'living-room', light: 'night' },
    people: [
      {
        who: 'maja',
        at: 'armchair',
        action: 'phone',
        device: 'handset',
        bubble: 'dots',
        holds: ['baby'],
      },
    ],
    props: [
      { kind: 'lamp', at: 'corner' },
      { kind: 'rug', on: 'floor.centre' },
    ],
  },
  clinic: {
    v: 1,
    frame: 'clinic',
    step: 'Go to the clinic at the booked time',
    description:
      'Maja stands on the doorstep at night with the front door open, the baby in one arm and the overnight bag in her other hand, tired and worried, ready to leave for the clinic.',
    subject: 'maja',
    setting: { kind: 'doorstep', light: 'night', door: 'open' },
    people: [{ who: 'maja', at: 'path', holds: ['baby', 'overnight-bag'] }],
    props: [
      { kind: 'plant-pot', at: 'step.left' },
      { kind: 'house-number', on: 'wall', text: '12' },
    ],
  },
  settle: {
    v: 1,
    frame: 'settle',
    step: 'Settle back at home',
    description:
      'Morning at home. The baby sleeps in her cot while Maja sits on the edge of the bed with a mug of tea, relieved.',
    subject: 'maja',
    setting: { kind: 'bedroom', light: 'morning' },
    people: [{ who: 'maja', at: 'bed.edge', holds: ['mug'] }],
    props: [
      { kind: 'cot', at: 'cot' },
      { kind: 'baby', on: 'cot.top' },
    ],
  },
  assess: {
    v: 1,
    frame: 'assess',
    step: 'Assess the baby by phone',
    description:
      'At night, at 02:14, Lene sits at her laptop wearing a headset, asking questions and assessing the baby by phone.',
    setting: { kind: 'office', light: 'night' },
    people: [
      {
        who: 'lene',
        at: 'desk.chair',
        action: 'phone',
        device: 'headset',
        bubble: 'dots',
        expression: 'neutral',
      },
    ],
    props: [
      { kind: 'laptop', on: 'desk.top' },
      { kind: 'table-lamp', on: 'desk.top' },
      { kind: 'wall-clock', on: 'wall', time: '02:14' },
    ],
  },
  examine: {
    v: 1,
    frame: 'examine',
    step: 'Examine the baby',
    description:
      "In the children's ward at night, Omar stands beside the bed, turned to Maja, and reaches out to examine the baby, who lies on it. Maja sits on the chair beside the bed, worried.",
    setting: { kind: 'ward', light: 'night' },
    // As the kit's own fixture draws it (packages/scenes/src/fixtures/night.ts): Omar faces Maja,
    // and so the camera, while he reaches for the baby on the bed.
    people: [
      { who: 'omar', at: 'bedside', action: 'reach-out', toward: 'maja', target: 'bed.top' },
      { who: 'maja', at: 'bedside.chair', toward: 'bed.top', expression: 'worried' },
    ],
    props: [{ kind: 'baby', on: 'bed.top' }],
  },
};

const AGENTS = {
  triage: {
    agentName: 'Triage assistant',
    authority: 'assistive',
    escalatesTo: 'Call nurse',
    accountableRole: 'Clinical lead',
  },
  booking: {
    agentName: 'Booking agent',
    authority: 'collaborative',
    escalatesTo: 'Call nurse',
    accountableRole: 'Clinical lead',
  },
};

// Steps in version 1, in the order they are added (so slots in a cell follow this order). An agent
// task's owner is the person it works for, as in the seed: My step then reads "Triage assistant
// assists the Call nurse", and the agents don't show up as roles.
// `stage` is a position in STAGES, 1 to 5; `picture` a key of RECIPES; `touchpoints` names from
// TOUCHPOINTS in the order shown.
const STEPS = [
  {
    stage: 1,
    lane: 'Parent',
    type: 'action',
    title: 'Notice the baby is hot and crying',
    owner: 'Parent',
    description: 'In the middle of the night the parent finds the baby hot and crying.',
    picture: 'notice',
    feeling: {
      score: -2,
      word: 'Scared',
      basis: 'qualitative',
      quote: "She was burning up and I didn't know if it was serious.",
    },
  },
  {
    stage: 1,
    lane: 'Parent',
    type: 'action',
    title: 'Find the night helpline number',
    owner: 'Parent',
    description:
      "The parent looks for the number to ring and isn't sure if it is the helpline or 112.",
    touchpoints: ['Night helpline number'],
    feeling: {
      score: -1,
      word: 'Unsure',
      basis: 'qualitative',
      quote: 'Is this an emergency? Do I call 112?',
    },
  },
  {
    stage: 2,
    lane: 'Parent',
    type: 'touchpoint',
    title: 'Call the helpline',
    owner: 'Parent',
    description: 'The parent rings the night helpline and waits to be put through to a nurse.',
    picture: 'call',
    touchpoints: ['Night helpline number'],
    feeling: {
      score: -1,
      word: 'Anxious',
      basis: 'qualitative',
      quote: 'I just needed someone to tell me what to do.',
    },
  },
  {
    stage: 2,
    lane: 'Helpline and clinic',
    type: 'action',
    title: 'Answer within three minutes',
    owner: 'Call nurse',
    description: 'A call nurse answers the helpline, ideally within three minutes.',
    touchpoints: ['Night helpline number'],
  },
  {
    stage: 2,
    lane: 'AI agents',
    type: 'agentTask',
    title: 'Transcribe the call and suggest a triage level',
    owner: 'Call nurse',
    description:
      'The assistant writes down the call and suggests how urgent it is. The nurse decides.',
    agent: 'triage',
  },
  {
    stage: 3,
    lane: 'Parent',
    type: 'action',
    title: "Answer the nurse's questions",
    owner: 'Parent',
    description: 'The parent describes the fever, the feeding and how the baby looks.',
    picture: 'questions',
    feeling: {
      score: 0,
      word: 'Calmer',
      basis: 'anecdote',
      quote: 'She was kind. She asked a lot.',
    },
  },
  {
    stage: 3,
    lane: 'Helpline and clinic',
    type: 'decision',
    title: 'Assess the baby by phone',
    owner: 'Call nurse',
    description: 'The nurse decides how urgent it is and what care the baby needs.',
    picture: 'assess',
  },
  {
    stage: 3,
    lane: 'Behind the scenes',
    type: 'system',
    title: "Look up the family's GP record",
    owner: 'Call nurse',
    description: "The nurse opens the baby's history in the GP record before deciding.",
    touchpoints: ['GP record'],
  },
  {
    stage: 3,
    lane: 'Helpline and clinic',
    type: 'action',
    title: 'Book a time at the night clinic',
    owner: 'Call nurse',
    description:
      'The nurse books the next free time at the night clinic and texts the booking to the parent.',
    touchpoints: ['Booking text'],
  },
  {
    stage: 3,
    lane: 'AI agents',
    type: 'agentTask',
    title: 'Offer the next free clinic time',
    owner: 'Call nurse',
    description:
      'The agent finds the next free time at the night clinic and offers it to the nurse.',
    agent: 'booking',
  },
  {
    stage: 4,
    lane: 'Parent',
    type: 'action',
    title: 'Go to the clinic at the booked time',
    owner: 'Parent',
    description: 'The parent takes the baby to the night clinic at the booked time.',
    picture: 'clinic',
    touchpoints: ['Booking text'],
    feeling: {
      score: -1,
      word: 'Tired and worried',
      basis: 'qualitative',
      quote: 'Two hours to wait, with a baby that hot.',
    },
  },
  {
    stage: 4,
    lane: 'Helpline and clinic',
    type: 'action',
    title: 'Examine the baby',
    owner: 'Clinic doctor',
    description: 'The doctor examines the baby and decides on treatment.',
    picture: 'examine',
  },
  {
    stage: 4,
    lane: 'Helpline and clinic',
    type: 'action',
    title: 'Explain what to watch for',
    owner: 'Clinic doctor',
    description:
      'The doctor tells the parent which signs to watch for at home and when to come back.',
    touchpoints: ['After-care leaflet'],
  },
  {
    stage: 5,
    lane: 'Parent',
    type: 'action',
    title: 'Settle back at home',
    owner: 'Parent',
    description: 'The parent puts the baby to bed and tries to rest.',
    picture: 'settle',
    touchpoints: ['After-care leaflet'],
    feeling: { score: 1, word: 'Relieved', basis: 'assumption' },
  },
  {
    stage: 5,
    lane: 'Behind the scenes',
    type: 'handoff',
    title: 'Send the visit note to the GP',
    owner: 'Clinic doctor',
    description: "The clinic sends a note about the visit to the family's GP.",
    touchpoints: ['GP record'],
  },
  {
    stage: 5,
    lane: 'Records',
    type: 'system',
    title: 'GP record updated',
    owner: 'GP practice',
    description: "The GP practice adds the visit note to the baby's record.",
  },
  {
    stage: 2,
    lane: 'Helpline and clinic',
    type: 'touchpoint',
    title: 'Video call with the nurse',
    owner: 'Call nurse',
    description:
      'Planned: the nurse sees the baby on a video call, to judge how ill the baby looks.',
    status: 'planned',
    plannedFor: 'Q2 2027',
  },
];

// Links, by step title. Flow unless noted.
const LINKS = [
  ['flow', 'Notice the baby is hot and crying', 'Find the night helpline number'],
  ['flow', 'Find the night helpline number', 'Call the helpline'],
  ['flow', 'Call the helpline', 'Answer within three minutes'],
  ['flow', 'Answer within three minutes', 'Assess the baby by phone'],
  ['flow', "Answer the nurse's questions", 'Assess the baby by phone'],
  ['flow', 'Assess the baby by phone', 'Book a time at the night clinic'],
  ['flow', 'Book a time at the night clinic', 'Go to the clinic at the booked time'],
  ['flow', 'Go to the clinic at the booked time', 'Examine the baby'],
  ['flow', 'Examine the baby', 'Explain what to watch for'],
  ['flow', 'Explain what to watch for', 'Settle back at home'],
  ['flow', 'Transcribe the call and suggest a triage level', 'Assess the baby by phone'],
  ['flow', "Look up the family's GP record", 'Assess the baby by phone'],
  ['flow', 'Offer the next free clinic time', 'Book a time at the night clinic'],
  ['flow', 'Examine the baby', 'Send the visit note to the GP'],
  ['handoff', 'Send the visit note to the GP', 'GP record updated'],
  ['escalation', 'Assess the baby by phone', 'Examine the baby'],
];

// Hard limits, with what each governs (step titles, or a stage position as a number).
const HARD_LIMITS = [
  {
    text: 'A nurse or doctor makes every clinical decision.',
    applies: [
      'Assess the baby by phone',
      'Examine the baby',
      'Transcribe the call and suggest a triage level',
    ],
  },
  {
    text: 'A parent can always reach a person.',
    applies: [2, 'Answer within three minutes'],
  },
  {
    text: 'Records are shared only with the people caring for the child.',
    applies: [
      "Look up the family's GP record",
      'Send the visit note to the GP',
      'GP record updated',
    ],
  },
];

// Evidence on the official decision, so version 1 has no weak-evidence finding. A written internal
// protocol is documentary evidence, which the scale calls qualitative: it isn't measured
// (quantitative) or tested. It says nothing about the rule the nurse describes in her account.
const EVIDENCE = {
  step: 'Assess the baby by phone',
  strength: 'qualitative',
  summary:
    "The helpline's triage protocol for children under five sets out how a nurse judges how urgent a call is and which care to send it to.",
  source: "Internal guideline: the helpline's triage protocol for children under five",
};

const RELEASE_NOTE = 'Version 1';

// --- Talking to the server ---------------------------------------------------------------------

function parseArgs(argv) {
  const args = { server: undefined, out: undefined };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      process.stdout.write(HELP);
      process.exit(0);
    } else if (arg === '--server' || arg === '--out') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        stop(`${arg} needs a value.\n\n${HELP}`);
      }
      args[arg.slice(2)] = value;
      index += 1;
    } else {
      stop(`Unknown option ${arg}.\n\n${HELP}`);
    }
  }
  if (args.server === undefined) {
    stop(`Give the server with --server.\n\n${HELP}`);
  }
  let base;
  try {
    base = new URL(args.server);
  } catch {
    return stop(`--server isn't an address: ${args.server}`);
  }
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) {
    stop(`The server must be on this computer (127.0.0.1), not ${base.hostname}.`);
  }
  return { base, out: args.out };
}

function send(base, method, path, body) {
  return new Promise((resolvePromise, rejectPromise) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const headers = { origin: base.origin };
    if (payload !== undefined) {
      headers['content-type'] = 'application/json';
    }
    const req = request(new URL(path, base), { method, headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        text += chunk;
      });
      res.on('end', () => {
        let json;
        try {
          json = text === '' ? undefined : JSON.parse(text);
        } catch {
          json = undefined;
        }
        resolvePromise({ status: res.statusCode ?? 0, json, text });
      });
    });
    req.on('error', rejectPromise);
    req.end(payload);
  });
}

/** Sends commands and stops with the server's own words if it refuses them. */
async function post(base, journeyId, commands, what) {
  const answer = await send(base, 'POST', '/api/commands', { journeyId, commands });
  if (answer.status !== 200) {
    const where =
      typeof answer.json?.index === 'number' ? ` (command ${answer.json.index + 1})` : '';
    stop(`The server refused ${what}${where}: ${answer.json?.message ?? answer.text}`);
  }
}

// --- Building the commands ---------------------------------------------------------------------

function build(model, mint) {
  const iso = (daysAgo) => new Date(Date.now() - daysAgo * 86_400_000).toISOString();
  const verified = (daysAgo) => ({
    verifiedAt: iso(daysAgo),
    verifiedBy: { ...model.LOCAL_USER },
  });

  const ids = {
    service: mint('service'),
    journey: mint('journey'),
    stages: STAGES.map(([name]) => ({ name, id: mint(`stage ${name}`) })),
    lanes: LANES.map(([name]) => ({ name, id: mint(`lane ${name}`) })),
    cast: CAST.map((member) => ({ ...member, id: mint(`cast ${member.name}`) })),
    touchpoints: TOUCHPOINTS.map((touchpoint) => ({
      ...touchpoint,
      id: mint(`touchpoint ${touchpoint.name}`),
    })),
    steps: STEPS.map((step) => ({ ...step, id: mint(`step ${step.title}`) })),
    links: LINKS.map(([kind, from, to]) => ({ kind, from, to, id: mint(`link ${from} to ${to}`) })),
    purpose: mint('purpose'),
    hardLimits: HARD_LIMITS.map((limit) => ({ ...limit, id: mint(`hard limit ${limit.text}`) })),
    evidence: mint(`evidence ${EVIDENCE.step}`),
  };

  const castId = Object.fromEntries(ids.cast.map((member) => [member.key, member.id]));
  const laneId = Object.fromEntries(ids.lanes.map(({ name, id }) => [name, id]));
  const touchpointId = Object.fromEntries(ids.touchpoints.map(({ name, id }) => [name, id]));
  const stepId = Object.fromEntries(ids.steps.map(({ title, id }) => [title, id]));

  // A recipe names its people by cast key; the model wants the cast ids.
  const withCastIds = (value) => {
    if (Array.isArray(value)) {
      return value.map(withCastIds);
    }
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, withCastIds(item)]),
      );
    }
    return typeof value === 'string' && Object.hasOwn(castId, value) ? castId[value] : value;
  };
  const recipes = Object.fromEntries(
    Object.entries(RECIPES).map(([key, recipe]) => [key, withCastIds(recipe)]),
  );

  const castMembers = ids.cast.map(({ id, name, role, look }) => ({ id, name, role, look }));

  const structure = [
    ...ids.stages.map(({ id, name }, index) => ({
      type: 'addStage',
      stage: { id, name, intendedOutcome: STAGES[index][1], order: index },
    })),
    ...ids.lanes.map(({ id, name }, index) => ({
      type: 'addLane',
      lane: { id, name, kind: LANES[index][1], order: index },
    })),
    ...castMembers.map((member) => ({ type: 'addCastMember', member })),
    ...ids.touchpoints.map(({ id, name, kind }) => ({
      type: 'addTouchpoint',
      touchpoint: { id, name, kind },
    })),
  ];

  const slots = new Map();
  const elements = ids.steps.map((step, index) => {
    const stage = ids.stages[step.stage - 1];
    const cell = `${stage.id}/${laneId[step.lane]}`;
    const slot = slots.get(cell) ?? 0;
    slots.set(cell, slot + 1);
    return {
      type: 'addElement',
      element: {
        id: step.id,
        stageId: stage.id,
        laneId: laneId[step.lane],
        slot,
        type: step.type,
        title: step.title,
        description: step.description,
        ownerRole: step.owner,
        freshness: verified(2 + (index % 9)),
        ...(step.agent === undefined ? {} : { agent: AGENTS[step.agent] }),
        ...(step.picture === undefined
          ? {}
          : {
              picture: {
                kind: 'scene',
                recipe: recipes[step.picture],
                description: recipes[step.picture].description,
              },
            }),
        ...(step.feeling === undefined ? {} : { feeling: step.feeling }),
        ...(step.status === undefined ? {} : { status: step.status }),
        ...(step.plannedFor === undefined ? {} : { plannedFor: step.plannedFor }),
        ...(step.touchpoints === undefined
          ? {}
          : { touchpointIds: step.touchpoints.map((name) => touchpointId[name]) }),
      },
    };
  });

  const links = ids.links.map(({ id, kind, from, to }) => ({
    type: 'linkElements',
    link: { id, from: stepId[from], to: stepId[to], kind },
  }));

  const stageIdAt = (position) => ids.stages[position - 1].id;
  const purpose = [
    { type: 'setPurpose', purpose: { id: ids.purpose, ...PURPOSE } },
    ...ids.hardLimits.map(({ id, text, applies }) => ({
      type: 'addHardLimit',
      hardLimit: {
        id,
        text,
        appliesTo: applies.map((target) =>
          typeof target === 'number' ? stageIdAt(target) : stepId[target],
        ),
      },
    })),
  ];

  const evidence = [
    {
      type: 'addEvidence',
      evidence: {
        id: ids.evidence,
        attachedTo: stepId[EVIDENCE.step],
        strength: EVIDENCE.strength,
        summary: EVIDENCE.summary,
        source: EVIDENCE.source,
        addedBy: { ...model.LOCAL_USER },
        addedAt: iso(0),
      },
    },
  ];

  return {
    ids,
    castMembers,
    recipes,
    stepRecipes: ids.steps,
    structure,
    elements,
    links,
    purpose,
    evidence,
  };
}

/** Checks every recipe the steps use against the kit, with the real cast; stops on the first bad one. */
function checkRecipes(kit, built) {
  let failed = false;
  for (const step of built.stepRecipes) {
    if (step.picture === undefined) {
      continue;
    }
    const issues = kit.validateRecipe(built.recipes[step.picture], built.castMembers);
    for (const issue of issues) {
      failed = true;
      say(
        `Picture "${step.picture}" (${step.title}): ${issue.path === '' ? '' : `${issue.path}: `}${issue.message}`,
      );
    }
  }
  if (failed) {
    stop(`The picture kit can't draw every recipe (kit ${kit.KIT_VERSION}), so nothing was built.`);
  }
}

// --- Main --------------------------------------------------------------------------------------

async function main() {
  const { base, out } = parseArgs(process.argv.slice(2));
  const { kit, model } = await loadBuilt();
  const { mint } = idMaker(model);
  const built = build(model, mint);
  checkRecipes(kit, built);
  say(`The ${Object.keys(RECIPES).length} picture recipes pass the kit (${kit.KIT_VERSION}).`);

  let health;
  try {
    health = await send(base, 'GET', '/api/health');
  } catch (error) {
    return stop(`No journeymapper server answers at ${base.origin} (${error.message}).`);
  }
  if (health.status !== 200) {
    return stop(`${base.origin} answered ${health.status}, which isn't a journeymapper server.`);
  }
  const before = await send(base, 'GET', '/api/state');
  const services = Object.keys(before.json?.state?.services ?? {});
  if (services.length > 0) {
    return stop(
      `The server's database isn't empty (${services.length} service${services.length === 1 ? '' : 's'}). ` +
        'Start a scratch server with a new database file and no --seed.',
    );
  }

  const { ids } = built;
  await post(
    base,
    null,
    [
      { type: 'createService', service: { id: ids.service, ...SERVICE } },
      {
        type: 'createJourney',
        journey: { id: ids.journey, serviceId: ids.service, name: JOURNEY_NAME },
      },
    ],
    'the service and the journey',
  );
  say(`Created "${SERVICE.name}" and "${JOURNEY_NAME}".`);

  await post(base, ids.journey, built.structure, 'the stages, lanes, cast and touchpoints');
  say(
    `Added ${STAGES.length} stages, ${LANES.length} lanes, ${CAST.length} people and ${TOUCHPOINTS.length} touchpoints.`,
  );
  await post(base, ids.journey, built.elements, 'the steps');
  await post(base, ids.journey, built.links, 'the links');
  say(`Added ${STEPS.length} steps and ${LINKS.length} links.`);
  await post(base, ids.journey, built.purpose, 'the purpose and hard limits');
  say(`Set the purpose and ${HARD_LIMITS.length} hard limits.`);
  await post(base, ids.journey, built.evidence, 'the evidence');
  say(`Added evidence on "${EVIDENCE.step}" (${EVIDENCE.strength}).`);

  const released = await send(base, 'POST', `/api/journeys/${ids.journey}/versions`);
  if (released.status !== 200) {
    return stop(
      `The server refused to release version 1: ${released.json?.message ?? released.text}`,
    );
  }
  const state = (await send(base, 'GET', '/api/state')).json?.state;
  const version = Object.values(state?.versions ?? {}).find(
    (candidate) => candidate.journeyId === ids.journey,
  );
  if (version === undefined) {
    return stop('Version 1 was released, but the server state does not hold it.');
  }
  say(`Released version ${version.number} (${RELEASE_NOTE}).`);

  const result = {
    server: base.origin,
    serviceId: ids.service,
    journeyId: ids.journey,
    versionId: version.id,
    stages: Object.fromEntries(ids.stages.map(({ name, id }) => [name, id])),
    lanes: Object.fromEntries(ids.lanes.map(({ name, id }) => [name, id])),
    elements: Object.fromEntries(ids.steps.map(({ title, id }) => [title, id])),
    cast: Object.fromEntries(ids.cast.map(({ name, id }) => [name, id])),
    touchpoints: Object.fromEntries(ids.touchpoints.map(({ name, id }) => [name, id])),
    links: ids.links.map(({ id, kind, from, to }) => ({ id, kind, from, to })),
  };
  const json = `${JSON.stringify(result, null, 2)}\n`;
  if (out === undefined) {
    process.stdout.write(json);
  } else {
    writeFileSync(out, json);
    say(`Wrote the ids to ${out}.`);
  }
}

await main();
