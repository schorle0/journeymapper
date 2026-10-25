import { useEffect, useId, useRef, useState } from 'react';
import type { FocusEvent, KeyboardEvent, RefObject } from 'react';

import { AuditButton } from '../shell/AuditButton';
import type { AuditButtonProps } from '../shell/AuditButton';
import { BranchesButton } from '../shell/BranchesButton';
import type { BranchesButtonProps } from '../shell/BranchesButton';
import { DecisionsButton } from '../shell/DecisionsButton';
import type { DecisionsButtonProps } from '../shell/DecisionsButton';
import { ExportMenu } from '../shell/ExportMenu';
import type { ExportMenuProps } from '../shell/ExportMenu';
import { PageLink } from '../shell/PageLink';
import { MY_STEP_PATH } from '../shell/route';
import type { Navigate } from '../shell/route';
import { SuggestionsButton } from '../shell/SuggestionsButton';
import type { SuggestionsButtonProps } from '../shell/SuggestionsButton';
import { BOARD_LINK, MY_STEP_LINK } from '../shell/words';
import { MENU_LABEL, MENU_PANEL_LABEL } from './words';
import './PhoneMenu.css';

export interface PhoneMenuProps {
  /** The panels' buttons, as the top bar has them: each opens what it opens there. */
  suggestions: SuggestionsButtonProps;
  branches: BranchesButtonProps;
  decisions: DecisionsButtonProps;
  audit: AuditButtonProps;
  /** The Export menu, as the top bar has it. */
  exportMenu: ExportMenuProps;
  /** Where `Board` goes: the journey's board, or the board. */
  boardHref: string;
  /** Goes to My step or the board in place. */
  onNavigate?: Navigate;
  /** The menu's own button, which takes focus back when a panel it opened closes. */
  buttonRef: RefObject<HTMLButtonElement | null>;
}

/** Three dots: the menu's icon, as the mock-up's phone screens draw it. */
function MoreIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" focusable="false">
      <circle cx="3.5" cy="9" r="1.5" fill="currentColor" />
      <circle cx="9" cy="9" r="1.5" fill="currentColor" />
      <circle cx="14.5" cy="9" r="1.5" fill="currentColor" />
    </svg>
  );
}

/**
 * The phone's menu (VISUAL-CONTRACT 7): one button at the right of the top bar that opens a panel
 * holding what the desktop's top bar holds beside the breadcrumb: Suggestions, Branches, Decisions
 * and Audit with their counts (Audit's in red), Export, then My step and Board. Each is the top
 * bar's own control, so it opens what it opens there.
 *
 * Like the Export menu it is a disclosure, not an ARIA menu: the button says `aria-expanded`, and
 * the items are plain buttons and links that Tab moves through. Choosing a panel closes the menu
 * and opens the panel. Esc closes it and puts focus back on the button; a press anywhere else
 * closes it, and so does focus leaving it.
 */
export function PhoneMenu({
  suggestions,
  branches,
  decisions,
  audit,
  exportMenu,
  boardHref,
  onNavigate,
  buttonRef,
}: PhoneMenuProps) {
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  // A press outside closes it, heard in the capture phase as the Export menu hears it.
  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const onPress = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node) || root.current?.contains(target) !== true) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPress, true);
    return () => {
      document.removeEventListener('pointerdown', onPress, true);
    };
  }, [open]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // The Export menu inside uses Esc first to close its own panel.
    if (open && event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    }
  };

  // Focus that moves outside, such as Tab past the last item, closes it. Focus that leaves for
  // nowhere (another window) doesn't.
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget;
    if (next instanceof Node && !event.currentTarget.contains(next)) {
      setOpen(false);
    }
  };

  /** A panel's button: choosing it closes the menu, then opens or closes the panel. */
  const closing = <T extends { onToggle: () => void }>(button: T): T => ({
    ...button,
    onToggle: () => {
      setOpen(false);
      button.onToggle();
    },
  });

  return (
    <div ref={root} className="jm-phone-menu" onKeyDown={onKeyDown} onBlur={onBlur}>
      <button
        ref={buttonRef}
        type="button"
        className="jm-button jm-button--ghost jm-phone-menu__button"
        aria-label={MENU_LABEL}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => {
          setOpen(!open);
        }}
      >
        <MoreIcon />
      </button>
      {open && (
        <div
          id={panelId}
          className="jm-phone-menu__panel"
          role="group"
          aria-label={MENU_PANEL_LABEL}
        >
          <div className="jm-phone-menu__group">
            <SuggestionsButton {...closing(suggestions)} />
            <BranchesButton {...closing(branches)} />
            <DecisionsButton {...closing(decisions)} />
            <AuditButton {...closing(audit)} />
          </div>
          <div className="jm-phone-menu__group">
            <ExportMenu {...exportMenu} />
          </div>
          <div className="jm-phone-menu__group jm-phone-menu__group--links">
            <PageLink href={MY_STEP_PATH} onNavigate={onNavigate}>
              {MY_STEP_LINK}
            </PageLink>
            <PageLink href={boardHref} onNavigate={onNavigate}>
              {BOARD_LINK}
            </PageLink>
          </div>
        </div>
      )}
    </div>
  );
}
