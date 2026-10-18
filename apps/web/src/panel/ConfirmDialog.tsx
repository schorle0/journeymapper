import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';

import { Button, FormError } from './controls';
import './ConfirmDialog.css';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  /** What the confirm button says it does, such as "Delete stage". */
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** While the confirmed action is in flight: both buttons are disabled. */
  busy?: boolean;
  /** The server's message, shown in the dialog when the action failed. */
  error?: string | null;
}

// What Tab can land on inside the dialog.
const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

function OpenDialog({
  title,
  message,
  confirmLabel,
  onConfirm,
  onCancel,
  busy = false,
  error = null,
}: Omit<ConfirmDialogProps, 'open'>) {
  const titleId = useId();
  const messageId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  // Focus starts on Cancel, the safe choice, and goes back to where it was when the dialog
  // closes. If Cancel is disabled (busy from the start), the dialog itself holds the focus.
  useEffect(() => {
    const before = document.activeElement;
    (cancel.current?.disabled === false ? cancel.current : dialog.current)?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) {
        before.focus();
      }
    };
  }, []);

  // Esc cancels and Tab stays inside. Both listen on the document, so they still work after a
  // click on the backdrop has taken the focus out of the dialog.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.preventDefault();
        // A delete that has been sent can't be called off from here.
        if (!busy) {
          onCancel();
        }
        return;
      }
      const root = dialog.current;
      if (event.key !== 'Tab' || root === null) {
        return;
      }
      const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (item) => !(item instanceof HTMLButtonElement && item.disabled),
      );
      const first = items[0];
      const last = items.at(-1);
      if (first === undefined || last === undefined) {
        event.preventDefault();
        root.focus();
        return;
      }
      const active = document.activeElement;
      if (!root.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [busy, onCancel]);

  return (
    <div className="jm-dialog-backdrop">
      <div
        ref={dialog}
        className="jm-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
        tabIndex={-1}
      >
        <h2 id={titleId} className="jm-dialog__title">
          {title}
        </h2>
        <p id={messageId} className="jm-dialog__message">
          {message}
        </p>
        <FormError message={error} />
        <div className="jm-dialog__actions">
          <Button ref={cancel} disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="danger" disabled={busy} onClick={onConfirm}>
            {busy ? 'Deleting…' : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * Asks before something is deleted (contract 8.5). A modal dialog: it is labelled by its title
 * and described by its message, focus starts on Cancel and stays inside, and Esc or Cancel calls
 * `onCancel`. Nothing is rendered while it is closed. It is drawn straight into the page's
 * body, so no transform or overflow of the app's layout can clip it.
 *
 * This is an ARIA dialog rather than a native `<dialog>`: jsdom, where the tests run, doesn't
 * implement `showModal`, and the focus handling is small enough to test directly.
 */
export function ConfirmDialog(props: ConfirmDialogProps) {
  if (!props.open) {
    return null;
  }
  return createPortal(<OpenDialog {...props} />, document.body);
}
