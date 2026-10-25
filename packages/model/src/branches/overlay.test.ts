import { describe, expect, it } from 'vitest';

import { diffSnapshots, isEmptyDiff } from '../diff.js';
import { derivedId } from '../ids-derived.js';
import { checkInvariants } from '../invariants.js';
import { canonical, cellElementIds } from '../snapshot.js';
import {
  IDS,
  deepFreeze,
  detailedJourneySnapshot,
  entityAt,
  fixedActor,
  fixedFreshness,
  fixtureBinding,
  fixtureId,
  fixturePages,
  mustApplyAll,
  richJourneySnapshot,
  smallJourneySnapshot,
  fixtureCast,
  fixtureTouchpoints,
  VISUAL_IDS,
  visualJourneySnapshot,
} from '../testing/index.js';
import type { Command, Element, Id, JourneySnapshot } from '../types.js';
import { branchOverlay } from './overlay.js';
import type { Overlay, OverlayMarks } from './overlay.js';

// Unit tests for the branch overlay (BRANCH-CONTRACT 2.5), one or more per rule. Branches are
// built by applying commands to the fixtures, so `base` and `after` are always valid snapshots,
// except where a test breaks a rule on purpose and says so. Every input is deep-frozen, so an
// overlay that changed one would throw.

const S = IDS.stages;
const L = IDS.lanes;
const E = IDS.elements;
const K = IDS.links;
const JOURNEY = IDS.journey;

// Ids the tests add, in their own range past the fixtures'.
const CHECK_MEDS = fixtureId(200);
const NEW_STAGE = fixtureId(201);
const NEW_LANE = fixtureId(202);
const NEW_ELEMENT = fixtureId(203);
const NEW_LINK = fixtureId(204);
const SECOND_AGENT_TASK = fixtureId(205);
const NEW_OUTCOME = fixtureId(206);
const NOWHERE = fixtureId(299);

const LATER = '2026-10-18T09:00:00.000Z';

/** The small journey with a third element in Assess × Ward staff: a first, middle and last slot. */
const threeInACell: JourneySnapshot = deepFreeze(
  mustApplyAll(smallJourneySnapshot, [
    {
      type: 'addElement',
      element: {
        id: CHECK_MEDS,
        stageId: S.assess,
        laneId: L.ward,
        slot: 2,
        type: 'action',
        title: 'Check medicines',
        ownerRole: 'Pharmacist',
        freshness: fixedFreshness,
      },
    },
  ]),
);

/** Marks with nothing in them; tests spread in what they expect. */
const NO_MARKS: OverlayMarks = {
  added: new Set<Id>(),
  removed: new Set<Id>(),
  changed: new Set<Id>(),
  moved: new Set<Id>(),
  ghosts: new Map<Id, Id>(),
};

/**
 * The overlay of `after` on `base`, with the checks every overlay must pass: the display keeps
 * the invariants (DUPLICATE_LINK aside), is canonical, and `diff` is `diffSnapshots`.
 */
function overlayOf(base: JourneySnapshot, after: JourneySnapshot): Overlay {
  const overlay = branchOverlay(deepFreeze(base), deepFreeze(after));
  expect(
    checkInvariants(overlay.display).filter((violation) => violation.code !== 'DUPLICATE_LINK'),
  ).toStrictEqual([]);
  expect(overlay.display).toStrictEqual(canonical(overlay.display));
  expect(overlay.diff).toStrictEqual(diffSnapshots(base, after));
  return overlay;
}

/** Applies a branch's commands to `base` and returns the overlay with `after`. */
function branch(
  base: JourneySnapshot,
  commands: readonly Command[],
): { overlay: Overlay; after: JourneySnapshot } {
  const after = deepFreeze(mustApplyAll(base, commands));
  return { overlay: overlayOf(base, after), after };
}

/** One cell's element ids in slot order. */
function cell(snapshot: JourneySnapshot, stageId: Id, laneId: Id): Id[] {
  return cellElementIds(snapshot.elements, stageId, laneId);
}

/** One cell's slots in order: always 0 to n−1 in a sound display. */
function slots(snapshot: JourneySnapshot, stageId: Id, laneId: Id): number[] {
  return cell(snapshot, stageId, laneId).map((id) => entityAt(snapshot.elements, id).slot);
}

function ghostId(elementId: Id): Id {
  return derivedId(`ghost:${elementId}`);
}

// --- Nothing changed ---------------------------------------------------------------------------

describe('an overlay of a branch that changes nothing', () => {
  it.each([
    ['the small journey', smallJourneySnapshot],
    ['the detailed journey', detailedJourneySnapshot],
    ['the rich journey', richJourneySnapshot],
  ])('is empty, and its display is the branch itself, for %s', (_, snapshot) => {
    const after = deepFreeze(canonical(snapshot)); // an equal copy, not the same object
    const overlay = overlayOf(snapshot, after);

    expect(overlay.marks).toStrictEqual(NO_MARKS);
    expect(overlay.display).toStrictEqual(after);
    expect(isEmptyDiff(overlay.diff)).toBe(true);
  });
});

// --- Removed elements --------------------------------------------------------------------------

describe('a removed element', () => {
  it.each([
    ['first', E.assessFrailty, [K.checkToAssess, K.letterToAssess]],
    ['middle', E.bookTransport, [K.transportToLeave]],
    ['last', CHECK_MEDS, []],
  ])('goes back into its base cell at its base slot (the %s slot)', (_, elementId, links) => {
    const { overlay } = branch(threeInACell, [{ type: 'removeElement', elementId }]);
    const { display, marks } = overlay;

    expect(cell(display, S.assess, L.ward)).toStrictEqual([
      E.assessFrailty,
      E.bookTransport,
      CHECK_MEDS,
    ]);
    expect(display.elements[elementId]).toStrictEqual(threeInACell.elements[elementId]);
    expect(marks).toStrictEqual({
      ...NO_MARKS,
      removed: new Set([elementId, ...links]),
      changed: new Set([JOURNEY]),
    });
    // Only removals: putting them back gives the base exactly.
    expect(display).toStrictEqual(threeInACell);
  });

  it('goes back by base slot when several leave one cell', () => {
    const { overlay } = branch(threeInACell, [
      { type: 'removeElement', elementId: E.bookTransport },
      { type: 'removeElement', elementId: E.assessFrailty },
    ]);

    expect(cell(overlay.display, S.assess, L.ward)).toStrictEqual([
      E.assessFrailty,
      E.bookTransport,
      CHECK_MEDS,
    ]);
    expect(slots(overlay.display, S.assess, L.ward)).toStrictEqual([0, 1, 2]);
  });

  it('goes in at its base slot after the branch places its own elements', () => {
    // The branch adds an element at the front and removes the last one. Its own elements come
    // first, in slot order, then the removed one goes in at min(base slot 2, count 3).
    const { overlay, after } = branch(threeInACell, [
      {
        type: 'addElement',
        element: {
          id: NEW_ELEMENT,
          stageId: S.assess,
          laneId: L.ward,
          slot: 0,
          type: 'action',
          title: 'Call the family',
          freshness: fixedFreshness,
        },
      },
      { type: 'removeElement', elementId: CHECK_MEDS },
    ]);
    const { display, marks } = overlay;

    expect(cell(after, S.assess, L.ward)).toStrictEqual([
      NEW_ELEMENT,
      E.assessFrailty,
      E.bookTransport,
    ]);
    expect(cell(display, S.assess, L.ward)).toStrictEqual([
      NEW_ELEMENT,
      E.assessFrailty,
      CHECK_MEDS,
      E.bookTransport,
    ]);
    expect(slots(display, S.assess, L.ward)).toStrictEqual([0, 1, 2, 3]);
    expect(marks).toStrictEqual({
      ...NO_MARKS,
      added: new Set([NEW_ELEMENT]),
      removed: new Set([CHECK_MEDS]),
      changed: new Set([JOURNEY]),
    });
  });

  it('keeps its detail pages, which go back in with it', () => {
    const { overlay } = branch(detailedJourneySnapshot, [
      { type: 'removeElement', elementId: E.assessFrailty },
    ]);
    const { display, marks } = overlay;
    const element = entityAt(display.elements, E.assessFrailty);

    expect(element.detailIds).toStrictEqual([
      fixturePages.howToAssess.id,
      fixturePages.frailtyData.id,
    ]);
    expect(display.detailPages[fixturePages.howToAssess.id]).toStrictEqual(
      fixturePages.howToAssess,
    );
    expect(display.detailPages[fixturePages.frailtyData.id]).toStrictEqual(
      fixturePages.frailtyData,
    );
    // The pages come back with the element; only the element and its links are marked.
    expect(marks.removed).toStrictEqual(
      new Set([E.assessFrailty, K.checkToAssess, K.letterToAssess]),
    );
    expect(display).toStrictEqual(detailedJourneySnapshot);
  });
});

// --- Removed stages and lanes ------------------------------------------------------------------

describe('a removed stage or lane', () => {
  it('goes back at its base order, with the elements it held', () => {
    const { overlay } = branch(smallJourneySnapshot, [
      { type: 'removeStage', stageId: S.goHome, cascade: true },
    ]);
    const { display, marks } = overlay;

    expect(display.journey.stageIds).toStrictEqual([S.arrive, S.assess, S.goHome]);
    expect(display.stages[S.goHome]).toStrictEqual(smallJourneySnapshot.stages[S.goHome]);
    expect(cell(display, S.goHome, L.patient)).toStrictEqual([E.leaveWard]);
    expect(display.links[K.transportToLeave]).toStrictEqual(
      smallJourneySnapshot.links[K.transportToLeave],
    );
    expect(marks).toStrictEqual({
      ...NO_MARKS,
      removed: new Set([S.goHome, E.leaveWard, K.transportToLeave]),
      changed: new Set([JOURNEY]),
    });
    expect(display).toStrictEqual(smallJourneySnapshot);
  });

  it('goes in at min(base order, count), walking the base order, around stages the branch adds', () => {
    const { overlay, after } = branch(smallJourneySnapshot, [
      {
        type: 'addStage',
        stage: { id: NEW_STAGE, name: 'Refer', intendedOutcome: 'Referred', order: 0 },
      },
      { type: 'removeStage', stageId: S.assess, cascade: true },
    ]);
    const { display, marks } = overlay;

    expect(after.journey.stageIds).toStrictEqual([NEW_STAGE, S.arrive, S.goHome]);
    expect(display.journey.stageIds).toStrictEqual([NEW_STAGE, S.assess, S.arrive, S.goHome]);
    expect(display.journey.stageIds.map((id) => entityAt(display.stages, id).order)).toStrictEqual([
      0, 1, 2, 3,
    ]);
    expect(cell(display, S.assess, L.ward)).toStrictEqual([E.assessFrailty, E.bookTransport]);
    expect(cell(display, S.assess, L.agent)).toStrictEqual([E.draftLetter]);
    expect(marks).toStrictEqual({
      ...NO_MARKS,
      added: new Set([NEW_STAGE]),
      removed: new Set([
        S.assess,
        E.assessFrailty,
        E.bookTransport,
        E.draftLetter,
        K.checkToAssess,
        K.transportToLeave,
        K.letterToAssess,
      ]),
      changed: new Set([JOURNEY]),
    });
  });

  it('puts a removed lane back at its base order, with its elements and their agent', () => {
    const { overlay } = branch(smallJourneySnapshot, [
      { type: 'removeLane', laneId: L.agent, cascade: true },
    ]);
    const { display, marks } = overlay;

    expect(display.journey.laneIds).toStrictEqual([L.patient, L.ward, L.agent]);
    expect(display.lanes[L.agent]).toStrictEqual(smallJourneySnapshot.lanes[L.agent]);
    expect(entityAt(display.elements, E.draftLetter).agent).toStrictEqual(fixtureBinding);
    expect(marks).toStrictEqual({
      ...NO_MARKS,
      removed: new Set([L.agent, E.draftLetter, K.letterToAssess]),
      changed: new Set([JOURNEY]),
    });
    expect(display).toStrictEqual(smallJourneySnapshot);
  });

  it('comes back before an element that sat where a removed stage and a removed lane meet', () => {
    const { overlay } = branch(smallJourneySnapshot, [
      { type: 'removeLane', laneId: L.agent, cascade: true },
      { type: 'removeStage', stageId: S.assess, cascade: true },
    ]);
    const { display, marks } = overlay;

    expect(cell(display, S.assess, L.agent)).toStrictEqual([E.draftLetter]);
    expect(marks.removed).toStrictEqual(
      new Set([
        S.assess,
        L.agent,
        E.assessFrailty,
        E.bookTransport,
        E.draftLetter,
        K.checkToAssess,
        K.transportToLeave,
        K.letterToAssess,
      ]),
    );
    expect(display).toStrictEqual(smallJourneySnapshot);
  });
});

// --- Moved elements ----------------------------------------------------------------------------

describe('a moved element', () => {
  it('stays at its new place, with a ghost at its base cell and slot', () => {
    const { overlay, after } = branch(smallJourneySnapshot, [
      {
        type: 'moveElement',
        elementId: E.bookTransport,
        stageId: S.goHome,
        laneId: L.ward,
        slot: 0,
      },
    ]);
    const { display, marks } = overlay;
    const ghost = ghostId(E.bookTransport);

    expect(display.elements[E.bookTransport]).toStrictEqual(after.elements[E.bookTransport]);
    expect(cell(display, S.goHome, L.ward)).toStrictEqual([E.bookTransport]);
    expect(cell(display, S.assess, L.ward)).toStrictEqual([E.assessFrailty, ghost]);
    expect(display.elements[ghost]).toStrictEqual({
      id: ghost,
      stageId: S.assess,
      laneId: L.ward,
      slot: 1,
      type: 'handoff',
      title: 'Book transport',
      freshness: fixedFreshness,
    });
    expect(display.links).toStrictEqual(after.links); // the link still joins the element itself
    expect(marks).toStrictEqual({
      ...NO_MARKS,
      changed: new Set([JOURNEY]),
      moved: new Set([E.bookTransport]),
      ghosts: new Map([[ghost, E.bookTransport]]),
    });
  });

  it('gets a ghost when it changes rank in its own cell, as does the one it swapped with', () => {
    const { overlay, after } = branch(smallJourneySnapshot, [
      {
        type: 'moveElement',
        elementId: E.bookTransport,
        stageId: S.assess,
        laneId: L.ward,
        slot: 0,
      },
    ]);
    const { display, marks } = overlay;

    expect(cell(after, S.assess, L.ward)).toStrictEqual([E.bookTransport, E.assessFrailty]);
    // The branch's own two in slot order, then each ghost at min(base slot, count).
    expect(cell(display, S.assess, L.ward)).toStrictEqual([
      ghostId(E.assessFrailty),
      ghostId(E.bookTransport),
      E.bookTransport,
      E.assessFrailty,
    ]);
    expect(slots(display, S.assess, L.ward)).toStrictEqual([0, 1, 2, 3]);
    expect(marks).toStrictEqual({
      ...NO_MARKS,
      changed: new Set([JOURNEY]),
      moved: new Set([E.assessFrailty, E.bookTransport]),
      ghosts: new Map([
        [ghostId(E.assessFrailty), E.assessFrailty],
        [ghostId(E.bookTransport), E.bookTransport],
      ]),
    });
  });

  it('gets a ghost built from its base self, with no description, links, agent, pages or child journey', () => {
    // In the rich journey, "Admission check" has a description, an owner role, a child journey
    // and a link; "Book transport" has an agent binding on a handoff; "Ready to go home?" has
    // detail pages. The branch also renames "Admission check".
    const { overlay, after } = branch(richJourneySnapshot, [
      { type: 'updateElement', elementId: E.admissionCheck, patch: { title: 'Admission checks' } },
      {
        type: 'moveElement',
        elementId: E.admissionCheck,
        stageId: S.goHome,
        laneId: L.ward,
        slot: 0,
      },
      {
        type: 'moveElement',
        elementId: E.bookTransport,
        stageId: S.goHome,
        laneId: L.ward,
        slot: 1,
      },
      {
        type: 'moveElement',
        elementId: E.assessFrailty,
        stageId: S.arrive,
        laneId: L.ward,
        slot: 0,
      },
    ]);
    const { display, marks } = overlay;
    const ghosts = {
      admissionCheck: ghostId(E.admissionCheck),
      bookTransport: ghostId(E.bookTransport),
      assessFrailty: ghostId(E.assessFrailty),
    };

    expect(display.elements[ghosts.admissionCheck]).toStrictEqual({
      id: ghosts.admissionCheck,
      stageId: S.arrive,
      laneId: L.ward,
      slot: 0,
      type: 'action',
      title: 'Admission check',
      ownerRole: 'Ward nurse',
      freshness: fixedFreshness,
    });
    expect(display.elements[ghosts.bookTransport]).toStrictEqual({
      id: ghosts.bookTransport,
      stageId: S.assess,
      laneId: L.ward,
      slot: 1,
      type: 'handoff',
      title: 'Book transport',
      freshness: fixedFreshness,
    });
    expect(display.elements[ghosts.assessFrailty]).toStrictEqual({
      id: ghosts.assessFrailty,
      stageId: S.assess,
      laneId: L.ward,
      slot: 0,
      type: 'decision',
      title: 'Ready to go home?',
      ownerRole: 'Geriatrician',
      freshness: fixedFreshness,
    });
    expect(cell(display, S.arrive, L.ward)).toStrictEqual([ghosts.admissionCheck, E.assessFrailty]);
    expect(cell(display, S.assess, L.ward)).toStrictEqual([
      ghosts.assessFrailty,
      ghosts.bookTransport,
    ]);
    // The moved elements are as the branch has them, except that "Ready to go home?" sits one
    // slot down, behind the ghost. No link or page names a ghost.
    for (const id of [E.admissionCheck, E.bookTransport]) {
      expect(display.elements[id]).toStrictEqual(after.elements[id]);
    }
    expect(display.elements[E.assessFrailty]).toStrictEqual({
      ...entityAt(after.elements, E.assessFrailty),
      slot: 1,
    });
    expect(display.links).toStrictEqual(after.links);
    expect(display.detailPages).toStrictEqual(after.detailPages);
    expect(marks).toStrictEqual({
      ...NO_MARKS,
      changed: new Set([JOURNEY, E.admissionCheck]),
      moved: new Set([E.admissionCheck, E.bookTransport, E.assessFrailty]),
      ghosts: new Map([
        [ghosts.admissionCheck, E.admissionCheck],
        [ghosts.bookTransport, E.bookTransport],
        [ghosts.assessFrailty, E.assessFrailty],
      ]),
    });
  });

  it("keeps an agent task's binding on its ghost, which invariant 7 requires", () => {
    const base = deepFreeze(
      mustApplyAll(smallJourneySnapshot, [
        {
          type: 'addElement',
          element: {
            id: SECOND_AGENT_TASK,
            stageId: S.assess,
            laneId: L.agent,
            slot: 1,
            type: 'agentTask',
            title: 'Draft the care summary',
            freshness: fixedFreshness,
            agent: fixtureBinding,
          },
        },
      ]),
    );
    const { overlay } = branch(base, [
      {
        type: 'moveElement',
        elementId: E.draftLetter,
        stageId: S.assess,
        laneId: L.agent,
        slot: 1,
      },
    ]);
    const ghost = ghostId(E.draftLetter);

    expect(overlay.display.elements[ghost]).toStrictEqual({
      id: ghost,
      stageId: S.assess,
      laneId: L.agent,
      slot: 0,
      type: 'agentTask',
      title: 'Draft the discharge letter',
      ownerRole: 'Consultant',
      freshness: fixedFreshness,
      agent: fixtureBinding,
    });
    expect(checkInvariants(overlay.display)).toStrictEqual([]);
  });
});

// --- Moved stages and lanes --------------------------------------------------------------------

describe('a moved stage or lane', () => {
  it('is marked moved at its new place, with no ghost', () => {
    const { overlay, after } = branch(smallJourneySnapshot, [
      { type: 'moveStage', stageId: S.goHome, toIndex: 0 },
      { type: 'moveLane', laneId: L.agent, toIndex: 0 },
    ]);
    const { display, marks, diff } = overlay;

    expect(display).toStrictEqual(after);
    expect(marks).toStrictEqual({
      ...NO_MARKS,
      changed: new Set([JOURNEY]),
      moved: new Set([...diff.stages.moved, ...diff.lanes.moved].map(({ id }) => id)),
    });
    expect(marks.moved.has(S.goHome)).toBe(true);
    expect(marks.moved.has(L.agent)).toBe(true);
  });
});

// --- Removed links -----------------------------------------------------------------------------

describe('a removed link', () => {
  it('goes back in when both its ends are in the display', () => {
    const { overlay } = branch(smallJourneySnapshot, [
      { type: 'unlinkElements', linkId: K.checkToAssess },
    ]);

    expect(overlay.display.links[K.checkToAssess]).toStrictEqual(
      smallJourneySnapshot.links[K.checkToAssess],
    );
    expect(overlay.marks).toStrictEqual({
      ...NO_MARKS,
      removed: new Set([K.checkToAssess]),
      changed: new Set([JOURNEY]),
    });
    expect(overlay.display).toStrictEqual(smallJourneySnapshot);
  });

  it('stays out when an end is not in the display', () => {
    // Every end of a valid base's link is an element that the branch keeps or that goes back in,
    // so this base breaks invariant 6 on purpose: its link points at an element that doesn't exist.
    const dangling = { id: NEW_LINK, from: E.leaveWard, to: NOWHERE, kind: 'flow' as const };
    const base = deepFreeze({
      ...smallJourneySnapshot,
      links: { ...smallJourneySnapshot.links, [NEW_LINK]: dangling },
    });
    const overlay = overlayOf(base, smallJourneySnapshot);

    expect(overlay.diff.links.removed).toStrictEqual([dangling]);
    expect(overlay.display.links).toStrictEqual(smallJourneySnapshot.links);
    expect(overlay.marks).toStrictEqual({ ...NO_MARKS, changed: new Set([JOURNEY]) });
  });

  it('may sit beside an added link with the same ends and kind, which only DUPLICATE_LINK reports', () => {
    const { overlay } = branch(smallJourneySnapshot, [
      { type: 'unlinkElements', linkId: K.checkToAssess },
      {
        type: 'linkElements',
        link: { id: NEW_LINK, from: E.admissionCheck, to: E.assessFrailty, kind: 'flow' },
      },
    ]);

    expect(checkInvariants(overlay.display).map(({ code }) => code)).toStrictEqual([
      'DUPLICATE_LINK',
    ]);
    expect(overlay.marks).toStrictEqual({
      ...NO_MARKS,
      added: new Set([NEW_LINK]),
      removed: new Set([K.checkToAssess]),
      changed: new Set([JOURNEY]),
    });
  });
});

// --- Changed -----------------------------------------------------------------------------------

describe('touchpoints and the cast (M8)', () => {
  const V = visualJourneySnapshot;
  const T = VISUAL_IDS.touchpoints;

  it('brings back a removed touchpoint and cast member with the removed step that names them', () => {
    // The branch removes "Arrive on the ward", then the ward phone off "Leave the ward" and the
    // registry, and Grace, whom only that step's picture showed.
    const { overlay, after } = branch(V, [
      { type: 'removeElement', elementId: E.arriveOnWard },
      { type: 'updateElement', elementId: E.leaveWard, patch: { touchpointIds: [T.letter] } },
      { type: 'removeTouchpoint', touchpointId: T.wardPhone },
      { type: 'removeCastMember', memberId: VISUAL_IDS.cast.grace },
    ]);
    expect(overlay.display.touchpoints).toStrictEqual({
      ...after.touchpoints,
      [T.wardPhone]: fixtureTouchpoints.wardPhone,
    });
    expect(overlay.display.cast).toStrictEqual({
      ...after.cast,
      [VISUAL_IDS.cast.grace]: fixtureCast.grace,
    });
    expect(overlay.marks.removed).toStrictEqual(
      new Set([E.arriveOnWard, T.wardPhone, VISUAL_IDS.cast.grace]),
    );
  });

  it('leaves out what the branch removed when no removed step needs it', () => {
    const { overlay, after } = branch(V, [
      { type: 'removeTouchpoint', touchpointId: T.home },
      { type: 'removeCastMember', memberId: VISUAL_IDS.cast.amara },
    ]);
    expect(overlay.display.touchpoints).toStrictEqual(after.touchpoints);
    expect(overlay.display.cast).toStrictEqual(after.cast);
    expect(overlay.marks.removed).toStrictEqual(new Set());
  });

  it('marks a step whose touchpoints or picture changed as changed', () => {
    const { overlay } = branch(V, [
      { type: 'updateElement', elementId: E.admissionCheck, patch: { touchpointIds: [T.home] } },
    ]);
    expect(overlay.marks.changed.has(E.admissionCheck)).toBe(true);
  });
});

describe('changed', () => {
  it('holds stages, lanes, elements and links with field changes, and the journey', () => {
    const { after: renamed } = branch(smallJourneySnapshot, [
      { type: 'renameStage', stageId: S.arrive, name: 'Arrive on the ward' },
      { type: 'updateElement', elementId: E.admissionCheck, patch: { title: 'Admission checks' } },
    ]);
    // No command renames a lane or changes a link's kind, so this branch's state is written out.
    const ward = entityAt(renamed.lanes, L.ward);
    const link = entityAt(renamed.links, K.checkToAssess);
    const after: JourneySnapshot = {
      ...renamed,
      lanes: { ...renamed.lanes, [L.ward]: { ...ward, name: 'Ward team' } },
      links: { ...renamed.links, [K.checkToAssess]: { ...link, kind: 'handoff' } },
    };
    const overlay = overlayOf(smallJourneySnapshot, after);

    expect(overlay.display).toStrictEqual(after);
    expect(overlay.marks).toStrictEqual({
      ...NO_MARKS,
      changed: new Set([JOURNEY, S.arrive, L.ward, E.admissionCheck, K.checkToAssess]),
    });
  });

  it('leaves out an element whose only change is its freshness', () => {
    const { overlay, after } = branch(smallJourneySnapshot, [
      {
        type: 'verifyElement',
        elementId: E.leaveWard,
        freshness: { verifiedAt: LATER, verifiedBy: fixedActor },
      },
    ]);

    expect(overlay.diff.elements.changed.map(({ id }) => id)).toStrictEqual([E.leaveWard]);
    expect(overlay.display).toStrictEqual(after);
    expect(overlay.marks).toStrictEqual({ ...NO_MARKS, changed: new Set([JOURNEY]) });
  });

  it('keeps an element whose freshness changed along with another field', () => {
    const { overlay } = branch(smallJourneySnapshot, [
      {
        type: 'verifyElement',
        elementId: E.leaveWard,
        freshness: { verifiedAt: LATER, verifiedBy: fixedActor },
      },
      { type: 'updateElement', elementId: E.leaveWard, patch: { ownerRole: 'Patient' } },
    ]);

    expect(overlay.marks.changed).toStrictEqual(new Set([JOURNEY, E.leaveWard]));
  });

  it('holds the journey for a change that marks nothing else', () => {
    const { overlay } = branch(smallJourneySnapshot, [
      {
        type: 'addOutcome',
        outcome: {
          id: NEW_OUTCOME,
          stageId: S.goHome,
          level: 'person',
          statement: 'Home safely',
          metricIds: [],
        },
      },
    ]);

    expect(overlay.marks).toStrictEqual({ ...NO_MARKS, changed: new Set([JOURNEY]) });
  });
});

// --- Added -------------------------------------------------------------------------------------

describe('added', () => {
  it('holds the stages, lanes, elements and links the branch adds', () => {
    const newElement: Element = {
      id: NEW_ELEMENT,
      stageId: NEW_STAGE,
      laneId: NEW_LANE,
      slot: 0,
      type: 'touchpoint',
      title: 'Follow-up call',
      freshness: fixedFreshness,
    };
    const { overlay, after } = branch(smallJourneySnapshot, [
      {
        type: 'addStage',
        stage: { id: NEW_STAGE, name: 'Follow up', intendedOutcome: 'Still well', order: 3 },
      },
      { type: 'addLane', lane: { id: NEW_LANE, kind: 'support', name: 'Community', order: 3 } },
      { type: 'addElement', element: newElement },
      {
        type: 'linkElements',
        link: { id: NEW_LINK, from: E.leaveWard, to: NEW_ELEMENT, kind: 'flow' },
      },
    ]);

    expect(overlay.display).toStrictEqual(after);
    expect(overlay.marks).toStrictEqual({
      ...NO_MARKS,
      added: new Set([NEW_STAGE, NEW_LANE, NEW_ELEMENT, NEW_LINK]),
      changed: new Set([JOURNEY]),
    });
  });
});
