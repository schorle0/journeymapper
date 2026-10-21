import { journeyVersions } from '@journeymapper/model';
import type { Decision, Id, Proposal, Version, WorkspaceState } from '@journeymapper/model';
import { useId, useState } from 'react';
import type { SubmitEvent } from 'react';

import { formatDate } from '../format.js';
import { Button, SelectField } from '../panel/controls.js';
import {
  COMPARE_FROM_LABEL,
  COMPARE_HEADING,
  COMPARE_LABEL,
  COMPARE_SAME_TEXT,
  COMPARE_TO_LABEL,
  DRAFT_LABEL,
  mergedText,
  NO_JOURNEY_TEXT,
  NO_VERSIONS_TEXT,
  RELEASED_WITHOUT_DECISION_TEXT,
  SHOW_CHANGES_LABEL,
  versionText,
} from './panel-words.js';
import { VersionExports } from './VersionExports.js';
import './DecisionsPanel.css';

export interface VersionsListProps {
  state: WorkspaceState;
  /** The journey whose versions to show; `null` when no journey is open. */
  journeyId: Id | null;
  /** Every decision and proposal, to say which decision released a version and what it merged. */
  decisions: readonly Decision[];
  proposals: readonly Proposal[];
  /** Opens a decision. */
  onOpenDecision: (id: Id) => void;
  /** Compares two versions, or a version with the draft: `to` is a version's id or `'draft'`. */
  onCompare: (fromVersionId: Id, to: Id) => void;
}

/**
 * One version: its number, date and note, the decision that released it, Show changes, and its
 * Exports.
 */
function VersionItem({
  version,
  previous,
  decisions,
  proposals,
  onOpenDecision,
  onCompare,
}: {
  version: Version;
  /** The version before this one, when there is one. */
  previous: Version | undefined;
  decisions: readonly Decision[];
  proposals: readonly Proposal[];
  onOpenDecision: (id: Id) => void;
  onCompare: (fromVersionId: Id, to: Id) => void;
}) {
  const titleId = useId();
  const { decisionId } = version;
  const decision =
    decisionId === undefined ? undefined : decisions.find((entry) => entry.id === decisionId);
  const proposalTitle =
    decision === undefined
      ? undefined
      : proposals.find((proposal) => proposal.id === decision.proposalId)?.title;
  return (
    <li className="jm-version-item">
      <span className="jm-version-item__heading">
        <span id={titleId} className="jm-version-item__title">
          {versionText(version.number)}
        </span>{' '}
        <span className="jm-version-item__meta">{formatDate(version.releasedAt)}</span>
      </span>
      <p className="jm-version-item__note">{version.note}</p>
      {decisionId === undefined ? (
        <p className="jm-version-item__meta">{RELEASED_WITHOUT_DECISION_TEXT}</p>
      ) : (
        <button
          type="button"
          className="jm-version-item__decision"
          onClick={() => {
            onOpenDecision(decisionId);
          }}
        >
          {mergedText(proposalTitle)}
        </button>
      )}
      {previous !== undefined && (
        <div className="jm-version-item__actions">
          <Button
            aria-describedby={titleId}
            onClick={() => {
              onCompare(previous.id, version.id);
            }}
          >
            {SHOW_CHANGES_LABEL}
          </Button>
        </div>
      )}
      <VersionExports versionId={version.id} describedBy={titleId} />
    </li>
  );
}

/**
 * Compare: two selects and a button. `From` offers every version and `To` every version and the
 * draft. They start at the previous and the latest version (with only one version, at it and the
 * draft), and until the person picks one they keep following the latest versions as they come.
 */
function CompareForm({
  versions,
  latest,
  onCompare,
}: {
  /** Every version of the journey, oldest first. */
  versions: readonly Version[];
  latest: Version;
  onCompare: (fromVersionId: Id, to: Id) => void;
}) {
  const headingId = useId();
  const noteId = useId();
  const [pickedFrom, setPickedFrom] = useState<string | null>(null);
  const [pickedTo, setPickedTo] = useState<string | null>(null);

  const ids = new Set(versions.map((version) => version.id));
  const previous = versions.at(-2);
  const from = pickedFrom !== null && ids.has(pickedFrom) ? pickedFrom : (previous ?? latest).id;
  const defaultTo = previous === undefined ? 'draft' : latest.id;
  const to =
    pickedTo !== null && (pickedTo === 'draft' || ids.has(pickedTo)) ? pickedTo : defaultTo;
  const same = from === to;

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    if (!same) {
      onCompare(from, to);
    }
  }

  return (
    <form className="jm-compare" aria-labelledby={headingId} onSubmit={submit}>
      <h3 id={headingId} className="jm-decisions__heading">
        {COMPARE_HEADING}
      </h3>
      <SelectField label={COMPARE_FROM_LABEL} value={from} onChange={setPickedFrom}>
        {versions.map((version) => (
          <option key={version.id} value={version.id}>
            {versionText(version.number)}
          </option>
        ))}
      </SelectField>
      <SelectField label={COMPARE_TO_LABEL} value={to} onChange={setPickedTo}>
        {versions.map((version) => (
          <option key={version.id} value={version.id}>
            {versionText(version.number)}
          </option>
        ))}
        <option value="draft">{DRAFT_LABEL}</option>
      </SelectField>
      {same && (
        <p id={noteId} className="jm-decisions__note">
          {COMPARE_SAME_TEXT}
        </p>
      )}
      <div className="jm-compare__actions">
        <Button
          type="submit"
          variant="primary"
          disabled={same}
          aria-describedby={same ? noteId : undefined}
        >
          {COMPARE_LABEL}
        </Button>
      </div>
    </form>
  );
}

/**
 * The Versions tab (DECISION-CONTRACT 6.4): the journey's versions, newest first, each with the
 * decision that released it (version 1 has none), Show changes, which compares it with the one
 * before, and Exports (DEPTH-CONTRACT 6.4); and below them Compare, for any two versions or a
 * version and the draft. Everything arrives through its props, except a version's export files,
 * which Exports fetches itself the first time a person opens it.
 */
export function VersionsList({
  state,
  journeyId,
  decisions,
  proposals,
  onOpenDecision,
  onCompare,
}: VersionsListProps) {
  if (journeyId === null) {
    return <p className="jm-decisions__note">{NO_JOURNEY_TEXT}</p>;
  }
  const versions = journeyVersions(state, journeyId);
  const latest = versions.at(-1);
  if (latest === undefined) {
    return <p className="jm-decisions__note">{NO_VERSIONS_TEXT}</p>;
  }
  const newestFirst = versions
    .map((version, index) => ({ version, previous: versions[index - 1] }))
    .reverse();
  return (
    <>
      <ul className="jm-decisions__list">
        {newestFirst.map(({ version, previous }) => (
          <VersionItem
            key={version.id}
            version={version}
            previous={previous}
            decisions={decisions}
            proposals={proposals}
            onOpenDecision={onOpenDecision}
            onCompare={onCompare}
          />
        ))}
      </ul>
      {/* Another journey is another form: its picks don't carry over. */}
      <CompareForm key={journeyId} versions={versions} latest={latest} onCompare={onCompare} />
    </>
  );
}
