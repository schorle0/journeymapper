import type { Command, Element, Id, Touchpoint, WorkspaceState } from '@journeymapper/model';

import {
  AMARA,
  GRACE,
  IMAGE_ID,
  ROUTINES_DESCRIPTION,
  routinesRecipe,
  testId,
  withVisual,
} from '../../panel/visual-test-kit';

// The frailty journey dressed with M8's fields (VISUAL-CONTRACT 2.1), for the tests of the grid, the
// toolbar and the exports: a cast, pictures, feelings, touchpoints and every status. It imports no
// seed, so the app's type-check compiles it; the tests hand it the seed's workspace.

export const RECORD: Touchpoint = {
  id: testId(40),
  name: 'Shared care record',
  kind: 'system',
  description: 'The record GPs, community teams and the hospital all read.',
  ownerRole: 'Digital lead',
};
export const PHONE_LINE: Touchpoint = { id: testId(41), name: 'GP phone line', kind: 'channel' };
export const HOME: Touchpoint = { id: testId(42), name: 'Home', kind: 'place' };
export const PLAN: Touchpoint = { id: testId(43), name: 'Care plan', kind: 'document' };
export const TOUCHPOINTS: readonly Touchpoint[] = [RECORD, PHONE_LINE, HOME, PLAN];

/** The steps the fixture dresses, by title. */
export const STEPS = {
  routines: 'Keep up daily routines',
  ask: 'Ask for help',
  matters: 'Tell the team what matters',
  harder: 'Say when things get harder',
  checkIn: 'Make a friendly check-in call',
  firstCall: 'Take the first call',
  record: 'Open the shared care record',
  medicines: 'Check medicines at home',
  sameDay: 'Visit the same day',
  equipment: 'Fit equipment at home',
  transport: 'Book transport to the clinic',
  rank: 'Rank the review list',
  family: 'Call the family',
} as const;

/** The step with this title in the journey's draft; throws when there is none. */
export function stepTitled(state: WorkspaceState, journeyId: Id, title: string): Element {
  const element = Object.values(state.journeys[journeyId]?.draft.elements ?? {}).find(
    (candidate) => candidate.title === title,
  );
  if (element === undefined) {
    throw new Error(`Expected a step titled "${title}".`);
  }
  return element;
}

/**
 * The journey with Grace and Amara in its cast; four touchpoints, placed on the first call (the
 * phone line and the record), the record's step, the routines (home) and the family's call (the
 * plan and the record); a scene on the routines and the check-in call, an image on asking for
 * help; feelings on four person steps (content, anxious, listened to, assumed, and worried); and a
 * step of every status but live: planned for Q1 2027, proposed, built, at risk and retired.
 */
export function dressed(state: WorkspaceState, journeyId: Id): WorkspaceState {
  const id = (title: string): Id => stepTitled(state, journeyId, title).id;
  const update = (title: string, patch: Record<string, unknown>): Command => ({
    type: 'updateElement',
    elementId: id(title),
    patch,
  });
  const commands: Command[] = [
    { type: 'addCastMember', member: GRACE },
    { type: 'addCastMember', member: AMARA },
    ...TOUCHPOINTS.map((touchpoint): Command => ({ type: 'addTouchpoint', touchpoint })),
    update(STEPS.routines, {
      picture: { kind: 'scene', recipe: routinesRecipe(), description: ROUTINES_DESCRIPTION },
      feeling: { score: 1, word: 'Content', basis: 'qualitative' },
      touchpointIds: [HOME.id],
    }),
    update(STEPS.ask, {
      picture: { kind: 'image', imageId: IMAGE_ID, description: 'Grace on the phone.' },
      feeling: {
        score: -2,
        word: 'Anxious',
        basis: 'qualitative',
        quote: 'I didn’t want to bother anyone.',
      },
    }),
    update(STEPS.matters, {
      feeling: { score: 1, word: 'Listened to', basis: 'assumption' },
    }),
    update(STEPS.harder, { feeling: { score: -1, word: 'Worried', basis: 'anecdote' } }),
    update(STEPS.checkIn, {
      picture: { kind: 'scene', recipe: routinesRecipe(), description: 'Sam rings Grace.' },
    }),
    update(STEPS.firstCall, { touchpointIds: [PHONE_LINE.id, RECORD.id] }),
    update(STEPS.record, { touchpointIds: [RECORD.id] }),
    update(STEPS.family, { touchpointIds: [PLAN.id, RECORD.id] }),
    update(STEPS.medicines, { status: 'planned', plannedFor: 'Q1 2027' }),
    update(STEPS.rank, { status: 'proposed' }),
    update(STEPS.equipment, { status: 'built' }),
    update(STEPS.sameDay, { status: 'atRisk' }),
    update(STEPS.transport, { status: 'retired' }),
  ];
  return withVisual(state, journeyId, commands);
}
