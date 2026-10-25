import { useId } from 'react';
import type { ComponentProps, ReactNode, Ref } from 'react';

import './controls.css';

// Labelled form controls, buttons and the error region that the panel's forms and the
// confirmation dialog share. Every control has a visible label (contract 6.2).

export interface TextFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  invalid?: boolean;
  /**
   * What is wrong with the value: shown under the field, tied to it with `aria-describedby`, and
   * the field marked invalid, so a screen reader hears it when the focus moves there.
   */
  problem?: string;
  /** Words under the field that explain it, linked to it for screen readers. */
  hint?: string;
  autoFocus?: boolean;
  inputRef?: Ref<HTMLInputElement>;
}

/** A single-line text field with its label above it, and its problem under it when it has one. */
export function TextField({
  label,
  value,
  onChange,
  required = false,
  invalid = false,
  problem,
  hint,
  autoFocus = false,
  inputRef,
}: TextFieldProps) {
  const id = useId();
  const problemId = useId();
  const hintId = useId();
  const described = [problem === undefined ? null : problemId, hint === undefined ? null : hintId]
    .filter((part) => part !== null)
    .join(' ');
  return (
    <div className={required ? 'jm-panel-field jm-panel-field--required' : 'jm-panel-field'}>
      <label className="jm-panel-field__label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        ref={inputRef}
        className="jm-panel-field__control jm-input"
        type="text"
        value={value}
        required={required}
        aria-invalid={invalid || problem !== undefined ? true : undefined}
        aria-describedby={described === '' ? undefined : described}
        autoFocus={autoFocus}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {problem !== undefined && (
        <p id={problemId} className="jm-panel-field__problem">
          {problem}
        </p>
      )}
      {hint !== undefined && (
        <p id={hintId} className="jm-panel-field__hint">
          {hint}
        </p>
      )}
    </div>
  );
}

export interface TextAreaFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  rows?: number;
  required?: boolean;
  /** What is wrong with the value, under the field and tied to it, as for `TextField`. */
  problem?: string;
  /** Words under the field that explain it, linked to it for screen readers. */
  hint?: string;
  /** `prose` sets it in Lora, for words people read; `code` in Geist Mono, for JSON. */
  face?: 'prose' | 'code';
  autoFocus?: boolean;
  textareaRef?: Ref<HTMLTextAreaElement>;
}

/** A multi-line text field with its label above it. */
export function TextAreaField({
  label,
  value,
  onChange,
  rows = 4,
  required = false,
  problem,
  hint,
  face,
  autoFocus = false,
  textareaRef,
}: TextAreaFieldProps) {
  const id = useId();
  const problemId = useId();
  const hintId = useId();
  const described = [problem === undefined ? null : problemId, hint === undefined ? null : hintId]
    .filter((part) => part !== null)
    .join(' ');
  const classes = ['jm-panel-field__control', 'jm-textarea'];
  if (face !== undefined) {
    classes.push(`jm-panel-field__control--${face}`);
  }
  return (
    <div className={required ? 'jm-panel-field jm-panel-field--required' : 'jm-panel-field'}>
      <label className="jm-panel-field__label" htmlFor={id}>
        {label}
      </label>
      <textarea
        id={id}
        ref={textareaRef}
        className={classes.join(' ')}
        rows={rows}
        value={value}
        required={required}
        aria-invalid={problem === undefined ? undefined : true}
        aria-describedby={described === '' ? undefined : described}
        spellCheck={face === 'code' ? false : undefined}
        autoFocus={autoFocus}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {problem !== undefined && (
        <p id={problemId} className="jm-panel-field__problem">
          {problem}
        </p>
      )}
      {hint !== undefined && (
        <p id={hintId} className="jm-panel-field__hint">
          {hint}
        </p>
      )}
    </div>
  );
}

export interface SelectFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Words under the select that explain it, linked to it for screen readers. */
  hint?: string;
  autoFocus?: boolean;
  /** Keeps the label for screen readers only, when the section's heading already says it. */
  hideLabel?: boolean;
  /** The `option` and `optgroup` elements. */
  children: ReactNode;
}

/** A select with its label above it. */
export function SelectField({
  label,
  value,
  onChange,
  hint,
  autoFocus = false,
  hideLabel = false,
  children,
}: SelectFieldProps) {
  const id = useId();
  const hintId = useId();
  return (
    <div className="jm-panel-field">
      <label
        className={hideLabel ? 'jm-panel-field__label jm-visually-hidden' : 'jm-panel-field__label'}
        htmlFor={id}
      >
        {label}
      </label>
      <select
        id={id}
        className="jm-panel-field__control jm-select"
        value={value}
        autoFocus={autoFocus}
        aria-describedby={hint === undefined ? undefined : hintId}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {children}
      </select>
      {hint !== undefined && (
        <p id={hintId} className="jm-panel-field__hint">
          {hint}
        </p>
      )}
    </div>
  );
}

export interface ButtonProps extends Omit<ComponentProps<'button'>, 'type'> {
  /**
   * The design system's kinds (VISUAL-CONTRACT 5.1): `primary` for the one main action, `default`
   * (frosted, with a hairline), `ghost` (text) and `link` (underlined); and `danger` for the button
   * that confirms a delete, or `danger-outline` for one that asks to delete.
   */
  variant?: 'default' | 'primary' | 'ghost' | 'link' | 'danger' | 'danger-outline';
  type?: 'button' | 'submit';
}

/** The shared button classes for each kind (`styles/controls.css`). */
const BUTTON_KINDS: Record<NonNullable<ButtonProps['variant']>, string> = {
  default: 'jm-button--default',
  primary: 'jm-button--primary',
  ghost: 'jm-button--ghost',
  link: 'jm-button--link',
  danger: 'jm-button--default',
  'danger-outline': 'jm-button--default',
};

/**
 * A button. It is a plain button unless it says it submits, so no click sends a form by chance.
 * It carries the shared `jm-button` classes and, for code that styles the panel's buttons, its
 * own `jm-panel-button` ones.
 */
export function Button({ variant = 'default', type = 'button', className, ...rest }: ButtonProps) {
  const classes = ['jm-panel-button'];
  if (variant !== 'default') {
    classes.push(`jm-panel-button--${variant}`);
  }
  classes.push('jm-button', BUTTON_KINDS[variant]);
  if (className !== undefined) {
    classes.push(className);
  }
  return <button type={type} className={classes.join(' ')} {...rest} />;
}

/**
 * The message from a failed send or check, in a live region so it is read out as it appears.
 * Nothing is rendered without a message, so the region is new each time and always announced.
 */
export function FormError({ message }: { message: string | null }) {
  if (message === null || message === '') {
    return null;
  }
  return (
    <p className="jm-panel-error" role="alert">
      {message}
    </p>
  );
}

/**
 * A titled part of the panel, with an `h3`, set off from the part above by a hairline (round 4:
 * no boxes). `action` sits at the right of the heading, as the mock-up's `Add` does.
 */
export function PanelSection({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  const headingId = useId();
  const heading = (
    <h3 id={headingId} className="jm-panel__heading">
      {title}
    </h3>
  );
  return (
    <section className="jm-panel__section" aria-labelledby={headingId}>
      {action === undefined ? (
        heading
      ) : (
        <div className="jm-panel__section-head">
          {heading}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export interface PanelTitleProps {
  children: ReactNode;
  /** A small grey line above the title, such as the lane and stage: "Person · Stay well". */
  kicker?: string;
  /** A grey line under it, such as the type and owner: "Decision · Consultant geriatrician". */
  meta?: string;
  /**
   * Words read before the title but not shown, so the heading still says what it is
   * ("Element: Ask for help") while the panel shows the title alone, as the mock-up does.
   */
  hiddenPrefix?: string;
}

/** The panel's `h2`, naming what it shows, with its kicker and meta lines when it has them. */
export function PanelTitle({ children, kicker, meta, hiddenPrefix }: PanelTitleProps) {
  const title = (
    <h2 className="jm-panel__title">
      {hiddenPrefix !== undefined && <span className="jm-visually-hidden">{hiddenPrefix}</span>}
      {children}
    </h2>
  );
  if (kicker === undefined && meta === undefined) {
    return title;
  }
  return (
    // A plain block, not a `header`: inside the app it would read as a second banner landmark.
    <div className="jm-panel__header">
      {kicker !== undefined && <p className="jm-panel__kicker">{kicker}</p>}
      {title}
      {meta !== undefined && <p className="jm-panel__meta">{meta}</p>}
    </div>
  );
}
