import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';

import './MoreMenu.css';

// The `···` menu of the round 4 panel (VISUAL-CONTRACT 5.5): an item's secondary actions behind
// one quiet button. It follows the menu button pattern: the button says it opens a menu and
// whether it is open; Enter, Space or Down opens it on the first item and Up on the last; the
// arrows, Home and End move between items; Esc closes it and gives the focus back to the button,
// and Tab closes it and moves on. Choosing an item closes the menu first, so whatever the item
// opens (a form, a dialog) starts with the focus on the button behind it.

export interface MoreMenuItem {
  /** What it says. */
  text: string;
  /** Its accessible name, when the text alone doesn't say what it acts on. */
  label?: string;
  onSelect: () => void;
  disabled?: boolean;
  /** Marks the item for tests and for code that finds it again, as `data-action`. */
  action?: string;
}

export interface MoreMenuProps {
  /** The button's accessible name, such as "More for Discharge policy". */
  label: string;
  items: readonly MoreMenuItem[];
  /** While something is in flight, the menu can't be opened. */
  disabled?: boolean;
  /** Set on the button as `data-action`, so code can find it again to move the focus there. */
  action?: string;
}

/** The items of an open menu that can be chosen, in order. */
function enabledItems(menu: HTMLElement | null): HTMLButtonElement[] {
  return Array.from(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []).filter(
    (item) => item.getAttribute('aria-disabled') !== 'true',
  );
}

export function MoreMenu({ label, items, disabled = false, action }: MoreMenuProps) {
  const [open, setOpen] = useState(false);
  /** Which item takes the focus when the menu opens: the first, or the last. */
  const [start, setStart] = useState<'first' | 'last'>('first');
  const buttonId = useId();
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  // The focus moves into the menu once it is drawn.
  useEffect(() => {
    if (!open) {
      return;
    }
    const enabled = enabledItems(menu.current);
    (start === 'last' ? enabled.at(-1) : enabled[0])?.focus();
  }, [open, start]);

  // A press outside closes it, leaving the focus where the press put it.
  useEffect(() => {
    if (!open) {
      return undefined;
    }
    function onPointerDown(event: PointerEvent): void {
      if (event.target instanceof Node && root.current?.contains(event.target) !== true) {
        setOpen(false);
      }
    }
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open]);

  // Disabled while open (a send started elsewhere): it closes.
  if (open && disabled) {
    setOpen(false);
  }

  function close(focusButton: boolean): void {
    setOpen(false);
    if (focusButton) {
      trigger.current?.focus();
    }
  }

  function openAt(where: 'first' | 'last'): void {
    setStart(where);
    setOpen(true);
  }

  function onButtonKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      openAt(event.key === 'ArrowUp' ? 'last' : 'first');
    }
  }

  function onMenuKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const enabled = enabledItems(menu.current);
    const index = enabled.findIndex((item) => item === document.activeElement);
    switch (event.key) {
      case 'Escape':
        // Esc closes the menu only: the canvas would otherwise zoom out.
        event.preventDefault();
        event.stopPropagation();
        close(true);
        return;
      case 'Tab':
        close(false);
        return;
      case 'ArrowDown':
        event.preventDefault();
        enabled[(index + 1) % enabled.length]?.focus();
        return;
      case 'ArrowUp':
        event.preventDefault();
        enabled[(index - 1 + enabled.length) % enabled.length]?.focus();
        return;
      case 'Home':
        event.preventDefault();
        enabled[0]?.focus();
        return;
      case 'End':
        event.preventDefault();
        enabled.at(-1)?.focus();
        return;
      default:
        return;
    }
  }

  return (
    <div ref={root} className="jm-more">
      <button
        ref={trigger}
        id={buttonId}
        type="button"
        className="jm-button jm-button--ghost jm-more__button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-action={action}
        disabled={disabled}
        onClick={() => {
          if (open) {
            close(true);
          } else {
            openAt('first');
          }
        }}
        onKeyDown={onButtonKeyDown}
      >
        <span aria-hidden="true">···</span>
      </button>
      {open && (
        <div
          ref={menu}
          id={menuId}
          className="jm-more__menu"
          role="menu"
          aria-labelledby={buttonId}
          onKeyDown={onMenuKeyDown}
        >
          {items.map((item) => (
            <button
              key={item.text}
              type="button"
              role="menuitem"
              tabIndex={-1}
              className="jm-more__item"
              aria-label={item.label}
              aria-disabled={item.disabled === true ? true : undefined}
              data-action={item.action}
              onClick={() => {
                if (item.disabled === true) {
                  return;
                }
                close(true);
                item.onSelect();
              }}
            >
              {item.text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
