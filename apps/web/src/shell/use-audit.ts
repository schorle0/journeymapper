import { audit } from '@journeymapper/model';
import type { AuditFinding, Id, WorkspaceState } from '@journeymapper/model';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';

import { JOURNEY_PURPOSE_ID } from '../audit/index.js';
import type { AuditPanelProps } from '../audit/index.js';
import { select } from '../view/index.js';
import type { SetView } from './use-view.js';
import { elementView, journeyView, stageView } from './view-targets.js';

// The audit in the working grid (docs/CONTEXT-CONTRACT.md 3.4): the Audit panel in the side
// panel's place, the top bar button's badge, and going to what a finding is about. It is worked
// out from the workspace's own state with the shell's clock on every render, as the journey
// panel worked out its checks, so it follows the draft as it changes.

/**
 * Where focus goes once the next change is on screen; a new `n` asks again. `panel` is the
 * panel's heading, `button` the top bar's Audit button, and `purpose` the heading of the journey
 * panel's Purpose section, where a hard limit's finding leads.
 */
interface FocusRequest {
  target: 'panel' | 'button' | 'purpose';
  n: number;
}

interface AuditState {
  /** Whether the Audit panel stands in the side panel's place. */
  open: boolean;
  focus: FocusRequest | null;
}

/** A new focus request, one on from the last. */
function focusOn(before: AuditState, target: FocusRequest['target']): FocusRequest {
  return { target, n: (before.focus?.n ?? 0) + 1 };
}

export interface AuditOptions {
  /**
   * The workspace as it is. The audit is always of the draft: while a mode is on the grid the
   * panel is closed, since opening it takes the mode off, as opening Decisions does.
   */
  state: WorkspaceState;
  /**
   * The journey audited: the one the side panel shows, which is the focus journey at levels 1 to
   * 4 and the selected journey at level 0 (`panelJourneyId`). `null` with none.
   */
  journeyId: Id | null;
  /** The time now, for freshness: the shell's clock. */
  now: string;
  setView: SetView;
  /**
   * Whether the Suggestions, Branches or Decisions panel is open. The Audit panel gives way to
   * any of them, even one a link or Back opened rather than its button.
   */
  othersOpen: boolean;
}

export interface AuditHandle {
  /** Whether the Audit panel is open. */
  open: boolean;
  /** The panel to draw in the side panel's place; `null` when it is closed. */
  panel: AuditPanelProps | null;
  /** The id of the element that holds the Audit panel. */
  panelId: string;
  /** The top bar's Audit button, which takes focus when the panel closes from inside. */
  button: RefObject<HTMLButtonElement | null>;
  /** How many findings are in tiers 1 and 2: the button's badge. */
  first: number;
  /** Opens the panel with focus on its heading, or closes it with focus left on the button. */
  toggle: () => void;
  /** Opens the panel with focus on its heading: the journey panel's `Audit: <n>` line. */
  show: () => void;
  /** Closes the panel, for another panel to open. Focus is that panel's to move. */
  closeAll: () => void;
}

/**
 * The Audit panel and its button.
 *
 * - The Audit button opens the panel in the side panel's place, with focus on its heading;
 *   pressing it again closes it and focus stays on the button; Escape inside the panel closes it
 *   and focus goes back to the button. These are the Decisions panel's ways.
 * - Choosing a step's finding goes to the step at level 3, selected, and a stage's to the stage at
 *   level 2, selected, with the panel left open beside it, as the Decisions panel's investigations
 *   do; focus stays on the finding, and the shell announces the move.
 * - Choosing a hard limit's finding closes the panel and shows the journey at level 1 with
 *   nothing selected, so the side panel shows the journey with its hard limits, and focus goes to
 *   the heading of its Purpose section.
 */
export function useAudit({
  state,
  journeyId,
  now,
  setView,
  othersOpen,
}: AuditOptions): AuditHandle {
  const panelId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const [current, setCurrent] = useState<AuditState>({ open: false, focus: null });

  // Another panel opened some other way than its button: this one gives way, as the side panel's
  // place holds one panel at a time. React's way of adjusting state to a new prop while rendering.
  if (current.open && othersOpen) {
    setCurrent((before) => ({ ...before, open: false }));
  }

  const journey = journeyId === null ? undefined : state.journeys[journeyId];
  const findings = useMemo(
    () => (journey === undefined ? [] : audit(journey.draft, journey.records, now)),
    [journey, now],
  );
  const first = findings.filter((finding) => finding.tier <= 2).length;

  const toggle = () => {
    // Pressed to close, focus is on the button, and stays there.
    setCurrent((before) =>
      before.open ? { ...before, open: false } : { open: true, focus: focusOn(before, 'panel') },
    );
  };

  const show = () => {
    setCurrent((before) => ({ open: true, focus: focusOn(before, 'panel') }));
  };

  const closeAll = () => {
    setCurrent((before) => (before.open ? { ...before, open: false } : before));
  };

  const choose = (finding: AuditFinding) => {
    if (journeyId === null) {
      return;
    }
    const { kind, id } = finding.target;
    switch (kind) {
      case 'element':
        setView((view) => elementView(view, state, journeyId, id));
        return;
      case 'stage':
        setView((view) => stageView(view, state, journeyId, id));
        return;
      case 'hardLimit':
        setView((view) => select(journeyView(view, state, journeyId), state, null));
        setCurrent((before) => ({ open: false, focus: focusOn(before, 'purpose') }));
        return;
    }
  };

  // --- Focus, once the change is on screen ---

  const { focus } = current;
  useEffect(() => {
    if (focus === null) {
      return;
    }
    if (focus.target === 'button') {
      button.current?.focus();
      return;
    }
    const holder = document.getElementById(focus.target === 'panel' ? panelId : JOURNEY_PURPOSE_ID);
    const heading =
      holder === null
        ? null
        : holder.querySelector<HTMLElement>(focus.target === 'panel' ? 'h2' : 'h3');
    if (heading !== null) {
      // A heading isn't a tab stop, but it can hold focus so the person starts reading there.
      heading.setAttribute('tabindex', '-1');
      heading.focus();
      return;
    }
    if (focus.target === 'purpose') {
      // No Purpose section after all: the button, so focus isn't lost with the panel.
      button.current?.focus();
    }
  }, [focus, panelId]);

  const panel: AuditPanelProps | null = current.open
    ? {
        journeyName: journey?.draft.journey.name ?? null,
        findings,
        onChoose: choose,
        onClose: () => {
          setCurrent((before) => ({ open: false, focus: focusOn(before, 'button') }));
        },
      }
    : null;

  return { open: current.open, panel, panelId, button, first, toggle, show, closeAll };
}
