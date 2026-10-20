import { useId } from 'react';
import type { ReactNode } from 'react';

import type { AccountProblems } from './branches.js';
import {
  ACCOUNT_HEADING,
  ROLE_HINT,
  ROLE_LABEL,
  SAVE_ACCOUNT_LABEL,
  SAVING_LABEL,
  TEXT_HINT,
  TEXT_LABEL,
} from './words.js';

// "Tell us how it really works" (BRANCH-CONTRACT 6.2): the person's role and their account, saved
// as a pending branch for Claude to structure. The page owns the values and the checks; this form
// shows them, each problem under its field and tied to it, so a screen reader hears it with the
// field once the page moves focus there.

export interface AccountFormProps {
  role: string;
  text: string;
  onRole: (role: string) => void;
  onText: (text: string) => void;
  /** What stopped the last attempt to save, under each field. */
  problems: AccountProblems;
  saving: boolean;
  onSave: () => void;
  /** The section's messages. */
  messages: ReactNode;
}

/** A field's hint and problem, as `aria-describedby` lists them. */
function describedBy(hintId: string, problemId: string, problem: string | undefined): string {
  return problem === undefined ? hintId : `${hintId} ${problemId}`;
}

export function AccountForm({
  role,
  text,
  onRole,
  onText,
  problems,
  saving,
  onSave,
  messages,
}: AccountFormProps) {
  const headingId = useId();
  const roleId = useId();
  const roleHintId = useId();
  const roleProblemId = useId();
  const textId = useId();
  const textHintId = useId();
  const textProblemId = useId();

  return (
    <section className="jm-mystep-section" aria-labelledby={headingId}>
      <h2 id={headingId} className="jm-mystep-section__heading">
        {ACCOUNT_HEADING}
      </h2>
      <form
        className="jm-mystep-form"
        aria-labelledby={headingId}
        // The page checks the fields itself and says what is wrong in words, under each one.
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onSave();
        }}
      >
        <div className="jm-mystep-field">
          <label className="jm-mystep-field__label" htmlFor={roleId}>
            {ROLE_LABEL}
          </label>
          <p id={roleHintId} className="jm-mystep-hint">
            {ROLE_HINT}
          </p>
          <input
            id={roleId}
            className="jm-mystep-field__control jm-mystep-target"
            type="text"
            value={role}
            required
            autoComplete="organization-title"
            aria-invalid={problems.role === undefined ? undefined : true}
            aria-describedby={describedBy(roleHintId, roleProblemId, problems.role)}
            data-focus="account-role"
            onChange={(event) => {
              onRole(event.target.value);
            }}
          />
          {problems.role !== undefined && (
            <p id={roleProblemId} className="jm-mystep-field__problem">
              {problems.role}
            </p>
          )}
        </div>
        <div className="jm-mystep-field">
          <label className="jm-mystep-field__label" htmlFor={textId}>
            {TEXT_LABEL}
          </label>
          <p id={textHintId} className="jm-mystep-hint">
            {TEXT_HINT}
          </p>
          <textarea
            id={textId}
            className="jm-mystep-field__control jm-mystep-field__control--long jm-mystep-target"
            rows={10}
            value={text}
            required
            aria-invalid={problems.text === undefined ? undefined : true}
            aria-describedby={describedBy(textHintId, textProblemId, problems.text)}
            data-focus="account-text"
            onChange={(event) => {
              onText(event.target.value);
            }}
          />
          {problems.text !== undefined && (
            <p id={textProblemId} className="jm-mystep-field__problem">
              {problems.text}
            </p>
          )}
        </div>
        <div className="jm-mystep-actions">
          <button
            type="submit"
            className="jm-mystep-button jm-mystep-button--primary jm-mystep-target"
            disabled={saving}
          >
            {saving ? SAVING_LABEL : SAVE_ACCOUNT_LABEL}
          </button>
        </div>
      </form>
      {messages}
    </section>
  );
}
