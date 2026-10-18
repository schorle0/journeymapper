import type { ComponentProps } from 'react';

import './ToolButton.css';

export interface ToolButtonProps extends Omit<
  ComponentProps<'button'>,
  'type' | 'disabled' | 'onClick'
> {
  /** Shown and announced as unavailable, but still focusable. */
  unavailable?: boolean;
  onClick: () => void;
}

/**
 * A top bar button. When it can't act it is marked `aria-disabled` rather than `disabled`, so a
 * button that becomes unavailable while focused (Undo after the last undo) keeps the focus
 * instead of dropping it on the page; a click then does nothing.
 */
export function ToolButton({ unavailable = false, onClick, className, ...rest }: ToolButtonProps) {
  return (
    <button
      type="button"
      className={className === undefined ? 'jm-tool-button' : `jm-tool-button ${className}`}
      aria-disabled={unavailable ? true : undefined}
      onClick={() => {
        if (!unavailable) {
          onClick();
        }
      }}
      {...rest}
    />
  );
}
