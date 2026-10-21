import { officialVersion, proposalState, sortProposals } from '@journeymapper/model';
import type {
  Branch,
  Decision,
  GapView,
  Id,
  Investigation,
  Proposal,
  WorkspaceState,
} from '@journeymapper/model';
import { useId } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

import { formatDate } from '../format.js';
import { InvestigationsList } from './InvestigationsList.js';
import {
  ageText,
  conflictsText,
  DECIDED_EMPTY_TEXT,
  DECIDED_TAB,
  DECISIONS_LABEL,
  DECISIONS_TABS_LABEL,
  GONE_JOURNEY_NAME,
  GONE_PROPOSAL_TITLE,
  INVESTIGATING_TEXT,
  INVESTIGATIONS_TAB,
  LOAD_FAILED_TEXT,
  LOADING_TEXT,
  LOOP_TEXT,
  outcomeText,
  rationaleStart,
  sourceText,
  VERSIONS_TAB,
  WAITING_EMPTY_TEXT,
  WAITING_TAB,
} from './panel-words.js';
import { ReleaseForm } from './ReleaseForm.js';
import type { ReleaseInput } from './ReleaseForm.js';
import type { ActionResult, FlowData } from './types.js';
import { VersionsList } from './VersionsList.js';
import './DecisionsPanel.css';

/** The panel's four tabs. */
export type DecisionsTab = 'waiting' | 'decided' | 'versions' | 'investigations';

const TABS: readonly { tab: DecisionsTab; label: string }[] = [
  { tab: 'waiting', label: WAITING_TAB },
  { tab: 'decided', label: DECIDED_TAB },
  { tab: 'versions', label: VERSIONS_TAB },
  { tab: 'investigations', label: INVESTIGATIONS_TAB },
];

/** The tab a key moves to from the tab at `index`, round the ends; `null` for any other key. */
function tabAfterKey(key: string, index: number): number | null {
  switch (key) {
    case 'ArrowRight':
      return (index + 1) % TABS.length;
    case 'ArrowLeft':
      return (index - 1 + TABS.length) % TABS.length;
    case 'Home':
      return 0;
    case 'End':
      return TABS.length - 1;
    default:
      return null;
  }
}

export interface DecisionsPanelProps {
  /** Names the journeys, their versions and their steps. */
  state: WorkspaceState;
  /** The decision flow: every proposal, decision and investigation, for every journey. */
  flow: FlowData;
  /** Whether the flow has loaded. */
  status: 'loading' | 'ready' | 'error';
  /** The branches the person may see, for the roles behind a proposal. */
  branches: readonly Branch[];
  /** The journey on the grid: its versions and its release form. `null` when none is open. */
  focusJourneyId: Id | null;
  /** The time now, for ages and for what is overdue. */
  now: string;
  tab: DecisionsTab;
  onTabChange: (tab: DecisionsTab) => void;
  /** Opens a proposal. */
  onOpenProposal: (id: Id) => void;
  /** Opens a decision. */
  onOpenDecision: (id: Id) => void;
  /** Whether the focus journey's draft has changes the official version doesn't have. */
  hasUnreleased: boolean;
  /** Files a proposal to release the focus journey's draft. The shell opens the new proposal. */
  onFileRelease: (input: ReleaseInput) => Promise<ActionResult>;
  /** Compares two versions, or a version with the draft: `to` is a version's id or `'draft'`. */
  onCompare: (fromVersionId: Id, to: Id) => void;
  /** Moves an investigation to a new status. */
  onSetInvestigationStatus: (id: Id, status: Investigation['status']) => Promise<ActionResult>;
  /** Selects an investigation: the shell goes to its element. */
  onSelectInvestigation: (investigation: Investigation) => void;
  /** The gaps on the official versions, to name the stage of an investigation on a gap. */
  gaps?: readonly GapView[];
  /** Escape inside the panel closes it. */
  onClose?: () => void;
}

/** The name of a journey, as the workspace holds it. */
function journeyName(state: WorkspaceState, journeyId: Id): string {
  return state.journeys[journeyId]?.draft.journey.name ?? GONE_JOURNEY_NAME;
}

/** Newest first: the latest `decidedAt`, then the greatest id. */
function newestFirst(decisions: readonly Decision[]): Decision[] {
  return [...decisions].sort(
    (a, b) =>
      Date.parse(b.decidedAt) - Date.parse(a.decidedAt) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
  );
}

/**
 * One waiting proposal as a button: its title, its journey, where it came from and how long ago,
 * and in words whether it is being investigated and how many conflicts it has.
 */
function WaitingItem({
  proposal,
  state,
  flow,
  branches,
  now,
  onOpen,
}: {
  proposal: Proposal;
  state: WorkspaceState;
  flow: FlowData;
  branches: readonly Branch[];
  now: string;
  onOpen: (id: Id) => void;
}) {
  const investigating =
    proposalState(proposal, flow.decisions, flow.investigations) === 'investigating';
  const conflicts = proposal.impact.conflicts.length;
  return (
    <li>
      <button
        type="button"
        className="jm-waiting-item"
        onClick={() => {
          onOpen(proposal.id);
        }}
      >
        <span className="jm-waiting-item__title">{proposal.title}</span>{' '}
        <span className="jm-waiting-item__meta">{journeyName(state, proposal.journeyId)}</span>{' '}
        <span className="jm-waiting-item__meta">{sourceText(proposal, branches)}</span>{' '}
        <span className="jm-waiting-item__meta">{ageText(proposal.createdAt, now)}</span>
        {(investigating || conflicts > 0) && (
          <>
            {' '}
            <span className="jm-waiting-item__flags">
              {investigating && <span className="jm-flag">{INVESTIGATING_TEXT}</span>}
              {investigating && conflicts > 0 && ' '}
              {conflicts > 0 && <span className="jm-flag">{conflictsText(conflicts)}</span>}
            </span>
          </>
        )}
      </button>
    </li>
  );
}

/**
 * One decision as a button: what it did, its proposal's title, its date, its loop and the start
 * of its rationale.
 */
function DecidedItem({
  decision,
  state,
  flow,
  onOpen,
}: {
  decision: Decision;
  state: WorkspaceState;
  flow: FlowData;
  onOpen: (id: Id) => void;
}) {
  const proposalTitle =
    flow.proposals.find((proposal) => proposal.id === decision.proposalId)?.title ??
    GONE_PROPOSAL_TITLE;
  const versionNumber =
    decision.versionId === undefined ? undefined : state.versions[decision.versionId]?.number;
  return (
    <li>
      <button
        type="button"
        className="jm-decided-item"
        onClick={() => {
          onOpen(decision.id);
        }}
      >
        <span className="jm-decided-item__outcome">
          {outcomeText(decision.outcome, versionNumber)}
        </span>{' '}
        <span className="jm-decided-item__title">{proposalTitle}</span>{' '}
        <span className="jm-decided-item__meta">
          <span>{formatDate(decision.decidedAt)}</span> <span>{LOOP_TEXT[decision.loop]}</span>
        </span>{' '}
        <span className="jm-decided-item__rationale">{rationaleStart(decision.rationale)}</span>
      </button>
    </li>
  );
}

/**
 * The Decisions panel (DECISION-CONTRACT 6.2), in the side panel's place: four tabs, as an ARIA
 * tablist. `Waiting` lists the open proposals of every journey, most branches behind them first,
 * with a form to propose releasing the focus journey's draft when it has unreleased changes;
 * `Decided` lists the decisions, newest first; `Versions` lists the focus journey's versions and
 * compares them; `Investigations` lists every investigation. Every item is a button, or has
 * buttons, that the shell wires. Everything arrives through its props, except each version's
 * exports, which `VersionExports` fetches when they are first opened (DEPTH-CONTRACT 6.4).
 *
 * The tabs follow the ARIA tabs pattern: one tab stop, arrow keys, Home and End move and select.
 * All four tab panels are always there, the hidden ones with `hidden`, so each tab's
 * `aria-controls` names an element that exists and what a person has typed in a form is still
 * there when they come back.
 */
export function DecisionsPanel({
  state,
  flow,
  status,
  branches,
  focusJourneyId,
  now,
  tab,
  onTabChange,
  onOpenProposal,
  onOpenDecision,
  hasUnreleased,
  onFileRelease,
  onCompare,
  onSetInvestigationStatus,
  onSelectInvestigation,
  gaps,
  onClose,
}: DecisionsPanelProps) {
  const baseId = useId();
  const tabId = (which: DecisionsTab) => `${baseId}tab-${which}`;
  const panelId = (which: DecisionsTab) => `${baseId}panel-${which}`;

  const waiting = sortProposals(flow.proposals.filter((proposal) => proposal.status === 'open'));
  const decided = newestFirst(flow.decisions);
  const focusOfficial =
    focusJourneyId === null ? undefined : officialVersion(state, focusJourneyId);

  /** Arrow keys, Home and End select another tab and move focus to it. */
  const onTabKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const next = tabAfterKey(
      event.key,
      TABS.findIndex((item) => item.tab === tab),
    );
    if (next === null) {
      return;
    }
    event.preventDefault();
    const target = TABS[next];
    if (target !== undefined) {
      onTabChange(target.tab);
      document.getElementById(tabId(target.tab))?.focus();
    }
  };

  /** What a list tab shows instead of its list while the flow loads, or when it failed to. */
  const loadNote = (empty: boolean) => {
    if (status === 'loading') {
      return <p className="jm-decisions__note">{LOADING_TEXT}</p>;
    }
    return status === 'error' && empty ? (
      <p className="jm-decisions__note">{LOAD_FAILED_TEXT}</p>
    ) : null;
  };

  const waitingNote = loadNote(waiting.length === 0);
  const decidedNote = loadNote(decided.length === 0);
  const investigationsNote = loadNote(flow.investigations.length === 0);

  return (
    <aside
      className="jm-decisions"
      aria-label={DECISIONS_LABEL}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented && onClose !== undefined) {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <h2 className="jm-decisions__title">{DECISIONS_LABEL}</h2>
      <div
        className="jm-decisions__tabs"
        role="tablist"
        aria-label={DECISIONS_TABS_LABEL}
        onKeyDown={onTabKey}
      >
        {TABS.map((item) => (
          <button
            key={item.tab}
            id={tabId(item.tab)}
            type="button"
            role="tab"
            className="jm-decisions__tab"
            aria-selected={tab === item.tab}
            aria-controls={panelId(item.tab)}
            tabIndex={tab === item.tab ? 0 : -1}
            onClick={() => {
              onTabChange(item.tab);
            }}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div
        id={panelId('waiting')}
        className="jm-decisions__panel"
        role="tabpanel"
        aria-labelledby={tabId('waiting')}
        tabIndex={0}
        hidden={tab !== 'waiting'}
      >
        {hasUnreleased && focusJourneyId !== null && focusOfficial !== undefined && (
          // Another journey is another form: what was typed doesn't carry over.
          <ReleaseForm
            key={focusJourneyId}
            journeyId={focusJourneyId}
            journeyName={journeyName(state, focusJourneyId)}
            versionNumber={focusOfficial.number}
            onFileRelease={onFileRelease}
          />
        )}
        {waitingNote ??
          (waiting.length === 0 ? (
            <p className="jm-decisions__note">{WAITING_EMPTY_TEXT}</p>
          ) : (
            <ul className="jm-decisions__list">
              {waiting.map((proposal) => (
                <WaitingItem
                  key={proposal.id}
                  proposal={proposal}
                  state={state}
                  flow={flow}
                  branches={branches}
                  now={now}
                  onOpen={onOpenProposal}
                />
              ))}
            </ul>
          ))}
      </div>
      <div
        id={panelId('decided')}
        className="jm-decisions__panel"
        role="tabpanel"
        aria-labelledby={tabId('decided')}
        tabIndex={0}
        hidden={tab !== 'decided'}
      >
        {decidedNote ??
          (decided.length === 0 ? (
            <p className="jm-decisions__note">{DECIDED_EMPTY_TEXT}</p>
          ) : (
            <ul className="jm-decisions__list">
              {decided.map((decision) => (
                <DecidedItem
                  key={decision.id}
                  decision={decision}
                  state={state}
                  flow={flow}
                  onOpen={onOpenDecision}
                />
              ))}
            </ul>
          ))}
      </div>
      <div
        id={panelId('versions')}
        className="jm-decisions__panel"
        role="tabpanel"
        aria-labelledby={tabId('versions')}
        tabIndex={0}
        hidden={tab !== 'versions'}
      >
        {status === 'loading' ? (
          <p className="jm-decisions__note">{LOADING_TEXT}</p>
        ) : (
          <VersionsList
            state={state}
            journeyId={focusJourneyId}
            decisions={flow.decisions}
            proposals={flow.proposals}
            onOpenDecision={onOpenDecision}
            onCompare={onCompare}
          />
        )}
      </div>
      <div
        id={panelId('investigations')}
        className="jm-decisions__panel"
        role="tabpanel"
        aria-labelledby={tabId('investigations')}
        tabIndex={0}
        hidden={tab !== 'investigations'}
      >
        {investigationsNote ?? (
          <InvestigationsList
            investigations={flow.investigations}
            state={state}
            now={now}
            gaps={gaps}
            onSetStatus={onSetInvestigationStatus}
            onSelect={onSelectInvestigation}
          />
        )}
      </div>
    </aside>
  );
}
