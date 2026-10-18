import type { Id, LayoutEntity, Point, Rect, WorkspaceState } from '@journeymapper/model';

import { clampScale, worldRectToScreen } from './camera';
import type { Camera } from './camera';
import { levelEntityRect } from './levels';
import type { LevelLayout } from './levels';

// The anchor rule (docs/APP-CONTRACT.md section 7.3): when the level changes, the entity you
// zoomed into, or its nearest ancestor that both levels show, keeps the pointer at the same
// relative place inside it. Not part of the view's public API.

/** An anchor as each of the two levels shows it, with its world rect in each. */
export interface ResolvedAnchor {
  from: LayoutEntity;
  to: LayoutEntity;
  fromRect: Rect;
  toRect: Rect;
}

/** The journey a level change is in: the grid side's journey, or the segment's own. */
function journeyOf(from: LevelLayout, to: LevelLayout, anchor: LayoutEntity): Id | null {
  if (from.level !== 0) {
    return from.journeyId;
  }
  if (to.level !== 0) {
    return to.journeyId;
  }
  return anchor.kind === 'segment' || anchor.kind === 'journey' ? anchor.journeyId : null;
}

/**
 * The anchor and its ancestors, deepest first, in the grid's terms: an element, its cell, its
 * stage, then the journey. A segment is its stage.
 */
function ancestry(state: WorkspaceState, journeyId: Id, anchor: LayoutEntity): LayoutEntity[] {
  const journey: LayoutEntity = { kind: 'journey', journeyId };
  switch (anchor.kind) {
    case 'element': {
      const element = state.journeys[journeyId]?.draft.elements[anchor.elementId];
      return element === undefined
        ? [anchor, journey]
        : [
            anchor,
            { kind: 'cell', stageId: element.stageId, laneId: element.laneId },
            { kind: 'stage', stageId: element.stageId },
            journey,
          ];
    }
    case 'cell':
      return [anchor, { kind: 'stage', stageId: anchor.stageId }, journey];
    case 'segment':
      return [{ kind: 'stage', stageId: anchor.stageId }, journey];
    case 'stage':
    case 'lane':
      return [anchor, journey];
    case 'journey':
      return [anchor];
  }
}

/**
 * How a level shows an entity given in the grid's terms: a grid shows it as it is; the service
 * shows a stage as its segment and the journey as its row, and nothing else.
 */
function shownAs(layout: LevelLayout, journeyId: Id, entity: LayoutEntity): LayoutEntity | null {
  if (layout.level !== 0) {
    return entity;
  }
  switch (entity.kind) {
    case 'stage':
      return { kind: 'segment', journeyId, stageId: entity.stageId };
    case 'journey':
      return entity;
    default:
      return null;
  }
}

/**
 * Resolves an anchor of the `from` level to the deepest entity both levels show (7.3 step 2):
 * an element stays an element when the new layout has its card, else becomes its cell; a cell
 * becomes its stage when the new layout has no such cell; at level 0 an element, cell or stage
 * becomes the segment of its stage and a lane the journey; from level 0 a segment becomes its
 * stage and a journey row the journey (the grid's bounds). `null` when nothing resolves.
 */
export function resolveAnchor(
  state: WorkspaceState,
  from: LevelLayout,
  to: LevelLayout,
  anchor: LayoutEntity,
): ResolvedAnchor | null {
  const journeyId = journeyOf(from, to, anchor);
  if (journeyId === null) {
    return null;
  }
  for (const candidate of ancestry(state, journeyId, anchor)) {
    const inFrom = shownAs(from, journeyId, candidate);
    const inTo = shownAs(to, journeyId, candidate);
    const fromRect = inFrom === null ? null : levelEntityRect(from, inFrom);
    const toRect = inTo === null ? null : levelEntityRect(to, inTo);
    if (inFrom !== null && inTo !== null && fromRect !== null && toRect !== null) {
      return { from: inFrom, to: inTo, fromRect, toRect };
    }
  }
  return null;
}

/**
 * The new level's camera (7.2 and 7.3 step 3). The scale is `scale × fromRect.width /
 * toRect.width`, held inside `range`, so the entity keeps its screen width where it can; with
 * `exact`, it is `scale` itself (keyboard zooms land at the new level's fitted scale, 7.4). The
 * offset puts the point at the same relative place `(u, v)` inside the entity's new screen rect
 * as inside its old one, under the old camera.
 */
export function anchoredCamera(
  camera: Camera,
  anchor: ResolvedAnchor,
  point: Point,
  scale: number,
  range: { min: number; max: number },
  exact = false,
): Camera {
  const old = worldRectToScreen(camera, anchor.fromRect);
  // A zero-sized rect has no inside to keep a place in; its centre stands in.
  const u = old.width > 0 ? (point.x - old.x) / old.width : 0.5;
  const v = old.height > 0 ? (point.y - old.y) / old.height : 0.5;
  const next = clampScale(
    exact || anchor.toRect.width <= 0
      ? scale
      : (scale * anchor.fromRect.width) / anchor.toRect.width,
    range,
  );
  return {
    scale: next,
    x: point.x - next * (anchor.toRect.x + u * anchor.toRect.width),
    y: point.y - next * (anchor.toRect.y + v * anchor.toRect.height),
  };
}
