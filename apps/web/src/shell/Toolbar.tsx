import { useState } from 'react';
import type { KeyboardEvent } from 'react';

import { STATUS_FILTER_LABELS, STATUS_FILTERS } from '../view';
import type { Level, StatusFilter } from '../view';
import { toolbarProps } from './toolbar-model';
import type { ToolbarInput } from './toolbar-model';
import { Chevron, ToolbarMenu } from './ToolbarMenu';
import {
  ADD_LABEL,
  ADD_LANE_LABEL,
  ADD_STAGE_LABEL,
  ADD_STEP_LABEL,
  LINK_LABEL,
  TOOLBAR_LABEL,
  TOOLBAR_LEVEL_NAMES,
  filterButtonName,
  zoomLevelName,
  ZOOM_AMOUNT_PREFIX,
  ZOOM_IN_LABEL,
  ZOOM_OUT_LABEL,
  zoomText,
} from './words';
import './Toolbar.css';

/** The attribute that marks the toolbar's own controls, in their order. */
const TOOL_ATTRIBUTE = 'data-tool';

/** A level the zoom level menu offers, and whether it can be gone to from here. */
export interface ToolbarLevel {
  level: Level;
  enabled: boolean;
  go: () => void;
}

export interface ToolbarProps {
  /** The level on screen. */
  level: Level;
  /** The camera's scale, shown as the zoom amount. */
  scale: number;
  /** The levels in the zoom level menu, from the service to the detail. */
  levels: readonly ToolbarLevel[];
  onZoomOut: () => void;
  onZoomIn: () => void;
  filter: StatusFilter;
  onFilter: (filter: StatusFilter) => void;
  /** Each of the Add menu's items, or `null` while it can't be done here. */
  add: { step: (() => void) | null; stage: (() => void) | null; lane: (() => void) | null };
  /** Links the selected step to another, or `null` while no step can be linked. */
  link: (() => void) | null;
}

/** The plus in a square: Add. */
function AddIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="2.5" y="2.5" width="13" height="13" rx="1" />
      <path d="M9 6v6M6 9h6" />
    </svg>
  );
}

/** The arrow between two steps: Link. */
function LinkIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M3 14L14 3M8 3h6v6" />
    </svg>
  );
}

/**
 * The canvas toolbar (VISUAL-CONTRACT 5.3): floating at the foot of the canvas, white with a
 * hairline, 2 px corners and a soft shadow, every target 44 px. It holds the canvas's existing
 * tools only:
 *
 * - `Add`, a menu: a step (as N does, at the insertion point), a stage and a lane (the side panel's
 *   own forms, after the selection's stage or below its lane, else at the journey's end);
 * - `Link`, which takes the selected step to the side panel's form for a link;
 * - the zoom level, a menu: Service, Journey, Stage, Step and Detail, each where the selection or
 *   the focus allows;
 * - zoom out, the zoom amount and zoom in, as `-` and `+` do;
 * - the status filter, a menu: `Everything`, `Today and planned` (no retired steps) and `Today`
 *   (no proposed, planned or retired steps).
 *
 * It is one toolbar with one tab stop: Left and Right move between its controls, Home and End go
 * to the ends, and Down or Up opens a menu.
 */
export function Toolbar({
  level,
  scale,
  levels,
  onZoomOut,
  onZoomIn,
  filter,
  onFilter,
  add,
  link,
}: ToolbarProps) {
  const [stop, setStop] = useState(0);
  const tab = (index: number): 0 | -1 => (index === stop ? 0 : -1);
  const focused = (index: number) => () => {
    setStop(index);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
    if (!keys.includes(event.key)) {
      return;
    }
    const tools = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>(`[${TOOL_ATTRIBUTE}]`),
    );
    const at = tools.findIndex((tool) => tool === document.activeElement);
    if (at === -1) {
      return;
    }
    event.preventDefault();
    const last = tools.length - 1;
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? last
          : event.key === 'ArrowRight'
            ? Math.min(at + 1, last)
            : Math.max(at - 1, 0);
    tools[next]?.focus();
  };

  const addItems = [
    { text: ADD_STEP_LABEL, run: add.step, shortcut: 'N' },
    { text: ADD_STAGE_LABEL, run: add.stage },
    { text: ADD_LANE_LABEL, run: add.lane },
  ].map(({ text, run, shortcut }) => ({
    text,
    disabled: run === null,
    onSelect: () => {
      run?.();
    },
    ...(shortcut === undefined ? {} : { shortcut }),
  }));

  return (
    <div className="jm-toolbar" role="toolbar" aria-label={TOOLBAR_LABEL} onKeyDown={onKeyDown}>
      <ToolbarMenu
        label={ADD_LABEL}
        items={addItems}
        itemAttribute={TOOL_ATTRIBUTE}
        tabIndex={tab(0)}
        onFocus={focused(0)}
        className="jm-toolbar__button--icon"
      >
        <AddIcon />
      </ToolbarMenu>
      <button
        type="button"
        className="jm-toolbar__button jm-toolbar__button--icon"
        aria-label={LINK_LABEL}
        aria-disabled={link === null ? true : undefined}
        tabIndex={tab(1)}
        {...{ [TOOL_ATTRIBUTE]: '' }}
        onFocus={focused(1)}
        onClick={() => {
          link?.();
        }}
      >
        <LinkIcon />
      </button>
      <span className="jm-toolbar__rule" aria-hidden="true" />
      <ToolbarMenu
        label={zoomLevelName(level)}
        items={levels.map((item) => ({
          text: TOOLBAR_LEVEL_NAMES[item.level],
          checked: item.level === level,
          disabled: !item.enabled,
          onSelect: item.go,
        }))}
        itemAttribute={TOOL_ATTRIBUTE}
        tabIndex={tab(2)}
        onFocus={focused(2)}
      >
        {TOOLBAR_LEVEL_NAMES[level]}
        <Chevron />
      </ToolbarMenu>
      <span className="jm-toolbar__rule" aria-hidden="true" />
      <button
        type="button"
        className="jm-toolbar__button jm-toolbar__button--icon"
        aria-label={ZOOM_OUT_LABEL}
        aria-keyshortcuts="-"
        tabIndex={tab(3)}
        {...{ [TOOL_ATTRIBUTE]: '' }}
        onFocus={focused(3)}
        onClick={onZoomOut}
      >
        <span aria-hidden="true">−</span>
      </button>
      <span className="jm-toolbar__zoom">
        <span className="jm-visually-hidden">{ZOOM_AMOUNT_PREFIX}</span>
        {zoomText(scale)}
      </span>
      <button
        type="button"
        className="jm-toolbar__button jm-toolbar__button--icon"
        aria-label={ZOOM_IN_LABEL}
        aria-keyshortcuts="+"
        tabIndex={tab(4)}
        {...{ [TOOL_ATTRIBUTE]: '' }}
        onFocus={focused(4)}
        onClick={onZoomIn}
      >
        <span aria-hidden="true">+</span>
      </button>
      <span className="jm-toolbar__rule" aria-hidden="true" />
      <ToolbarMenu
        label={filterButtonName(filter)}
        items={STATUS_FILTERS.map((option) => ({
          text: STATUS_FILTER_LABELS[option],
          checked: option === filter,
          onSelect: () => {
            onFilter(option);
          },
        }))}
        itemAttribute={TOOL_ATTRIBUTE}
        tabIndex={tab(5)}
        onFocus={focused(5)}
      >
        {STATUS_FILTER_LABELS[filter]}
        <Chevron />
      </ToolbarMenu>
    </div>
  );
}

/** The toolbar for the view: each tool worked out from where the view is (`toolbarProps`). */
export function CanvasToolbar(input: ToolbarInput) {
  return <Toolbar {...toolbarProps(input)} />;
}
