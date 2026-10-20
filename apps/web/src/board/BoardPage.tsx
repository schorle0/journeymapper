import { boardData, officialVersion } from '@journeymapper/model';
import type {
  BoardData,
  BoardDecision,
  BoardMetric,
  Branch,
  GapView,
  Id,
  Investigation,
  WorkspaceState,
} from '@journeymapper/model';
import { Children, Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, ReactNode, Ref } from 'react';

import type { ActionResult, FlowData } from '../decisions/types.js';
import { HealthBadge } from '../details/HealthBadge.js';
import { metricValueText } from '../details/helpers.js';
import { formatDate, verifiedByText } from '../format.js';
import { ConfirmDialog } from '../panel/ConfirmDialog.js';
import type { Focus, Level } from '../view/levels.js';
import { formatUrl } from '../view/url.js';
import type { ViewState } from '../view/view-state.js';
import {
  ageText,
  BOARD_PAGE_TITLE,
  BOARD_TITLE,
  BUSINESS_HEADING,
  dueText,
  FAILED_TEXT,
  GAPS_HEADING,
  gapKindText,
  IN_PROPOSAL_TEXT,
  INVESTIGATING_TEXT,
  INVESTIGATION_STATUS_WORDS,
  INVESTIGATIONS_HEADING,
  isOverdue,
  JOURNEY_LABEL,
  LAST_DECISIONS_HEADING,
  LOADING_TEXT,
  moreGapsText,
  NO_BUSINESS_METRICS_TEXT,
  NO_DUE_TEXT,
  NO_JOURNEYS_TEXT,
  NO_PEOPLE_METRICS_TEXT,
  NO_SUMMARY_TEXT,
  NO_VERSION_TEXT,
  NONE_TEXT,
  OUTCOME_WORDS,
  OVERDUE_TEXT,
  ownerText,
  PEOPLE_HEADING,
  proposalSourceText,
  REMOVE_SUMMARY_LABEL,
  REMOVE_SUMMARY_QUESTION,
  REMOVE_SUMMARY_TITLE,
  REMOVING_SUMMARY_LABEL,
  rolesText,
  SUMMARY_HEADING,
  SYNTHETIC_TEXT,
  targetText,
  TODAY_LABEL,
  versionReleasedText,
  versionText,
  WAITING_HEADING,
  WORKING_GRID_LABEL,
  writtenByText,
} from './words.js';
import './Board.css';

// The board page (DECISION-CONTRACT 6.8): one journey on one page for leaders, with its metrics
// and traffic lights, the top gaps, open investigations, decisions waiting, the last decisions and
// Claude's summary. Every item is a link into the grid, and the page prints on one A4 page.
//
// Presentational: the host (the shell, at "/board?journey=<id>") owns the data and the address
// bar. Everything the page shows comes from the model's `boardData`, called here from the
// workspace, the visible branches and the decision flow, so the page updates the moment any of
// them does.

export interface BoardPageProps {
  /** The workspace: services, journeys, versions and drafts. */
  state: WorkspaceState;
  /** The branches the reader may see, of any journey. Gaps are made of the shared ones. */
  branches: readonly Branch[];
  /** The decision flow (DECISION-CONTRACT 6.1): proposals, decisions, investigations and more. */
  flow: FlowData;
  /** How loading the flow went. The board shows its sections only once it is `ready`. */
  status: 'loading' | 'ready' | 'error';
  /**
   * The journey the URL names. `null`, or one the workspace doesn't have, shows the first journey
   * of the first service: services by name, each one's journeys in their `journeyIds` order.
   */
  journeyId: Id | null;
  /** The current time as an ISO date and time: today's date, ages and overdue dates. */
  now: string;
  /** The journey select: the host puts the journey in its URL. */
  onSelectJourney: (journeyId: Id) => void;
  /** Removes the journey's summary once the person has confirmed. Errors show on the page. */
  onRemoveSummary: (journeyId: Id) => Promise<ActionResult>;
  /**
   * Goes to a link's address in place, keeping the page's store and live connection. A plain
   * click calls it with the link's `href`; without it every link loads the page as a link does.
   * Clicks with a modifier key, such as opening in a new tab, are always the browser's.
   */
  onNavigate?: (href: string) => void;
}

// --- Which journey -------------------------------------------------------------------------------

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** The journeys in the order the fallback walks them: services by name, then their own order. */
function journeyOrder(state: WorkspaceState): Id[] {
  return Object.values(state.services)
    .toSorted((a, b) => compareText(a.name, b.name) || compareText(a.id, b.id))
    .flatMap((service) => service.journeyIds.filter((id) => Object.hasOwn(state.journeys, id)));
}

/** The journey to show: the one asked for if the workspace has it, else the first one. */
function pickJourney(state: WorkspaceState, journeyId: Id | null): Id | null {
  if (journeyId !== null && Object.hasOwn(state.journeys, journeyId)) {
    return journeyId;
  }
  return journeyOrder(state)[0] ?? null;
}

/** A journey's name as the board's heading gives it: the official version's, else the draft's. */
function journeyName(state: WorkspaceState, journeyId: Id): string {
  return (
    officialVersion(state, journeyId)?.snapshot.journey.name ??
    state.journeys[journeyId]?.draft.journey.name ??
    ''
  );
}

// --- Links into the grid -------------------------------------------------------------------------

// The grid's address is the grid's own to format (APP-CONTRACT 7.5), so the board asks `formatUrl`
// for it with a view that holds only what the address carries: the level and the focus.
const VIEW_BASE: Omit<ViewState, 'level' | 'focus'> = {
  selection: null,
  camera: { scale: 1, x: 0, y: 0 },
  viewport: { width: 0, height: 0 },
  transition: null,
};

const NO_FOCUS: Focus = { serviceId: null, journeyId: null, stageId: null, elementId: null };

/** The grid at a level, on a focus: "/?level=3&service=…&journey=…&stage=…&element=…". */
function gridHref(level: Level, focus: Partial<Focus>): string {
  const view: ViewState = { ...VIEW_BASE, level, focus: { ...NO_FOCUS, ...focus } };
  return `/${formatUrl(view)}`;
}

interface Links {
  /** The journey at level 1: where "Working grid" goes back to. */
  journey: string;
  /** A gap's element at level 3, or its stage at level 2 when it has no element. */
  gap: (view: GapView) => string;
  /** The investigation's element at level 3; else its gap's link; else the journey. */
  investigation: (investigation: Investigation, gaps: readonly GapView[]) => string;
}

/**
 * The links for one journey. An element's stage is the one it has in the official version, else in
 * the draft (a gap's stage is the stage of the branches' version, which isn't always the same).
 */
function linksFor(state: WorkspaceState, journeyId: Id): Links {
  const serviceId = state.journeys[journeyId]?.draft.journey.serviceId ?? null;
  const official = officialVersion(state, journeyId);
  const draft = state.journeys[journeyId]?.draft;
  const stageOf = (elementId: Id): Id | undefined =>
    official?.snapshot.elements[elementId]?.stageId ?? draft?.elements[elementId]?.stageId;

  const gap = ({ gap: { elementId, stageId } }: GapView): string =>
    elementId === undefined
      ? gridHref(2, { serviceId, journeyId, stageId })
      : gridHref(3, { serviceId, journeyId, stageId: stageOf(elementId) ?? stageId, elementId });

  return {
    journey: gridHref(1, { serviceId, journeyId }),
    gap,
    investigation: ({ elementId, gapId }, gaps) => {
      const stageId = elementId === undefined ? undefined : stageOf(elementId);
      if (elementId !== undefined && stageId !== undefined) {
        return gridHref(3, { serviceId, journeyId, stageId, elementId });
      }
      const behind = gapId === undefined ? undefined : gaps.find((view) => view.gap.id === gapId);
      return behind === undefined ? gridHref(1, { serviceId, journeyId }) : gap(behind);
    },
  };
}

/** Whether a click is a plain one, which the host handles itself rather than the browser. */
function isPlainClick(event: ReactMouseEvent<HTMLAnchorElement>): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

interface BoardLinkProps {
  href: string;
  className?: string;
  onNavigate: ((href: string) => void) | undefined;
  children: ReactNode;
}

/** A real link, so it opens in a new tab and works without script; a plain click goes in place. */
function BoardLink({ href, className, onNavigate, children }: BoardLinkProps) {
  return (
    <a
      className={className}
      href={href}
      onClick={(event) => {
        if (onNavigate !== undefined && isPlainClick(event)) {
          event.preventDefault();
          onNavigate(href);
        }
      }}
    >
      {children}
    </a>
  );
}

// --- Sections ------------------------------------------------------------------------------------

interface SectionProps {
  heading: string;
  /** Extra classes, such as the summary's full width. */
  className?: string;
  headingRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}

function Section({ heading, className, headingRef, children }: SectionProps) {
  const headingId = useId();
  return (
    <section
      className={className === undefined ? 'jm-board-section' : `jm-board-section ${className}`}
      aria-labelledby={headingId}
    >
      <h2
        ref={headingRef}
        id={headingId}
        className="jm-board-section__heading"
        tabIndex={headingRef === undefined ? undefined : -1}
      >
        {heading}
      </h2>
      {children}
    </section>
  );
}

/** What a list says when it is empty. */
function None({ text = NONE_TEXT }: { text?: string }) {
  return <p className="jm-board-none">{text}</p>;
}

/** One metric: its name, latest value, target and traffic light (a colour, an icon and a word). */
function MetricItem({ metric }: { metric: BoardMetric }) {
  const format = (value: number): string => metricValueText(value, metric.unit);
  return (
    <li className="jm-board-metric">
      <p className="jm-board-metric__name">{metric.name}</p>
      <HealthBadge status={metric.status} />
      <Meta className="jm-board-metric__reading">
        {metric.latest !== undefined && (
          <span className="jm-board-metric__value">{format(metric.latest.value)}</span>
        )}
        <span>{targetText(metric.threshold, format)}</span>
        {metric.synthetic && <span>{SYNTHETIC_TEXT}</span>}
      </Meta>
    </li>
  );
}

function MetricList({ metrics, empty }: { metrics: readonly BoardMetric[]; empty: string }) {
  if (metrics.length === 0) {
    return <None text={empty} />;
  }
  return (
    <ul className="jm-board-list">
      {metrics.map((metric) => (
        <MetricItem key={metric.metricId} metric={metric} />
      ))}
    </ul>
  );
}

/**
 * The small facts under an item's title, in a line, set apart by a dot that is drawn but not read
 * out. A fact that is `false` or `null` isn't there, and leaves no dot behind.
 */
function Meta({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <p className={className === undefined ? 'jm-board-meta' : `jm-board-meta ${className}`}>
      {Children.toArray(children).map((fact, index) => (
        <Fragment key={index}>
          {index > 0 && (
            <>
              {' '}
              <span aria-hidden="true">·</span>{' '}
            </>
          )}
          {fact}
        </Fragment>
      ))}
    </p>
  );
}

interface ListProps {
  onNavigate: ((href: string) => void) | undefined;
}

function GapList({ board, links, onNavigate }: ListProps & { board: BoardData; links: Links }) {
  const { gaps, gapCount } = board;
  return (
    <>
      {gaps.length === 0 ? (
        <None />
      ) : (
        <ul className="jm-board-list">
          {gaps.map((view) => (
            <li key={view.gap.id} className="jm-board-item">
              <div className="jm-board-item__head">
                <BoardLink
                  className="jm-board-item__title"
                  href={links.gap(view)}
                  onNavigate={onNavigate}
                >
                  {view.title}
                </BoardLink>
                {view.proposalIds !== undefined && view.proposalIds.length > 0 && (
                  <span className="jm-board-tag">{IN_PROPOSAL_TEXT}</span>
                )}
                {view.label !== undefined && <span className="jm-board-tag">{view.label}</span>}
              </div>
              <Meta>
                <span>{gapKindText(view.gap.kind, view.gap.branchIds.length)}</span>
                {view.stageName !== '' && <span>{view.stageName}</span>}
                {view.roles.length > 0 && <span>{rolesText(view.roles)}</span>}
              </Meta>
            </li>
          ))}
        </ul>
      )}
      {gapCount > gaps.length && (
        <p className="jm-board-more">{moreGapsText(gapCount - gaps.length)}</p>
      )}
    </>
  );
}

function InvestigationList({
  board,
  links,
  now,
  onNavigate,
}: ListProps & { board: BoardData; links: Links; now: string }) {
  if (board.investigations.length === 0) {
    return <None />;
  }
  return (
    <ul className="jm-board-list">
      {board.investigations.map((investigation) => (
        <li key={investigation.id} className="jm-board-item">
          <BoardLink
            className="jm-board-item__title jm-board-item__title--text"
            href={links.investigation(investigation, board.gaps)}
            onNavigate={onNavigate}
          >
            {investigation.hypothesis}
          </BoardLink>
          <Meta>
            <span>{ownerText(investigation.ownerRole)}</span>
            {investigation.dueAt === undefined && <span>{NO_DUE_TEXT}</span>}
            {investigation.dueAt !== undefined && isOverdue(investigation.dueAt, now) && (
              <span className="jm-board-overdue">{OVERDUE_TEXT}</span>
            )}
            {investigation.dueAt !== undefined && <span>{dueText(investigation.dueAt)}</span>}
            <span className="jm-board-tag">{INVESTIGATION_STATUS_WORDS[investigation.status]}</span>
          </Meta>
        </li>
      ))}
    </ul>
  );
}

function WaitingList({ board, now, onNavigate }: ListProps & { board: BoardData; now: string }) {
  if (board.waiting.length === 0) {
    return <None />;
  }
  return (
    <ul className="jm-board-list">
      {board.waiting.map(({ proposal, state }) => (
        <li key={proposal.id} className="jm-board-item">
          <BoardLink
            className="jm-board-item__title"
            href={`/?proposal=${proposal.id}`}
            onNavigate={onNavigate}
          >
            {proposal.title}
          </BoardLink>
          <Meta>
            <span>{proposalSourceText(proposal.source)}</span>
            <span>{ageText(proposal.createdAt, now)}</span>
            {state === 'investigating' && (
              <span className="jm-board-tag">{INVESTIGATING_TEXT}</span>
            )}
          </Meta>
        </li>
      ))}
    </ul>
  );
}

function DecisionList({
  decisions,
  onNavigate,
}: ListProps & { decisions: readonly BoardDecision[] }) {
  if (decisions.length === 0) {
    return <None />;
  }
  return (
    <ul className="jm-board-list">
      {decisions.map(({ decision, proposalTitle, versionNumber }) => (
        <li key={decision.id} className="jm-board-item">
          <BoardLink
            className="jm-board-item__title"
            href={`/?decision=${decision.id}`}
            onNavigate={onNavigate}
          >
            {proposalTitle}
          </BoardLink>
          <Meta>
            <span className="jm-board-tag">{OUTCOME_WORDS[decision.outcome]}</span>
            <span>{formatDate(decision.decidedAt)}</span>
            {versionNumber !== undefined && <span>{versionText(versionNumber)}</span>}
          </Meta>
        </li>
      ))}
    </ul>
  );
}

// --- The page ------------------------------------------------------------------------------------

export function BoardPage({
  state,
  branches,
  flow,
  status,
  journeyId,
  now,
  onSelectJourney,
  onRemoveSummary,
  onNavigate,
}: BoardPageProps) {
  const shownId = pickJourney(state, journeyId);
  const selectId = useId();

  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<{ journeyId: Id; message: string } | null>(null);
  const summaryHeading = useRef<HTMLHeadingElement>(null);

  // The tab's title says where the person is.
  useEffect(() => {
    const before = document.title;
    document.title = BOARD_PAGE_TITLE;
    return () => {
      document.title = before;
    };
  }, []);

  const result = useMemo(
    () =>
      shownId === null
        ? null
        : boardData({
            state,
            journeyId: shownId,
            branches,
            proposals: flow.proposals,
            decisions: flow.decisions,
            investigations: flow.investigations,
            narrative: flow.narratives.find((narrative) => narrative.journeyId === shownId) ?? null,
            labels: flow.gapLabels,
          }),
    [state, shownId, branches, flow],
  );
  const links = useMemo(
    () => (shownId === null ? null : linksFor(state, shownId)),
    [state, shownId],
  );

  // The select lists the journeys of the shown journey's service, when it has more than one.
  const serviceId = shownId === null ? undefined : state.journeys[shownId]?.draft.journey.serviceId;
  const siblings = useMemo(() => {
    const ids = serviceId === undefined ? undefined : state.services[serviceId]?.journeyIds;
    return (ids ?? []).filter((id) => Object.hasOwn(state.journeys, id));
  }, [state, serviceId]);

  const removeSummary = async (id: Id): Promise<void> => {
    setConfirming(false);
    setRemoveError(null);
    setRemoving(true);
    const outcome = await onRemoveSummary(id);
    setRemoving(false);
    if (!outcome.ok) {
      setRemoveError({ journeyId: id, message: outcome.message });
      return;
    }
    // The button that was here is gone: focus goes to the section that has changed.
    summaryHeading.current?.focus();
  };

  const board = result?.ok === true ? result.board : null;
  const narrative = board?.narrative ?? null;
  const error = removeError?.journeyId === shownId ? removeError.message : null;

  let body: ReactNode;
  if (shownId === null) {
    body = <p className="jm-board-note">{NO_JOURNEYS_TEXT}</p>;
  } else if (result?.ok === false) {
    body = (
      <p className="jm-board-note jm-board-note--error" role="alert">
        {result.error.message}
      </p>
    );
  } else if (status === 'loading') {
    body = (
      <p className="jm-board-note" role="status">
        {LOADING_TEXT}
      </p>
    );
  } else if (status === 'error') {
    body = (
      <p className="jm-board-note jm-board-note--error" role="alert">
        {FAILED_TEXT}
      </p>
    );
  } else if (board !== null && links !== null) {
    body = (
      <div className="jm-board-grid">
        <Section
          heading={SUMMARY_HEADING}
          className="jm-board-section--wide"
          headingRef={summaryHeading}
        >
          {narrative === null ? (
            <None text={NO_SUMMARY_TEXT} />
          ) : (
            <>
              <p className="jm-board-summary">{narrative.text}</p>
              <div className="jm-board-summary__foot">
                <p className="jm-board-summary__by">
                  {writtenByText(verifiedByText(narrative.author), narrative.writtenAt)}
                </p>
                <button
                  type="button"
                  className="jm-board-button"
                  disabled={removing}
                  onClick={() => {
                    setConfirming(true);
                  }}
                >
                  {removing ? REMOVING_SUMMARY_LABEL : REMOVE_SUMMARY_LABEL}
                </button>
              </div>
            </>
          )}
          {error !== null && (
            <p className="jm-board-note jm-board-note--error jm-board-error" role="alert">
              {error}
            </p>
          )}
        </Section>
        <Section heading={PEOPLE_HEADING}>
          <MetricList metrics={board.metrics.person} empty={NO_PEOPLE_METRICS_TEXT} />
        </Section>
        <Section heading={BUSINESS_HEADING}>
          <MetricList metrics={board.metrics.business} empty={NO_BUSINESS_METRICS_TEXT} />
        </Section>
        <div className="jm-board-column">
          <Section heading={GAPS_HEADING}>
            <GapList board={board} links={links} onNavigate={onNavigate} />
          </Section>
          <Section heading={INVESTIGATIONS_HEADING}>
            <InvestigationList board={board} links={links} now={now} onNavigate={onNavigate} />
          </Section>
        </div>
        <div className="jm-board-column">
          <Section heading={WAITING_HEADING}>
            <WaitingList board={board} now={now} onNavigate={onNavigate} />
          </Section>
          <Section heading={LAST_DECISIONS_HEADING}>
            <DecisionList decisions={board.lastDecisions} onNavigate={onNavigate} />
          </Section>
        </div>
      </div>
    );
  }

  const official = board?.official ?? null;
  return (
    <div className="jm-board">
      <header className="jm-board-bar">
        <BoardLink className="jm-board-link" href={links?.journey ?? '/'} onNavigate={onNavigate}>
          {WORKING_GRID_LABEL}
        </BoardLink>
        {shownId !== null && siblings.length > 1 && (
          <div className="jm-board-pick">
            <label className="jm-board-pick__label" htmlFor={selectId}>
              {JOURNEY_LABEL}
            </label>
            <select
              id={selectId}
              className="jm-board-pick__select"
              value={shownId}
              onChange={(event) => {
                onSelectJourney(event.target.value);
              }}
            >
              {siblings.map((id) => (
                <option key={id} value={id}>
                  {journeyName(state, id)}
                </option>
              ))}
            </select>
          </div>
        )}
      </header>
      <main className="jm-board-main">
        <header className="jm-board-head">
          <h1 className="jm-board-head__title">
            {shownId !== null && (
              <span className="jm-board-head__name">
                {board?.journey.name ?? journeyName(state, shownId)}
              </span>
            )}{' '}
            <span className="jm-board-head__page">{BOARD_TITLE}</span>
          </h1>
          <p className="jm-board-head__date">
            <span className="jm-visually-hidden">{TODAY_LABEL}</span>
            <time dateTime={now}>{formatDate(now)}</time>
          </p>
          {shownId !== null && (
            <p className="jm-board-head__version">
              {official === null
                ? NO_VERSION_TEXT
                : versionReleasedText(official.number, official.releasedAt)}
            </p>
          )}
        </header>
        {body}
      </main>
      <ConfirmDialog
        open={confirming}
        title={REMOVE_SUMMARY_TITLE}
        message={REMOVE_SUMMARY_QUESTION}
        confirmLabel={REMOVE_SUMMARY_LABEL}
        onConfirm={() => {
          if (shownId !== null) {
            void removeSummary(shownId);
          }
        }}
        onCancel={() => {
          setConfirming(false);
        }}
      />
    </div>
  );
}
