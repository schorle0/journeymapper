import type { Id } from '@journeymapper/model';
import { useId, useRef, useState } from 'react';
import type { SubmitEvent } from 'react';

import { Button, FormError, TextField } from '../panel/controls.js';
import {
  DEFAULT_RELEASE_TITLE,
  FILE_FAILED_TEXT,
  FILE_PROPOSAL_LABEL,
  FILING_LABEL,
  RELEASE_HEADING,
  releaseIntroText,
  TITLE_BLANK_TEXT,
  TITLE_LABEL,
  TITLE_MAX_LENGTH,
  TITLE_TOO_LONG_TEXT,
  WHY_BLANK_TEXT,
  WHY_LABEL,
} from './panel-words.js';
import type { ActionResult } from './types.js';
import './DecisionsPanel.css';

/** What filing a proposal to release the draft sends: no commands, since the draft is the change. */
export interface ReleaseInput {
  journeyId: Id;
  title: string;
  rationale: string;
}

export interface ReleaseFormProps {
  /** The journey whose draft would be released. */
  journeyId: Id;
  journeyName: string;
  /** The official version the draft's changes aren't in. */
  versionNumber: number;
  /** Files the proposal. The shell opens the new proposal once it is filed. */
  onFileRelease: (input: ReleaseInput) => Promise<ActionResult>;
}

/** What is wrong with each field, until the person changes it. */
interface Problems {
  title?: string;
  why?: string;
}

/**
 * "Propose releasing the draft" (DECISION-CONTRACT 6.2): a title (prefilled) and why, filed as a
 * proposal for the person to decide on later. A blank or over-long title and a blank reason are
 * said in words under their field and send nothing. A failed send shows the server's message and
 * keeps what was typed; a successful one empties the form and does nothing else.
 */
export function ReleaseForm({
  journeyId,
  journeyName,
  versionNumber,
  onFileRelease,
}: ReleaseFormProps) {
  const headingId = useId();
  const whyId = useId();
  const [title, setTitle] = useState(DEFAULT_RELEASE_TITLE);
  const [why, setWhy] = useState('');
  const [problems, setProblems] = useState<Problems>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A second submit can land before the disabled button has rendered.
  const inFlight = useRef(false);

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (inFlight.current) {
      return;
    }
    const trimmedTitle = title.trim();
    const rationale = why.trim();
    const found: Problems = {};
    if (trimmedTitle === '') {
      found.title = TITLE_BLANK_TEXT;
    } else if (trimmedTitle.length > TITLE_MAX_LENGTH) {
      found.title = TITLE_TOO_LONG_TEXT;
    }
    if (rationale === '') {
      found.why = WHY_BLANK_TEXT;
    }
    setProblems(found);
    setError(null);
    if (found.title !== undefined || found.why !== undefined) {
      return;
    }

    inFlight.current = true;
    setBusy(true);
    let result: ActionResult;
    try {
      result = await onFileRelease({ journeyId, title: trimmedTitle, rationale });
    } catch (thrown) {
      result = { ok: false, message: thrown instanceof Error ? thrown.message : FILE_FAILED_TEXT };
    }
    inFlight.current = false;
    setBusy(false);
    if (result.ok) {
      setTitle(DEFAULT_RELEASE_TITLE);
      setWhy('');
    } else {
      setError(result.message);
    }
  }

  return (
    <form
      className="jm-release-form"
      aria-labelledby={headingId}
      // The form checks the fields itself and says what is wrong in words, under each one.
      noValidate
      onSubmit={(event) => {
        void submit(event);
      }}
    >
      <h3 id={headingId} className="jm-release-form__heading">
        {RELEASE_HEADING}
      </h3>
      <p className="jm-release-form__intro">{releaseIntroText(journeyName, versionNumber)}</p>
      <TextField
        label={TITLE_LABEL}
        value={title}
        onChange={(value) => {
          setTitle(value);
          setProblems((before) => ({ ...before, title: undefined }));
          setError(null);
        }}
        required
        invalid={problems.title !== undefined}
      />
      <FormError message={problems.title ?? null} />
      <div className="jm-panel-field jm-panel-field--required">
        <label className="jm-panel-field__label" htmlFor={whyId}>
          {WHY_LABEL}
        </label>
        <textarea
          id={whyId}
          className="jm-panel-field__control"
          rows={4}
          value={why}
          required
          aria-invalid={problems.why === undefined ? undefined : true}
          onChange={(event) => {
            setWhy(event.target.value);
            setProblems((before) => ({ ...before, why: undefined }));
            setError(null);
          }}
        />
      </div>
      <FormError message={problems.why ?? null} />
      <FormError message={error} />
      <div className="jm-release-form__actions">
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? FILING_LABEL : FILE_PROPOSAL_LABEL}
        </Button>
      </div>
    </form>
  );
}
