import type {
  EvidenceStrength,
  Feeling,
  Element as BlueprintElement,
  StepStatus,
  TouchpointKind,
} from '@journeymapper/model';

// The words for M8's fields (VISUAL-CONTRACT 2.1, 5.5): a step's status, how the person feels and
// what that rests on, and a touchpoint's kind. Each is a `Record`, so a new value fails tsc here
// until it has words, and the lists follow the records' order.

/** The six statuses, `Live` first, in the order the Status select lists them. */
export const STATUS_LABELS: Record<StepStatus, string> = {
  live: 'Live',
  proposed: 'Proposed',
  planned: 'Planned',
  built: 'Built',
  atRisk: 'At risk',
  retired: 'Retired',
};

export const STATUSES = Object.keys(STATUS_LABELS) as StepStatus[];

/** What each status means, for the select's hint. */
export const STATUS_HINTS: Record<StepStatus, string> = {
  live: 'In use today.',
  proposed: 'An idea, not yet agreed.',
  planned: 'Agreed, with a date.',
  built: 'Ready, not yet in use.',
  atRisk: 'In use, but failing or under strain.',
  retired: 'No longer used.',
};

/** A step's status: absent means live. */
export function statusOf(element: Pick<BlueprintElement, 'status'>): StepStatus {
  return element.status ?? 'live';
}

/** "Planned · Q1 2027", "At risk", "Live": the status as the card and the panel say it. */
export function statusText(element: Pick<BlueprintElement, 'status' | 'plannedFor'>): string {
  const status = statusOf(element);
  const label = STATUS_LABELS[status];
  return status === 'planned' && element.plannedFor !== undefined
    ? `${label} · ${element.plannedFor}`
    : label;
}

/** The five faces, from very bad to very good, as the radio group lists them. */
export const FEELING_SCORES: readonly Feeling['score'][] = [-2, -1, 0, 1, 2];

/** Each score's name, as the mock-up's faces are labelled. */
export const FEELING_NAMES: Record<Feeling['score'], string> = {
  [-2]: 'Very bad',
  [-1]: 'Bad',
  0: 'Neutral',
  1: 'Good',
  2: 'Very good',
};

/** A score as the lines write it: `-2`, `-1`, `0`, `+1`, `+2` (VISUAL-CONTRACT 2.2). */
export function scoreText(score: Feeling['score']): string {
  return score > 0 ? `+${score}` : String(score);
}

/** What a feeling rests on, in plain words (VISUAL-CONTRACT 5.5). `assumption` shows as assumed. */
export const BASIS_LABELS: Record<EvidenceStrength, string> = {
  assumption: 'Assumed, not yet asked',
  anecdote: 'One account',
  qualitative: 'Interviews or observation',
  quantitative: 'Surveys or data',
  tested: 'Tested with people',
};

export const BASES = Object.keys(BASIS_LABELS) as EvidenceStrength[];

/** A touchpoint's kind, as its chip's icon and the registry say it. */
export const TOUCHPOINT_KIND_LABELS: Record<TouchpointKind, string> = {
  channel: 'Channel',
  system: 'System',
  document: 'Document',
  place: 'Place',
  device: 'Device',
};

export const TOUCHPOINT_KINDS = Object.keys(TOUCHPOINT_KIND_LABELS) as TouchpointKind[];
