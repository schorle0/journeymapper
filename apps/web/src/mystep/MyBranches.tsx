import type { Branch, Id, WorkspaceState } from '@journeymapper/model';
import { useId, useMemo } from 'react';
import type { ReactNode } from 'react';

import { formatDate } from '../format.js';
import { branchPreview, canPreview } from './branches.js';
import { PreviewCanvas } from './PreviewCanvas.js';
import { adjustOnGridHref } from './url.js';
import {
  ACCOUNT_TEXT_SUMMARY,
  ADJUST_LABEL,
  BRANCHES_HEADING,
  BRANCHES_LOADING_TEXT,
  branchAboutText,
  CHANGES_HEADING,
  CLOSE_PREVIEW_LABEL,
  DISCARD_LABEL,
  NO_BRANCHES_TEXT,
  NO_CHANGES_TEXT,
  OPEN_PREVIEW_LABEL,
  previewHeading,
  previewHint,
  SAVE_PRIVATELY_LABEL,
  SHARE_LABEL,
  STATUS_WORDS,
  WAITING_NOTE,
  WORKING_LABEL,
} from './words.js';

// My branches (BRANCH-CONTRACT 6.2): the person's own branches on the picked journey, newest
// first, each with its status in words. A pending account shows what was written and how to ask
// Claude to structure it; a draft or private branch opens its preview right under it: the stage
// at level 2 with the overlay, the summary lines, and the actions.

/** What the page is doing to a branch, so its buttons wait. */
export type BranchAction = 'save' | 'share' | 'discard';

export interface BranchPreviewProps {
  state: WorkspaceState;
  branch: Branch;
  /** The DOM id of the preview, which its toggle controls. */
  id: string;
  now: string;
  /** Whether the screen is wide enough to adjust the branch on the grid (900 px and wider). */
  wide: boolean;
  busy: BranchAction | null;
  onSave: () => void;
  onShare: () => void;
  onDiscard: () => void;
  messages: ReactNode;
}

/** A branch's preview: the overlay on one stage, what changes in words, and what to do next. */
export function BranchPreview({
  state,
  branch,
  id,
  now,
  wide,
  busy,
  onSave,
  onShare,
  onDiscard,
  messages,
}: BranchPreviewProps) {
  const headingId = useId();
  const hintId = useId();
  const changesId = useId();
  const result = useMemo(() => branchPreview(state, branch), [state, branch]);
  const serviceId = state.journeys[branch.journeyId]?.draft.journey.serviceId ?? null;
  const preview = result.ok ? result.preview : null;
  const stageName =
    preview === null || preview.stageId === null
      ? null
      : (preview.overlay.display.stages[preview.stageId]?.name ?? null);

  return (
    <section id={id} className="jm-mystep-preview" aria-labelledby={headingId}>
      <h3
        id={headingId}
        className="jm-mystep-preview__heading"
        tabIndex={-1}
        data-focus={`preview:${branch.id}`}
      >
        {previewHeading(preview?.version.number ?? 1)}
      </h3>
      {!result.ok ? (
        <p className="jm-mystep-problem" role="alert">
          {result.message}
        </p>
      ) : (
        <>
          {stageName !== null && (
            <p id={hintId} className="jm-mystep-hint">
              {previewHint(stageName)}
            </p>
          )}
          {serviceId !== null && result.preview.stageId !== null && (
            <div className="jm-mystep-preview__canvas">
              <PreviewCanvas
                display={result.preview.display}
                marks={result.preview.marks}
                serviceId={serviceId}
                journeyId={branch.journeyId}
                stageId={result.preview.stageId}
                now={now}
              />
            </div>
          )}
          <h4 id={changesId} className="jm-mystep-preview__subheading">
            {CHANGES_HEADING}
          </h4>
          {result.preview.lines.length === 0 ? (
            <p className="jm-mystep-text">{NO_CHANGES_TEXT}</p>
          ) : (
            <ol className="jm-mystep-lines" aria-labelledby={changesId}>
              {result.preview.lines.map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ol>
          )}
        </>
      )}
      <details className="jm-mystep-said">
        <summary className="jm-mystep-said__summary jm-mystep-target">
          {ACCOUNT_TEXT_SUMMARY}
        </summary>
        <p className="jm-mystep-said__text">{branch.account.text}</p>
      </details>
      <div className="jm-mystep-actions">
        {branch.status === 'draft' && (
          <button
            type="button"
            className="jm-mystep-button jm-mystep-button--primary jm-mystep-target"
            disabled={busy !== null}
            onClick={onSave}
          >
            {busy === 'save' ? WORKING_LABEL : SAVE_PRIVATELY_LABEL}
          </button>
        )}
        <button
          type="button"
          className={
            branch.status === 'private'
              ? 'jm-mystep-button jm-mystep-button--primary jm-mystep-target'
              : 'jm-mystep-button jm-mystep-target'
          }
          disabled={busy !== null}
          onClick={onShare}
        >
          {busy === 'share' ? WORKING_LABEL : SHARE_LABEL}
        </button>
        <button
          type="button"
          className="jm-mystep-button jm-mystep-button--danger jm-mystep-target"
          disabled={busy !== null}
          onClick={onDiscard}
        >
          {busy === 'discard' ? WORKING_LABEL : DISCARD_LABEL}
        </button>
        {wide && serviceId !== null && (
          <a
            className="jm-mystep-link jm-mystep-target"
            href={adjustOnGridHref(serviceId, branch.journeyId, branch.id)}
          >
            {ADJUST_LABEL}
          </a>
        )}
      </div>
      {messages}
    </section>
  );
}

export interface MyBranchesProps {
  /** The official version's snapshot holds the stage names the accounts point at. */
  stageNames: ReadonlyMap<Id, string>;
  status: 'loading' | 'ready' | 'error';
  /** The person's own branches on the picked journey, newest first. */
  branches: readonly Branch[];
  /** The branch whose preview is open. */
  openId: Id | null;
  onToggle: (branch: Branch) => void;
  /** The preview, drawn under its branch. */
  renderPreview: (branch: Branch, id: string) => ReactNode;
  /** The section's messages. */
  messages: ReactNode;
}

/** One branch in the list. */
function BranchItem({
  branch,
  stageName,
  open,
  onToggle,
  renderPreview,
}: {
  branch: Branch;
  stageName: string | null;
  open: boolean;
  onToggle: (branch: Branch) => void;
  renderPreview: (branch: Branch, id: string) => ReactNode;
}) {
  const aboutId = useId();
  const previewId = useId();
  return (
    <li className="jm-mystep-branch" data-branch={branch.id}>
      <div className="jm-mystep-branch__head">
        <span className={`jm-mystep-status jm-mystep-status--${branch.status}`}>
          {STATUS_WORDS[branch.status]}
        </span>
        <span className="jm-mystep-branch__date">{formatDate(branch.createdAt)}</span>
      </div>
      <p id={aboutId} className="jm-mystep-branch__about">
        {branchAboutText(stageName, branch.authorRole)}
      </p>
      {branch.status === 'pending' && (
        <>
          <p className="jm-mystep-branch__text">{branch.account.text}</p>
          <p className="jm-mystep-hint">{WAITING_NOTE}</p>
        </>
      )}
      {canPreview(branch) && (
        <>
          <div className="jm-mystep-actions">
            <button
              type="button"
              className="jm-mystep-button jm-mystep-target"
              aria-expanded={open}
              aria-controls={open ? previewId : undefined}
              aria-describedby={aboutId}
              data-focus={`toggle:${branch.id}`}
              onClick={() => {
                onToggle(branch);
              }}
            >
              {open ? CLOSE_PREVIEW_LABEL : OPEN_PREVIEW_LABEL}
            </button>
          </div>
          {open && renderPreview(branch, previewId)}
        </>
      )}
    </li>
  );
}

/** "My branches": the person's own branches on the journey, each with what it can do. */
export function MyBranches({
  stageNames,
  status,
  branches,
  openId,
  onToggle,
  renderPreview,
  messages,
}: MyBranchesProps) {
  const headingId = useId();
  return (
    <section className="jm-mystep-section" aria-labelledby={headingId}>
      <h2 id={headingId} className="jm-mystep-section__heading">
        {BRANCHES_HEADING}
      </h2>
      {status === 'loading' ? (
        <p className="jm-mystep-text" role="status">
          {BRANCHES_LOADING_TEXT}
        </p>
      ) : branches.length === 0 ? (
        <p className="jm-mystep-text" tabIndex={-1} data-focus="branches">
          {NO_BRANCHES_TEXT}
        </p>
      ) : (
        <ul
          className="jm-mystep-branches"
          aria-labelledby={headingId}
          tabIndex={-1}
          data-focus="branches"
        >
          {branches.map((branch) => (
            <BranchItem
              key={branch.id}
              branch={branch}
              stageName={
                branch.account.stageId === undefined
                  ? null
                  : (stageNames.get(branch.account.stageId) ?? null)
              }
              open={openId === branch.id}
              onToggle={onToggle}
              renderPreview={renderPreview}
            />
          ))}
        </ul>
      )}
      {messages}
    </section>
  );
}
