import { apply, checkInvariants, CommandSchema } from '@journeymapper/model';
import type { Actor, Command, Element, Id, JourneySnapshot } from '@journeymapper/model';
import {
  fixedActor,
  fixtureId,
  mustApply,
  smallJourneySnapshot,
} from '@journeymapper/model/testing';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { seedWorkspace } from '../test/seed-state';

import {
  addElementCommand,
  addLaneCommand,
  addStageCommand,
  insertionPoint,
  linkCommand,
  moveElementCommand,
  moveElementTo,
  moveLaneCommand,
  moveStageCommand,
  removeElementCommand,
  renameStageCommand,
  setIntendedOutcomeCommand,
  unlinkCommand,
  updateElementCommand,
  verifyCommand,
} from './commands';

// --- The journeys and helpers the tests read ----------------------------------------------------

const frailty: JourneySnapshot = (() => {
  const journey = seedWorkspace().journeys[seedId('journey.frailty')];
  if (journey === undefined) {
    throw new Error('Expected the seed to hold the frailty journey.');
  }
  return journey.draft;
})();

const NOW = '2026-11-02T09:30:00.000Z';
const ASSISTANT: Actor = { kind: 'assistant', client: 'claude-code' };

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

const elementIn = (snapshot: JourneySnapshot, title: string): Id =>
  idOf(snapshot.elements, (item) => item.title === title, `the element "${title}"`);
const stageIn = (snapshot: JourneySnapshot, name: string): Id =>
  idOf(snapshot.stages, (item) => item.name === name, `the stage "${name}"`);
const laneIn = (snapshot: JourneySnapshot, name: string): Id =>
  idOf(snapshot.lanes, (item) => item.name === name, `the lane "${name}"`);

function element(snapshot: JourneySnapshot, title: string): Element {
  const found = snapshot.elements[elementIn(snapshot, title)];
  if (found === undefined) {
    throw new Error(`Expected the journey to hold the element "${title}".`);
  }
  return found;
}

/** Whether a command holds an `undefined` anywhere, which the canonical form forbids. */
function hasUndefined(value: unknown): boolean {
  if (value === undefined) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.some(hasUndefined);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).some(hasUndefined);
  }
  return false;
}

/** The command, or a thrown error when the builder gave `null`. */
function mustBuild(command: Command | null): Command {
  if (command === null) {
    throw new Error('Expected a command, but got null.');
  }
  return command;
}

/** Checks that the model's schema accepts the command and it holds no `undefined`. */
function expectWellFormed(command: Command | null): Command {
  const built = mustBuild(command);
  expect(CommandSchema.safeParse(built).success).toBe(true);
  expect(hasUndefined(built)).toBe(false);
  return built;
}

/** Applies a command to the frailty journey and returns the new snapshot. */
function applied(command: Command | null, snapshot: JourneySnapshot = frailty): JourneySnapshot {
  const result = mustApply(snapshot, expectWellFormed(command));
  expect(checkInvariants(result.snapshot)).toStrictEqual([]);
  return result.snapshot;
}

/** The titles in one cell, in slot order. */
function cellTitles(snapshot: JourneySnapshot, stage: string, lane: string): string[] {
  const stageId = stageIn(snapshot, stage);
  const laneId = laneIn(snapshot, lane);
  return Object.values(snapshot.elements)
    .filter((item) => item.stageId === stageId && item.laneId === laneId)
    .sort((a, b) => a.slot - b.slot)
    .map((item) => item.title);
}

// --- addElementCommand --------------------------------------------------------------------------

describe('addElementCommand', () => {
  const input = {
    stageId: stageIn(frailty, 'Cared for'),
    laneId: laneIn(frailty, 'Frontstage'),
    slot: 1,
    title: 'Send the care plan',
    id: fixtureId(601),
    now: NOW,
    actor: fixedActor,
  };

  it('builds an action by default, verified by the actor at the given time', () => {
    expect(expectWellFormed(addElementCommand(input))).toStrictEqual({
      type: 'addElement',
      element: {
        id: fixtureId(601),
        stageId: input.stageId,
        laneId: input.laneId,
        slot: 1,
        type: 'action',
        title: 'Send the care plan',
        freshness: { verifiedAt: NOW, verifiedBy: fixedActor },
      },
    });
  });

  it('uses the type it is given', () => {
    const command = addElementCommand({ ...input, type: 'decision' });
    expect(command).toMatchObject({ element: { type: 'decision' } });
    expectWellFormed(command);
  });

  it('falls back to an action when the type is undefined', () => {
    const command = addElementCommand({ ...input, type: undefined });
    expect(command).toMatchObject({ element: { type: 'action' } });
    expectWellFormed(command);
  });

  it('trims the title', () => {
    const command = addElementCommand({ ...input, title: '  \tSend the care plan \n' });
    expect(command).toMatchObject({ element: { title: 'Send the care plan' } });
  });

  it('records whoever the actor is', () => {
    const command = addElementCommand({ ...input, actor: ASSISTANT });
    expect(command).toMatchObject({
      element: { freshness: { verifiedAt: NOW, verifiedBy: ASSISTANT } },
    });
    expectWellFormed(command);
  });

  it('adds the element at the slot, shifting the cards after it', () => {
    const after = applied(addElementCommand(input));
    expect(cellTitles(after, 'Cared for', 'Frontstage')).toStrictEqual([
      'Check medicines at home',
      'Send the care plan',
      'Visit at home each week',
    ]);
    expect(after.elements[fixtureId(601)]).toStrictEqual({
      id: fixtureId(601),
      stageId: input.stageId,
      laneId: input.laneId,
      slot: 1,
      type: 'action',
      title: 'Send the care plan',
      freshness: { verifiedAt: NOW, verifiedBy: fixedActor },
    });
  });

  it('adds at the start, at the end and into an empty cell', () => {
    const first = applied(addElementCommand({ ...input, slot: 0 }));
    expect(cellTitles(first, 'Cared for', 'Frontstage')[0]).toBe('Send the care plan');
    const last = applied(addElementCommand({ ...input, slot: 2 }));
    expect(cellTitles(last, 'Cared for', 'Frontstage')[2]).toBe('Send the care plan');
    const empty = applied(
      addElementCommand({ ...input, laneId: laneIn(frailty, 'Support'), slot: 0 }),
    );
    expect(cellTitles(empty, 'Cared for', 'Support')).toStrictEqual(['Send the care plan']);
  });

  it('does not change the input', () => {
    const before = structuredClone(input);
    addElementCommand(input);
    expect(input).toStrictEqual(before);
  });
});

// --- updateElementCommand -----------------------------------------------------------------------

describe('updateElementCommand', () => {
  // Has a description and an owner role.
  const described = element(frailty, 'Take the first call');
  // Has neither.
  const bare = element(smallJourneySnapshot, 'Book transport');

  it('holds only the keys that differ', () => {
    const command = updateElementCommand(described, {
      title: described.title,
      type: 'decision',
      description: described.description ?? '',
      ownerRole: 'Care coordinator',
    });
    expect(expectWellFormed(command)).toStrictEqual({
      type: 'updateElement',
      elementId: described.id,
      patch: { type: 'decision', ownerRole: 'Care coordinator' },
    });
  });

  it('returns null when nothing differs', () => {
    expect(updateElementCommand(described, {})).toBeNull();
    expect(
      updateElementCommand(described, {
        title: described.title,
        type: described.type,
        description: described.description ?? '',
        ownerRole: described.ownerRole ?? '',
      }),
    ).toBeNull();
  });

  it('ignores keys whose value is undefined', () => {
    expect(
      updateElementCommand(described, {
        title: undefined,
        type: undefined,
        description: undefined,
        ownerRole: undefined,
      }),
    ).toBeNull();
    const command = updateElementCommand(described, { title: undefined, description: 'Short.' });
    expect(expectWellFormed(command)).toStrictEqual({
      type: 'updateElement',
      elementId: described.id,
      patch: { description: 'Short.' },
    });
  });

  describe('the title', () => {
    it('is trimmed', () => {
      const command = updateElementCommand(described, { title: '  Answer the call \n' });
      expect(expectWellFormed(command)).toStrictEqual({
        type: 'updateElement',
        elementId: described.id,
        patch: { title: 'Answer the call' },
      });
    });

    it('does not differ when only the whitespace around it changes', () => {
      expect(updateElementCommand(described, { title: `  ${described.title}  ` })).toBeNull();
    });

    it('is sent as it is when it is blank, for the model to reject', () => {
      const command = updateElementCommand(described, { title: '   ' });
      expect(command).toStrictEqual({
        type: 'updateElement',
        elementId: described.id,
        patch: { title: '' },
      });
      const result = apply(frailty, mustBuild(command), fixedActor);
      expect(result.ok ? 'OK' : result.error.code).toBe('INVALID_COMMAND');
    });
  });

  describe('the type', () => {
    it('is included when it differs', () => {
      const command = updateElementCommand(bare, { type: 'system' });
      expect(expectWellFormed(command)).toStrictEqual({
        type: 'updateElement',
        elementId: bare.id,
        patch: { type: 'system' },
      });
    });

    it('is left out when it is the same', () => {
      expect(updateElementCommand(bare, { type: bare.type })).toBeNull();
    });
  });

  describe('the description and owner role', () => {
    it.each(['', '   ', '\n\t'])('removes a description that is now %j', (blank) => {
      const command = updateElementCommand(described, { description: blank });
      expect(expectWellFormed(command)).toStrictEqual({
        type: 'updateElement',
        elementId: described.id,
        patch: { description: null },
      });
    });

    it.each(['', '  '])('removes an owner role that is now %j', (blank) => {
      const command = updateElementCommand(described, { ownerRole: blank });
      expect(expectWellFormed(command)).toStrictEqual({
        type: 'updateElement',
        elementId: described.id,
        patch: { ownerRole: null },
      });
    });

    it('leaves out a blank one when the element has none, so there is nothing to send', () => {
      expect(updateElementCommand(bare, { description: '', ownerRole: '   ' })).toBeNull();
      const command = updateElementCommand(bare, { description: '', title: 'Book the minibus' });
      expect(expectWellFormed(command)).toStrictEqual({
        type: 'updateElement',
        elementId: bare.id,
        patch: { title: 'Book the minibus' },
      });
    });

    it('sets one the element has none of', () => {
      const command = updateElementCommand(bare, {
        description: 'Ring the volunteer drivers.',
        ownerRole: 'Transport coordinator',
      });
      expect(expectWellFormed(command)).toStrictEqual({
        type: 'updateElement',
        elementId: bare.id,
        patch: { description: 'Ring the volunteer drivers.', ownerRole: 'Transport coordinator' },
      });
    });

    it('is left out when the text is the same', () => {
      expect(
        updateElementCommand(described, {
          description: described.description ?? '',
          ownerRole: described.ownerRole ?? '',
        }),
      ).toBeNull();
    });
  });

  describe('applied with the model', () => {
    it('changes the title, type, description and owner role together', () => {
      const command = updateElementCommand(described, {
        title: '  Answer the first call ',
        type: 'action',
        description: 'Say hello.',
        ownerRole: 'Care coordinator',
      });
      const after = applied(command);
      expect(after.elements[described.id]).toStrictEqual({
        ...described,
        title: 'Answer the first call',
        type: 'action',
        description: 'Say hello.',
        ownerRole: 'Care coordinator',
      });
    });

    it('removes the description and owner role keys altogether', () => {
      const after = applied(updateElementCommand(described, { description: ' ', ownerRole: '' }));
      const updated = after.elements[described.id];
      expect(updated).toBeDefined();
      expect(updated).not.toHaveProperty('description');
      expect(updated).not.toHaveProperty('ownerRole');
      expect(updated?.title).toBe(described.title);
    });

    it('does not change the element it was given', () => {
      const before = structuredClone(described);
      updateElementCommand(described, { title: 'Another', description: '' });
      expect(described).toStrictEqual(before);
    });
  });
});

// --- Moving -------------------------------------------------------------------------------------

describe('moveElementCommand', () => {
  it('builds a moveElement to the drop target', () => {
    const target = {
      stageId: stageIn(frailty, 'Manage change'),
      laneId: laneIn(frailty, 'Backstage'),
      slot: 1,
    };
    const command = moveElementCommand(elementIn(frailty, 'Check medicines at home'), target);
    expect(expectWellFormed(command)).toStrictEqual({
      type: 'moveElement',
      elementId: elementIn(frailty, 'Check medicines at home'),
      ...target,
    });
    const after = applied(command);
    expect(cellTitles(after, 'Manage change', 'Backstage')).toStrictEqual([
      'Hand over to the rapid response team',
      'Check medicines at home',
    ]);
    expect(cellTitles(after, 'Cared for', 'Frontstage')).toStrictEqual(['Visit at home each week']);
  });
});

describe('moveElementTo', () => {
  const cell = {
    stageId: stageIn(frailty, 'Cared for'),
    laneId: laneIn(frailty, 'Frontstage'),
  };

  it('returns null for the place the element already has, for every element', () => {
    for (const item of Object.values(frailty.elements)) {
      expect(
        moveElementTo(frailty, item.id, {
          stageId: item.stageId,
          laneId: item.laneId,
          slot: item.slot,
        }),
        item.title,
      ).toBeNull();
    }
  });

  it('moves within the cell to the other slot', () => {
    // The target counts the cell without the dragged card: [Visit] has slots 0 and 1.
    const command = moveElementTo(frailty, elementIn(frailty, 'Check medicines at home'), {
      ...cell,
      slot: 1,
    });
    expect(expectWellFormed(command)).toStrictEqual(
      moveElementCommand(elementIn(frailty, 'Check medicines at home'), { ...cell, slot: 1 }),
    );
    expect(cellTitles(applied(command), 'Cared for', 'Frontstage')).toStrictEqual([
      'Visit at home each week',
      'Check medicines at home',
    ]);
  });

  it('is no move to the slot the last card already has, but a move to slot 0', () => {
    // The cell without the dragged card is [Check medicines], with slots 0 and 1.
    expect(
      moveElementTo(frailty, elementIn(frailty, 'Visit at home each week'), { ...cell, slot: 1 }),
    ).toBeNull();
    const command = moveElementTo(frailty, elementIn(frailty, 'Visit at home each week'), {
      ...cell,
      slot: 0,
    });
    expect(cellTitles(applied(command), 'Cared for', 'Frontstage')).toStrictEqual([
      'Visit at home each week',
      'Check medicines at home',
    ]);
  });

  it('moves to another lane in the same stage at the same slot', () => {
    const command = moveElementTo(frailty, elementIn(frailty, 'Check medicines at home'), {
      stageId: cell.stageId,
      laneId: laneIn(frailty, 'Backstage'),
      slot: 0,
    });
    expect(expectWellFormed(command)).toMatchObject({ type: 'moveElement', slot: 0 });
    expect(cellTitles(applied(command), 'Cared for', 'Backstage')[0]).toBe(
      'Check medicines at home',
    );
  });

  it('moves to another stage in the same lane at the same slot', () => {
    const command = moveElementTo(frailty, elementIn(frailty, 'Check medicines at home'), {
      stageId: stageIn(frailty, 'Manage change'),
      laneId: cell.laneId,
      slot: 0,
    });
    expect(expectWellFormed(command)).toMatchObject({ type: 'moveElement', slot: 0 });
    expect(cellTitles(applied(command), 'Manage change', 'Frontstage')[0]).toBe(
      'Check medicines at home',
    );
  });

  it('returns the command for an element that is not in the journey, for the model to reject', () => {
    const missing = fixtureId(998);
    const command = moveElementTo(frailty, missing, { ...cell, slot: 0 });
    expect(command).toStrictEqual({
      type: 'moveElement',
      elementId: missing,
      stageId: cell.stageId,
      laneId: cell.laneId,
      slot: 0,
    });
    const result = apply(frailty, mustBuild(command), fixedActor);
    expect(result.ok ? 'OK' : result.error.code).toBe('NOT_FOUND');
  });
});

// --- Removing, linking and verifying ------------------------------------------------------------

describe('removeElementCommand', () => {
  it('removes the element and its links, and closes the gap in its cell', () => {
    const title = 'Check medicines at home';
    const id = elementIn(frailty, title);
    const command = removeElementCommand(id);
    expect(expectWellFormed(command)).toStrictEqual({ type: 'removeElement', elementId: id });
    const after = applied(command);
    expect(after.elements[id]).toBeUndefined();
    expect(Object.values(after.links).some((link) => link.from === id || link.to === id)).toBe(
      false,
    );
    expect(cellTitles(after, 'Cared for', 'Frontstage')).toStrictEqual(['Visit at home each week']);
  });
});

describe('linkCommand and unlinkCommand', () => {
  const from = elementIn(frailty, 'Keep up daily routines');
  const to = elementIn(frailty, 'Take the first call');

  it.each(['flow', 'handoff', 'escalation'] as const)('links two elements with a %s', (kind) => {
    const command = linkCommand({ from, to, kind, id: fixtureId(610) });
    expect(expectWellFormed(command)).toStrictEqual({
      type: 'linkElements',
      link: { id: fixtureId(610), from, to, kind },
    });
    expect(applied(command).links[fixtureId(610)]).toStrictEqual({
      id: fixtureId(610),
      from,
      to,
      kind,
    });
  });

  it('unlinks a link', () => {
    const [existing] = Object.values(frailty.links);
    if (existing === undefined) {
      throw new Error('Expected the journey to hold a link.');
    }
    const command = unlinkCommand(existing.id);
    expect(expectWellFormed(command)).toStrictEqual({
      type: 'unlinkElements',
      linkId: existing.id,
    });
    const after = applied(command);
    expect(after.links[existing.id]).toBeUndefined();
    expect(Object.keys(after.links)).toHaveLength(Object.keys(frailty.links).length - 1);
  });

  it('is undone by unlinking the link it made', () => {
    const linked = applied(linkCommand({ from, to, kind: 'flow', id: fixtureId(611) }));
    const unlinked = applied(unlinkCommand(fixtureId(611)), linked);
    expect(unlinked).toStrictEqual(frailty);
  });
});

describe('verifyCommand', () => {
  it('stamps the element as verified by the actor at the given time', () => {
    const id = elementIn(frailty, 'Take the first call');
    const command = verifyCommand(id, NOW, ASSISTANT);
    expect(expectWellFormed(command)).toStrictEqual({
      type: 'verifyElement',
      elementId: id,
      freshness: { verifiedAt: NOW, verifiedBy: ASSISTANT },
    });
    expect(applied(command).elements[id]?.freshness).toStrictEqual({
      verifiedAt: NOW,
      verifiedBy: ASSISTANT,
    });
  });
});

// --- Stages and lanes ---------------------------------------------------------------------------

describe('stage commands', () => {
  const stageIds = (snapshot: JourneySnapshot): Id[] => snapshot.journey.stageIds;
  const names = (snapshot: JourneySnapshot): string[] =>
    stageIds(snapshot).map((id) => snapshot.stages[id]?.name ?? '?');

  it('addStageCommand builds a stage with no intended outcome at the insertion point', () => {
    const command = addStageCommand({ name: 'Follow up', index: 2, id: fixtureId(620) });
    expect(expectWellFormed(command)).toStrictEqual({
      type: 'addStage',
      stage: { id: fixtureId(620), name: 'Follow up', intendedOutcome: '', order: 2 },
    });
    const after = applied(command);
    expect(names(after)).toStrictEqual([
      'Stay well',
      'Access care',
      'Follow up',
      'Cared for',
      'Manage change',
      'Return home',
    ]);
    expect(after.stages[fixtureId(620)]?.order).toBe(2);
    expect(after.stages[stageIn(frailty, 'Return home')]?.order).toBe(5);
  });

  it('addStageCommand adds at the start and at the end', () => {
    expect(
      names(applied(addStageCommand({ name: 'Before', index: 0, id: fixtureId(621) })))[0],
    ).toBe('Before');
    expect(
      names(applied(addStageCommand({ name: 'After', index: 5, id: fixtureId(622) }))).at(-1),
    ).toBe('After');
  });

  it('renameStageCommand renames a stage', () => {
    const id = stageIn(frailty, 'Cared for');
    const command = renameStageCommand(id, 'Joined-up care');
    expect(expectWellFormed(command)).toStrictEqual({
      type: 'renameStage',
      stageId: id,
      name: 'Joined-up care',
    });
    expect(applied(command).stages[id]?.name).toBe('Joined-up care');
  });

  it('setIntendedOutcomeCommand sets and clears the intended outcome', () => {
    const id = stageIn(frailty, 'Cared for');
    const command = setIntendedOutcomeCommand(id, 'Care that fits the person.');
    expect(expectWellFormed(command)).toStrictEqual({
      type: 'setIntendedOutcome',
      stageId: id,
      intendedOutcome: 'Care that fits the person.',
    });
    const set = applied(command);
    expect(set.stages[id]?.intendedOutcome).toBe('Care that fits the person.');
    const cleared = applied(setIntendedOutcomeCommand(id, ''), set);
    expect(cleared.stages[id]?.intendedOutcome).toBe('');
  });

  it('moveStageCommand moves a stage to a new position', () => {
    const id = stageIn(frailty, 'Stay well');
    const command = moveStageCommand(id, 3);
    expect(expectWellFormed(command)).toStrictEqual({ type: 'moveStage', stageId: id, toIndex: 3 });
    const after = applied(command);
    expect(names(after)).toStrictEqual([
      'Access care',
      'Cared for',
      'Manage change',
      'Stay well',
      'Return home',
    ]);
    expect(after.stages[id]?.order).toBe(3);
  });
});

describe('lane commands', () => {
  const names = (snapshot: JourneySnapshot): string[] =>
    snapshot.journey.laneIds.map((id) => snapshot.lanes[id]?.name ?? '?');

  it('addLaneCommand builds a lane at the insertion point', () => {
    const command = addLaneCommand({
      kind: 'support',
      name: 'Volunteers',
      index: 4,
      id: fixtureId(630),
    });
    expect(expectWellFormed(command)).toStrictEqual({
      type: 'addLane',
      lane: { id: fixtureId(630), kind: 'support', name: 'Volunteers', order: 4 },
    });
    const after = applied(command);
    expect(names(after)).toStrictEqual([
      'Person',
      'Frontstage',
      'Backstage',
      'Support',
      'Volunteers',
      'Data',
      'AI agents',
    ]);
    expect(after.lanes[fixtureId(630)]?.order).toBe(4);
  });

  it('addLaneCommand adds at the start and at the end', () => {
    const first = applied(
      addLaneCommand({ kind: 'person', name: 'Family', index: 0, id: fixtureId(631) }),
    );
    expect(names(first)[0]).toBe('Family');
    const last = applied(
      addLaneCommand({ kind: 'agent', name: 'Planners', index: 6, id: fixtureId(632) }),
    );
    expect(names(last).at(-1)).toBe('Planners');
  });

  it('moveLaneCommand moves a lane to a new position', () => {
    const id = laneIn(frailty, 'Data');
    const command = moveLaneCommand(id, 0);
    expect(expectWellFormed(command)).toStrictEqual({ type: 'moveLane', laneId: id, toIndex: 0 });
    const after = applied(command);
    expect(names(after)).toStrictEqual([
      'Data',
      'Person',
      'Frontstage',
      'Backstage',
      'Support',
      'AI agents',
    ]);
    expect(after.lanes[id]?.order).toBe(0);
  });
});

// --- insertionPoint -----------------------------------------------------------------------------

describe('insertionPoint', () => {
  const cell = (stage: string, lane: string) => ({
    stageId: stageIn(frailty, stage),
    laneId: laneIn(frailty, lane),
  });

  it('for an element is its cell at the slot after it', () => {
    expect(
      insertionPoint(frailty, {
        kind: 'element',
        elementId: elementIn(frailty, 'Check medicines at home'),
      }),
    ).toStrictEqual({ ...cell('Cared for', 'Frontstage'), slot: 1 });
  });

  it('for the last element of a cell is the end of the cell', () => {
    expect(
      insertionPoint(frailty, {
        kind: 'element',
        elementId: elementIn(frailty, 'Visit at home each week'),
      }),
    ).toStrictEqual({ ...cell('Cared for', 'Frontstage'), slot: 2 });
  });

  it('for an empty cell is slot 0', () => {
    expect(
      insertionPoint(frailty, { kind: 'cell', ...cell('Stay well', 'Support') }),
    ).toStrictEqual({ ...cell('Stay well', 'Support'), slot: 0 });
  });

  it('for a cell that holds cards is the end of the cell', () => {
    expect(
      insertionPoint(frailty, { kind: 'cell', ...cell('Cared for', 'Backstage') }),
    ).toStrictEqual({ ...cell('Cared for', 'Backstage'), slot: 2 });
    expect(insertionPoint(frailty, { kind: 'cell', ...cell('Stay well', 'Person') })).toStrictEqual(
      { ...cell('Stay well', 'Person'), slot: 1 },
    );
  });

  it('is null for a stage, a lane, a journey, a segment and no selection', () => {
    expect(
      insertionPoint(frailty, { kind: 'stage', stageId: stageIn(frailty, 'Cared for') }),
    ).toBeNull();
    expect(insertionPoint(frailty, { kind: 'lane', laneId: laneIn(frailty, 'Data') })).toBeNull();
    expect(insertionPoint(frailty, { kind: 'journey', journeyId: frailty.journey.id })).toBeNull();
    expect(
      insertionPoint(frailty, {
        kind: 'segment',
        journeyId: frailty.journey.id,
        stageId: stageIn(frailty, 'Cared for'),
      }),
    ).toBeNull();
    expect(insertionPoint(frailty, null)).toBeNull();
  });

  it('is null for an element, stage or lane that is not in the journey', () => {
    expect(insertionPoint(frailty, { kind: 'element', elementId: fixtureId(999) })).toBeNull();
    expect(
      insertionPoint(frailty, {
        kind: 'cell',
        stageId: fixtureId(999),
        laneId: laneIn(frailty, 'Data'),
      }),
    ).toBeNull();
    expect(
      insertionPoint(frailty, {
        kind: 'cell',
        stageId: stageIn(frailty, 'Cared for'),
        laneId: fixtureId(999),
      }),
    ).toBeNull();
  });

  it('gives a place the model accepts for a new element, right after the selected one', () => {
    const point = insertionPoint(frailty, {
      kind: 'element',
      elementId: elementIn(frailty, 'Reconcile the medicines list'),
    });
    if (point === null) {
      throw new Error('Expected an insertion point.');
    }
    const after = applied(
      addElementCommand({
        ...point,
        title: 'Agree the plan',
        id: fixtureId(640),
        now: NOW,
        actor: fixedActor,
      }),
    );
    expect(cellTitles(after, 'Cared for', 'Backstage')).toStrictEqual([
      'Reconcile the medicines list',
      'Agree the plan',
      'Pass the plan to the community team',
    ]);
  });

  it('gives a place the model accepts for a new element in every cell of the journey', () => {
    for (const stage of Object.values(frailty.stages)) {
      for (const lane of Object.values(frailty.lanes)) {
        const point = insertionPoint(frailty, { kind: 'cell', stageId: stage.id, laneId: lane.id });
        if (point === null) {
          throw new Error(`Expected an insertion point for ${stage.name} and ${lane.name}.`);
        }
        const result = apply(
          frailty,
          addElementCommand({
            ...point,
            title: 'New',
            id: fixtureId(641),
            now: NOW,
            actor: fixedActor,
          }),
          fixedActor,
        );
        expect(result.ok, `${stage.name} / ${lane.name}`).toBe(true);
      }
    }
  });
});
