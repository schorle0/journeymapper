import { useEffect, useId, useRef, useState } from 'react';
import type { FocusEvent, KeyboardEvent } from 'react';

import type { ExportFormat } from './export-journey';
import { ToolButton } from './ToolButton';
import {
  BACKUP_LABEL,
  EXPORT_LABEL,
  EXPORT_MERMAID_LABEL,
  EXPORT_PNG_LABEL,
  EXPORT_SVG_LABEL,
} from './words';
import './ExportMenu.css';

export interface ExportMenuProps {
  /** Whether the journey's items show: a journey is in focus, at levels 1 to 3. */
  canExport: boolean;
  /** While a journey's file is being made; the journey's items wait. */
  exporting: boolean;
  onExport: (format: ExportFormat) => void;
  /** While the backup is being fetched; its item waits, and a second press does nothing. */
  backingUp: boolean;
  onBackup: () => void;
}

/** The journey's items, in the order they are listed. */
const JOURNEY_ITEMS: readonly { format: ExportFormat; label: string }[] = [
  { format: 'svg', label: EXPORT_SVG_LABEL },
  { format: 'png', label: EXPORT_PNG_LABEL },
  { format: 'mermaid', label: EXPORT_MERMAID_LABEL },
];

/** A small downward chevron, which turns over while the panel is open. */
function Chevron() {
  return (
    <svg
      className="jm-export__chevron"
      viewBox="0 0 12 12"
      width="12"
      height="12"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M2.5 4.5 6 8l3.5-3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * The top bar's Export menu (PACKAGING-CONTRACT 3.5, B82): one `Export` button that opens a small
 * panel just below it, holding `Export as SVG`, `Export as PNG` and `Export as Mermaid` (only
 * while a journey is open) and `Back up everything (JSON)` (always). It is a disclosure, not an
 * ARIA menu: the button says `aria-expanded` and, while the panel is there, `aria-controls`, and
 * the items are plain buttons that Tab moves through, so the keyboard works as it does everywhere
 * else in the bar.
 *
 * Choosing an item closes the panel, puts focus back on `Export` and runs the item. Esc closes
 * the panel and puts focus back on `Export`; a press anywhere else closes it, and so does focus
 * leaving it, which is what Tab past the last item does.
 */
export function ExportMenu({
  canExport,
  exporting,
  onExport,
  backingUp,
  onBackup,
}: ExportMenuProps) {
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  // A press outside the menu closes the panel. It is heard in the capture phase, so a handler
  // that stops the press further down (the canvas does) can't hide it. Focus goes where the
  // press put it.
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
    if (open && event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      button.current?.focus();
    }
  };

  // Focus that moves to something outside the menu, such as Tab past the last item or Shift + Tab
  // off the button, closes the panel. Focus that leaves for nowhere (another window) doesn't.
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget;
    if (next instanceof Node && !event.currentTarget.contains(next)) {
      setOpen(false);
    }
  };

  /** Closes the panel, puts focus back on the button, then runs the item. */
  const choose = (run: () => void) => () => {
    button.current?.focus();
    setOpen(false);
    run();
  };

  return (
    <div ref={root} className="jm-export" onKeyDown={onKeyDown} onBlur={onBlur}>
      <ToolButton
        ref={button}
        className="jm-export__button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => {
          setOpen(!open);
        }}
      >
        {EXPORT_LABEL}
        <Chevron />
      </ToolButton>
      {open && (
        <div id={panelId} className="jm-export__panel">
          {canExport &&
            JOURNEY_ITEMS.map(({ format, label }) => (
              <ToolButton
                key={format}
                variant="ghost"
                className="jm-export__item"
                unavailable={exporting}
                onClick={choose(() => {
                  onExport(format);
                })}
              >
                {label}
              </ToolButton>
            ))}
          <ToolButton
            variant="ghost"
            className="jm-export__item"
            unavailable={backingUp}
            onClick={choose(onBackup)}
          >
            {BACKUP_LABEL}
          </ToolButton>
        </div>
      )}
    </div>
  );
}
