import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Suggestion, WorkspaceState } from '@journeymapper/model';

import { ConfirmDialog } from '../panel';
import { Button, FormError } from '../panel/controls';
import {
  acceptLines,
  reviewBase,
  reviewPreview,
  reviewProblems,
  setAll,
  toggleLine,
} from './review';
import type { Review } from './review';
import {
  acceptLabel,
  alsoTickedText,
  alsoUntickedText,
  BACK_LABEL,
  cantApplyText,
  fallbackLineText,
  JOURNEY_GONE_TEXT,
  LINES_LEGEND,
  NOTHING_TICKED_REASON,
  PROBLEMS_REASON,
  REJECT_LABEL,
  REJECT_MESSAGE,
  REJECT_TITLE,
  REQUEST_FAILED_TEXT,
  REVIEW_LABEL,
  SELECT_ALL_LABEL,
  SELECT_NONE_LABEL,
  SOURCE_SUMMARY,
  suggestedByText,
  suggestionTitle,
} from './words';
import './SuggestionPanel.css';

/** What accepting or rejecting answers: done, or why it failed, in the server's own words. */
export type ReviewActionResult = { ok: true } | { ok: false; message: string };

export interface SuggestionReviewProps {
  suggestion: Suggestion;
  /** The workspace the suggestion is reviewed against. */
  state: WorkspaceState;
  /** Which lines are ticked and which is hovered; the shell owns it (see `startReview`). */
  review: Review;
  onChange: (review: Review) => void;
  /** Back to the inbox. */
  onBack: () => void;
  /** Accepts the lines at these 0-based positions. */
  onAccept: (lines: number[]) => Promise<ReviewActionResult>;
  /** Rejects the whole suggestion; the panel has already asked the person to confirm. */
  onReject: () => Promise<ReviewActionResult>;
}

/**
 * One suggestion's review (MCP contract 8.3), shown in the side panel's place: who wrote it,
 * what it worked from, and its lines as checkboxes. Ticking a line also ticks or unticks the
 * lines that go with it (`toggleLine`), hovering or focusing one marks it on the canvas, and a
 * line the model can't apply says why and stops the accept. Accepting and rejecting go through
 * `onAccept` and `onReject`; the shell does the rest.
 */
export function SuggestionReview({
  suggestion,
  state,
  review,
  onChange,
  onBack,
  onAccept,
  onReject,
}: SuggestionReviewProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const ids = useId();
  const reasonId = `${ids}-reason`;
  const rejectButton = useRef<HTMLButtonElement>(null);
  // A second click can land before the disabled buttons have rendered.
  const inFlight = useRef(false);
  // Disabling the button that was clicked takes the focus away; it goes back when the call ends.
  const refocus = useRef<HTMLElement | null>(null);

  const base = useMemo(() => reviewBase(state, suggestion), [state, suggestion]);
  // The preview depends on the ticks alone, so pointing at a line doesn't work it out again.
  const { selected } = review;
  const preview = useMemo(
    () =>
      reviewPreview(state, suggestion, { suggestionId: suggestion.id, selected, hovered: null })
        ?.preview ?? null,
    [state, suggestion, selected],
  );

  useEffect(() => {
    if (!busy && refocus.current !== null) {
      refocus.current.focus();
      refocus.current = null;
    }
  }, [busy]);

  const problems = preview === null ? [] : reviewProblems(preview);
  const problemOf = new Map(problems.map((problem) => [problem.index, problem.message]));
  const tickedCount = acceptLines(review).length;
  const reason =
    tickedCount === 0 ? NOTHING_TICKED_REASON : problems.length > 0 ? PROBLEMS_REASON : null;
  const sourceText = suggestion.sourceText;
  const title = suggestionTitle(suggestion, state);

  /** Runs one call to the server with the panel marked busy, and shows why it failed. */
  async function run(
    action: () => Promise<ReviewActionResult>,
    returnFocusTo: HTMLElement | null,
  ): Promise<void> {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    refocus.current = returnFocusTo;
    setBusy(true);
    setError(null);
    let result: ReviewActionResult;
    try {
      result = await action();
    } catch (thrown) {
      result = {
        ok: false,
        message:
          thrown instanceof Error && thrown.message !== '' ? thrown.message : REQUEST_FAILED_TEXT,
      };
    }
    inFlight.current = false;
    if (!result.ok) {
      setError(result.message);
    }
    setBusy(false);
  }

  function point(index: number | null): void {
    if (review.hovered !== index) {
      onChange({ ...review, hovered: index });
    }
  }

  function leave(index: number): void {
    if (review.hovered === index) {
      onChange({ ...review, hovered: null });
    }
  }

  function toggle(index: number): void {
    if (base === null) {
      return;
    }
    const result = toggleLine(suggestion, base, review, index);
    const count = result.alsoChanged.length;
    setAnnouncement(
      count === 0
        ? ''
        : result.review.selected[index] === true
          ? alsoTickedText(count)
          : alsoUntickedText(count),
    );
    onChange(result.review);
  }

  function tickAll(value: boolean): void {
    setAnnouncement('');
    onChange(setAll(review, value));
  }

  return (
    <aside className="jm-suggestions" aria-label={REVIEW_LABEL} aria-busy={busy ? true : undefined}>
      <Button
        className="jm-suggestions__back"
        disabled={busy}
        onClick={() => {
          onBack();
        }}
      >
        {BACK_LABEL}
      </Button>

      <div className="jm-suggestions__heading">
        <h2 className="jm-suggestions__title">{title}</h2>
        <p className="jm-suggestions__note">
          {suggestedByText(suggestion.source, suggestion.createdAt)}
        </p>
      </div>

      {sourceText !== undefined && sourceText.trim() !== '' && (
        <details className="jm-suggestions__source">
          <summary>{SOURCE_SUMMARY}</summary>
          <p className="jm-suggestions__source-text">{sourceText}</p>
        </details>
      )}

      {base === null ? (
        <p className="jm-suggestions__note">{JOURNEY_GONE_TEXT}</p>
      ) : (
        <>
          <div className="jm-suggestions__row">
            <Button
              disabled={busy}
              onClick={() => {
                tickAll(true);
              }}
            >
              {SELECT_ALL_LABEL}
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                tickAll(false);
              }}
            >
              {SELECT_NONE_LABEL}
            </Button>
          </div>

          <fieldset className="jm-suggestions__lines" disabled={busy}>
            <legend className="jm-visually-hidden">{LINES_LEGEND}</legend>
            <ul className="jm-suggestions__list">
              {suggestion.commands.map((_command, index) => {
                const message = problemOf.get(index);
                const problemId = `${ids}-problem-${index}`;
                return (
                  <li
                    key={index}
                    className="jm-suggestion-line"
                    onMouseEnter={() => {
                      point(index);
                    }}
                    onMouseLeave={() => {
                      leave(index);
                    }}
                  >
                    <label className="jm-suggestion-line__label">
                      <input
                        type="checkbox"
                        className="jm-suggestion-line__box"
                        checked={review.selected[index] === true}
                        aria-describedby={message === undefined ? undefined : problemId}
                        onChange={() => {
                          toggle(index);
                        }}
                        onFocus={() => {
                          point(index);
                        }}
                        onBlur={() => {
                          leave(index);
                        }}
                      />
                      <span>{suggestion.summary[index] ?? fallbackLineText(index)}</span>
                    </label>
                    {message !== undefined && (
                      <p id={problemId} className="jm-suggestion-line__problem">
                        {cantApplyText(message)}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </fieldset>
        </>
      )}

      <div className="jm-suggestions__footer">
        <p className="jm-suggestions__announcement" role="status" aria-live="polite">
          {announcement}
        </p>
        <FormError message={error} />
        <div className="jm-suggestions__row">
          {base !== null && (
            <Button
              variant="primary"
              disabled={busy || reason !== null}
              aria-describedby={reason === null ? undefined : reasonId}
              onClick={(event) => {
                void run(() => onAccept(acceptLines(review)), event.currentTarget);
              }}
            >
              {acceptLabel(tickedCount)}
            </Button>
          )}
          <Button
            ref={rejectButton}
            variant="danger-outline"
            disabled={busy}
            onClick={() => {
              setConfirming(true);
            }}
          >
            {REJECT_LABEL}
          </Button>
        </div>
        {base !== null && reason !== null && (
          <p id={reasonId} className="jm-suggestions__reason">
            {reason}
          </p>
        )}
      </div>

      <ConfirmDialog
        open={confirming}
        title={REJECT_TITLE}
        message={REJECT_MESSAGE}
        confirmLabel={REJECT_LABEL}
        onConfirm={() => {
          // The dialog closes now: its busy words are about deleting, and the panel itself shows
          // that the call is in flight and what went wrong.
          setConfirming(false);
          void run(onReject, rejectButton.current);
        }}
        onCancel={() => {
          setConfirming(false);
        }}
      />
    </aside>
  );
}
