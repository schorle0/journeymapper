import type { Element, Id, JourneySnapshot, WorkspaceState } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { SEED_NOW, seedWorkspace } from '../test/seed-state';
import { levelLayout } from '../view';
import { detailContents, elementsWithDetail, hasDetail, NO_DETAIL } from './detail';

// Which steps have detail (DEPTH-CONTRACT 6.3), on the frailty demo: the shared care record step
// has a technical page, and "Reconcile the medicines list" is blueprinted by the medicines journey.

const workspace = seedWorkspace(SEED_NOW);
const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');

function draftOf(state: WorkspaceState, journeyId: Id): JourneySnapshot {
  const draft = state.journeys[journeyId]?.draft;
  if (draft === undefined) throw new Error(`Expected the journey ${journeyId}.`);
  return draft;
}
const draft = draftOf(workspace, FRAILTY);

function titled(title: string, snapshot: JourneySnapshot = draft): Element {
  const found = Object.values(snapshot.elements).find((element) => element.title === title);
  if (found === undefined) throw new Error(`Expected the element ${title}.`);
  return found;
}
const record = titled('Open the shared care record');
const reconcile = titled('Reconcile the medicines list');
const firstCall = titled('Take the first call');

/** The workspace with one element of the frailty draft changed. */
function withElement(state: WorkspaceState, element: Element): WorkspaceState {
  const journey = state.journeys[FRAILTY];
  if (journey === undefined) throw new Error('Expected the frailty journey.');
  const changed = {
    ...journey,
    draft: {
      ...journey.draft,
      elements: { ...journey.draft.elements, [element.id]: element },
    },
  };
  return { ...state, journeys: { ...state.journeys, [FRAILTY]: changed } };
}

describe('detailContents and hasDetail', () => {
  it('counts the shared care record step’s page, and no child journey', () => {
    const contents = detailContents(workspace.journeys, draft, record);

    expect(contents.pageIds).toStrictEqual(record.detailIds);
    expect(contents.pageIds).toHaveLength(1);
    expect(contents.childJourneyId).toBeNull();
    expect(hasDetail(contents)).toBe(true);
  });

  it('gives "Reconcile the medicines list" its child journey, and no pages', () => {
    const contents = detailContents(workspace.journeys, draft, reconcile);

    expect(contents).toStrictEqual({ pageIds: [], childJourneyId: MEDICINES });
    expect(hasDetail(contents)).toBe(true);
  });

  it('gives a step with neither nothing', () => {
    const contents = detailContents(workspace.journeys, draft, firstCall);

    expect(contents).toStrictEqual({ pageIds: [], childJourneyId: null });
    expect(hasDetail(contents)).toBe(false);
  });

  it('leaves out page ids the snapshot has no page for, keeping the order of the rest', () => {
    const [pageId = ''] = record.detailIds ?? [];
    const element = { ...record, detailIds: ['missing-page', pageId, 'another-missing'] };

    expect(detailContents(workspace.journeys, draft, element).pageIds).toStrictEqual([pageId]);
    expect(
      hasDetail(detailContents(workspace.journeys, draft, { ...record, detailIds: ['gone'] })),
    ).toBe(false);
  });

  it('counts a child journey only while that journey exists', () => {
    const element = { ...firstCall, childJourneyId: 'not-a-journey' };
    expect(detailContents(workspace.journeys, draft, element).childJourneyId).toBeNull();

    const journeys = Object.fromEntries(
      Object.entries(workspace.journeys).filter(([id]) => id !== MEDICINES),
    );
    expect(detailContents(journeys, draft, reconcile).childJourneyId).toBeNull();
    expect(hasDetail(detailContents(journeys, draft, reconcile))).toBe(false);
  });
});

describe('elementsWithDetail', () => {
  it('finds exactly the seed’s two steps with detail in the frailty journey', () => {
    expect([...elementsWithDetail(workspace.journeys, draft)].sort()).toStrictEqual(
      [record.id, reconcile.id].sort(),
    );
  });

  it('finds none in the medicines journey, and gives the shared empty set', () => {
    expect(elementsWithDetail(workspace.journeys, draftOf(workspace, MEDICINES))).toBe(NO_DETAIL);
    expect(NO_DETAIL.size).toBe(0);
  });

  // The marker and the button must show exactly when level 4 has something to draw.
  it('agrees with levelLayout(state, 4) for every element of the seed, and for changed ones', () => {
    const states: WorkspaceState[] = [
      workspace,
      withElement(workspace, { ...firstCall, childJourneyId: MEDICINES }),
      withElement(workspace, { ...record, detailIds: ['missing-page'] }),
      withElement(workspace, { ...reconcile, childJourneyId: 'not-a-journey' }),
    ];
    let compared = 0;
    for (const state of states) {
      for (const journeyId of [FRAILTY, MEDICINES]) {
        const snapshot = draftOf(state, journeyId);
        const found = elementsWithDetail(state.journeys, snapshot);
        for (const element of Object.values(snapshot.elements)) {
          const layout = levelLayout(state, 4, {
            serviceId: snapshot.journey.serviceId,
            journeyId,
            stageId: element.stageId,
            elementId: element.id,
          });
          expect(found.has(element.id)).toBe(layout !== null);
          compared += 1;
        }
      }
    }
    expect(compared).toBeGreaterThan(100);
  });
});
