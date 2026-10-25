import type { GridLayout, Id, JourneySnapshot } from '@journeymapper/model';

import { TOUCHPOINT_KIND_LABELS, TouchpointChip } from '../../details';
import { ROW_ITEM_ATTRIBUTE, useRovingRow } from './row-keys';
import { TOUCHPOINT_ROW_LABEL, touchpointCells } from './visual';
import './TouchpointRow.css';

export interface TouchpointRowProps {
  layout: GridLayout;
  snapshot: JourneySnapshot;
  /** The chosen touchpoint, whose chips show pressed; none by default. */
  chosen?: Id | null;
  /**
   * Chooses a touchpoint, or with `null` lets it go; without it the chips are drawn to be seen and
   * take no focus: the child journey at level 4, and the fading layer of a cross-fade.
   */
  onChoose?: (touchpointId: Id | null) => void;
}

/**
 * The touchpoint row (VISUAL-CONTRACT 5.2): under the last frontstage lane, a chip for each
 * touchpoint placed in each stage, with an icon by kind and its name, in registry order. A chip is
 * a toggle button: pressing it chooses the touchpoint, which shows its panel and outlines every
 * step that places it, and pressing it again lets it go. The chips are a toolbar with one tab stop
 * (the chosen chip, else the first) and the arrows between them. When a stage's chips with their
 * names would not fit its column in one line, they show their icons alone; a name that still runs
 * long ends in an ellipsis. The button's name and title keep it whole. Nothing when the layout has
 * no touchpoint row.
 */
export function TouchpointRow({ layout, snapshot, chosen = null, onChoose }: TouchpointRowProps) {
  const cells = touchpointCells(layout, snapshot);
  const all = cells.flatMap((cell) => cell.touchpoints.map((touchpoint) => touchpoint.id));
  const chosenAt = chosen === null ? -1 : all.indexOf(chosen);
  const roving = useRovingRow(all.length, chosenAt === -1 ? null : chosenAt);
  const row = layout.touchpointRow;
  if (row === undefined) {
    return null;
  }
  const { rect } = row;
  const interactive = onChoose !== undefined;
  // Each cell's first chip's place among all of the row's chips, for the roving tab stop.
  const starts = cells.map((_, at) =>
    cells.slice(0, at).reduce((sum, cell) => sum + cell.touchpoints.length, 0),
  );
  return (
    <div
      className="jm-touchpoint-row"
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
      {...(interactive
        ? { role: 'toolbar', 'aria-label': TOUCHPOINT_ROW_LABEL, onKeyDown: roving.onKeyDown }
        : { 'aria-hidden': true })}
    >
      <span
        className="jm-touchpoint-row__label"
        style={{ maxWidth: layout.metrics.laneHeaderWidth - 12 }}
        aria-hidden="true"
      >
        {TOUCHPOINT_ROW_LABEL}
      </span>
      {cells.map((cell, cellAt) => (
        <div
          key={cell.stageId}
          className={
            cell.compact
              ? 'jm-touchpoint-row__cell jm-touchpoint-row__cell--compact'
              : 'jm-touchpoint-row__cell'
          }
          style={{
            left: cell.rect.x - rect.x + layout.metrics.cellPadding,
            width: cell.rect.width - 2 * layout.metrics.cellPadding,
          }}
          {...(interactive && cell.touchpoints.length > 0
            ? { role: 'group', 'aria-label': snapshot.stages[cell.stageId]?.name ?? '' }
            : {})}
        >
          {cell.touchpoints.map((touchpoint, index) => {
            const at = (starts[cellAt] ?? 0) + index;
            const pressed = touchpoint.id === chosen;
            const title = `${touchpoint.name} (${TOUCHPOINT_KIND_LABELS[touchpoint.kind]})`;
            return interactive ? (
              <button
                key={touchpoint.id}
                type="button"
                className="jm-touchpoint-button"
                title={title}
                aria-pressed={pressed}
                data-touchpoint-id={touchpoint.id}
                {...{ [ROW_ITEM_ATTRIBUTE]: '' }}
                tabIndex={roving.tabIndexOf(at)}
                onFocus={() => {
                  roving.onItemFocus(at);
                }}
                onClick={() => {
                  onChoose(pressed ? null : touchpoint.id);
                }}
              >
                <TouchpointChip touchpoint={touchpoint} />
              </button>
            ) : (
              <span
                key={touchpoint.id}
                className="jm-touchpoint-button"
                data-touchpoint-id={touchpoint.id}
              >
                <TouchpointChip touchpoint={touchpoint} />
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
}
