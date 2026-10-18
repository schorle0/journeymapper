import type { Command, JourneySnapshot, LayoutEntity } from '@journeymapper/model';

// The words and commands for a deletion's confirmation dialog (docs/APP-CONTRACT.md 8.3 and
// 8.5). Plain English, sentence case, UK spelling (6.2). Pure: nothing is sent from here.

/** What the confirmation dialog shows, and the commands it sends if the person confirms. */
export interface RemovalDescription {
  title: string;
  message: string;
  confirmLabel: string;
  commands: Command[];
}

const UNDO_NOTE = 'You can undo this.';

/** A count with its noun, in the right number: "1 link", "2 links". */
function counted(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/**
 * The message for a stage or lane that holds things: "The stage "Name" holds 4 elements and 1
 * outcome. Deleting it removes them too. You can undo this." Names only the non-zero counts.
 */
function holdsMessage(what: string, name: string, held: { count: number; noun: string }[]): string {
  const present = held.filter((item) => item.count > 0);
  const total = present.reduce((sum, item) => sum + item.count, 0);
  if (total === 0) {
    return `The ${what} "${name}" is empty. ${UNDO_NOTE}`;
  }
  const list = present.map((item) => counted(item.count, item.noun)).join(' and ');
  return `The ${what} "${name}" holds ${list}. Deleting it removes ${total === 1 ? 'it' : 'them'} too. ${UNDO_NOTE}`;
}

/**
 * Describes deleting an element, a stage or a lane: the dialog's title, message and confirm
 * button, and the commands to send. The message counts what goes with it. A stage or lane that
 * holds anything is removed with `cascade: true`. `null` for any other kind of entity, and for
 * one that isn't in the snapshot.
 */
export function describeRemoval(
  snapshot: JourneySnapshot,
  entity: LayoutEntity,
): RemovalDescription | null {
  switch (entity.kind) {
    case 'element': {
      const element = snapshot.elements[entity.elementId];
      if (element === undefined) {
        return null;
      }
      const links = Object.values(snapshot.links).filter(
        (link) => link.from === element.id || link.to === element.id,
      ).length;
      const pages = element.detailIds?.length ?? 0;
      const goesWith = [
        ...(links > 0 ? [`its ${counted(links, 'link')}`] : []),
        ...(pages > 0 ? [`its ${counted(pages, 'detail page')}`] : []),
      ];
      const also =
        goesWith.length === 2
          ? `, ${goesWith.join(' and ')}`
          : goesWith.length === 1
            ? ` and ${goesWith.join('')}`
            : '';
      return {
        title: `Delete "${element.title}"?`,
        message: `This removes "${element.title}"${also}. ${UNDO_NOTE}`,
        confirmLabel: 'Delete element',
        commands: [{ type: 'removeElement', elementId: element.id }],
      };
    }
    case 'stage': {
      const stage = snapshot.stages[entity.stageId];
      if (stage === undefined) {
        return null;
      }
      const elements = Object.values(snapshot.elements).filter(
        (element) => element.stageId === stage.id,
      ).length;
      const outcomes = Object.values(snapshot.outcomes).filter(
        (outcome) => outcome.stageId === stage.id,
      ).length;
      const holdsAnything = elements + outcomes > 0;
      return {
        title: `Delete the stage "${stage.name}"?`,
        message: holdsMessage('stage', stage.name, [
          { count: elements, noun: 'element' },
          { count: outcomes, noun: 'outcome' },
        ]),
        confirmLabel: 'Delete stage',
        commands: [
          holdsAnything
            ? { type: 'removeStage', stageId: stage.id, cascade: true }
            : { type: 'removeStage', stageId: stage.id },
        ],
      };
    }
    case 'lane': {
      const lane = snapshot.lanes[entity.laneId];
      if (lane === undefined) {
        return null;
      }
      const elements = Object.values(snapshot.elements).filter(
        (element) => element.laneId === lane.id,
      ).length;
      return {
        title: `Delete the lane "${lane.name}"?`,
        message: holdsMessage('lane', lane.name, [{ count: elements, noun: 'element' }]),
        confirmLabel: 'Delete lane',
        commands: [
          elements > 0
            ? { type: 'removeLane', laneId: lane.id, cascade: true }
            : { type: 'removeLane', laneId: lane.id },
        ],
      };
    }
    case 'journey':
    case 'segment':
    case 'cell':
      return null;
  }
}
