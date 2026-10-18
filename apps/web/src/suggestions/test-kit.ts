import { describeCommands, emptySnapshot, encodeUlid } from '@journeymapper/model';
import type {
  Command,
  Id,
  JourneySnapshot,
  Suggestion,
  WorkspaceState,
} from '@journeymapper/model';

// Suggestions for the Suggestions panel's tests. Each is built against a workspace the test
// passes in (the seed's, in practice), so this file holds no test framework code and imports no
// seed, and the app's own type-check (which leaves out *.test files) compiles it.

/** When the suggestions were filed. */
export const FILED_AT = '2026-10-17T19:30:00.000Z';

const ID_TIME = 1_000;

/** A valid ULID that differs for each `n`, for the things a suggestion creates. */
export function kitId(n: number): Id {
  const random = new Uint8Array(10);
  random[9] = n;
  return encodeUlid(ID_TIME, random);
}

/** The ids the suggestions below create, by what they are. */
export const NEW = {
  stage: kitId(1),
  lane: kitId(2),
  checkPlan: kitId(3),
  callFamily: kitId(4),
  link: kitId(5),
  outcome: kitId(6),
  journey: kitId(7),
  missingStage: kitId(8),
} as const;

const FRESH = {
  verifiedAt: FILED_AT,
  verifiedBy: { kind: 'assistant', client: 'claude-code' },
} as const;
const CLAUDE = { kind: 'assistant', client: 'claude-code' } as const;

/** The journey of a workspace, or a plain error. */
export function draftOf(state: WorkspaceState, journeyId: Id): JourneySnapshot {
  const journey = state.journeys[journeyId];
  if (journey === undefined) {
    throw new Error(`Expected the workspace to hold the journey ${journeyId}.`);
  }
  return journey.draft;
}

function named<T extends { id: Id }>(
  items: Record<Id, T>,
  pick: (item: T) => string,
  name: string,
): Id {
  const found = Object.values(items).find((item) => pick(item) === name);
  if (found === undefined) {
    throw new Error(`Expected to find "${name}".`);
  }
  return found.id;
}

/** The id of the stage with this name in the journey. */
export function stageIdNamed(draft: JourneySnapshot, name: string): Id {
  return named(draft.stages, (stage) => stage.name, name);
}

/** The id of the lane with this name in the journey. */
export function laneIdNamed(draft: JourneySnapshot, name: string): Id {
  return named(draft.lanes, (lane) => lane.name, name);
}

/** A suggestion whose summary is what the server would write for its commands. */
export function suggestionOf(
  base: JourneySnapshot,
  commands: Command[],
  overrides: Partial<Suggestion> & Pick<Suggestion, 'id' | 'journeyId' | 'target'>,
): Suggestion {
  return {
    commands,
    summary: describeCommands(base, commands),
    source: CLAUDE,
    status: 'pending',
    createdAt: FILED_AT,
    ...overrides,
  };
}

/**
 * Seven lines for a journey that already exists. Lines 2 and 3 each need the new stage (0), line
 * 2 also needs the new lane (1), the link (4) needs both elements, the outcome (6) needs the
 * stage, and the rename (5) needs nothing.
 *
 *     0 addStage      1 addLane       2 addElement (stage 0, lane 1)   3 addElement (stage 0)
 *     4 linkElements  5 renameStage   6 addOutcome (stage 0)
 */
export function draftSuggestion(
  state: WorkspaceState,
  journeyId: Id,
  overrides: Partial<Suggestion> = {},
): Suggestion {
  const base = draftOf(state, journeyId);
  const stayWell = stageIdNamed(base, 'Stay well');
  const person = laneIdNamed(base, 'Person');
  const commands: Command[] = [
    {
      type: 'addStage',
      stage: {
        id: NEW.stage,
        name: 'Review',
        intendedOutcome: '',
        order: base.journey.stageIds.length,
      },
    },
    {
      type: 'addLane',
      lane: {
        id: NEW.lane,
        kind: 'support',
        name: 'Review team',
        order: base.journey.laneIds.length,
      },
    },
    {
      type: 'addElement',
      element: {
        id: NEW.checkPlan,
        stageId: NEW.stage,
        laneId: NEW.lane,
        slot: 0,
        type: 'action',
        title: 'Check the plan',
        freshness: FRESH,
      },
    },
    {
      type: 'addElement',
      element: {
        id: NEW.callFamily,
        stageId: NEW.stage,
        laneId: person,
        slot: 0,
        type: 'action',
        title: 'Call the family',
        freshness: FRESH,
      },
    },
    {
      type: 'linkElements',
      link: { id: NEW.link, from: NEW.callFamily, to: NEW.checkPlan, kind: 'flow' },
    },
    { type: 'renameStage', stageId: stayWell, name: 'Stay well and independent' },
    {
      type: 'addOutcome',
      outcome: {
        id: NEW.outcome,
        stageId: NEW.stage,
        level: 'person',
        statement: 'Family told',
        metricIds: [],
      },
    },
  ];
  return suggestionOf(base, commands, {
    id: kitId(50),
    journeyId,
    target: { kind: 'draft' },
    sourceText: 'The family wants to know what happens next.\nShe asked twice.',
    ...overrides,
  });
}

/** Three lines for a journey that doesn't exist yet: a stage, a lane, and an element in both. */
export function newJourneySuggestion(
  serviceId: Id,
  overrides: Partial<Suggestion> = {},
): Suggestion {
  const target = { kind: 'newJourney', serviceId, name: 'Leaving hospital' } as const;
  const base = emptySnapshot({
    id: NEW.journey,
    serviceId,
    name: target.name,
    stageIds: [],
    laneIds: [],
    gapThreshold: 3,
  });
  const commands: Command[] = [
    { type: 'addStage', stage: { id: NEW.stage, name: 'Assess', intendedOutcome: '', order: 0 } },
    { type: 'addLane', lane: { id: NEW.lane, kind: 'frontstage', name: 'Ward staff', order: 0 } },
    {
      type: 'addElement',
      element: {
        id: NEW.checkPlan,
        stageId: NEW.stage,
        laneId: NEW.lane,
        slot: 0,
        type: 'action',
        title: 'Check the plan',
        freshness: FRESH,
      },
    },
  ];
  return suggestionOf(base, commands, {
    id: kitId(51),
    journeyId: NEW.journey,
    target,
    ...overrides,
  });
}

/**
 * Two lines, the second of which can't apply: it adds an element to a stage that nothing
 * creates. The first renames a stage and needs nothing.
 */
export function brokenSuggestion(
  state: WorkspaceState,
  journeyId: Id,
  overrides: Partial<Suggestion> = {},
): Suggestion {
  const base = draftOf(state, journeyId);
  const commands: Command[] = [
    { type: 'renameStage', stageId: stageIdNamed(base, 'Stay well'), name: 'Stay well longer' },
    {
      type: 'addElement',
      element: {
        id: NEW.checkPlan,
        stageId: NEW.missingStage,
        laneId: laneIdNamed(base, 'Person'),
        slot: 0,
        type: 'action',
        title: 'Check the plan',
        freshness: FRESH,
      },
    },
  ];
  return suggestionOf(base, commands, {
    id: kitId(52),
    journeyId,
    target: { kind: 'draft' },
    ...overrides,
  });
}
