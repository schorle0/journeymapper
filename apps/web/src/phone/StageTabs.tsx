import { useLayoutEffect, useRef } from 'react';
import type { KeyboardEvent } from 'react';
import type { Id, Stage } from '@journeymapper/model';

import { STAGES_LABEL } from './words';

export interface StageTabsProps {
  stages: readonly Stage[];
  /** The stage shown. */
  selectedId: Id | null;
  /** Chooses a stage: the shell moves the view's stage focus there. */
  onChoose: (stageId: Id) => void;
  /** The DOM id of a stage's tab. */
  tabId: (stageId: Id) => string;
  /** The DOM id of the panel the tabs control. */
  panelId: string;
}

/** The tab a key moves to from `index`, wrapping round; `null` for any other key. */
export function nextTabIndex(key: string, index: number, count: number): number | null {
  switch (key) {
    case 'ArrowRight':
      return (index + 1) % count;
    case 'ArrowLeft':
      return (index - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

/**
 * The stages as tabs (VISUAL-CONTRACT 7), in the WAI-ARIA tab pattern: one tab stop, the arrow
 * keys, Home and End moving between tabs and choosing each as focus lands on it, as the stages
 * show at once. The strip scrolls sideways inside itself, never the page, and keeps the chosen tab
 * in view.
 */
export function StageTabs({ stages, selectedId, onChoose, tabId, panelId }: StageTabsProps) {
  const strip = useRef<HTMLDivElement>(null);

  // The chosen tab scrolls into the strip's view, the strip alone: nothing around it moves.
  useLayoutEffect(() => {
    const list = strip.current;
    const tab = selectedId === null ? null : document.getElementById(tabId(selectedId));
    if (list === null || tab === null || !list.contains(tab)) {
      return;
    }
    const start = tab.offsetLeft;
    const end = start + tab.offsetWidth;
    if (start < list.scrollLeft) {
      list.scrollLeft = start;
    } else if (end > list.scrollLeft + list.clientWidth) {
      list.scrollLeft = end - list.clientWidth;
    }
  }, [selectedId, tabId]);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = nextTabIndex(event.key, index, stages.length);
    const stage = next === null ? undefined : stages[next];
    if (stage === undefined) {
      return;
    }
    event.preventDefault();
    document.getElementById(tabId(stage.id))?.focus();
    onChoose(stage.id);
  };

  return (
    <div ref={strip} className="jm-phone-tabs" role="tablist" aria-label={STAGES_LABEL}>
      {stages.map((stage, index) => {
        const selected = stage.id === selectedId;
        return (
          <button
            key={stage.id}
            id={tabId(stage.id)}
            type="button"
            role="tab"
            className="jm-phone-tabs__tab"
            aria-selected={selected}
            aria-controls={panelId}
            tabIndex={selected ? 0 : -1}
            onClick={() => {
              onChoose(stage.id);
            }}
            onKeyDown={(event) => {
              onKeyDown(event, index);
            }}
          >
            {stage.name}
          </button>
        );
      })}
    </div>
  );
}
