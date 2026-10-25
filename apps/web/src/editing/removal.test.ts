import { apply, checkInvariants } from '@journeymapper/model';
import type { Command, Id, JourneySnapshot, LayoutEntity } from '@journeymapper/model';
import {
  detailedJourneySnapshot,
  fixedActor,
  fixedFreshness,
  fixturePages,
  fixtureId,
  mustApplyAll,
} from '@journeymapper/model/testing';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { seedWorkspace } from '../test/seed-state';

import { describeRemoval } from './removal';

// --- The journeys and helpers the tests read ----------------------------------------------------

const frailty: JourneySnapshot = (() => {
  const journey = seedWorkspace().journeys[seedId('journey.frailty')];
  if (journey === undefined) {
    throw new Error('Expected the seed to hold the frailty journey.');
  }
  return journey.draft;
})();

function idOf<T extends { id: Id }>(
  record: Readonly<Record<Id, T>>,
  matches: (item: T) => boolean,
  what: string,
): Id {
  const found = Object.values(record).find(matches);
  if (found === undefined) {
    throw new Error(`Expected the journey to hold ${what}.`);
  }
  return found.id;
}

const elementIdIn = (snapshot: JourneySnapshot, title: string): Id =>
  idOf(snapshot.elements, (item) => item.title === title, `the element "${title}"`);
const stageIdIn = (snapshot: JourneySnapshot, name: string): Id =>
  idOf(snapshot.stages, (item) => item.name === name, `the stage "${name}"`);
const laneIdIn = (snapshot: JourneySnapshot, name: string): Id =>
  idOf(snapshot.lanes, (item) => item.name === name, `the lane "${name}"`);

const elementIn = (snapshot: JourneySnapshot, title: string): LayoutEntity => ({
  kind: 'element',
  elementId: elementIdIn(snapshot, title),
});
const stageIn = (snapshot: JourneySnapshot, name: string): LayoutEntity => ({
  kind: 'stage',
  stageId: stageIdIn(snapshot, name),
});
const laneIn = (snapshot: JourneySnapshot, name: string): LayoutEntity => ({
  kind: 'lane',
  laneId: laneIdIn(snapshot, name),
});

// Commands that build the cases the seed doesn't hold.

const addStage = (id: Id, name: string): Command => ({
  type: 'addStage',
  stage: { id, name, intendedOutcome: '', order: 5 },
});
const addLane = (id: Id, name: string): Command => ({
  type: 'addLane',
  lane: { id, kind: 'person', name, order: 6 },
});
const addElement = (id: Id, stageId: Id, laneId: Id, title: string, slot = 0): Command => ({
  type: 'addElement',
  element: { id, stageId, laneId, slot, type: 'action', title, freshness: fixedFreshness },
});
const addOutcome = (id: Id, stageId: Id): Command => ({
  type: 'addOutcome',
  outcome: { id, stageId, level: 'person', statement: 'People feel safe.', metricIds: [] },
});
const addPage = (id: Id, elementId: Id): Command => ({
  type: 'addDetailPage',
  page: { ...fixturePages.howToAssess, id, elementId },
});

/** The first lane's id, for adding cards to a stage of our own. */
const firstLane = (snapshot: JourneySnapshot): Id => snapshot.journey.laneIds[0] ?? '';

/** A cell with nothing in it, so a new card goes in at slot 0. */
const EMPTY_CELL = { stage: 'Stay well', lane: 'Support' };

/** Applies the removal's commands and checks the journey is sound after them. */
function applyRemoval(snapshot: JourneySnapshot, commands: Command[]): JourneySnapshot {
  const after = mustApplyAll(snapshot, commands);
  expect(checkInvariants(after)).toStrictEqual([]);
  return after;
}

function mustDescribe(snapshot: JourneySnapshot, entity: LayoutEntity) {
  const description = describeRemoval(snapshot, entity);
  if (description === null) {
    throw new Error(`Expected a description for ${JSON.stringify(entity)}.`);
  }
  return description;
}

// --- Elements -----------------------------------------------------------------------------------

describe('describeRemoval for an element', () => {
  it('counts the links that start or end at it', () => {
    // "Keep up daily routines" has one link out and one link in.
    const elementId = elementIdIn(frailty, 'Keep up daily routines');
    expect(mustDescribe(frailty, { kind: 'element', elementId })).toStrictEqual({
      title: 'Delete "Keep up daily routines"?',
      message: 'This removes "Keep up daily routines" and its 2 links. You can undo this.',
      confirmLabel: 'Delete element',
      commands: [{ type: 'removeElement', elementId }],
    });
  });

  it('uses the singular for one link', () => {
    expect(mustDescribe(frailty, elementIn(frailty, 'Offer support to the carer')).message).toBe(
      'This removes "Offer support to the carer" and its 1 link. You can undo this.',
    );
  });

  it('counts a link only once and counts links at both ends', () => {
    // "Ask for help" has one link in and two out.
    expect(mustDescribe(frailty, elementIn(frailty, 'Ask for help')).message).toBe(
      'This removes "Ask for help" and its 3 links. You can undo this.',
    );
  });

  it('says only what is removed when there are no links and no detail pages', () => {
    const id = fixtureId(701);
    const snapshot = mustApplyAll(frailty, [
      addElement(
        id,
        stageIdIn(frailty, EMPTY_CELL.stage),
        laneIdIn(frailty, EMPTY_CELL.lane),
        'A lone step',
      ),
    ]);
    const description = mustDescribe(snapshot, { kind: 'element', elementId: id });
    expect(description.message).toBe('This removes "A lone step". You can undo this.');
    expect(description.title).toBe('Delete "A lone step"?');
  });

  it('counts one detail page and one link together', () => {
    expect(mustDescribe(frailty, elementIn(frailty, 'Open the shared care record')).message).toBe(
      'This removes "Open the shared care record", its 1 link and its 1 detail page. You can undo this.',
    );
  });

  it('counts several links and several detail pages together', () => {
    // "Ready to go home?" has two links in and two detail pages.
    expect(
      mustDescribe(detailedJourneySnapshot, elementIn(detailedJourneySnapshot, 'Ready to go home?'))
        .message,
    ).toBe(
      'This removes "Ready to go home?", its 2 links and its 2 detail pages. You can undo this.',
    );
  });

  it('counts detail pages when there are no links', () => {
    const id = fixtureId(702);
    const one = mustApplyAll(frailty, [
      addElement(
        id,
        stageIdIn(frailty, EMPTY_CELL.stage),
        laneIdIn(frailty, EMPTY_CELL.lane),
        'A documented step',
      ),
      addPage(fixtureId(710), id),
    ]);
    expect(mustDescribe(one, { kind: 'element', elementId: id }).message).toBe(
      'This removes "A documented step" and its 1 detail page. You can undo this.',
    );
    const two = mustApplyAll(one, [addPage(fixtureId(711), id)]);
    expect(mustDescribe(two, { kind: 'element', elementId: id }).message).toBe(
      'This removes "A documented step" and its 2 detail pages. You can undo this.',
    );
  });

  it('sends removeElement, which removes the element, its links and its detail pages', () => {
    const id = elementIdIn(detailedJourneySnapshot, 'Ready to go home?');
    const { commands } = mustDescribe(detailedJourneySnapshot, { kind: 'element', elementId: id });
    const after = applyRemoval(detailedJourneySnapshot, commands);
    expect(after.elements[id]).toBeUndefined();
    expect(Object.values(after.links).filter((link) => link.from === id || link.to === id)).toEqual(
      [],
    );
    expect(Object.values(after.detailPages).filter((page) => page.elementId === id)).toEqual([]);
    // The rest of the journey stays.
    expect(Object.keys(after.elements)).toHaveLength(
      Object.keys(detailedJourneySnapshot.elements).length - 1,
    );
  });

  it('gives null for an element that is not in the journey', () => {
    expect(describeRemoval(frailty, { kind: 'element', elementId: fixtureId(999) })).toBeNull();
  });
});

// --- Stages -------------------------------------------------------------------------------------

describe('describeRemoval for a stage', () => {
  it('counts elements and outcomes, and cascades', () => {
    const stageId = stageIdIn(frailty, 'Stay well');
    expect(mustDescribe(frailty, { kind: 'stage', stageId })).toStrictEqual({
      title: 'Delete the stage "Stay well"?',
      message:
        'The stage "Stay well" holds 4 elements and 1 outcome. Deleting it removes them too. You can undo this.',
      confirmLabel: 'Delete stage',
      commands: [{ type: 'removeStage', stageId, cascade: true }],
    });
  });

  it('uses the plural for several elements and several outcomes', () => {
    expect(mustDescribe(frailty, stageIn(frailty, 'Access care')).message).toBe(
      'The stage "Access care" holds 7 elements and 2 outcomes. Deleting it removes them too. You can undo this.',
    );
  });

  it('names one element and one outcome in the singular', () => {
    const stageId = fixtureId(720);
    const snapshot = mustApplyAll(frailty, [
      addStage(stageId, 'Follow up'),
      addElement(fixtureId(721), stageId, firstLane(frailty), 'Ring back'),
      addOutcome(fixtureId(722), stageId),
    ]);
    expect(mustDescribe(snapshot, { kind: 'stage', stageId }).message).toBe(
      'The stage "Follow up" holds 1 element and 1 outcome. Deleting it removes them too. You can undo this.',
    );
  });

  it('names only the elements when there are no outcomes', () => {
    const stageId = fixtureId(723);
    const lane = firstLane(frailty);
    const snapshot = mustApplyAll(frailty, [
      addStage(stageId, 'Follow up'),
      addElement(fixtureId(724), stageId, lane, 'Ring back'),
      addElement(fixtureId(725), stageId, lane, 'Write up', 1),
    ]);
    const description = mustDescribe(snapshot, { kind: 'stage', stageId });
    expect(description.message).toBe(
      'The stage "Follow up" holds 2 elements. Deleting it removes them too. You can undo this.',
    );
    expect(description.commands).toStrictEqual([{ type: 'removeStage', stageId, cascade: true }]);
  });

  it('says "it" for a single element', () => {
    const stageId = fixtureId(726);
    const snapshot = mustApplyAll(frailty, [
      addStage(stageId, 'Follow up'),
      addElement(fixtureId(727), stageId, firstLane(frailty), 'Ring back'),
    ]);
    expect(mustDescribe(snapshot, { kind: 'stage', stageId }).message).toBe(
      'The stage "Follow up" holds 1 element. Deleting it removes it too. You can undo this.',
    );
  });

  it('names only the outcomes when there are no elements, and cascades', () => {
    const stageId = fixtureId(728);
    const snapshot = mustApplyAll(frailty, [
      addStage(stageId, 'Follow up'),
      addOutcome(fixtureId(729), stageId),
    ]);
    const description = mustDescribe(snapshot, { kind: 'stage', stageId });
    expect(description.message).toBe(
      'The stage "Follow up" holds 1 outcome. Deleting it removes it too. You can undo this.',
    );
    expect(description.commands).toStrictEqual([{ type: 'removeStage', stageId, cascade: true }]);
    const after = applyRemoval(snapshot, description.commands);
    expect(after.stages[stageId]).toBeUndefined();
    expect(after.outcomes[fixtureId(729)]).toBeUndefined();
  });

  it('names several outcomes in the plural', () => {
    const stageId = fixtureId(730);
    const snapshot = mustApplyAll(frailty, [
      addStage(stageId, 'Follow up'),
      addOutcome(fixtureId(731), stageId),
      addOutcome(fixtureId(732), stageId),
    ]);
    expect(mustDescribe(snapshot, { kind: 'stage', stageId }).message).toBe(
      'The stage "Follow up" holds 2 outcomes. Deleting it removes them too. You can undo this.',
    );
  });

  it('says an empty stage is empty, and does not cascade', () => {
    const stageId = fixtureId(733);
    const snapshot = mustApplyAll(frailty, [addStage(stageId, 'Follow up')]);
    const description = mustDescribe(snapshot, { kind: 'stage', stageId });
    expect(description).toStrictEqual({
      title: 'Delete the stage "Follow up"?',
      message: 'The stage "Follow up" is empty. You can undo this.',
      confirmLabel: 'Delete stage',
      commands: [{ type: 'removeStage', stageId }],
    });
    const after = applyRemoval(snapshot, description.commands);
    expect(after.stages[stageId]).toBeUndefined();
    expect(after.journey.stageIds).toStrictEqual(frailty.journey.stageIds);
  });

  it('sends a command that removes the stage and everything it holds', () => {
    const stageId = stageIdIn(frailty, 'Cared for');
    const { commands } = mustDescribe(frailty, { kind: 'stage', stageId });
    const removedElements = Object.values(frailty.elements).filter((e) => e.stageId === stageId);
    const removedIds = new Set(removedElements.map((e) => e.id));

    const after = applyRemoval(frailty, commands);

    expect(after.stages[stageId]).toBeUndefined();
    expect(after.journey.stageIds).not.toContain(stageId);
    expect(Object.values(after.elements).filter((e) => e.stageId === stageId)).toEqual([]);
    expect(Object.values(after.outcomes).filter((o) => o.stageId === stageId)).toEqual([]);
    expect(
      Object.values(after.links).filter((l) => removedIds.has(l.from) || removedIds.has(l.to)),
    ).toEqual([]);
    expect(removedElements.length).toBeGreaterThan(0);
    // Everything in the other stages stays.
    expect(Object.keys(after.elements)).toHaveLength(
      Object.keys(frailty.elements).length - removedElements.length,
    );
  });

  it('would be rejected without the cascade, which is why a stage that holds things gets it', () => {
    const result = apply(
      frailty,
      { type: 'removeStage', stageId: stageIdIn(frailty, 'Stay well') },
      fixedActor,
    );
    expect(result.ok ? 'OK' : result.error.code).toBe('STAGE_NOT_EMPTY');
  });

  it('gives null for a stage that is not in the journey', () => {
    expect(describeRemoval(frailty, { kind: 'stage', stageId: fixtureId(999) })).toBeNull();
  });
});

// --- Lanes --------------------------------------------------------------------------------------

describe('describeRemoval for a lane', () => {
  it('counts elements and cascades', () => {
    const laneId = laneIdIn(frailty, 'Support');
    expect(mustDescribe(frailty, { kind: 'lane', laneId })).toStrictEqual({
      title: 'Delete the lane "Support"?',
      message:
        'The lane "Support" holds 3 elements. Deleting it removes them too. You can undo this.',
      confirmLabel: 'Delete lane',
      commands: [{ type: 'removeLane', laneId, cascade: true }],
    });
  });

  it('says "it" for a single element', () => {
    const laneId = fixtureId(740);
    const snapshot = mustApplyAll(frailty, [
      addLane(laneId, 'Volunteers'),
      addElement(fixtureId(741), stageIdIn(frailty, 'Stay well'), laneId, 'Drive'),
    ]);
    const description = mustDescribe(snapshot, { kind: 'lane', laneId });
    expect(description.message).toBe(
      'The lane "Volunteers" holds 1 element. Deleting it removes it too. You can undo this.',
    );
    expect(description.commands).toStrictEqual([{ type: 'removeLane', laneId, cascade: true }]);
  });

  it('says an empty lane is empty, and does not cascade', () => {
    const laneId = fixtureId(742);
    const snapshot = mustApplyAll(frailty, [addLane(laneId, 'Volunteers')]);
    const description = mustDescribe(snapshot, { kind: 'lane', laneId });
    expect(description).toStrictEqual({
      title: 'Delete the lane "Volunteers"?',
      message: 'The lane "Volunteers" is empty. You can undo this.',
      confirmLabel: 'Delete lane',
      commands: [{ type: 'removeLane', laneId }],
    });
    const after = applyRemoval(snapshot, description.commands);
    expect(after.lanes[laneId]).toBeUndefined();
    expect(after.journey.laneIds).toStrictEqual(frailty.journey.laneIds);
  });

  it('sends a command that removes the lane and the elements in it', () => {
    const laneId = laneIdIn(frailty, 'AI agents');
    const { commands } = mustDescribe(frailty, { kind: 'lane', laneId });
    const removedIds = new Set(
      Object.values(frailty.elements)
        .filter((e) => e.laneId === laneId)
        .map((e) => e.id),
    );
    expect(removedIds.size).toBe(2);

    const after = applyRemoval(frailty, commands);

    expect(after.lanes[laneId]).toBeUndefined();
    expect(after.journey.laneIds).not.toContain(laneId);
    expect(Object.values(after.elements).filter((e) => e.laneId === laneId)).toEqual([]);
    expect(
      Object.values(after.links).filter((l) => removedIds.has(l.from) || removedIds.has(l.to)),
    ).toEqual([]);
    expect(Object.keys(after.elements)).toHaveLength(Object.keys(frailty.elements).length - 2);
  });

  it('gives null for a lane that is not in the journey', () => {
    expect(describeRemoval(frailty, { kind: 'lane', laneId: fixtureId(999) })).toBeNull();
  });
});

// --- Everything else ----------------------------------------------------------------------------

describe('describeRemoval for anything else', () => {
  it('gives null for a cell, a journey and a segment', () => {
    const stageId = stageIdIn(frailty, 'Cared for');
    const entities: LayoutEntity[] = [
      { kind: 'cell', stageId, laneId: laneIdIn(frailty, 'Data') },
      { kind: 'journey', journeyId: frailty.journey.id },
      { kind: 'segment', journeyId: frailty.journey.id, stageId },
    ];
    for (const entity of entities) {
      expect(describeRemoval(frailty, entity), entity.kind).toBeNull();
    }
  });

  it('does not change the snapshot', () => {
    const before = structuredClone(frailty);
    describeRemoval(frailty, stageIn(frailty, 'Stay well'));
    describeRemoval(frailty, laneIn(frailty, 'Support'));
    describeRemoval(frailty, elementIn(frailty, 'Ask for help'));
    expect(frailty).toStrictEqual(before);
  });
});
