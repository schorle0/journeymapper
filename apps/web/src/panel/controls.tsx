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
  autoFocus = false,
  inputRef,
}: TextFieldProps) {
  const id = useId();
  const problemId = useId();
  return (
    <div className={required ? 'jm-panel-field jm-panel-field--required' : 'jm-panel-field'}>
      <label className="jm-panel-field__label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        ref={inputRef}
        className="jm-panel-field__control"
        type="text"
        value={value}
        required={required}
        aria-invalid={invalid || problem !== undefined ? true : undefined}
        aria-describedby={problem === undefined ? undefined : problemId}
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
    </div>
  );
}

export interface TextAreaFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  rows?: number;
}

/** A multi-line text field with its label above it. */
export function TextAreaField({ label, value, onChange, rows = 4 }: TextAreaFieldProps) {
  const id = useId();
  return (
    <div className="jm-panel-field">
      <label className="jm-panel-field__label" htmlFor={id}>
        {label}
      </label>
      <textarea
        id={id}
        className="jm-panel-field__control"
        rows={rows}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </div>
  );
}

export interface SelectFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Words under the select that explain it, linked to it for screen readers. */
  hint?: string;
  /** The `option` and `optgroup` elements. */
  children: ReactNode;
}

/** A select with its label above it. */
export function SelectField({ label, value, onChange, hint, children }: SelectFieldProps) {
  const id = useId();
  const hintId = useId();
  return (
    <div className="jm-panel-field">
      <label className="jm-panel-field__label" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        className="jm-panel-field__control"
        value={value}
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
  variant?: 'default' | 'primary' | 'danger' | 'danger-outline';
  type?: 'button' | 'submit';
}

/** A button. It is a plain button unless it says it submits, so no click sends a form by chance. */
export function Button({ variant = 'default', type = 'button', className, ...rest }: ButtonProps) {
  const classes = ['jm-panel-button'];
  if (variant !== 'default') {
    classes.push(`jm-panel-button--${variant}`);
  }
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

/** A titled part of the panel, with an `h3`. */
export function PanelSection({ title, children }: { title: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <section className="jm-panel__section" aria-labelledby={headingId}>
      <h3 id={headingId} className="jm-panel__heading">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** The panel's `h2`, naming what it shows. */
export function PanelTitle({ children }: { children: ReactNode }) {
  return <h2 className="jm-panel__title">{children}</h2>;
}
