import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode, Ref } from 'react';
import type {
  Branch,
  Decision,
  Id,
  Investigation,
  Proposal,
  ProposalReview,
  WorkspaceState,
} from '@journeymapper/model';

import { EvidenceList } from '../details';
import { ConfirmDialog } from '../panel';
import { Button, FormError } from '../panel/controls';
import { DecideForm, FormField } from './DecideForm';
import {
  baseSnapshotOf,
  branchesBehind,
  decidedLines,
  decidedSourceLines,
  draftOf,
  editPatch,
  editProblems,
  evidenceOf,
  impactWords,
  journeyNameOf,
  linesGoingWith,
  sourceLines,
  sourceText,
  standingOf,
  wholeDaysBetween,
} from './proposal-model';
import type { EditProblems, ImpactWords } from './proposal-model';
import {
  ACCOUNTS_HEADING,
  ACCOUNTS_MISSING_TEXT,
  AGENTS_LABEL,
  BACK_LABEL,
  CANCEL_LABEL,
  CHANGES_HEADING,
  checksAfterText,
  CONFLICT_MARK,
  CONFLICTS_HEADING,
  EDIT_LABEL,
  EVIDENCE_HEADING,
  filedText,
  lineNumberText,
  LINES_HEADING,
  listText,
  NO_EVIDENCE_TEXT,
  NO_LINES_TEXT,
  numberedLineText,
  OPEN_DECISION_LABEL,
  outcomesText,
  PROPOSAL_LABEL,
  RATIONALE_LABEL,
  RELEASED_HEADING,
  releasedWithText,
  removeConfirmLabel,
  removedText,
  REMOVE_LINE_LABEL,
  removeMessage,
  removeTitle,
  REQUEST_FAILED_TEXT,
  REVIEW_FAILED_TEXT,
  ROLES_LABEL,
  SAVE_LABEL,
  SAVED_TEXT,
  SAVING_LABEL,
  STAGES_LABEL,
  standingText,
  STEPS_LABEL,
  TITLE_LABEL,
  WHY_HEADING,
} from './proposal-words';
import type { ActionResult, DecideInput } from './types';
import './ProposalView.css';

export interface ProposalViewProps {
  /** The workspace as it is now: the journey's name, draft and evidence, and the versions. */
  state: WorkspaceState;
  proposal: Proposal;
  /**
   * `proposalReview(state, proposal, now)`'s review: what the view shows of an open proposal
   * comes from it. `null` when the review failed; then `reviewError` says why.
   */
  review: ProposalReview | null;
  /** The message of the review's error, shown in place of what the review would show. */
  reviewError?: string;
  /** The branches the person can see: the accounts behind a branches proposal come from them. */
  branches: readonly Branch[];
  /** Every decision and investigation: how the proposal stands, and its last decision. */
  decisions: readonly Decision[];
  investigations: readonly Investigation[];
  /** The time now, for how long ago the proposal was filed. */
  now: string;
  /** Back to the Decisions panel. */
  onBack: () => void;
  /** Saves a new title, rationale or both, trimmed; only what changed is sent. */
  onEdit: (patch: { title?: string; rationale?: string }) => Promise<ActionResult>;
  /**
   * Removes the lines at these 0-based positions, ascending: the line the person chose and every
   * line that needs it, as the confirmation said.
   */
  onRemoveLines: (lines: number[]) => Promise<ActionResult>;
  /** Decides on the proposal; the decide form has checked the fields, and asked first for a merge. */
  onDecide: (input: DecideInput) => Promise<ActionResult>;
  /** Opens a decision in the panel: the proposal's last one, for a decided or investigated proposal. */
  onOpenDecision: (id: Id) => void;
  /** While another action is in flight in the app: every control that sends is disabled. */
  busy?: boolean;
}

export interface SectionProps {
  title: string;
  /** A control beside the heading, such as Edit. */
  action?: ReactNode;
  /** For a heading the focus can be put on. */
  headingRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}

/** A part of the view with its `h3`, named by it. The decision view uses it too. */
export function Section({ title, action, headingRef, children }: SectionProps) {
  const headingId = useId();
  return (
    <section className="jm-proposal__section" aria-labelledby={headingId}>
      <div className="jm-proposal__section-head">
        <h3
          id={headingId}
          ref={headingRef}
          className="jm-proposal__section-heading"
          tabIndex={headingRef === undefined ? undefined : -1}
        >
          {title}
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * What it changes, in words: the lists, each "None" when empty, with a line for each step whose
 * sources change after the steps (CONTEXT-CONTRACT 2.3), and the checks after it.
 */
function ImpactList({ words, sources }: { words: ImpactWords; sources: readonly string[] }) {
  const { warnings } = words;
  return (
    <>
      <ul className="jm-proposal__impact">
        <li>{listText(STAGES_LABEL, words.stages)}</li>
        <li>{listText(STEPS_LABEL, words.steps)}</li>
        {sources.map((line, index) => (
          <li key={index}>{line}</li>
        ))}
        <li>{listText(ROLES_LABEL, words.roles)}</li>
        <li>{listText(AGENTS_LABEL, words.agents)}</li>
        <li>
          {outcomesText(words.outcomes.length)}
          {words.outcomes.length > 0 && (
            <ul className="jm-proposal__bullets">
              {words.outcomes.map((statement, index) => (
                <li key={index}>{statement}</li>
              ))}
            </ul>
          )}
        </li>
      </ul>
      {warnings.length === 0 ? (
        <p className="jm-proposal__checks-none">{checksAfterText(0)}</p>
      ) : (
        <details className="jm-proposal__disclosure">
          <summary>{checksAfterText(warnings.length)}</summary>
          <ul className="jm-proposal__bullets">
            {warnings.map((message, index) => (
              <li key={index}>{message}</li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

/** A line as the view lists it. */
interface ViewLine {
  index: number;
  text: string;
  conflict?: { message: string };
}

/**
 * One proposal in the side panel's place (DECISION-CONTRACT 6.3), top to bottom: its title,
 * journey, source and age, and for a decided or investigated one how it stands with a link to
 * its last decision; why, with `Edit`; its evidence and the accounts behind it; what it changes;
 * its conflicts; the draft's changes released with it; its lines, each with `Remove line`; and
 * the decide form.
 *
 * Everything about an open proposal comes from its `review`, so what the person sees is what a
 * merge does. A decided proposal is shown as it was decided: its stored impact and its lines as
 * written, with nothing to edit, remove or decide, since replaying it on today's draft would only
 * show it conflicting with itself.
 */
export function ProposalView({
  state,
  proposal,
  review,
  reviewError,
  branches,
  decisions,
  investigations,
  now,
  onBack,
  onEdit,
  onRemoveLines,
  onDecide,
  onOpenDecision,
  busy = false,
}: ProposalViewProps) {
  const [working, setWorking] = useState<'edit' | 'remove' | 'decide' | null>(null);
  const [editing, setEditing] = useState<{ title: string; rationale: string } | null>(null);
  const [problems, setProblems] = useState<EditProblems>({});
  const [editError, setEditError] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [confirmingRemove, setConfirmingRemove] = useState<{
    index: number;
    removed: number[];
  } | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const ids = useId();
  const panel = useRef<HTMLElement>(null);
  const editForm = useRef<HTMLFormElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const linesHeading = useRef<HTMLHeadingElement>(null);
  // A second click can land before the disabled buttons have rendered.
  const inFlight = useRef(false);
  // Where the focus goes next, tried after each render until the target can take it: a button
  // disabled while a call is in flight takes it once the call ends.
  const focusNext = useRef<(() => HTMLElement | null) | null>(null);

  useEffect(() => {
    const find = focusNext.current;
    if (find === null) {
      return;
    }
    const target = find();
    if (target === null) {
      focusNext.current = null;
    } else if (!target.matches(':disabled')) {
      target.focus();
      focusNext.current = null;
    }
  });

  const open = proposal.status === 'open';
  // A decided proposal shows no review (see above).
  const live = open ? review : null;
  const draft = draftOf(state, proposal.journeyId);
  const standing = standingOf(state, proposal, decisions, investigations);
  const evidence = evidenceOf(state, proposal);
  const behind = branchesBehind(proposal, branches);
  const disabled = busy || working !== null;
  // A proposal decided elsewhere while it was being edited is no longer editable.
  const edit = open ? editing : null;
  const lastDecision = standing?.decision;

  let words: ImpactWords | null = null;
  let sources: string[] = [];
  let lines: ViewLine[] | null = null;
  if (live !== null) {
    words = impactWords(
      live.impact,
      draft === null ? [live.after, live.base.snapshot] : [live.after, draft, live.base.snapshot],
    );
    // What the next version does to the draft's sources, as the impact is what it does to the draft.
    sources = sourceLines(draft ?? live.base.snapshot, live.after);
    lines = live.lines;
  } else if (!open) {
    const base = baseSnapshotOf(state, proposal);
    words = impactWords(
      proposal.impact,
      [draft, base].filter((snapshot) => snapshot !== null),
    );
    sources = decidedSourceLines(state, proposal);
    lines = decidedLines(state, proposal).map((text, index) => ({ index, text }));
  }
  const conflicted = live?.lines.filter((line) => line.conflict !== undefined) ?? [];

  /** All the Remove line buttons, in line order. */
  function removeButtons(): HTMLButtonElement[] {
    return Array.from(
      panel.current?.querySelectorAll<HTMLButtonElement>('.jm-proposal-line__remove') ?? [],
    );
  }

  /** Runs one call to the server with the view marked busy, then hands its answer on. */
  async function run(
    kind: 'edit' | 'remove',
    action: () => Promise<ActionResult>,
    done: (result: ActionResult) => void,
  ): Promise<void> {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setWorking(kind);
    setAnnouncement('');
    let result: ActionResult;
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
    setWorking(null);
    done(result);
  }

  // --- Editing the title and rationale ---------------------------------------------------------

  function startEdit(): void {
    setEditing({ title: proposal.title, rationale: proposal.rationale });
    setProblems({});
    setEditError(null);
    focusNext.current = () => editForm.current?.querySelector('input') ?? null;
  }

  function stopEdit(): void {
    setEditing(null);
    setProblems({});
    setEditError(null);
    focusNext.current = () => editButton.current;
  }

  function save(): void {
    if (edit === null || disabled) {
      return;
    }
    const found = editProblems(edit.title, edit.rationale);
    setProblems(found);
    setEditError(null);
    if (Object.keys(found).length > 0) {
      focusNext.current = () =>
        editForm.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? null;
      return;
    }
    const patch = editPatch(proposal, edit.title, edit.rationale);
    if (Object.keys(patch).length === 0) {
      // Nothing changed, so there is nothing to send.
      stopEdit();
      return;
    }
    void run(
      'edit',
      () => onEdit(patch),
      (result) => {
        if (result.ok) {
          stopEdit();
          setAnnouncement(SAVED_TEXT);
        } else {
          setEditError(result.message);
          focusNext.current = () => saveButton.current;
        }
      },
    );
  }

  // --- Removing lines --------------------------------------------------------------------------

  function remove(index: number, removed: number[]): void {
    setRemoveError(null);
    void run(
      'remove',
      () => onRemoveLines(removed),
      (result) => {
        if (result.ok) {
          setAnnouncement(removedText(removed.length));
          // To the line that took its place, or the last line, or the heading when none is left.
          focusNext.current = () => {
            const buttons = removeButtons();
            return buttons[Math.min(index, buttons.length - 1)] ?? linesHeading.current;
          };
        } else {
          setRemoveError(result.message);
          focusNext.current = () => removeButtons()[index] ?? linesHeading.current;
        }
      },
    );
  }

  /** Removes a line nobody needs straight away, and asks first when others go with it. */
  function askRemove(index: number): void {
    if (live === null || disabled) {
      return;
    }
    const removed = linesGoingWith(live.base.snapshot, proposal.commands, index);
    if (removed.length > 1) {
      setConfirmingRemove({ index, removed });
    } else {
      remove(index, removed);
    }
  }

  async function decide(input: DecideInput): Promise<ActionResult> {
    setWorking('decide');
    setAnnouncement('');
    try {
      return await onDecide(input);
    } finally {
      setWorking(null);
    }
  }

  const dependants =
    confirmingRemove === null
      ? []
      : confirmingRemove.removed.filter((line) => line !== confirmingRemove.index);

  return (
    <aside
      ref={panel}
      className="jm-proposal"
      aria-label={PROPOSAL_LABEL}
      aria-busy={working === null ? undefined : true}
    >
      <Button
        className="jm-proposal__back"
        disabled={working !== null}
        onClick={() => {
          onBack();
        }}
      >
        {BACK_LABEL}
      </Button>

      <div className="jm-proposal__heading">
        <h2 className="jm-proposal__title">{proposal.title}</h2>
        <p className="jm-proposal__meta">{journeyNameOf(state, proposal.journeyId)}</p>
        <p className="jm-proposal__meta">{sourceText(proposal, branches)}</p>
        <p className="jm-proposal__meta">
          {filedText(proposal.createdAt, wholeDaysBetween(proposal.createdAt, now))}
        </p>
      </div>

      {standing !== null && (
        <div className="jm-proposal__standing">
          <p className="jm-proposal__standing-text">
            {standingText(standing.state, standing.versionNumber)}
          </p>
          {lastDecision !== undefined && (
            <Button
              onClick={() => {
                onOpenDecision(lastDecision.id);
              }}
            >
              {OPEN_DECISION_LABEL}
            </Button>
          )}
        </div>
      )}

      {open && review === null && (
        <p className="jm-proposal__problem">
          {reviewError === undefined || reviewError === '' ? REVIEW_FAILED_TEXT : reviewError}
        </p>
      )}

      <Section
        title={WHY_HEADING}
        action={
          open && edit === null ? (
            <Button ref={editButton} disabled={disabled} onClick={startEdit}>
              {EDIT_LABEL}
            </Button>
          ) : undefined
        }
      >
        {edit !== null ? (
          <form
            ref={editForm}
            className="jm-proposal__edit"
            // The view checks the fields itself and says what is wrong in words, under each one.
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            <FormField
              label={TITLE_LABEL}
              value={edit.title}
              onChange={(title) => {
                setEditing({ ...edit, title });
              }}
              required
              disabled={disabled}
              problem={problems.title}
            />
            <FormField
              label={RATIONALE_LABEL}
              value={edit.rationale}
              onChange={(rationale) => {
                setEditing({ ...edit, rationale });
              }}
              multiline
              rows={8}
              required
              disabled={disabled}
              problem={problems.rationale}
            />
            <FormError message={editError} />
            <div className="jm-proposal__row">
              <Button ref={saveButton} type="submit" variant="primary" disabled={disabled}>
                {working === 'edit' ? SAVING_LABEL : SAVE_LABEL}
              </Button>
              <Button disabled={disabled} onClick={stopEdit}>
                {CANCEL_LABEL}
              </Button>
            </div>
          </form>
        ) : (
          <p className="jm-proposal__text">{proposal.rationale}</p>
        )}
      </Section>

      <Section title={EVIDENCE_HEADING}>
        {evidence.length === 0 ? (
          <p className="jm-proposal__note">{NO_EVIDENCE_TEXT}</p>
        ) : (
          <EvidenceList evidence={evidence} />
        )}
      </Section>

      {proposal.source.kind === 'branches' && (
        <Section title={ACCOUNTS_HEADING}>
          {behind.length === 0 ? (
            <p className="jm-proposal__note">{ACCOUNTS_MISSING_TEXT}</p>
          ) : (
            <ul className="jm-proposal__list">
              {behind.map((branch) => (
                <li key={branch.id}>
                  <details className="jm-proposal__disclosure">
                    <summary>{branch.authorRole}</summary>
                    <p className="jm-proposal__text jm-proposal__account">{branch.account.text}</p>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      {words !== null && (
        <Section title={CHANGES_HEADING}>
          <ImpactList words={words} sources={sources} />
        </Section>
      )}

      {conflicted.length > 0 && (
        <Section title={CONFLICTS_HEADING}>
          <ul className="jm-proposal__list">
            {conflicted.map((line) => (
              <li key={line.index} className="jm-proposal__conflict">
                <p className="jm-proposal__conflict-line">
                  {numberedLineText(line.index, line.text)}
                </p>
                <p className="jm-proposal__conflict-message">{line.conflict?.message}</p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {live !== null && live.unreleased.length > 0 && (
        <Section title={RELEASED_HEADING}>
          <p className="jm-proposal__note">
            {releasedWithText(live.unreleased.length, live.official.number)}
          </p>
          <ul className="jm-proposal__bullets">
            {live.unreleased.map((text, index) => (
              <li key={index}>{text}</li>
            ))}
          </ul>
        </Section>
      )}

      {lines !== null && (
        <Section title={LINES_HEADING} headingRef={linesHeading}>
          {lines.length === 0 ? (
            <p className="jm-proposal__note">{NO_LINES_TEXT}</p>
          ) : (
            <ol className="jm-proposal__lines">
              {lines.map((line) => {
                const textId = `${ids}-line-${line.index}`;
                return (
                  <li key={line.index} className="jm-proposal-line">
                    <p id={textId} className="jm-proposal-line__text">
                      <span className="jm-proposal-line__number">{lineNumberText(line.index)}</span>{' '}
                      {line.text}
                    </p>
                    {/* Only an open proposal's lines, from its review, conflict or go. */}
                    {live !== null && (
                      <div className="jm-proposal-line__actions">
                        {line.conflict !== undefined && (
                          <span className="jm-proposal-line__conflict">{CONFLICT_MARK}</span>
                        )}
                        <Button
                          className="jm-proposal-line__remove"
                          disabled={disabled}
                          aria-describedby={textId}
                          onClick={() => {
                            askRemove(line.index);
                          }}
                        >
                          {REMOVE_LINE_LABEL}
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
          <FormError message={removeError} />
        </Section>
      )}

      {live !== null && (
        <DecideForm
          proposal={proposal}
          review={live}
          draft={draft}
          onDecide={decide}
          busy={busy || working === 'edit' || working === 'remove'}
        />
      )}

      <p className="jm-proposal__announcement" role="status" aria-live="polite">
        {announcement}
      </p>

      <ConfirmDialog
        open={confirmingRemove !== null}
        title={removeTitle(dependants.length)}
        message={confirmingRemove === null ? '' : removeMessage(confirmingRemove.index, dependants)}
        confirmLabel={removeConfirmLabel(confirmingRemove?.removed.length ?? 0)}
        onConfirm={() => {
          // The dialog closes now: its busy words are about deleting, and the view itself shows
          // that the call is in flight and what went wrong.
          setConfirmingRemove(null);
          if (confirmingRemove !== null) {
            remove(confirmingRemove.index, confirmingRemove.removed);
          }
        }}
        onCancel={() => {
          setConfirmingRemove(null);
        }}
      />
    </aside>
  );
}
