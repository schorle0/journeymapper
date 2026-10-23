import {
  computeImpact,
  describeCommands,
  diffSnapshots,
  LOCAL_USER,
  proposalState,
  removeProposalLines,
  sourceChanges,
} from '@journeymapper/model';
import type {
  Branch,
  Command,
  Decision,
  Evidence,
  Id,
  ImpactSummary,
  Investigation,
  JourneySnapshot,
  Proposal,
  WorkspaceState,
} from '@journeymapper/model';

import {
  DRAFTED_BY_CLAUDE_TEXT,
  FROM_A_PERSON_TEXT,
  FROM_YOU_TEXT,
  fromBranchesText,
  GONE_JOURNEY_NAME,
  HYPOTHESIS_BLANK_TEXT,
  HYPOTHESIS_NAME,
  OWNER_ROLE_BLANK_TEXT,
  OWNER_ROLE_NAME,
  RATIONALE_BLANK_TEXT,
  RATIONALE_NAME,
  TITLE_BLANK_TEXT,
  TITLE_NAME,
  tooLongText,
  WHY_DECIDED_BLANK_TEXT,
} from './proposal-words';
import type { DecideInput } from './types';

// The pure part of the proposal view, the decide form and the decision view (DECISION-CONTRACT
// 6.3 and 6.4): where a proposal came from and how it stands, its impact in words, which lines go
// when one is removed, and the checks and the input of the two forms. No React, no clock: the
// time comes in as `now`.

const MS_PER_DAY = 86_400_000;

/** The longest each text may be once trimmed, as the model holds it (DECISION-CONTRACT 2.1). */
export const TITLE_MAX_LENGTH = 120;
export const RATIONALE_MAX_LENGTH = 20_000;
export const HYPOTHESIS_MAX_LENGTH = 2_000;
export const OWNER_ROLE_MAX_LENGTH = 120;

/** The entry stored under `id`, ignoring what a record inherits (an id could say `constructor`). */
function own<T>(record: Readonly<Record<Id, T>>, id: Id): T | undefined {
  return Object.hasOwn(record, id) ? record[id] : undefined;
}

// --- Where it came from and how it stands ------------------------------------------------------

/** The name of the proposal's journey as the draft has it, or words for a journey that is gone. */
export function journeyNameOf(state: WorkspaceState, journeyId: Id): string {
  return own(state.journeys, journeyId)?.draft.journey.name ?? GONE_JOURNEY_NAME;
}

/** The journey's draft, or `null` when the journey is gone. */
export function draftOf(state: WorkspaceState, journeyId: Id): JourneySnapshot | null {
  return own(state.journeys, journeyId)?.draft ?? null;
}

/** The version the proposal was written against, as released, or `null` when it is gone. */
export function baseSnapshotOf(state: WorkspaceState, proposal: Proposal): JourneySnapshot | null {
  return own(state.versions, proposal.baseVersionId)?.snapshot ?? null;
}

/** The evidence the proposal cites, from its journey's records, in its order. Ids not there are skipped. */
export function evidenceOf(state: WorkspaceState, proposal: Proposal): Evidence[] {
  const records = own(state.journeys, proposal.journeyId)?.records.evidence ?? {};
  return proposal.evidenceIds.flatMap((id) => {
    const evidence = own(records, id);
    return evidence === undefined ? [] : [evidence];
  });
}

/**
 * The branches behind a `branches` proposal that the person can see, in the proposal's order.
 * Empty for any other source. A branch that isn't in `branches` is skipped.
 */
export function branchesBehind(proposal: Proposal, branches: readonly Branch[]): Branch[] {
  if (proposal.source.kind !== 'branches') {
    return [];
  }
  const byId = new Map(branches.map((branch) => [branch.id, branch]));
  return proposal.source.branchIds.flatMap((id) => {
    const branch = byId.get(id);
    return branch === undefined ? [] : [branch];
  });
}

/**
 * Where a proposal came from: "From 3 branches: Community nurse, Home care worker, GP" (the roles
 * of the branches the person can see, though every branch counts), "Drafted by Claude", "From
 * you" for the local user's, "From a person" for anyone else's.
 */
export function sourceText(proposal: Proposal, branches: readonly Branch[]): string {
  const { source } = proposal;
  switch (source.kind) {
    case 'branches':
      return fromBranchesText(
        source.branchIds.length,
        branchesBehind(proposal, branches).map((branch) => branch.authorRole),
      );
    case 'assistant':
      return DRAFTED_BY_CLAUDE_TEXT;
    case 'person':
      return source.userId === LOCAL_USER.userId ? FROM_YOU_TEXT : FROM_A_PERSON_TEXT;
  }
}

/** Whole days from `from` to `to`, never negative. */
export function wholeDaysBetween(from: string, to: string): number {
  return Math.max(0, Math.floor((Date.parse(to) - Date.parse(from)) / MS_PER_DAY));
}

/** The proposal's last decision: the greatest `decidedAt`, then the greatest id, as the model orders them. */
export function lastDecisionOf(
  proposalId: Id,
  decisions: readonly Decision[],
): Decision | undefined {
  let last: Decision | undefined;
  for (const decision of decisions) {
    if (decision.proposalId !== proposalId) {
      continue;
    }
    if (
      last === undefined ||
      decision.decidedAt > last.decidedAt ||
      (decision.decidedAt === last.decidedAt && decision.id > last.id)
    ) {
      last = decision;
    }
  }
  return last;
}

/** How a proposal stands when it isn't simply waiting, with the decision that says so. */
export interface Standing {
  state: 'merged' | 'declined' | 'investigating';
  /** The proposal's last decision; absent only for a decided proposal with none (never written). */
  decision?: Decision;
  /** The version a merge released, when it can be found. */
  versionNumber?: number;
}

/**
 * How a proposal stands (`proposalState`), or `null` while it waits for a decision: merged or
 * declined by its last decision, or investigating while that decision's investigation is open.
 */
export function standingOf(
  state: WorkspaceState,
  proposal: Proposal,
  decisions: readonly Decision[],
  investigations: readonly Investigation[],
): Standing | null {
  const kind = proposalState(proposal, decisions, investigations);
  if (kind === 'waiting') {
    return null;
  }
  const decision = lastDecisionOf(proposal.id, decisions);
  if (decision === undefined) {
    return { state: kind };
  }
  const version =
    kind === 'merged' && decision.versionId !== undefined
      ? own(state.versions, decision.versionId)
      : undefined;
  return version === undefined
    ? { state: kind, decision }
    : { state: kind, decision, versionNumber: version.number };
}

/**
 * Who made a decision, in words: "you" for the local user, then "a person" for one other or "2
 * other people" for more; without the local user, "a person" or "3 people". Each id counts once.
 */
export function decidersOf(decidedBy: readonly Id[]): string[] {
  const unique = new Set(decidedBy);
  const you = unique.has(LOCAL_USER.userId);
  const others = unique.size - (you ? 1 : 0);
  const words = you ? ['you'] : [];
  if (others === 1) {
    words.push('a person');
  } else if (others > 1) {
    words.push(you ? `${others} other people` : `${others} people`);
  }
  return words;
}

// --- What it changes, in words -----------------------------------------------------------------

/** An impact summary in words: names in place of ids, which are never shown. */
export interface ImpactWords {
  stages: string[];
  steps: string[];
  roles: string[];
  agents: string[];
  /** The statements of the outcomes. */
  outcomes: string[];
  /** The lint messages after the change. */
  warnings: string[];
}

/**
 * Names each thing an impact touches from the first snapshot that has it: for a review, the next
 * version (`after`), then the draft, so things the proposal removes are still named. Something no
 * snapshot has is left out. Roles and agents are names already.
 */
export function impactWords(
  impact: ImpactSummary,
  snapshots: readonly JourneySnapshot[],
): ImpactWords {
  function names(
    ids: readonly Id[],
    name: (snapshot: JourneySnapshot, id: Id) => string | undefined,
  ) {
    return ids.flatMap((id) => {
      for (const snapshot of snapshots) {
        const found = name(snapshot, id);
        if (found !== undefined) {
          return [found];
        }
      }
      return [];
    });
  }
  return {
    stages: names(impact.stagesTouched, (snapshot, id) => own(snapshot.stages, id)?.name),
    steps: names(impact.elementsTouched, (snapshot, id) => own(snapshot.elements, id)?.title),
    roles: [...impact.rolesTouched],
    agents: [...impact.agentsTouched],
    outcomes: names(
      impact.outcomesTouched,
      (snapshot, id) => own(snapshot.outcomes, id)?.statement,
    ),
    warnings: impact.lintAfter.map((issue) => issue.message),
  };
}

/**
 * One line for each step whose sources differ from `before` to `after` (CONTEXT-CONTRACT 2.3), as
 * the model words it: `Sources on "Assess": 1 added, 1 removed, 2 changed`. In the diff's order. A
 * step that is added or removed brings or takes its sources with it, so it has no line of its own.
 * For an open proposal, `before` is the draft and `after` the review's next version.
 */
export function sourceLines(before: JourneySnapshot, after: JourneySnapshot): string[] {
  return sourceChanges(diffSnapshots(before, after)).map((change) => change.line);
}

/**
 * A decided proposal's source lines as it was written: its commands replayed on the version it
 * was written against (or the draft, if that version is gone), skipping any that don't apply
 * there, as its lines are described. None without a journey.
 */
export function decidedSourceLines(state: WorkspaceState, proposal: Proposal): string[] {
  const base = baseSnapshotOf(state, proposal) ?? own(state.journeys, proposal.journeyId)?.draft;
  if (base === undefined) {
    return [];
  }
  // Lint's warnings and the evidence play no part in the diff, so none is passed.
  const { diff } = computeImpact({
    draft: base,
    commands: proposal.commands,
    evidence: {},
    now: proposal.createdAt,
  });
  return sourceChanges(diff).map((change) => change.line);
}

/**
 * A decided proposal's lines as it was written: described on the version it was written against
 * (or the draft, if that version is gone), with the journey's metric names. A decided proposal
 * shows no review: replayed on today's draft, a merged proposal would only conflict with itself.
 */
export function decidedLines(state: WorkspaceState, proposal: Proposal): string[] {
  const journey = own(state.journeys, proposal.journeyId);
  const base = baseSnapshotOf(state, proposal) ?? journey?.draft;
  if (base === undefined) {
    return [];
  }
  const metrics = Object.fromEntries(
    Object.values(journey?.records.metrics ?? {}).map((metric) => [metric.id, metric.name]),
  );
  return describeCommands(base, proposal.commands, { metrics });
}

// --- Removing a line ---------------------------------------------------------------------------

/**
 * Every line that goes when line `index` is removed: the line and each line that needs it, by
 * `removeProposalLines` on the version the commands were written against. Ascending. Just the
 * line itself when the model can't say (an index out of range throws there).
 */
export function linesGoingWith(
  base: JourneySnapshot,
  commands: readonly Command[],
  index: number,
): number[] {
  try {
    return removeProposalLines(base, commands, [index]).removed;
  } catch {
    return [index];
  }
}

// --- The edit form -----------------------------------------------------------------------------

/** What is wrong with an edit of the title and rationale; empty when nothing is. */
export interface EditProblems {
  title?: string;
  rationale?: string;
}

/** Checks an edit as the server will: a title of 1 to 120 characters and a rationale of 1 to 20,000, once trimmed. */
export function editProblems(title: string, rationale: string): EditProblems {
  const problems: EditProblems = {};
  const titleText = title.trim();
  if (titleText === '') {
    problems.title = TITLE_BLANK_TEXT;
  } else if (titleText.length > TITLE_MAX_LENGTH) {
    problems.title = tooLongText(TITLE_NAME, TITLE_MAX_LENGTH);
  }
  const rationaleText = rationale.trim();
  if (rationaleText === '') {
    problems.rationale = RATIONALE_BLANK_TEXT;
  } else if (rationaleText.length > RATIONALE_MAX_LENGTH) {
    problems.rationale = tooLongText(RATIONALE_NAME, RATIONALE_MAX_LENGTH);
  }
  return problems;
}

/** What an edit changes, trimmed: only the keys that differ from the proposal. Empty when none do. */
export function editPatch(
  proposal: Proposal,
  title: string,
  rationale: string,
): { title?: string; rationale?: string } {
  const patch: { title?: string; rationale?: string } = {};
  if (title.trim() !== proposal.title.trim()) {
    patch.title = title.trim();
  }
  if (rationale.trim() !== proposal.rationale.trim()) {
    patch.rationale = rationale.trim();
  }
  return patch;
}

// --- The decide form ---------------------------------------------------------------------------

/** What the decide form holds, as the person typed it. */
export interface DecideFields {
  outcome: Decision['outcome'];
  rationale: string;
  loop: Decision['loop'];
  /** The release note, for a merge. */
  note: string;
  /** For an investigation. */
  hypothesis: string;
  ownerRole: string;
  /** A date input's value: `YYYY-MM-DD`, or empty. */
  dueDate: string;
  /** The step the investigation is on, or empty for none. */
  elementId: string;
}

/** What is wrong with the decide form; empty when nothing is. */
export interface DecideProblems {
  rationale?: string;
  hypothesis?: string;
  ownerRole?: string;
}

/**
 * Checks the decide form as the server will (DECISION-CONTRACT 3.3): why, always, and the
 * hypothesis and the owner role for an investigation. Fields the outcome doesn't send aren't
 * checked. The release note needs no check: a blank one falls back to the proposal's title.
 */
export function decideProblems(fields: DecideFields): DecideProblems {
  const problems: DecideProblems = {};
  const rationale = fields.rationale.trim();
  if (rationale === '') {
    problems.rationale = WHY_DECIDED_BLANK_TEXT;
  } else if (rationale.length > RATIONALE_MAX_LENGTH) {
    problems.rationale = tooLongText(RATIONALE_NAME, RATIONALE_MAX_LENGTH);
  }
  if (fields.outcome === 'investigate') {
    const hypothesis = fields.hypothesis.trim();
    if (hypothesis === '') {
      problems.hypothesis = HYPOTHESIS_BLANK_TEXT;
    } else if (hypothesis.length > HYPOTHESIS_MAX_LENGTH) {
      problems.hypothesis = tooLongText(HYPOTHESIS_NAME, HYPOTHESIS_MAX_LENGTH);
    }
    const ownerRole = fields.ownerRole.trim();
    if (ownerRole === '') {
      problems.ownerRole = OWNER_ROLE_BLANK_TEXT;
    } else if (ownerRole.length > OWNER_ROLE_MAX_LENGTH) {
      problems.ownerRole = tooLongText(OWNER_ROLE_NAME, OWNER_ROLE_MAX_LENGTH);
    }
  }
  return problems;
}

/**
 * A date input's value ("2026-11-03") as that day at 00:00 UTC, an ISO datetime. `undefined` for
 * a blank value and for one that isn't a day on the calendar, which a date input never gives.
 */
export function dueAtOf(date: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return undefined;
  }
  const iso = `${date}T00:00:00.000Z`;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString() !== iso ? undefined : iso;
}

/**
 * What deciding sends (DECISION-CONTRACT 3.2), with every text trimmed. A merge sends its note
 * only when it isn't blank, and an investigation its due date and step only when they are set.
 * The form checks the fields first (`decideProblems`).
 */
export function decideInputOf(fields: DecideFields): DecideInput {
  const rationale = fields.rationale.trim();
  const { loop } = fields;
  switch (fields.outcome) {
    case 'merge': {
      const note = fields.note.trim();
      return note === ''
        ? { outcome: 'merge', rationale, loop }
        : { outcome: 'merge', rationale, loop, note };
    }
    case 'decline':
      return { outcome: 'decline', rationale, loop };
    case 'investigate': {
      const dueAt = dueAtOf(fields.dueDate);
      return {
        outcome: 'investigate',
        rationale,
        loop,
        investigation: {
          hypothesis: fields.hypothesis.trim(),
          ownerRole: fields.ownerRole.trim(),
          ...(dueAt === undefined ? {} : { dueAt }),
          ...(fields.elementId === '' ? {} : { elementId: fields.elementId }),
        },
      };
    }
  }
}

/**
 * The steps an investigation can be on: the elements the proposal touches that are in the draft
 * now, by title, in the impact's order. A step the proposal would add isn't there yet.
 */
export function stepOptions(
  impact: ImpactSummary,
  draft: JourneySnapshot | null,
): { id: Id; title: string }[] {
  if (draft === null) {
    return [];
  }
  return impact.elementsTouched.flatMap((id) => {
    const element = own(draft.elements, id);
    return element === undefined ? [] : [{ id, title: element.title }];
  });
}
