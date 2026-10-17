import { describe, expect, it } from 'vitest';

import { applyAll } from './apply/index.js';
import { diffToCommands } from './diff-to-commands.js';
import {
  deepFreeze,
  detailedJourneySnapshot,
  emptyJourneySnapshot,
  entityAt,
  fixedActor,
  fixedFreshness,
  fixtureBinding,
  fixtureBusinessOutcome,
  fixtureHardLimits,
  fixtureId,
  fixtureOutcome,
  fixturePages,
  fixturePurpose,
  IDS,
  mustApplyAll,
  RICH_IDS,
  richJourneySnapshot,
  smallJourneySnapshot,
} from './testing/index.js';
import type { Command, Element, Id, JourneySnapshot } from './types.js';

// Unit tests for diff to commands (contract section 8): the tricky cases one by one. Each test
// builds a branch from a fixture with commands, then checks that the list from the base rebuilds
// the branch exactly and the list from the branch rebuilds the base. Where the list is short
// and its order matters, the test pins the list itself.

const { stages: S, lanes: L, elements: E, links: K } = IDS;

/** New ids for entities the tests add. */
const X = fixtureId(300);
const Y = fixtureId(301);
const Z = fixtureId(302);
const NEW_LINK = fixtureId(310);
const NEW_PAGE = fixtureId(311);
const NEW_LANE = fixtureId(312);
const NEW_PURPOSE = fixtureId(313);

/** Diffs `from` against `to`, replays the commands on `from`, and expects exactly `to`. */
function expectRoundTrip(from: JourneySnapshot, to: JourneySnapshot): Command[] {
  const commands = diffToCommands(from, to);
  const replayed = applyAll(from, commands, fixedActor);
  if (!replayed.ok) {
    expect.fail(
      `Command ${replayed.index} (${JSON.stringify(commands[replayed.index])}) failed: ` +
        `${replayed.error.code}. ${replayed.error.message}`,
    );
  }
  expect(replayed.snapshot).toStrictEqual(to);
  return commands;
}

/** Expects both directions to round-trip, and returns the lists from base to branch and back. */
function expectBothWays(
  base: JourneySnapshot,
  branch: JourneySnapshot,
): { forward: Command[]; backward: Command[] } {
  return { forward: expectRoundTrip(base, branch), backward: expectRoundTrip(branch, base) };
}

function typesOf(commands: readonly Command[]): string[] {
  return commands.map((command) => command.type);
}

function addElement(
  id: Id,
  stageId: Id,
  laneId: Id,
  slot: number,
  title: string,
  extra: Partial<Element> = {},
): Command {
  return {
    type: 'addElement',
    element: {
      id,
      stageId,
      laneId,
      slot,
      type: 'action',
      title,
      freshness: fixedFreshness,
      ...extra,
    },
  };
}

function moveElement(elementId: Id, stageId: Id, laneId: Id, slot: number): Command {
  return { type: 'moveElement', elementId, stageId, laneId, slot };
}

function branchOf(base: JourneySnapshot, commands: readonly Command[]): JourneySnapshot {
  return deepFreeze(mustApplyAll(base, commands));
}

const FIXTURES: readonly (readonly [string, JourneySnapshot])[] = [
  ['the empty journey', emptyJourneySnapshot],
  ['the small journey', smallJourneySnapshot],
  ['the detailed journey', detailedJourneySnapshot],
  ['the rich journey', richJourneySnapshot],
];

describe('diffToCommands', () => {
  describe('with nothing to change', () => {
    it.each(FIXTURES)('gives no commands for %s against itself', (_, snapshot) => {
      expect(diffToCommands(snapshot, snapshot)).toStrictEqual([]);
    });

    it.each(FIXTURES)('gives no commands for %s against a deep copy of it', (_, snapshot) => {
      const copy = JSON.parse(JSON.stringify(snapshot)) as JourneySnapshot;
      expect(diffToCommands(snapshot, copy)).toStrictEqual([]);
    });
  });

  describe('elements', () => {
    it('moves an element to another cell while the elements in both cells are reordered', () => {
      // Ward lane: Arrive holds [Admission check, Y, Z]; Assess holds [Ready, Transport, X].
      const base = branchOf(smallJourneySnapshot, [
        addElement(Y, S.arrive, L.ward, 1, 'Y'),
        addElement(Z, S.arrive, L.ward, 2, 'Z'),
        addElement(X, S.assess, L.ward, 2, 'X'),
      ]);
      // Arrive becomes [Z, Admission check, Transport, Y]; Assess becomes [X, Ready].
      const branch = branchOf(base, [
        moveElement(E.bookTransport, S.arrive, L.ward, 1),
        moveElement(X, S.assess, L.ward, 0),
        moveElement(Z, S.arrive, L.ward, 0),
      ]);
      const { forward, backward } = expectBothWays(base, branch);
      expect(typesOf(forward)).toStrictEqual(['moveElement', 'moveElement', 'moveElement']);
      expect(typesOf(backward)).toStrictEqual(['moveElement', 'moveElement', 'moveElement']);
    });

    it('turns an element into an agent task and moves it into the agent lane', () => {
      const branch = branchOf(smallJourneySnapshot, [
        moveElement(E.bookTransport, S.assess, L.agent, 1),
        { type: 'bindAgent', elementId: E.bookTransport, binding: fixtureBinding },
        { type: 'updateElement', elementId: E.bookTransport, patch: { type: 'agentTask' } },
      ]);
      const { forward, backward } = expectBothWays(smallJourneySnapshot, branch);
      // In: move, then bind, then the type. Back out: the type first, then move, then unbind.
      expect(forward).toStrictEqual([
        moveElement(E.bookTransport, S.assess, L.agent, 1),
        { type: 'bindAgent', elementId: E.bookTransport, binding: fixtureBinding },
        { type: 'updateElement', elementId: E.bookTransport, patch: { type: 'agentTask' } },
      ]);
      expect(backward).toStrictEqual([
        { type: 'updateElement', elementId: E.bookTransport, patch: { type: 'handoff' } },
        moveElement(E.bookTransport, S.assess, L.ward, 1),
        { type: 'unbindAgent', elementId: E.bookTransport },
      ]);
    });

    it('turns an element into an agent task in an agent lane the branch adds', () => {
      const branch = branchOf(smallJourneySnapshot, [
        {
          type: 'addLane',
          lane: { id: NEW_LANE, kind: 'agent', name: 'Booking agents', order: 1 },
        },
        { type: 'bindAgent', elementId: E.bookTransport, binding: fixtureBinding },
        moveElement(E.bookTransport, S.goHome, NEW_LANE, 0),
        {
          type: 'updateElement',
          elementId: E.bookTransport,
          patch: { type: 'agentTask', title: 'Book transport automatically' },
        },
      ]);
      const { forward } = expectBothWays(smallJourneySnapshot, branch);
      expect(typesOf(forward)).toStrictEqual([
        'addLane',
        'moveElement',
        'bindAgent',
        'updateElement',
      ]);
    });

    it('turns an agent task back into an action and removes its binding', () => {
      const branch = branchOf(smallJourneySnapshot, [
        { type: 'updateElement', elementId: E.draftLetter, patch: { type: 'action' } },
        { type: 'unbindAgent', elementId: E.draftLetter },
        moveElement(E.draftLetter, S.assess, L.ward, 0),
      ]);
      const { forward, backward } = expectBothWays(smallJourneySnapshot, branch);
      // The type changes before the move out of the agent lane, and the binding goes last.
      expect(forward).toStrictEqual([
        { type: 'updateElement', elementId: E.draftLetter, patch: { type: 'action' } },
        moveElement(E.draftLetter, S.assess, L.ward, 0),
        { type: 'unbindAgent', elementId: E.draftLetter },
      ]);
      expect(backward).toStrictEqual([
        moveElement(E.draftLetter, S.assess, L.agent, 0),
        { type: 'bindAgent', elementId: E.draftLetter, binding: fixtureBinding },
        { type: 'updateElement', elementId: E.draftLetter, patch: { type: 'agentTask' } },
      ]);
    });

    it('sets and clears optional fields, freshness and the child journey', () => {
      const later = { ...fixedFreshness, verifiedAt: '2026-11-01T09:30:00.000Z' };
      const branch = branchOf(richJourneySnapshot, [
        {
          type: 'updateElement',
          elementId: E.admissionCheck,
          patch: { description: null, ownerRole: 'Admitting nurse', title: 'Admit' },
        },
        { type: 'verifyElement', elementId: E.admissionCheck, freshness: later },
        { type: 'detachChildJourney', elementId: E.admissionCheck },
        {
          type: 'attachChildJourney',
          elementId: E.leaveWard,
          childJourneyId: RICH_IDS.childJourney,
        },
        { type: 'unbindAgent', elementId: E.bookTransport },
      ]);
      const { forward } = expectBothWays(richJourneySnapshot, branch);
      expect(forward).toHaveLength(5);
    });

    it('removes an element with its links and detail pages in one command', () => {
      const branch = branchOf(detailedJourneySnapshot, [
        { type: 'removeElement', elementId: E.assessFrailty },
      ]);
      const { forward, backward } = expectBothWays(detailedJourneySnapshot, branch);
      expect(forward).toStrictEqual([{ type: 'removeElement', elementId: E.assessFrailty }]);
      // Back: the element, its two pages and its two links.
      expect(typesOf(backward)).toStrictEqual([
        'addElement',
        'addDetailPage',
        'addDetailPage',
        'linkElements',
        'linkElements',
      ]);
    });
  });

  describe('stages and lanes', () => {
    it('removes a whole stage with its elements, links to other stages and detail pages', () => {
      // Assess holds three elements (one with two pages) and an outcome; its links reach the
      // Arrive and Go home stages.
      const branch = branchOf(detailedJourneySnapshot, [
        { type: 'removeStage', stageId: S.assess, cascade: true },
      ]);
      const { forward, backward } = expectBothWays(detailedJourneySnapshot, branch);
      expect(forward).toStrictEqual([{ type: 'removeStage', stageId: S.assess, cascade: true }]);
      // Back: the stage, its three elements, the outcome, the two pages and the three links.
      expect(typesOf(backward)).toStrictEqual([
        'addStage',
        'addElement',
        'addElement',
        'addElement',
        'addOutcome',
        'addDetailPage',
        'addDetailPage',
        'linkElements',
        'linkElements',
        'linkElements',
      ]);
    });

    it('reorders a stage and a lane while elements move', () => {
      const branch = branchOf(smallJourneySnapshot, [
        { type: 'moveStage', stageId: S.goHome, toIndex: 0 },
        { type: 'moveLane', laneId: L.agent, toIndex: 0 },
        moveElement(E.leaveWard, S.arrive, L.ward, 0),
        moveElement(E.arriveOnWard, S.goHome, L.patient, 0),
      ]);
      const { forward, backward } = expectBothWays(smallJourneySnapshot, branch);
      expect(typesOf(forward)).toStrictEqual([
        'moveStage',
        'moveLane',
        'moveElement',
        'moveElement',
      ]);
      expect(backward).toHaveLength(4);
    });

    it('adds, renames and reorders stages, and sets an intended outcome', () => {
      const branch = branchOf(smallJourneySnapshot, [
        {
          type: 'addStage',
          stage: { id: X, name: 'Follow up', intendedOutcome: 'Settled at home', order: 3 },
        },
        { type: 'addStage', stage: { id: Y, name: 'Refer', intendedOutcome: '', order: 0 } },
        { type: 'moveStage', stageId: S.arrive, toIndex: 3 },
        { type: 'renameStage', stageId: S.assess, name: 'Assess needs' },
        { type: 'setIntendedOutcome', stageId: S.goHome, intendedOutcome: '' },
      ]);
      const { forward } = expectBothWays(smallJourneySnapshot, branch);
      expect(typesOf(forward)).toStrictEqual([
        'addStage',
        'moveStage',
        'addStage',
        'renameStage',
        'setIntendedOutcome',
      ]);
    });

    it('moves elements out of a stage before it goes, instead of adding them back', () => {
      // Merging Go home into Assess: its element moves over, then the stage goes.
      const branch = branchOf(detailedJourneySnapshot, [
        moveElement(E.leaveWard, S.assess, L.patient, 0),
        { type: 'removeStage', stageId: S.goHome },
      ]);
      const { forward } = expectBothWays(detailedJourneySnapshot, branch);
      expect(forward).toStrictEqual([
        moveElement(E.leaveWard, S.assess, L.patient, 0),
        { type: 'removeStage', stageId: S.goHome, cascade: true },
      ]);
    });

    it('moves an agent task out of an agent lane before the lane goes', () => {
      const branch = branchOf(smallJourneySnapshot, [
        { type: 'updateElement', elementId: E.draftLetter, patch: { type: 'action' } },
        moveElement(E.draftLetter, S.assess, L.ward, 2),
        { type: 'removeLane', laneId: L.agent },
      ]);
      const { forward } = expectBothWays(smallJourneySnapshot, branch);
      expect(forward).toStrictEqual([
        { type: 'updateElement', elementId: E.draftLetter, patch: { type: 'action' } },
        moveElement(E.draftLetter, S.assess, L.ward, 2),
        { type: 'removeLane', laneId: L.agent, cascade: true },
      ]);
    });

    it('removes a stage first when its id comes back as an element', () => {
      // Go home goes, and an element takes its id: the stage must go before the element comes.
      const branch = branchOf(smallJourneySnapshot, [
        moveElement(E.leaveWard, S.arrive, L.patient, 1),
        { type: 'removeStage', stageId: S.goHome },
        addElement(S.goHome, S.arrive, L.ward, 1, 'Plan the way home'),
      ]);
      const { forward } = expectBothWays(smallJourneySnapshot, branch);
      // Leave the ward outlived its stage, but that stage had to go first, so it's added back.
      expect(forward[0]).toStrictEqual({ type: 'removeStage', stageId: S.goHome, cascade: true });
      expect(typesOf(forward)).toStrictEqual([
        'removeStage',
        'addElement',
        'addElement',
        'linkElements',
      ]);
    });

    it('frees the ids of what goes with a stage first when the grid reuses them', () => {
      // Go home goes, and with it Leave the ward, its page, its link and the business outcome.
      // New stages, lanes and elements take all four ids, so those four must go first.
      const base = branchOf(richJourneySnapshot, [
        {
          type: 'addDetailPage',
          page: { ...fixturePages.frailtyData, id: NEW_PAGE, elementId: E.leaveWard },
        },
      ]);
      const branch = branchOf(base, [
        { type: 'removeStage', stageId: S.goHome, cascade: true },
        {
          type: 'addStage',
          stage: { id: K.transportToLeave, name: 'Home', intendedOutcome: '', order: 2 },
        },
        {
          type: 'addLane',
          lane: { id: fixtureBusinessOutcome.id, kind: 'support', name: 'Hub', order: 3 },
        },
        { type: 'addLane', lane: { id: E.leaveWard, kind: 'data', name: 'Records', order: 4 } },
        addElement(NEW_PAGE, S.arrive, L.patient, 1, 'Was a page'),
      ]);
      const { forward } = expectBothWays(base, branch);
      expect(typesOf(forward)).toStrictEqual([
        'unlinkElements',
        'removeDetailPage',
        'removeOutcome',
        'removeElement',
        'addStage',
        'addLane',
        'addLane',
        'addElement',
        'removeStage',
      ]);
    });
  });

  describe('links', () => {
    it('removes a link and adds it back under the same id with another kind', () => {
      const relinked = {
        id: K.checkToAssess,
        from: E.admissionCheck,
        to: E.assessFrailty,
        kind: 'handoff',
      } as const;
      const branch = branchOf(smallJourneySnapshot, [
        { type: 'unlinkElements', linkId: K.checkToAssess },
        { type: 'linkElements', link: relinked },
      ]);
      const { forward } = expectBothWays(smallJourneySnapshot, branch);
      expect(forward).toStrictEqual([
        { type: 'unlinkElements', linkId: K.checkToAssess },
        { type: 'linkElements', link: relinked },
      ]);
    });

    it('removes a link before adding one with the same ends and kind under a new id', () => {
      const replacement = {
        id: NEW_LINK,
        from: E.admissionCheck,
        to: E.assessFrailty,
        kind: 'flow',
      } as const;
      const branch = branchOf(smallJourneySnapshot, [
        { type: 'unlinkElements', linkId: K.checkToAssess },
        { type: 'linkElements', link: replacement },
      ]);
      const { forward } = expectBothWays(smallJourneySnapshot, branch);
      // The other order would be a DUPLICATE_LINK.
      expect(forward).toStrictEqual([
        { type: 'unlinkElements', linkId: K.checkToAssess },
        { type: 'linkElements', link: replacement },
      ]);
    });

    it('swaps the kinds of two links between the same elements', () => {
      const base = branchOf(smallJourneySnapshot, [
        {
          type: 'linkElements',
          link: { id: NEW_LINK, from: E.admissionCheck, to: E.assessFrailty, kind: 'handoff' },
        },
      ]);
      const branch = branchOf(base, [
        { type: 'unlinkElements', linkId: K.checkToAssess },
        { type: 'unlinkElements', linkId: NEW_LINK },
        {
          type: 'linkElements',
          link: {
            id: K.checkToAssess,
            from: E.admissionCheck,
            to: E.assessFrailty,
            kind: 'handoff',
          },
        },
        {
          type: 'linkElements',
          link: { id: NEW_LINK, from: E.admissionCheck, to: E.assessFrailty, kind: 'flow' },
        },
      ]);
      const { forward } = expectBothWays(base, branch);
      expect(typesOf(forward)).toStrictEqual([
        'unlinkElements',
        'unlinkElements',
        'linkElements',
        'linkElements',
      ]);
    });
  });

  describe('purpose and hard limits', () => {
    it('adds a purpose with its hard limits', () => {
      const branch = branchOf(smallJourneySnapshot, [
        { type: 'setPurpose', purpose: fixturePurpose },
        { type: 'addHardLimit', hardLimit: fixtureHardLimits.carer },
        { type: 'addHardLimit', hardLimit: fixtureHardLimits.signOff },
      ]);
      const { forward, backward } = expectBothWays(smallJourneySnapshot, branch);
      expect(forward).toStrictEqual([
        { type: 'setPurpose', purpose: fixturePurpose },
        { type: 'addHardLimit', hardLimit: fixtureHardLimits.carer, index: 0 },
        { type: 'addHardLimit', hardLimit: fixtureHardLimits.signOff, index: 1 },
      ]);
      expect(backward).toStrictEqual([{ type: 'clearPurpose' }]);
    });

    it('clears a purpose in one command and sets it back with its hard limits', () => {
      const branch = branchOf(richJourneySnapshot, [{ type: 'clearPurpose' }]);
      const { forward, backward } = expectBothWays(richJourneySnapshot, branch);
      expect(forward).toStrictEqual([{ type: 'clearPurpose' }]);
      expect(typesOf(backward)).toStrictEqual(['setPurpose', 'addHardLimit', 'addHardLimit']);
    });

    it('reorders hard limits by removing one and adding it back', () => {
      const branch = branchOf(richJourneySnapshot, [
        { type: 'removeHardLimit', hardLimitId: RICH_IDS.hardLimits.carer },
        { type: 'addHardLimit', hardLimit: fixtureHardLimits.carer },
      ]);
      const { forward } = expectBothWays(richJourneySnapshot, branch);
      expect(forward).toStrictEqual([
        { type: 'removeHardLimit', hardLimitId: RICH_IDS.hardLimits.carer },
        { type: 'addHardLimit', hardLimit: fixtureHardLimits.carer, index: 1 },
      ]);
    });

    it('re-creates a hard limit whose text changed, and sets new purpose text', () => {
      const reworded = { ...fixtureHardLimits.signOff, text: 'A clinician signs every letter.' };
      const branch = branchOf(richJourneySnapshot, [
        {
          type: 'setPurpose',
          purpose: { ...fixturePurpose, intent: 'Everyone goes home safely.' },
        },
        { type: 'removeHardLimit', hardLimitId: RICH_IDS.hardLimits.signOff },
        { type: 'addHardLimit', hardLimit: reworded, index: 0 },
      ]);
      const { forward } = expectBothWays(richJourneySnapshot, branch);
      expect(forward).toStrictEqual([
        { type: 'removeHardLimit', hardLimitId: RICH_IDS.hardLimits.signOff },
        {
          type: 'setPurpose',
          purpose: { ...fixturePurpose, intent: 'Everyone goes home safely.' },
        },
        { type: 'addHardLimit', hardLimit: reworded, index: 0 },
      ]);
    });

    it('replaces a purpose with one under another id', () => {
      const replacement = { ...fixturePurpose, id: NEW_PURPOSE };
      const branch = branchOf(richJourneySnapshot, [
        { type: 'clearPurpose' },
        { type: 'setPurpose', purpose: replacement },
        { type: 'addHardLimit', hardLimit: fixtureHardLimits.carer },
      ]);
      const { forward } = expectBothWays(richJourneySnapshot, branch);
      expect(forward).toStrictEqual([
        { type: 'clearPurpose' },
        { type: 'setPurpose', purpose: replacement },
        { type: 'addHardLimit', hardLimit: fixtureHardLimits.carer, index: 0 },
      ]);
    });
  });

  describe('detail pages', () => {
    it('reorders the detail pages on one element', () => {
      const branch = branchOf(detailedJourneySnapshot, [
        { type: 'removeDetailPage', pageId: fixturePages.howToAssess.id },
        { type: 'addDetailPage', page: fixturePages.howToAssess },
      ]);
      expect(entityAt(branch.elements, E.assessFrailty).detailIds).toStrictEqual([
        fixturePages.frailtyData.id,
        fixturePages.howToAssess.id,
      ]);
      const { forward } = expectBothWays(detailedJourneySnapshot, branch);
      expect(forward).toStrictEqual([
        { type: 'removeDetailPage', pageId: fixturePages.howToAssess.id },
        { type: 'addDetailPage', page: fixturePages.howToAssess, index: 1 },
      ]);
    });

    it('reverses three pages, one of them edited, and updates a page that keeps its place', () => {
      const third = { ...fixturePages.frailtyData, id: NEW_PAGE, title: 'Third page' };
      const base = branchOf(detailedJourneySnapshot, [
        { type: 'addDetailPage', page: third },
        { type: 'addDetailPage', page: fixtureNoteOn(E.leaveWard) },
      ]);
      const branch = branchOf(base, [
        { type: 'removeDetailPage', pageId: fixturePages.howToAssess.id },
        { type: 'removeDetailPage', pageId: fixturePages.frailtyData.id },
        { type: 'addDetailPage', page: { ...fixturePages.frailtyData, title: 'Score storage' } },
        { type: 'addDetailPage', page: fixturePages.howToAssess },
        {
          type: 'updateDetailPage',
          pageId: X,
          patch: { body: 'Edited.', audienceRoles: ['Porter'] },
        },
      ]);
      expect(entityAt(branch.elements, E.assessFrailty).detailIds).toStrictEqual([
        NEW_PAGE,
        fixturePages.frailtyData.id,
        fixturePages.howToAssess.id,
      ]);
      const { forward } = expectBothWays(base, branch);
      expect(typesOf(forward)).toStrictEqual([
        'removeDetailPage',
        'removeDetailPage',
        'addDetailPage',
        'addDetailPage',
        'updateDetailPage',
      ]);
    });

    it('moves a page to another element by removing it and adding it back', () => {
      const moved = { ...fixturePages.frailtyData, elementId: E.bookTransport };
      const branch = branchOf(detailedJourneySnapshot, [
        { type: 'removeDetailPage', pageId: moved.id },
        { type: 'addDetailPage', page: moved },
      ]);
      const { forward } = expectBothWays(detailedJourneySnapshot, branch);
      expect(forward).toStrictEqual([
        { type: 'removeDetailPage', pageId: moved.id },
        { type: 'addDetailPage', page: moved, index: 0 },
      ]);
    });
  });

  describe('outcomes', () => {
    it('reorders the metric ids on an outcome', () => {
      const { readmissions } = RICH_IDS.metrics;
      const branch = branchOf(richJourneySnapshot, [
        { type: 'detachMetric', outcomeId: fixtureBusinessOutcome.id, metricId: readmissions },
        { type: 'attachMetric', outcomeId: fixtureBusinessOutcome.id, metricId: readmissions },
      ]);
      expect(entityAt(branch.outcomes, fixtureBusinessOutcome.id).metricIds).toStrictEqual([
        RICH_IDS.metrics.satisfaction,
        readmissions,
      ]);
      const { forward } = expectBothWays(richJourneySnapshot, branch);
      expect(forward).toStrictEqual([
        { type: 'detachMetric', outcomeId: fixtureBusinessOutcome.id, metricId: readmissions },
        {
          type: 'attachMetric',
          outcomeId: fixtureBusinessOutcome.id,
          metricId: readmissions,
          index: 1,
        },
      ]);
    });

    it.each([
      ['moved to another stage', { stageId: S.goHome }],
      ['given another level', { level: 'operations' }],
      ['given another statement', { statement: 'Home with a plan.' }],
    ] as const)('re-creates an outcome %s', (_, change) => {
      const changed = { ...fixtureOutcome, ...change };
      const branch = branchOf(detailedJourneySnapshot, [
        { type: 'removeOutcome', outcomeId: fixtureOutcome.id },
        { type: 'addOutcome', outcome: changed },
      ]);
      const { forward } = expectBothWays(detailedJourneySnapshot, branch);
      expect(forward).toStrictEqual([
        { type: 'removeOutcome', outcomeId: fixtureOutcome.id },
        { type: 'addOutcome', outcome: changed },
      ]);
    });
  });

  describe('changes no command can express', () => {
    it('throws a plain error for a renamed journey', () => {
      const renamed = {
        ...smallJourneySnapshot,
        journey: { ...smallJourneySnapshot.journey, name: 'Leaving hospital' },
      };
      expect(() => diffToCommands(smallJourneySnapshot, renamed)).toThrow(
        new Error(
          'The journey is called "Hospital discharge" before and "Leaving hospital" after. ' +
            "No command renames a journey, so the change can't be turned into commands.",
        ),
      );
    });

    it('throws a plain error for a changed gap threshold', () => {
      const changed = {
        ...smallJourneySnapshot,
        journey: { ...smallJourneySnapshot.journey, gapThreshold: 5 },
      };
      expect(() => diffToCommands(smallJourneySnapshot, changed)).toThrow(
        new Error(
          'The journey "Hospital discharge" has a gap threshold of 3 before and 5 after. ' +
            "No command changes the gap threshold, so the change can't be turned into commands.",
        ),
      );
    });

    it('throws for another journey, another service or another official version', () => {
      const journey = smallJourneySnapshot.journey;
      const withJourney = (patch: Partial<typeof journey>): JourneySnapshot => ({
        ...smallJourneySnapshot,
        journey: { ...journey, ...patch },
      });
      expect(() => diffToCommands(smallJourneySnapshot, withJourney({ id: X }))).toThrow(
        /two different journeys/,
      );
      expect(() => diffToCommands(smallJourneySnapshot, withJourney({ serviceId: X }))).toThrow(
        /No command moves a journey to another service/,
      );
      expect(() =>
        diffToCommands(smallJourneySnapshot, withJourney({ officialVersionId: X })),
      ).toThrow(/Releasing a version sets it/);
    });

    it('throws for a lane with another name or kind', () => {
      const withLane = (patch: { name?: string; kind?: 'support' }): JourneySnapshot => ({
        ...smallJourneySnapshot,
        lanes: {
          ...smallJourneySnapshot.lanes,
          [L.ward]: { ...entityAt(smallJourneySnapshot.lanes, L.ward), ...patch },
        },
      });
      expect(() => diffToCommands(smallJourneySnapshot, withLane({ name: 'Ward team' }))).toThrow(
        new Error(
          'The lane "Ward staff" is called "Ward team" after the change. ' +
            "No command renames a lane, so the change can't be turned into commands.",
        ),
      );
      expect(() => diffToCommands(smallJourneySnapshot, withLane({ kind: 'support' }))).toThrow(
        new Error(
          'The lane "Ward staff" is a frontstage lane before and a support lane after. ' +
            "No command changes a lane's kind, so the change can't be turned into commands.",
        ),
      );
    });
  });

  it('leaves its inputs alone and gives the same list every time', () => {
    const branch = branchOf(richJourneySnapshot, [
      { type: 'removeStage', stageId: S.assess, cascade: true },
      { type: 'moveLane', laneId: L.agent, toIndex: 0 },
    ]);
    const before = JSON.stringify([richJourneySnapshot, branch]);
    // Both inputs are deep-frozen, so any change to them would throw.
    const first = diffToCommands(branch, richJourneySnapshot);
    expect(diffToCommands(branch, richJourneySnapshot)).toStrictEqual(first);
    expect(JSON.stringify([richJourneySnapshot, branch])).toBe(before);
    // The payloads are copies: changing the list changes neither snapshot.
    for (const command of first) {
      if (command.type === 'addElement') {
        command.element.title = 'Changed';
      }
    }
    expect(JSON.stringify([richJourneySnapshot, branch])).toBe(before);
  });
});

/** A note page like the rich journey's, on another element. */
function fixtureNoteOn(elementId: Id): Extract<Command, { type: 'addDetailPage' }>['page'] {
  return {
    id: X,
    elementId,
    kind: 'note',
    title: 'Hand-over note',
    body: '',
    audienceRoles: [],
    refs: [],
    freshness: fixedFreshness,
  };
}
