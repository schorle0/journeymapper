import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';

import { prefixedDomId } from './dom-ids';

export interface AddInputProps {
  /** Where the input sits, in the level's world pixels: the insertion line's x, y and width. */
  box: { x: number; y: number; width: number };
  /** The canvas's prefix for every DOM id it writes; none by default. */
  idPrefix?: string;
  /** The message to show next to the input, or `null`. */
  error: string | null;
  /** While the new element is being sent. */
  busy: boolean;
  /** Enter: the title as typed. */
  onSubmit: (title: string) => void;
  /** Esc. */
  onCancel: () => void;
  /** The input lost focus. */
  onLeave: () => void;
}

/**
 * The text input for a new element's title (contract 8.4), drawn in the canvas's world layer at
 * the insertion point, so it zooms and pans with the grid. It takes focus when it opens and
 * handles its own keys: Enter submits and Esc cancels. A message shows under it in an alert.
 */
export function AddInput({
  box,
  idPrefix = '',
  error,
  busy,
  onSubmit,
  onCancel,
  onLeave,
}: AddInputProps) {
  const [title, setTitle] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const id = prefixedDomId(idPrefix, useId());
  const inputId = `${id}-input`;
  const errorId = `${id}-error`;

  useLayoutEffect(() => {
    // The canvas places everything itself, so focusing must not scroll it.
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      onSubmit(title);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    }
  };

  return (
    <div className="jm-canvas-add" style={{ left: box.x, top: box.y, width: box.width }}>
      <label className="jm-visually-hidden" htmlFor={inputId}>
        New element title
      </label>
      <input
        ref={inputRef}
        id={inputId}
        className="jm-canvas-add__input"
        type="text"
        autoComplete="off"
        value={title}
        aria-invalid={error === null ? undefined : true}
        aria-describedby={error === null ? undefined : errorId}
        aria-busy={busy ? true : undefined}
        onChange={(event) => {
          setTitle(event.target.value);
        }}
        onKeyDown={onKeyDown}
        onBlur={onLeave}
      />
      {error !== null && (
        <p id={errorId} className="jm-canvas-add__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
