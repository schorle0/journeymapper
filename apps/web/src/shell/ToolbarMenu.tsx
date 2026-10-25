import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';

// A menu on the canvas toolbar (VISUAL-CONTRACT 5.3): Add, the zoom level and the status filter.
// It follows the menu button pattern, as the panel's `···` menu does: the button says it opens a
// menu and whether it is open; Enter, Space or Down opens it on the first item (on the checked one
// for a choice) and Up on the last; the arrows, Home and End move between items; Esc closes it and
// gives the focus back to the button, and Tab closes it and moves on. The toolbar sits at the foot
// of the canvas, so the menu opens upwards.

export interface ToolbarMenuItem {
  /** What it says. */
  text: string;
  onSelect: () => void;
  /** Shown, but it can't be chosen; the arrows pass over it. */
  disabled?: boolean;
  /** For a choice: whether it is the current one (a `menuitemradio`). */
  checked?: boolean;
  /** The key that does the same, for `aria-keyshortcuts`. */
  shortcut?: string;
}

export interface ToolbarMenuProps {
  /** The button's accessible name, such as "Zoom level: Journey". */
  label: string;
  /** What the button shows: an icon, or the current choice's words. */
  children: ReactNode;
  items: readonly ToolbarMenuItem[];
  /** The button's tabindex, from the toolbar's roving tab stop. */
  tabIndex?: 0 | -1;
  /** Marks the button as one of the toolbar's own controls. */
  itemAttribute: string;
  /** A class for the button. */
  className?: string;
  onFocus?: () => void;
}

/** The items of an open menu that can be chosen, in order. */
function enabledItems(menu: HTMLElement | null): HTMLElement[] {
  return Array.from(
    menu?.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]') ?? [],
  ).filter((item) => item.getAttribute('aria-disabled') !== 'true');
}

/** A small chevron, which turns over while the menu is open. */
export function Chevron() {
  return (
    <svg
      className="jm-toolbar__chevron"
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M3 4.5l3 3 3-3" />
    </svg>
  );
}

export function ToolbarMenu({
  label,
  children,
  items,
  tabIndex,
  itemAttribute,
  className,
  onFocus,
}: ToolbarMenuProps) {
  const [open, setOpen] = useState(false);
  /** Which item takes the focus when the menu opens. */
  const [start, setStart] = useState<'first' | 'last'>('first');
  const buttonId = useId();
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const choice = items.some((item) => item.checked !== undefined);

  // The focus moves into the menu once it is drawn: to the checked choice, else the first item.
  useEffect(() => {
    if (!open) {
      return;
    }
    const enabled = enabledItems(menu.current);
    const checked = enabled.find((item) => item.getAttribute('aria-checked') === 'true');
    (start === 'last' ? enabled.at(-1) : (checked ?? enabled[0]))?.focus();
  }, [open, start]);

  // A press outside closes it, leaving the focus where the press put it.
  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && root.current?.contains(event.target) !== true) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [open]);

  const close = (focusButton: boolean) => {
    setOpen(false);
    if (focusButton) {
      trigger.current?.focus();
    }
  };

  const openAt = (where: 'first' | 'last') => {
    setStart(where);
    setOpen(true);
  };

  const onButtonKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      openAt(event.key === 'ArrowUp' ? 'last' : 'first');
    }
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const enabled = enabledItems(menu.current);
    const index = enabled.findIndex((item) => item === document.activeElement);
    // The toolbar's own arrows stay out of an open menu.
    event.stopPropagation();
    switch (event.key) {
      case 'Escape':
        event.preventDefault();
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
  };

  return (
    <div ref={root} className="jm-toolbar-menu">
      <button
        ref={trigger}
        id={buttonId}
        type="button"
        className={
          className === undefined ? 'jm-toolbar__button' : `jm-toolbar__button ${className}`
        }
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        tabIndex={tabIndex}
        {...{ [itemAttribute]: '' }}
        onFocus={onFocus}
        onClick={() => {
          if (open) {
            close(true);
          } else {
            openAt('first');
          }
        }}
        onKeyDown={onButtonKeyDown}
      >
        {children}
      </button>
      {open && (
        <div
          ref={menu}
          id={menuId}
          className="jm-toolbar-menu__menu"
          role="menu"
          aria-labelledby={buttonId}
          onKeyDown={onMenuKeyDown}
        >
          {items.map((item) => (
            <button
              key={item.text}
              type="button"
              role={choice ? 'menuitemradio' : 'menuitem'}
              aria-checked={choice ? item.checked === true : undefined}
              aria-disabled={item.disabled === true ? true : undefined}
              aria-keyshortcuts={item.shortcut}
              tabIndex={-1}
              className="jm-toolbar-menu__item"
              onClick={() => {
                if (item.disabled === true) {
                  return;
                }
                close(true);
                item.onSelect();
              }}
            >
              <span className="jm-toolbar-menu__check" aria-hidden="true">
                {item.checked === true ? '✓' : ''}
              </span>
              <span className="jm-toolbar-menu__text">{item.text}</span>
              {item.shortcut !== undefined && (
                <kbd className="jm-toolbar-menu__key" aria-hidden="true">
                  {item.shortcut}
                </kbd>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
