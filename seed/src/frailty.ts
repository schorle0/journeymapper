import type {
  AgentBinding,
  Command,
  ElementType,
  EvidenceStrength,
  Feeling,
  Id,
  LaneKind,
  Link,
  Outcome,
  RecordCommand,
  StepStatus,
  TouchpointKind,
} from '@journeymapper/model';

import { buildFrailtyBranches } from './branches.js';
import { buildFrailtyFlow } from './flow.js';
import { CAST_KEYS, FRAILTY_CAST, FRAILTY_SCENES } from './pictures.js';
import type { CastIds, SceneSpec } from './pictures.js';
import type { ExpectedLint, SeedContext, SeedJourney, SeedPlan, SeedVersion } from './plan.js';

// The "Frailty pathway (demo)" seed: one service, the main journey with its purpose, and a small
// child journey for medication reconciliation. Everything here is made up. Numbers appear only in
// the synthetic metric series and thresholds, and every evidence source is a placeholder. A step's
// sources have example.org addresses or plain-text locations, never a real address.
//
// The text comes first, then the code that turns it into commands. The text is written to be read
// in the app: it keeps the older person at the centre, and the Person lane says what they do and
// feel. Since M8 the main journey also has a cast, pictures for eight steps, the feelings of the
// five steps in the Person lane, a registry of touchpoints and where they sit, and two statuses
// (VISUAL-CONTRACT 8). They belong to the journey's commands, so they are in version 1 and the
// branches and the proposal that start from it inherit them. Medication reconciliation has none.

// --- What the content says ---------------------------------------------------------------------

interface StageSpec {
  name: string;
  intendedOutcome: string;
}

interface LaneSpec {
  kind: LaneKind;
  name: string;
}

interface ElementSpec {
  stage: string; // a stage name
  lane: LaneKind;
  type: ElementType;
  title: string;
  description: string;
  ownerRole: string;
  verifiedDaysAgo: number;
  verifiedByFeed?: true; // verified by the demo data feed rather than by a person
  agent?: AgentBinding;
  feeling?: Feeling; // how the person feels at this step (Person lane only, in the demo)
  touchpoints?: readonly string[]; // names from the touchpoint registry, in the order shown
  status?: StepStatus; // absent means live
  plannedFor?: string; // only with status 'planned'
}

interface TouchpointSpec {
  name: string;
  kind: TouchpointKind;
  description?: string;
  ownerRole?: string;
}

/** A link between two elements, named by their titles. */
type LinkSpec = readonly [kind: Link['kind'], from: string, to: string];

interface HardLimitSpec {
  slug: string;
  text: string;
  elements: readonly string[]; // element titles
  stages: readonly string[]; // stage names
}

interface OutcomeSpec {
  slug: string;
  stage: string;
  level: Outcome['level'];
  statement: string;
}

interface MetricSpec {
  slug: string;
  name: string;
  unit: string;
  threshold: { op: '<' | '>'; value: number };
  values: readonly number[]; // one a month for 12 months, oldest first
  outcomes: readonly string[]; // outcome slugs
}

interface EvidenceSpec {
  element: string; // an element title
  strength: EvidenceStrength;
  summary: string;
  source: string;
  addedDaysAgo: number;
}

/** A source on a step: where what the step relies on is written down, and when it was last checked. */
interface SourceSpec {
  element: string; // an element title
  label: string;
  system?: string; // where it lives
  url?: string; // a web address or plain text, as the source's `url` allows
  checkedDaysAgo: number;
}

const SERVICE_NAME = 'Frailty pathway (demo)';
const SERVICE_AUDIENCE =
  'Older people living with frailty, their families and the carers who support them.';
const FRAILTY_JOURNEY_NAME = 'Frailty pathway, end to end (demo)';
const MEDICINES_JOURNEY_NAME = 'Medication reconciliation (demo)';

const VERSION_NOTE = 'Version 1 (demo)';

const FEED_SOURCE = 'Demo CSV feed';
const MONTHS_OF_METRICS = 12;
const DAYS_PER_MONTH = 30;

const PURPOSE = {
  identity:
    'We help older people living with frailty stay well and independent at home, and we stand beside their families and carers when things change.',
  intent:
    'Every person is known by name, heard once and supported by a team that works as one, so that fewer people reach a crisis.',
  operations:
    'Services share one care record and one plan. Agents help staff with paperwork and planning, and people make every clinical decision.',
};

const FRAILTY_STAGES: readonly StageSpec[] = [
  {
    name: 'Stay well',
    intendedOutcome:
      'People stay active and independent at home for as long as they can, and someone notices early when that starts to change.',
  },
  {
    name: 'Access care',
    intendedOutcome:
      'A person with a worry reaches the right help quickly and only has to tell their story once.',
  },
  {
    name: 'Cared for',
    intendedOutcome:
      'Care is joined up and built around what matters to the person, not around who provides it.',
  },
  {
    name: 'Manage change',
    intendedOutcome:
      'When health or circumstances change, the response is quick and agreed with the person and their family.',
  },
  {
    name: 'Return home',
    intendedOutcome:
      'The person gets home safely, with help in place before they arrive and a family who knows what happens next.',
  },
];

const FRAILTY_LANES: readonly LaneSpec[] = [
  { kind: 'person', name: 'Person' },
  { kind: 'frontstage', name: 'Frontstage' },
  { kind: 'backstage', name: 'Backstage' },
  { kind: 'support', name: 'Support' },
  { kind: 'data', name: 'Data' },
  { kind: 'agent', name: 'AI agents' },
];

// The touchpoints of the main journey, in the order the registry shows them: the channels, systems,
// documents, places and devices that steps run through. Where each is placed is in the steps below.
const FRAILTY_TOUCHPOINTS: readonly TouchpointSpec[] = [
  { name: 'Link worker line', kind: 'channel' },
  { name: 'GP phone line', kind: 'channel' },
  { name: '111', kind: 'channel' },
  {
    name: 'Shared care record',
    kind: 'system',
    description:
      'The record GPs, community teams and the hospital all read. Discharge summaries land here.',
    ownerRole: 'Digital lead',
  },
  { name: 'Care plan', kind: 'document' },
  { name: 'Alarm pendant', kind: 'device' },
  { name: 'Discharge letter', kind: 'document' },
  { name: 'Home', kind: 'place' },
];

// Listed by stage, then lane, so each element's slot is its place in its cell.
const FRAILTY_ELEMENTS: readonly ElementSpec[] = [
  // Stay well
  {
    stage: 'Stay well',
    lane: 'person',
    type: 'action',
    title: 'Keep up daily routines',
    description:
      'The person walks, sees friends and does the things that matter to them, and notices when something feels different.',
    ownerRole: 'Older person',
    verifiedDaysAgo: 14,
    feeling: {
      score: 1,
      word: 'Content',
      basis: 'qualitative',
      quote: 'I like doing things for myself.',
    },
    touchpoints: ['Home'],
  },
  {
    stage: 'Stay well',
    lane: 'frontstage',
    type: 'touchpoint',
    title: 'Make a friendly check-in call',
    description: 'A link worker rings regularly to ask how things are and what has changed.',
    ownerRole: 'Community link worker',
    verifiedDaysAgo: 21,
    touchpoints: ['Link worker line'],
  },
  {
    stage: 'Stay well',
    lane: 'backstage',
    type: 'action',
    title: 'Review who is at risk',
    description:
      'The practice nurse looks through the frailty list and picks who needs a conversation.',
    ownerRole: 'Practice nurse',
    verifiedDaysAgo: 35,
  },
  {
    stage: 'Stay well',
    lane: 'data',
    type: 'system',
    title: 'Update the frailty score',
    description: 'Each person’s frailty score is refreshed from their practice records.',
    ownerRole: 'Data analyst',
    verifiedDaysAgo: 7,
    verifiedByFeed: true,
  },

  // Access care
  {
    stage: 'Access care',
    lane: 'person',
    type: 'action',
    title: 'Ask for help',
    description:
      'The person, or someone close to them, finally rings for help, often later than they wanted to, and worries about being a burden.',
    ownerRole: 'Older person',
    verifiedDaysAgo: 12,
    feeling: {
      score: -2,
      word: 'Anxious',
      basis: 'qualitative',
      quote: 'I didn’t know who to ring, so I rang everyone.',
    },
  },
  {
    stage: 'Access care',
    lane: 'frontstage',
    type: 'touchpoint',
    title: 'Take the first call',
    description:
      'A person answers, listens and writes down what matters before asking anything else.',
    ownerRole: 'Care navigator',
    verifiedDaysAgo: 9,
    touchpoints: ['GP phone line', '111'],
  },
  {
    stage: 'Access care',
    lane: 'frontstage',
    type: 'touchpoint',
    title: 'One number to ring, day and night',
    description:
      'One phone number, answered by a person at any hour, so nobody has to work out who to ring.',
    ownerRole: 'Frailty lead',
    verifiedDaysAgo: 10,
    status: 'planned',
    plannedFor: 'Q1 2027',
  },
  {
    stage: 'Access care',
    lane: 'backstage',
    type: 'decision',
    title: 'Decide how urgent it is',
    description: 'The duty nurse decides how quickly the person needs to be seen and by whom.',
    ownerRole: 'Duty nurse',
    verifiedDaysAgo: 28,
  },
  {
    stage: 'Access care',
    lane: 'support',
    type: 'action',
    title: 'Book transport to the clinic',
    description: 'A volunteer driver is booked so the person can get to the clinic.',
    ownerRole: 'Transport coordinator',
    verifiedDaysAgo: 120,
  },
  {
    stage: 'Access care',
    lane: 'data',
    type: 'system',
    title: 'Open the shared care record',
    description: 'Whoever takes the call sees notes from every service in one place.',
    ownerRole: 'Digital lead',
    verifiedDaysAgo: 6,
    verifiedByFeed: true,
    touchpoints: ['Shared care record'],
  },
  {
    stage: 'Access care',
    lane: 'agent',
    type: 'agentTask',
    title: 'Draft the call summary',
    description:
      'The assistant drafts a short summary of the call for the duty nurse to read and correct.',
    ownerRole: 'Care navigator',
    verifiedDaysAgo: 18,
    agent: {
      agentName: 'Intake assistant',
      authority: 'assistive',
      escalatesTo: 'Duty nurse',
      accountableRole: 'Clinical lead',
    },
  },

  // Cared for
  {
    stage: 'Cared for',
    lane: 'person',
    type: 'action',
    title: 'Tell the team what matters',
    description:
      'The person explains what a good day looks like and what worries them most, and hopes to be listened to.',
    ownerRole: 'Older person',
    verifiedDaysAgo: 40,
    feeling: {
      score: 1,
      word: 'Listened to',
      basis: 'qualitative',
      quote: 'They asked what I wanted, not just what was wrong.',
    },
  },
  {
    stage: 'Cared for',
    lane: 'frontstage',
    type: 'action',
    title: 'Check medicines at home',
    description:
      'The pharmacist looks at every medicine in the person’s own kitchen and asks how they take each one.',
    ownerRole: 'Community pharmacist',
    verifiedDaysAgo: 16,
  },
  {
    stage: 'Cared for',
    lane: 'frontstage',
    type: 'touchpoint',
    title: 'Visit at home each week',
    description: 'A nurse the person knows by name visits and checks how they are coping.',
    ownerRole: 'Community nurse',
    verifiedDaysAgo: 25,
  },
  {
    stage: 'Cared for',
    lane: 'backstage',
    type: 'action',
    title: 'Reconcile the medicines list',
    description:
      'The pharmacist compares what the person takes with what each service has on record and settles the differences.',
    ownerRole: 'Community pharmacist',
    verifiedDaysAgo: 11,
  },
  {
    stage: 'Cared for',
    lane: 'backstage',
    type: 'handoff',
    title: 'Pass the plan to the community team',
    description: 'The frailty nurse hands the agreed care plan to the nurse who will visit.',
    ownerRole: 'Frailty nurse',
    verifiedDaysAgo: 52,
    touchpoints: ['Care plan', 'Shared care record'],
  },

  // Manage change
  {
    stage: 'Manage change',
    lane: 'person',
    type: 'action',
    title: 'Say when things get harder',
    description:
      'A fall, a bad night or a new worry changes what the person can manage, and they have to find the words to say so.',
    ownerRole: 'Older person',
    verifiedDaysAgo: 33,
    feeling: {
      score: -1,
      word: 'Worried',
      basis: 'anecdote',
      quote: 'I don’t want to be a bother.',
    },
  },
  {
    stage: 'Manage change',
    lane: 'frontstage',
    type: 'touchpoint',
    title: 'Review the plan together',
    description:
      'The nurse sits with the person and their family and changes the plan to fit how things are now.',
    ownerRole: 'Frailty nurse',
    verifiedDaysAgo: 20,
    touchpoints: ['Shared care record'],
  },
  {
    stage: 'Manage change',
    lane: 'frontstage',
    type: 'action',
    title: 'Visit the same day',
    description: 'A nurse comes to the person’s home and checks what has changed.',
    ownerRole: 'Rapid response nurse',
    verifiedDaysAgo: 8,
    touchpoints: ['Alarm pendant'],
    status: 'atRisk',
  },
  {
    stage: 'Manage change',
    lane: 'backstage',
    type: 'handoff',
    title: 'Hand over to the rapid response team',
    description: 'The duty nurse passes a worrying change to the team that can visit the same day.',
    ownerRole: 'Duty nurse',
    verifiedDaysAgo: 45,
  },
  {
    stage: 'Manage change',
    lane: 'support',
    type: 'action',
    title: 'Offer support to the carer',
    description: 'A support worker offers the family carer a break and a named person to call.',
    ownerRole: 'Carer support worker',
    verifiedDaysAgo: 58,
  },
  {
    stage: 'Manage change',
    lane: 'agent',
    type: 'agentTask',
    title: 'Rank the review list',
    description:
      'The planner suggests who is due a review first, and the nurse confirms or changes the order.',
    ownerRole: 'Frailty nurse',
    verifiedDaysAgo: 15,
    agent: {
      agentName: 'Review planner',
      authority: 'collaborative',
      escalatesTo: 'Frailty nurse',
      accountableRole: 'Clinical lead',
    },
  },

  // Return home
  {
    stage: 'Return home',
    lane: 'person',
    type: 'action',
    title: 'Settle back at home',
    description:
      'The person is back in their own bed and routines, relieved to be home and unsure whether the promised help will turn up.',
    ownerRole: 'Older person',
    verifiedDaysAgo: 30,
    feeling: {
      score: 0,
      word: 'Relieved and unsure',
      basis: 'assumption',
      quote: 'Glad to be home. Nobody said when the carers would come.',
    },
  },
  {
    stage: 'Return home',
    lane: 'frontstage',
    type: 'touchpoint',
    title: 'Call the family',
    description: 'A named person tells the family the plan, the date and who to ring.',
    ownerRole: 'Discharge coordinator',
    verifiedDaysAgo: 22,
    touchpoints: ['Discharge letter', 'Shared care record'],
  },
  {
    stage: 'Return home',
    lane: 'frontstage',
    type: 'action',
    title: 'Start the home care visits',
    description: 'A care worker visits each day to help with washing, meals and medicines.',
    ownerRole: 'Home care worker',
    verifiedDaysAgo: 13,
  },
  {
    stage: 'Return home',
    lane: 'backstage',
    type: 'decision',
    title: 'Decide if they are ready to go home',
    description:
      'The geriatrician weighs how the person is doing against what is ready for them at home.',
    ownerRole: 'Consultant geriatrician',
    verifiedDaysAgo: 38,
  },
  {
    stage: 'Return home',
    lane: 'backstage',
    type: 'handoff',
    title: 'Hand over to home care',
    description: 'The coordinator passes the plan to the home care agency.',
    ownerRole: 'Discharge coordinator',
    verifiedDaysAgo: 55,
  },
  {
    stage: 'Return home',
    lane: 'support',
    type: 'action',
    title: 'Fit equipment at home',
    description: 'Rails, a bed and a chair are fitted before the person arrives.',
    ownerRole: 'Occupational therapist',
    verifiedDaysAgo: 48,
  },
];

const FRAILTY_LINKS: readonly LinkSpec[] = [
  // The person's path, one step in each stage
  ['flow', 'Keep up daily routines', 'Ask for help'],
  ['flow', 'Ask for help', 'Tell the team what matters'],
  ['flow', 'Tell the team what matters', 'Say when things get harder'],
  ['flow', 'Say when things get harder', 'Settle back at home'],

  // Stay well
  ['flow', 'Update the frailty score', 'Review who is at risk'],
  ['flow', 'Review who is at risk', 'Make a friendly check-in call'],
  ['flow', 'Make a friendly check-in call', 'Keep up daily routines'],
  ['flow', 'Update the frailty score', 'Rank the review list'],

  // Access care
  ['flow', 'Ask for help', 'Take the first call'],
  ['flow', 'Open the shared care record', 'Take the first call'],
  ['flow', 'Take the first call', 'Draft the call summary'],
  ['flow', 'Take the first call', 'Decide how urgent it is'],
  ['flow', 'Decide how urgent it is', 'Book transport to the clinic'],
  ['flow', 'Decide how urgent it is', 'Check medicines at home'],

  // Cared for
  ['flow', 'Check medicines at home', 'Reconcile the medicines list'],
  ['flow', 'Reconcile the medicines list', 'Pass the plan to the community team'],
  ['handoff', 'Pass the plan to the community team', 'Visit at home each week'],
  ['flow', 'Visit at home each week', 'Review the plan together'],

  // Manage change
  ['flow', 'Say when things get harder', 'Review the plan together'],
  ['flow', 'Review the plan together', 'Hand over to the rapid response team'],
  ['handoff', 'Hand over to the rapid response team', 'Visit the same day'],
  ['flow', 'Review the plan together', 'Offer support to the carer'],
  ['flow', 'Visit the same day', 'Decide if they are ready to go home'],

  // Return home. "Hand over to home care" has no link out: that is the demo's missing handoff.
  ['flow', 'Decide if they are ready to go home', 'Call the family'],
  ['flow', 'Decide if they are ready to go home', 'Hand over to home care'],
  ['flow', 'Fit equipment at home', 'Start the home care visits'],
  ['flow', 'Start the home care visits', 'Settle back at home'],
  ['flow', 'Call the family', 'Settle back at home'],

  // Each agent task escalates to the element its escalation role owns
  ['escalation', 'Draft the call summary', 'Decide how urgent it is'],
  ['escalation', 'Rank the review list', 'Review the plan together'],
];

const FRAILTY_HARD_LIMITS: readonly HardLimitSpec[] = [
  {
    slug: 'agent-never-decides',
    text: 'An agent never makes a clinical decision',
    elements: [
      'Decide how urgent it is',
      'Decide if they are ready to go home',
      'Draft the call summary',
      'Rank the review list',
    ],
    stages: [],
  },
  {
    slug: 'speak-to-a-person',
    text: 'A person can always ask to speak to a person',
    elements: ['Take the first call'],
    stages: ['Access care'],
  },
  {
    slug: 'share-with-care-team',
    text: 'Information is shared only with the people involved in the person’s care',
    elements: ['Open the shared care record', 'Hand over to home care'],
    stages: [],
  },
];

const FRAILTY_OUTCOMES: readonly OutcomeSpec[] = [
  {
    slug: 'confident-to-stay-active',
    stage: 'Stay well',
    level: 'person',
    statement:
      'People feel able to stay active at home and know who to call when something changes.',
  },
  {
    slug: 'safe-in-first-weeks',
    stage: 'Return home',
    level: 'person',
    statement: 'People feel safe and looked after in their first weeks back at home.',
  },
  {
    slug: 'fewer-avoidable-admissions',
    stage: 'Access care',
    level: 'business',
    statement: 'Fewer people reach an emergency department when earlier help would have done.',
  },
  {
    slug: 'changes-caught-early',
    stage: 'Manage change',
    level: 'business',
    statement: 'Changes in health are caught early, so the service spends less on emergency care.',
  },
  {
    slug: 'calls-answered-quickly',
    stage: 'Access care',
    level: 'operations',
    statement:
      'Calls are answered and sorted quickly, so nobody waits long to hear what happens next.',
  },
  {
    slug: 'medicines-agreed',
    stage: 'Cared for',
    level: 'operations',
    statement: 'Every person’s medicines list is checked at home and agreed across services.',
  },
];

// Synthetic series, oldest first. They are invented for the demo and mean nothing.
const FRAILTY_METRICS: readonly MetricSpec[] = [
  {
    slug: 'wait-before-answer',
    name: 'Wait before a call is answered',
    unit: 'minutes',
    threshold: { op: '<', value: 3 },
    values: [4.2, 4.0, 3.9, 3.7, 3.8, 3.5, 3.3, 3.4, 3.1, 2.9, 2.8, 2.7],
    outcomes: ['calls-answered-quickly'],
  },
  {
    slug: 'feel-safe-after-discharge',
    name: 'People who feel safe at home after leaving hospital',
    unit: '%',
    threshold: { op: '>', value: 85 },
    values: [68, 70, 69, 72, 74, 73, 76, 77, 79, 78, 80, 82],
    outcomes: ['safe-in-first-weeks'],
  },
  {
    slug: 'emergency-admissions',
    name: 'Emergency admissions for people with frailty',
    unit: 'per thousand people',
    threshold: { op: '<', value: 30 },
    values: [42, 41, 43, 40, 39, 38, 37, 36, 35, 34, 33, 32],
    outcomes: ['fewer-avoidable-admissions', 'changes-caught-early'],
  },
  {
    slug: 'medicines-lists-agreed',
    name: 'Medicines lists agreed within a week of the home visit',
    unit: '%',
    threshold: { op: '>', value: 90 },
    values: [55, 58, 62, 64, 67, 71, 73, 78, 80, 83, 86, 88],
    outcomes: ['medicines-agreed'],
  },
];

const FRAILTY_EVIDENCE: readonly EvidenceSpec[] = [
  {
    element: 'Make a friendly check-in call',
    strength: 'assumption',
    summary: 'The team assumes a regular call helps people stay active, but nobody has tested it.',
    source: 'Demo placeholder: team workshop notes',
    addedDaysAgo: 80,
  },
  {
    element: 'Decide how urgent it is',
    strength: 'qualitative',
    summary:
      'People and carers describe having to repeat their story before anyone decides how urgent it is.',
    source: 'Demo placeholder: interview synthesis',
    addedDaysAgo: 45,
  },
  {
    element: 'Decide how urgent it is',
    strength: 'quantitative',
    summary: 'Call records show the decision takes longest when the first call notes are missing.',
    source: 'Demo placeholder: call log review',
    addedDaysAgo: 30,
  },
  {
    element: 'Draft the call summary',
    strength: 'tested',
    summary:
      'A small trial with duty nurses found the draft summaries were a useful starting point once corrected.',
    source: 'Demo placeholder: pilot write-up',
    addedDaysAgo: 25,
  },
  {
    element: 'Check medicines at home',
    strength: 'qualitative',
    summary:
      'People say the kitchen visit was the first time anyone asked how they actually take their tablets.',
    source: 'Demo placeholder: home visit notes',
    addedDaysAgo: 50,
  },
  {
    element: 'Reconcile the medicines list',
    strength: 'quantitative',
    summary:
      'A comparison of records found that lists from different services often disagree for the same person.',
    source: 'Demo placeholder: record comparison',
    addedDaysAgo: 40,
  },
  {
    element: 'Visit at home each week',
    strength: 'qualitative',
    summary: 'Families say a nurse they know by name makes them more likely to call early.',
    source: 'Demo placeholder: family interviews',
    addedDaysAgo: 60,
  },
  {
    element: 'Call the family',
    strength: 'anecdote',
    summary: 'A discharge coordinator said families often hear about the date only the day before.',
    source: 'Demo placeholder: coordinator conversation',
    addedDaysAgo: 35,
  },
  {
    element: 'Hand over to home care',
    strength: 'assumption',
    summary: 'The team assumes the home care agency reads the plan before the first visit.',
    source: 'Demo placeholder: team workshop notes',
    addedDaysAgo: 55,
  },
  // The only evidence behind this decision is one anecdote, so lint warns about it.
  {
    element: 'Decide if they are ready to go home',
    strength: 'anecdote',
    summary: 'One ward nurse said people sent home on a Friday often struggle over the weekend.',
    source: 'Demo placeholder: ward nurse conversation',
    addedDaysAgo: 18,
  },
];

// Where six steps are written down, in stage order and, within a step, in the order shown. Four
// stages have sources; Manage change has none, so a brief shows both a Sources section and the line
// for none. Every location is made up: an example.org address, or plain text. The sources show
// each way a brief can write one: a system and a location, a system alone, a location alone, and
// neither, because the duty nurses keep that knowledge to themselves. The discharge policy was
// last checked 150 days ago, so it is the one stale source.
const FRAILTY_SOURCES: readonly SourceSpec[] = [
  {
    element: 'Review who is at risk',
    label: 'Frailty register guidance for practices',
    system: 'Frailty register',
    url: 'https://example.org/frailty-register/guidance',
    checkedDaysAgo: 21,
  },
  {
    element: 'Take the first call',
    label: 'Call-handling guide',
    system: 'SharePoint',
    url: 'https://example.org/sharepoint/care-navigation/call-handling-guide',
    checkedDaysAgo: 38,
  },
  {
    element: 'Take the first call',
    label: 'Prompt card for the first call',
    system: 'Shared drive',
    checkedDaysAgo: 26,
  },
  {
    element: 'Decide how urgent it is',
    label: 'Duty nurses’ own triage rules of thumb',
    checkedDaysAgo: 12,
  },
  {
    element: 'Reconcile the medicines list',
    label: 'Medicines reconciliation standard operating procedure',
    system: 'SharePoint',
    url: 'https://example.org/sharepoint/pharmacy/medicines-reconciliation-sop',
    checkedDaysAgo: 17,
  },
  {
    element: 'Pass the plan to the community team',
    label: 'Information-sharing agreement',
    url: 'Shared care record > Governance > Agreement v3',
    checkedDaysAgo: 44,
  },
  {
    element: 'Decide if they are ready to go home',
    label: 'Local hospital discharge policy',
    system: 'SharePoint',
    url: 'https://example.org/sharepoint/discharge/discharge-policy',
    checkedDaysAgo: 150,
  },
];

// The five warnings the main journey is meant to produce, and none in the child journey.
const FRAILTY_EXPECTED_LINT: readonly ExpectedLint[] = [
  {
    journeyKey: 'frailty',
    rule: 'element-not-verified',
    targetKey: 'element.book-transport-to-the-clinic',
  },
  {
    journeyKey: 'frailty',
    rule: 'decision-on-weak-evidence',
    targetKey: 'element.decide-if-they-are-ready-to-go-home',
  },
  {
    journeyKey: 'frailty',
    rule: 'handoff-without-link',
    targetKey: 'element.hand-over-to-home-care',
  },
  {
    journeyKey: 'frailty',
    rule: 'source-stale',
    targetKey: 'element.decide-if-they-are-ready-to-go-home',
  },
  {
    journeyKey: 'frailty',
    rule: 'step-at-risk',
    targetKey: 'element.visit-the-same-day',
  },
];

const MEDICINES_STAGES: readonly StageSpec[] = [
  {
    name: 'Gather',
    intendedOutcome:
      'Every medicine the person takes is on one list, including the ones they buy themselves.',
  },
  {
    name: 'Compare',
    intendedOutcome: 'Differences between the lists are found and understood, not guessed at.',
  },
  {
    name: 'Agree',
    intendedOutcome:
      'One agreed list reaches the person, their family and every service that treats them.',
  },
];

const MEDICINES_LANES: readonly LaneSpec[] = [
  { kind: 'person', name: 'Person' },
  { kind: 'frontstage', name: 'Frontstage' },
  { kind: 'backstage', name: 'Backstage' },
  { kind: 'data', name: 'Data' },
];

const MEDICINES_ELEMENTS: readonly ElementSpec[] = [
  {
    stage: 'Gather',
    lane: 'person',
    type: 'action',
    title: 'Show every medicine',
    description:
      'The person lays out every tablet, patch and cream they use, and says which ones they skip.',
    ownerRole: 'Older person',
    verifiedDaysAgo: 9,
  },
  {
    stage: 'Gather',
    lane: 'frontstage',
    type: 'touchpoint',
    title: 'Ask how each one is taken',
    description: 'The pharmacist asks what each medicine is for and when it really gets taken.',
    ownerRole: 'Community pharmacist',
    verifiedDaysAgo: 9,
  },
  {
    stage: 'Compare',
    lane: 'backstage',
    type: 'action',
    title: 'Spot the differences',
    description:
      'The pharmacist marks every medicine that is on one list and missing from another.',
    ownerRole: 'Community pharmacist',
    verifiedDaysAgo: 12,
  },
  {
    stage: 'Compare',
    lane: 'backstage',
    type: 'decision',
    title: 'Decide what stays',
    description: 'The GP and the pharmacist decide which medicines continue, change or stop.',
    ownerRole: 'GP',
    verifiedDaysAgo: 15,
  },
  {
    stage: 'Compare',
    lane: 'data',
    type: 'system',
    title: 'Pull the lists from each service',
    description:
      'The lists held by the surgery, the hospital and the pharmacy are brought together side by side.',
    ownerRole: 'Digital lead',
    verifiedDaysAgo: 6,
    verifiedByFeed: true,
  },
  {
    stage: 'Agree',
    lane: 'frontstage',
    type: 'touchpoint',
    title: 'Go through the new list together',
    description:
      'The pharmacist explains each change in plain words and leaves the person and their family a clear copy.',
    ownerRole: 'Community pharmacist',
    verifiedDaysAgo: 10,
  },
  {
    stage: 'Agree',
    lane: 'backstage',
    type: 'handoff',
    title: 'Send the agreed list to each service',
    description: 'The pharmacist sends the agreed list to everyone who treats the person.',
    ownerRole: 'Community pharmacist',
    verifiedDaysAgo: 18,
  },
  {
    stage: 'Agree',
    lane: 'data',
    type: 'system',
    title: 'Update every record',
    description: 'Each service replaces its old list with the agreed one.',
    ownerRole: 'Records team',
    verifiedDaysAgo: 7,
    verifiedByFeed: true,
  },
];

const MEDICINES_LINKS: readonly LinkSpec[] = [
  ['flow', 'Show every medicine', 'Ask how each one is taken'],
  ['flow', 'Ask how each one is taken', 'Spot the differences'],
  ['flow', 'Pull the lists from each service', 'Spot the differences'],
  ['flow', 'Spot the differences', 'Decide what stays'],
  ['flow', 'Decide what stays', 'Go through the new list together'],
  ['flow', 'Decide what stays', 'Send the agreed list to each service'],
  ['handoff', 'Send the agreed list to each service', 'Update every record'],
];

const MEDICINES_EVIDENCE: readonly EvidenceSpec[] = [
  {
    element: 'Decide what stays',
    strength: 'qualitative',
    summary:
      'Pharmacists describe finding most differences only when they sit with the person and their boxes.',
    source: 'Demo placeholder: pharmacist interviews',
    addedDaysAgo: 30,
  },
];

// --- Turning the content into commands ---------------------------------------------------------

/** Readable ids: `prefix` keeps the keys of the two journeys apart, since keys give the ids. */
interface Scope {
  stage: (name: string) => Id;
  lane: (kind: LaneKind) => Id;
  element: (title: string) => Id;
  link: (kind: Link['kind'], from: string, to: string) => Id;
  other: (kind: string, name: string) => Id;
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function createScope(ctx: SeedContext, prefix: string): Scope {
  const other = (kind: string, name: string): Id => ctx.id(`${prefix}${kind}.${slugify(name)}`);
  return {
    stage: (name) => other('stage', name),
    lane: (kind) => other('lane', kind),
    element: (title) => other('element', title),
    link: (kind, from, to) => ctx.id(`${prefix}link.${kind}.${slugify(from)}.${slugify(to)}`),
    other,
  };
}

function stageCommands(scope: Scope, stages: readonly StageSpec[]): Command[] {
  return stages.map((stage, order): Command => ({
    type: 'addStage',
    stage: {
      id: scope.stage(stage.name),
      name: stage.name,
      intendedOutcome: stage.intendedOutcome,
      order,
    },
  }));
}

function laneCommands(scope: Scope, lanes: readonly LaneSpec[]): Command[] {
  return lanes.map((lane, order): Command => ({
    type: 'addLane',
    lane: { id: scope.lane(lane.kind), kind: lane.kind, name: lane.name, order },
  }));
}

/** The cast of the main journey, added before any step names them in a picture. */
function castCommands(scope: Scope): Command[] {
  return FRAILTY_CAST.map((member): Command => ({
    type: 'addCastMember',
    member: {
      id: scope.other('cast', member.key),
      name: member.name,
      role: member.role,
      look: structuredClone(member.look),
    },
  }));
}

/** The seed's id for each member of the cast, by key. */
function castIdsOf(scope: Scope): CastIds {
  return Object.fromEntries(
    CAST_KEYS.map((key) => [key, scope.other('cast', key)]),
  ) as unknown as CastIds;
}

function touchpointCommands(scope: Scope, touchpoints: readonly TouchpointSpec[]): Command[] {
  return touchpoints.map((touchpoint): Command => ({
    type: 'addTouchpoint',
    touchpoint: {
      id: scope.other('touchpoint', touchpoint.name),
      name: touchpoint.name,
      kind: touchpoint.kind,
      ...(touchpoint.description === undefined ? {} : { description: touchpoint.description }),
      ...(touchpoint.ownerRole === undefined ? {} : { ownerRole: touchpoint.ownerRole }),
    },
  }));
}

/**
 * Adds the steps. A step's scene picture comes from `scenes`, by its title: it is a picture of
 * the people in `castIds`. Its touchpoints are named in the spec and found in the registry the
 * journey added first, so the steps come after the cast and the touchpoints.
 */
function elementCommands(
  ctx: SeedContext,
  scope: Scope,
  elements: readonly ElementSpec[],
  scenes: Readonly<Record<string, SceneSpec>> = {},
  castIds?: CastIds,
): Command[] {
  for (const title of Object.keys(scenes)) {
    if (!elements.some((spec) => spec.title === title)) {
      throw new RangeError(`The picture for "${title}" has no step with that title.`);
    }
  }
  const elementsInCell = new Map<string, number>();
  return elements.map((spec): Command => {
    const cell = `${spec.stage}/${spec.lane}`;
    const slot = elementsInCell.get(cell) ?? 0;
    elementsInCell.set(cell, slot + 1);
    const scene = scenes[spec.title];
    return {
      type: 'addElement',
      element: {
        id: scope.element(spec.title),
        stageId: scope.stage(spec.stage),
        laneId: scope.lane(spec.lane),
        slot,
        type: spec.type,
        title: spec.title,
        description: spec.description,
        ownerRole: spec.ownerRole,
        freshness: {
          verifiedAt: ctx.at(spec.verifiedDaysAgo),
          verifiedBy:
            spec.verifiedByFeed === true ? { kind: 'feed', source: FEED_SOURCE } : { ...ctx.actor },
        },
        ...(spec.agent === undefined ? {} : { agent: { ...spec.agent } }),
        ...(scene === undefined || castIds === undefined
          ? {}
          : {
              picture: {
                kind: 'scene',
                recipe: scene.recipe(castIds),
                description: scene.description,
              },
            }),
        ...(spec.feeling === undefined ? {} : { feeling: { ...spec.feeling } }),
        ...(spec.status === undefined ? {} : { status: spec.status }),
        ...(spec.plannedFor === undefined ? {} : { plannedFor: spec.plannedFor }),
        ...(spec.touchpoints === undefined
          ? {}
          : { touchpointIds: spec.touchpoints.map((name) => scope.other('touchpoint', name)) }),
      },
    };
  });
}

function linkCommands(scope: Scope, links: readonly LinkSpec[]): Command[] {
  return links.map(([kind, from, to]): Command => ({
    type: 'linkElements',
    link: {
      id: scope.link(kind, from, to),
      from: scope.element(from),
      to: scope.element(to),
      kind,
    },
  }));
}

function evidenceCommands(
  ctx: SeedContext,
  scope: Scope,
  evidence: readonly EvidenceSpec[],
): RecordCommand[] {
  return evidence.map((item): RecordCommand => ({
    type: 'addEvidence',
    evidence: {
      id: scope.other('evidence', `${item.element} ${item.strength}`),
      attachedTo: scope.element(item.element),
      strength: item.strength,
      summary: item.summary,
      source: item.source,
      addedBy: { ...ctx.actor },
      addedAt: ctx.at(item.addedDaysAgo),
    },
  }));
}

function sourceCommands(ctx: SeedContext, scope: Scope, sources: readonly SourceSpec[]): Command[] {
  return sources.map((item): Command => ({
    type: 'addSource',
    elementId: scope.element(item.element),
    source: {
      id: scope.other('source', `${item.element} ${item.label}`),
      label: item.label,
      ...(item.url === undefined ? {} : { url: item.url }),
      ...(item.system === undefined ? {} : { system: item.system }),
      freshness: { verifiedAt: ctx.at(item.checkedDaysAgo), verifiedBy: { ...ctx.actor } },
    },
  }));
}

function metricCommands(
  ctx: SeedContext,
  scope: Scope,
  metrics: readonly MetricSpec[],
): RecordCommand[] {
  return metrics.map((metric): RecordCommand => {
    if (metric.values.length !== MONTHS_OF_METRICS) {
      throw new RangeError(
        `The metric "${metric.name}" needs ${MONTHS_OF_METRICS} monthly values, but has ${metric.values.length}.`,
      );
    }
    return {
      type: 'addMetric',
      metric: {
        id: scope.other('metric', metric.slug),
        name: metric.name,
        unit: metric.unit,
        source: 'csv',
        synthetic: true,
        series: metric.values.map((value, index) => ({
          at: ctx.at(DAYS_PER_MONTH * (MONTHS_OF_METRICS - 1 - index)),
          value,
        })),
        threshold: { ...metric.threshold },
      },
    };
  });
}

function outcomeCommands(scope: Scope, outcomes: readonly OutcomeSpec[]): Command[] {
  return outcomes.map((outcome): Command => ({
    type: 'addOutcome',
    outcome: {
      id: scope.other('outcome', outcome.slug),
      stageId: scope.stage(outcome.stage),
      level: outcome.level,
      statement: outcome.statement,
      metricIds: [],
    },
  }));
}

function attachMetricCommands(scope: Scope, metrics: readonly MetricSpec[]): Command[] {
  return metrics.flatMap((metric) =>
    metric.outcomes.map((outcomeSlug): Command => ({
      type: 'attachMetric',
      outcomeId: scope.other('outcome', outcomeSlug),
      metricId: scope.other('metric', metric.slug),
    })),
  );
}

function hardLimitCommands(scope: Scope, hardLimits: readonly HardLimitSpec[]): Command[] {
  return hardLimits.map((hardLimit): Command => ({
    type: 'addHardLimit',
    hardLimit: {
      id: scope.other('hard-limit', hardLimit.slug),
      text: hardLimit.text,
      appliesTo: [
        ...hardLimit.elements.map((title) => scope.element(title)),
        ...hardLimit.stages.map((name) => scope.stage(name)),
      ],
    },
  }));
}

function buildFrailtyJourney(
  ctx: SeedContext,
  serviceId: Id,
  journeyId: Id,
  medicinesJourneyId: Id,
): SeedJourney {
  const scope = createScope(ctx, '');
  const sharedRecordTitle = 'Open the shared care record';

  const commands: Command[] = [
    { type: 'setPurpose', purpose: { id: ctx.id('purpose'), ...PURPOSE } },
    ...stageCommands(scope, FRAILTY_STAGES),
    ...laneCommands(scope, FRAILTY_LANES),
    ...castCommands(scope),
    ...touchpointCommands(scope, FRAILTY_TOUCHPOINTS),
    ...elementCommands(ctx, scope, FRAILTY_ELEMENTS, FRAILTY_SCENES, castIdsOf(scope)),
    ...linkCommands(scope, FRAILTY_LINKS),
    ...hardLimitCommands(scope, FRAILTY_HARD_LIMITS),
    ...outcomeCommands(scope, FRAILTY_OUTCOMES),
    ...attachMetricCommands(scope, FRAILTY_METRICS),
    ...sourceCommands(ctx, scope, FRAILTY_SOURCES),
    {
      type: 'addDetailPage',
      page: {
        id: scope.other('detail', 'Shared care record connection'),
        elementId: scope.element(sharedRecordTitle),
        kind: 'technical',
        title: 'How the shared care record connects',
        body: [
          'The shared care record gives whoever answers the call one view of notes from the surgery, the community nurses and the hospital.',
          '',
          '- Call handlers can read the record but not change it.',
          '- Each service sends its updates every night.',
          '- Every time someone opens a record, it is logged against their name.',
        ].join('\n'),
        audienceRoles: ['Digital lead', 'Integration engineer'],
        refs: [
          { label: 'Shared care record', system: 'Shared care record (demo)' },
          { label: 'Frailty register export', system: 'Frailty register (demo)' },
        ],
        freshness: { verifiedAt: ctx.at(20), verifiedBy: { ...ctx.actor } },
      },
    },
    {
      type: 'attachChildJourney',
      elementId: scope.element('Reconcile the medicines list'),
      childJourneyId: medicinesJourneyId,
    },
  ];

  return {
    key: 'frailty',
    journey: { id: journeyId, serviceId, name: FRAILTY_JOURNEY_NAME },
    records: [
      ...metricCommands(ctx, scope, FRAILTY_METRICS),
      ...evidenceCommands(ctx, scope, FRAILTY_EVIDENCE),
    ],
    commands,
  };
}

function buildMedicinesJourney(ctx: SeedContext, serviceId: Id, journeyId: Id): SeedJourney {
  // Its keys carry a prefix, so none of its ids can match an id in the main journey.
  const scope = createScope(ctx, 'medicines.');
  return {
    key: 'medicines',
    journey: { id: journeyId, serviceId, name: MEDICINES_JOURNEY_NAME },
    records: evidenceCommands(ctx, scope, MEDICINES_EVIDENCE),
    commands: [
      ...stageCommands(scope, MEDICINES_STAGES),
      ...laneCommands(scope, MEDICINES_LANES),
      ...elementCommands(ctx, scope, MEDICINES_ELEMENTS),
      ...linkCommands(scope, MEDICINES_LINKS),
    ],
  };
}

/** The version the loader releases for a journey once its commands have run. */
function versionOneOf(ctx: SeedContext, journey: SeedJourney): SeedVersion {
  return { journeyKey: journey.key, id: ctx.id(`version.${journey.key}.1`), note: VERSION_NOTE };
}

/**
 * The frailty pathway demo as a plan of typed commands. Pure: the same context always gives the
 * same plan, and the ids never depend on the clock.
 */
export function buildFrailtySeed(ctx: SeedContext): SeedPlan {
  const serviceId = ctx.id('service.frailty');
  const medicinesJourneyId = ctx.id('journey.medicines');
  const frailty = buildFrailtyJourney(
    ctx,
    serviceId,
    ctx.id('journey.frailty'),
    medicinesJourneyId,
  );
  const medicines = buildMedicinesJourney(ctx, serviceId, medicinesJourneyId);
  const frailtyVersion = versionOneOf(ctx, frailty);
  const { branches, expectedGaps } = buildFrailtyBranches(
    ctx,
    frailty.journey.id,
    frailtyVersion.id,
  );
  return {
    service: { id: serviceId, name: SERVICE_NAME, audience: SERVICE_AUDIENCE },
    journeys: [frailty, medicines],
    expectedLint: FRAILTY_EXPECTED_LINT.map((expected) => ({ ...expected })),
    versions: [frailtyVersion, versionOneOf(ctx, medicines)],
    branches,
    expectedGaps,
    flow: buildFrailtyFlow(ctx, frailty.journey.id, expectedGaps),
  };
}
