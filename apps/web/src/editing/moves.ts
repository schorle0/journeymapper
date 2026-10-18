import type { Command, Id, JourneySnapshot } from '@journeymapper/model';

import { moveElementCommand } from './commands';
import { cellElements, orderedLanes, orderedStages } from './navigation';
import type { Direction } from './navigation';

// Element moves for Alt + arrows (docs/APP-CONTRACT.md 8.3): the keyboard way to do what
// dragging does. Pure: they read the snapshot and build a command, and send nothing.

/**
 * The command that moves an element one slot or cell in a direction, or `null` at the edge of
 * the grid (and for an element that isn't in the journey).
 *
 * - Up: one slot up; from slot 0, the end of the cell in the lane above.
 * - Down: one slot down; from the last slot, slot 0 of the cell in the lane below.
 * - Left and right: the same lane in the neighbouring stage, at the same slot or the end of that
 *   cell if it is shorter.
 *
 * It doesn't check the agent lane rule. The model rejects a move that breaks it, and the app
 * shows the model's message.
 */
export function moveElementBy(
  snapshot: JourneySnapshot,
  elementId: Id,
  direction: Direction,
): Command | null {
  const element = snapshot.elements[elementId];
  if (element === undefined) {
    return null;
  }
  const stages = orderedStages(snapshot);
  const lanes = orderedLanes(snapshot);
  const stageIndex = stages.findIndex((stage) => stage.id === element.stageId);
  const laneIndex = lanes.findIndex((lane) => lane.id === element.laneId);
  if (stageIndex < 0 || laneIndex < 0) {
    return null;
  }

  // A slot is an insertion point, so in a cell this element isn't in, the cell's count is its end.
  const moveTo = (stageId: Id, laneId: Id, slot: number): Command =>
    moveElementCommand(elementId, { stageId, laneId, slot });

  switch (direction) {
    case 'up': {
      if (element.slot > 0) {
        return moveTo(element.stageId, element.laneId, element.slot - 1);
      }
      const above = lanes[laneIndex - 1];
      if (above === undefined) {
        return null;
      }
      return moveTo(
        element.stageId,
        above.id,
        cellElements(snapshot, element.stageId, above.id).length,
      );
    }
    case 'down': {
      const count = cellElements(snapshot, element.stageId, element.laneId).length;
      if (element.slot < count - 1) {
        return moveTo(element.stageId, element.laneId, element.slot + 1);
      }
      const below = lanes[laneIndex + 1];
      return below === undefined ? null : moveTo(element.stageId, below.id, 0);
    }
    case 'left':
    case 'right': {
      const next = stages[direction === 'left' ? stageIndex - 1 : stageIndex + 1];
      if (next === undefined) {
        return null;
      }
      const count = cellElements(snapshot, next.id, element.laneId).length;
      return moveTo(next.id, element.laneId, Math.min(element.slot, count));
    }
  }
}
