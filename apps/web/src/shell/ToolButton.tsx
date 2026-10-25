import type { ComponentProps } from 'react';

import './ToolButton.css';

/**
 * How a top bar button looks (VISUAL-CONTRACT 5.1, 5.3): `default` frosted with a hairline (what
 * Export is), `ghost` text only (the panels' buttons), `primary` near-black (the one main action),
 * `link` underlined (going somewhere), and `icon` a square ghost holding an icon alone (undo and
 * redo), which then needs an `aria-label`.
 */
export type ToolButtonVariant = 'default' | 'ghost' | 'primary' | 'link' | 'icon';

export interface ToolButtonProps extends Omit<
  ComponentProps<'button'>,
  'type' | 'disabled' | 'onClick'
> {
  /** Shown and announced as unavailable, but still focusable. */
  unavailable?: boolean;
  /** The design system's kind of button; `default` by default. */
  variant?: ToolButtonVariant;
  onClick: () => void;
}

/** The shared control classes for each kind (styles/controls.css). */
const VARIANT_CLASSES: Readonly<Record<ToolButtonVariant, string>> = {
  default: 'jm-button jm-button--default',
  ghost: 'jm-button jm-button--ghost',
  primary: 'jm-button jm-button--primary',
  link: 'jm-button jm-button--link',
  icon: 'jm-button jm-button--ghost jm-tool-button--icon',
};

/**
 * A top bar button. When it can't act it is marked `aria-disabled` rather than `disabled`, so a
 * button that becomes unavailable while focused (Undo after the last undo) keeps the focus
 * instead of dropping it on the page; a click then does nothing.
 */
export function ToolButton({
  unavailable = false,
  variant = 'default',
  onClick,
  className,
  ...rest
}: ToolButtonProps) {
  const classes = `jm-tool-button ${VARIANT_CLASSES[variant]}`;
  return (
    <button
      type="button"
      className={className === undefined ? classes : `${classes} ${className}`}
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
