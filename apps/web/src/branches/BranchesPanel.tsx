import type { Branch, GapView, Id, WorkspaceState } from '@journeymapper/model';
import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';

import { InvestigationForm } from '../decisions/InvestigationForm.js';
import type { ActionResult, InvestigationInput } from '../decisions/types.js';
import { formatDate } from '../format.js';
import { Button } from '../panel/controls.js';
import { groupByLabel, groupByStage, isOwnBranch } from './modes.js';
import type { JourneyGaps } from './modes.js';
import {
  aboutText,
  BRANCHES_AND_GAPS,
  BRANCHES_LABEL,
  BRANCHES_TAB,
  changesText,
  GAPS_EMPTY_TEXT,
  GAPS_TAB,
  gapKindText,
  GONE_JOURNEY_NAME,
  IN_PROPOSAL_TEXT,
  LOAD_FAILED_TEXT,
  LOADING_TEXT,
  OPEN_INVESTIGATION_LABEL,
  OPENED_INVESTIGATION_TEXT,
  READY_TEXT,
  rolesText,
  SHARED_EMPTY_TEXT,
  SHARED_HEADING,
  stageText,
  STATUS_TEXT,
  YOURS_EMPTY_TEXT,
  YOURS_HEADING,
} from './words.js';
import './BranchesPanel.css';

/** The panel's two tabs. */
export type BranchesTab = 'branches' | 'gaps';

const TABS: readonly { tab: BranchesTab; label: string }[] = [
  { tab: 'branches', label: BRANCHES_TAB },
  { tab: 'gaps', label: GAPS_TAB },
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

export interface BranchesPanelProps {
  /** Names the journeys the branches are for. */
  state: WorkspaceState;
  /** The branches the person may see, newest first, and whether they have loaded. */
  status: 'loading' | 'ready' | 'error';
  branches: readonly Branch[];
  /** The gaps on each journey's official version, for the journeys that have any. */
  gaps: readonly JourneyGaps[];
  tab: BranchesTab;
  onTab: (tab: BranchesTab) => void;
  /** The branch the grid shows, marked as the current item. */
  shownBranchId: Id | null;
  /** Shows a branch over its version. */
  onOpenBranch: (id: Id) => void;
  /** Shows a gap: its first branch over the version, at its element or stage. */
  onOpenGap: (gap: GapView) => void;
  /**
   * Opens a proposal: what `In a proposal` on a gap does (DECISION-CONTRACT 6.5), with the first
   * proposal the gap is in. Without it that is plain text.
   */
  onOpenProposal?: (id: Id) => void;
  /**
   * Opens an investigation from a gap (DECISION-CONTRACT 6.5): each gap gets `Open an
   * investigation`, which opens the form below it. Without it, gaps have no such button.
   */
  onOpenInvestigation?: (input: InvestigationInput) => Promise<ActionResult>;
  /** Escape inside the panel closes it. */
  onClose: () => void;
}

/** One branch as a button: its role, its status (yours), its date and changes, and its journey. */
function BranchItem({
  branch,
  state,
  current,
  onOpen,
}: {
  branch: Branch;
  state: WorkspaceState;
  current: boolean;
  onOpen: (id: Id) => void;
}) {
  const journeyName = state.journeys[branch.journeyId]?.draft.journey.name ?? GONE_JOURNEY_NAME;
  return (
    <li>
      <button
        type="button"
        className="jm-branch-item"
        aria-current={current ? 'true' : undefined}
        onClick={() => {
          onOpen(branch.id);
        }}
      >
        <span className="jm-branch-item__title">{branch.authorRole}</span>{' '}
        <span className="jm-branch-item__meta">
          {isOwnBranch(branch) && <span>{STATUS_TEXT[branch.status]}</span>}{' '}
          <span>{formatDate(branch.createdAt)}</span>{' '}
          <span>{changesText(branch.commands.length)}</span>
        </span>{' '}
        <span className="jm-branch-item__meta">{journeyName}</span>
      </button>
    </li>
  );
}

/** One of the Branches tab's two lists, with its heading, or its empty state. */
function BranchList({
  heading,
  empty,
  branches,
  state,
  shownBranchId,
  onOpen,
}: {
  heading: string;
  empty: string;
  branches: readonly Branch[];
  state: WorkspaceState;
  shownBranchId: Id | null;
  onOpen: (id: Id) => void;
}) {
  return (
    <div className="jm-branches__group">
      <h3 className="jm-branches__heading">{heading}</h3>
      {branches.length === 0 ? (
        <p className="jm-branches__note">{empty}</p>
      ) : (
        <ul className="jm-branches__list">
          {branches.map((branch) => (
            <BranchItem
              key={branch.id}
              branch={branch}
              state={state}
              current={branch.id === shownBranchId}
              onOpen={onOpen}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/** What a gap's item needs in order to open an investigation from it. */
interface GapInvestigation {
  /** Whether the form is showing below the gap. */
  open: boolean;
  /** Whether an investigation was just opened from this gap. */
  opened: boolean;
  onStart: () => void;
  onCancel: () => void;
  onSubmit: (input: InvestigationInput) => Promise<ActionResult>;
}

/**
 * One gap: a button that shows it, with its title, its kind and count in words, its roles and
 * the threshold; and below it what the person can do about it. `In a proposal` says the gap is in
 * an open proposal (a button when the shell can open one), and `Open an investigation` opens the
 * form right here, one gap at a time. A gap that is in a proposal doesn't say it is ready for one.
 * Under a label, where no stage heading does, the gap names its stage.
 */
function GapItem({
  view,
  showStage,
  onOpen,
  onOpenProposal,
  investigation,
}: {
  view: GapView;
  showStage: boolean;
  onOpen: (gap: GapView) => void;
  onOpenProposal: ((id: Id) => void) | undefined;
  investigation: GapInvestigation | undefined;
}) {
  const titleId = useId();
  const investigate = useRef<HTMLButtonElement>(null);
  const proposalId = view.proposalIds?.[0];
  const open = investigation?.open === true;
  const hasActions = proposalId !== undefined || investigation !== undefined;

  // When the form closes, by Cancel or by opening the investigation, the focus it had goes back to
  // the button that opened it, unless the person has moved on to something else.
  const wasOpen = useRef(open);
  useEffect(() => {
    const { activeElement } = document;
    if (wasOpen.current && !open && (activeElement === null || activeElement === document.body)) {
      investigate.current?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  return (
    <li className="jm-gap">
      <button
        type="button"
        className="jm-gap-item"
        onClick={() => {
          onOpen(view);
        }}
      >
        <span id={hasActions ? titleId : undefined} className="jm-gap-item__title">
          {view.title}
        </span>{' '}
        {showStage && view.stageName !== '' && (
          <>
            <span className="jm-gap-item__stage">{stageText(view.stageName)}</span>{' '}
          </>
        )}
        <span className="jm-gap-item__kind">
          {gapKindText(view.gap.kind, view.gap.branchIds.length)}
        </span>{' '}
        <span className="jm-gap-item__roles">{rolesText(view.roles)}</span>
        {view.reachedThreshold && proposalId === undefined && (
          <>
            {' '}
            <span className="jm-gap-item__ready">{READY_TEXT}</span>
          </>
        )}
      </button>
      {hasActions && (
        <div className="jm-gap__actions">
          {proposalId !== undefined &&
            (onOpenProposal === undefined ? (
              <span className="jm-gap__flag">{IN_PROPOSAL_TEXT}</span>
            ) : (
              <Button
                aria-describedby={titleId}
                onClick={() => {
                  onOpenProposal(proposalId);
                }}
              >
                {IN_PROPOSAL_TEXT}
              </Button>
            ))}
          {investigation !== undefined && (
            <Button ref={investigate} aria-describedby={titleId} onClick={investigation.onStart}>
              {OPEN_INVESTIGATION_LABEL}
            </Button>
          )}
        </div>
      )}
      {open && (
        <InvestigationForm
          journeyId={view.gap.journeyId}
          gapId={view.gap.id}
          elementId={view.gap.elementId}
          context={aboutText(view.title, view.stageName)}
          onSubmit={investigation.onSubmit}
          onCancel={investigation.onCancel}
        />
      )}
      {/* A live region, there from the moment the form opens, so what it says is read out. */}
      {investigation !== undefined && (investigation.open || investigation.opened) && (
        <p className="jm-gap__status" role="status" aria-live="polite">
          {investigation.opened ? OPENED_INVESTIGATION_TEXT : ''}
        </p>
      )}
    </li>
  );
}

/** A stage's gaps, or a label's (D33), under their heading. */
function GapSection({
  heading,
  label,
  children,
}: {
  heading: string;
  /** Whether the heading is a label rather than a stage. */
  label: boolean;
  children: ReactNode;
}) {
  return (
    <div className={label ? 'jm-branches__stage jm-branches__label' : 'jm-branches__stage'}>
      <h4 className={label ? 'jm-branches__label-heading' : 'jm-branches__subheading'}>
        {heading}
      </h4>
      <ul className="jm-branches__list">{children}</ul>
    </div>
  );
}

/**
 * The Gaps tab: each journey's gaps. Those with a label (D33) come first, grouped under it in the
 * order their first gap comes, each saying its stage; then those without, grouped by stage. Each
 * gap offers what the shell wired: its proposal and an investigation opened right below it, one
 * form at a time.
 */
function GapLists({
  gaps,
  onOpen,
  onOpenProposal,
  onOpenInvestigation,
}: {
  gaps: readonly JourneyGaps[];
  onOpen: (gap: GapView) => void;
  onOpenProposal: ((id: Id) => void) | undefined;
  onOpenInvestigation: ((input: InvestigationInput) => Promise<ActionResult>) | undefined;
}) {
  /** The gap whose form is showing, and the gap an investigation was just opened from. */
  const [formFor, setFormFor] = useState<Id | null>(null);
  const [openedFor, setOpenedFor] = useState<Id | null>(null);

  if (gaps.length === 0) {
    return <p className="jm-branches__note">{GAPS_EMPTY_TEXT}</p>;
  }

  /** What the item of this gap is given, when investigations can be opened. */
  const investigationOf = (view: GapView): GapInvestigation | undefined => {
    if (onOpenInvestigation === undefined) {
      return undefined;
    }
    const id = view.gap.id;
    // Only this gap's form closes: the person may have opened another while this one was sending.
    const close = () => {
      setFormFor((current) => (current === id ? null : current));
    };
    return {
      open: formFor === id,
      opened: openedFor === id,
      onStart: () => {
        setFormFor(id);
        setOpenedFor(null);
      },
      onCancel: close,
      onSubmit: async (input) => {
        const result = await onOpenInvestigation(input);
        if (result.ok) {
          close();
          setOpenedFor(id);
        }
        return result;
      },
    };
  };
  const itemOf = (showStage: boolean) => (view: GapView) => (
    <GapItem
      key={view.gap.id}
      view={view}
      showStage={showStage}
      onOpen={onOpen}
      onOpenProposal={onOpenProposal}
      investigation={investigationOf(view)}
    />
  );

  return (
    <>
      {gaps.map((journey) => {
        const { groups, unlabelled } = groupByLabel(journey.views);
        return (
          <div key={journey.journeyId} className="jm-branches__group">
            <h3 className="jm-branches__heading">{journey.journeyName}</h3>
            {groups.map((group) => (
              <GapSection key={`label-${group.label}`} heading={group.label} label>
                {group.views.map(itemOf(true))}
              </GapSection>
            ))}
            {groupByStage(journey.version, unlabelled).map((group) => (
              <GapSection key={group.stageId} heading={group.stageName} label={false}>
                {group.views.map(itemOf(false))}
              </GapSection>
            ))}
          </div>
        );
      })}
    </>
  );
}

/**
 * The Branches panel (BRANCH-CONTRACT 6.3), in the side panel's place: two tabs, as an ARIA
 * tablist. `Branches` lists the person's own branches in every status and the branches others
 * have shared; `Gaps` lists where shared branches differ from each journey's official version,
 * grouped under their labels and by stage, with the threshold reached in words, whether the gap is
 * in a proposal, and an investigation to open from it. Every item is a button that shows its
 * branch or gap on the grid. It fetches nothing; everything arrives through its props.
 *
 * The tabs follow the ARIA tabs pattern: one tab stop, arrow keys, Home and End move and select.
 * Both tab panels are always there, the hidden one with `hidden`, so each tab's `aria-controls`
 * names an element that exists.
 */
export function BranchesPanel({
  state,
  status,
  branches,
  gaps,
  tab,
  onTab,
  shownBranchId,
  onOpenBranch,
  onOpenGap,
  onOpenProposal,
  onOpenInvestigation,
  onClose,
}: BranchesPanelProps) {
  const baseId = useId();
  const tabId = (which: BranchesTab) => `${baseId}tab-${which}`;
  const panelId = (which: BranchesTab) => `${baseId}panel-${which}`;

  const yours = branches.filter((branch) => isOwnBranch(branch));
  const others = branches.filter((branch) => !isOwnBranch(branch));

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
      onTab(target.tab);
      document.getElementById(tabId(target.tab))?.focus();
    }
  };

  let branchesBody;
  if (status === 'loading') {
    branchesBody = <p className="jm-branches__note">{LOADING_TEXT}</p>;
  } else if (status === 'error' && branches.length === 0) {
    branchesBody = <p className="jm-branches__note">{LOAD_FAILED_TEXT}</p>;
  } else {
    branchesBody = (
      <>
        <BranchList
          heading={YOURS_HEADING}
          empty={YOURS_EMPTY_TEXT}
          branches={yours}
          state={state}
          shownBranchId={shownBranchId}
          onOpen={onOpenBranch}
        />
        <BranchList
          heading={SHARED_HEADING}
          empty={SHARED_EMPTY_TEXT}
          branches={others}
          state={state}
          shownBranchId={shownBranchId}
          onOpen={onOpenBranch}
        />
      </>
    );
  }

  return (
    <aside
      className="jm-branches"
      aria-label={BRANCHES_LABEL}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <h2 className="jm-branches__title">{BRANCHES_LABEL}</h2>
      <div
        className="jm-branches__tabs"
        role="tablist"
        aria-label={BRANCHES_AND_GAPS}
        onKeyDown={onTabKey}
      >
        {TABS.map((item) => (
          <button
            key={item.tab}
            id={tabId(item.tab)}
            type="button"
            role="tab"
            className="jm-branches__tab"
            aria-selected={tab === item.tab}
            aria-controls={panelId(item.tab)}
            tabIndex={tab === item.tab ? 0 : -1}
            onClick={() => {
              onTab(item.tab);
            }}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div
        id={panelId('branches')}
        className="jm-branches__panel"
        role="tabpanel"
        aria-labelledby={tabId('branches')}
        tabIndex={0}
        hidden={tab !== 'branches'}
      >
        {branchesBody}
      </div>
      <div
        id={panelId('gaps')}
        className="jm-branches__panel"
        role="tabpanel"
        aria-labelledby={tabId('gaps')}
        tabIndex={0}
        hidden={tab !== 'gaps'}
      >
        {status === 'loading' ? (
          <p className="jm-branches__note">{LOADING_TEXT}</p>
        ) : (
          <GapLists
            gaps={gaps}
            onOpen={onOpenGap}
            onOpenProposal={onOpenProposal}
            onOpenInvestigation={onOpenInvestigation}
          />
        )}
      </div>
    </aside>
  );
}
