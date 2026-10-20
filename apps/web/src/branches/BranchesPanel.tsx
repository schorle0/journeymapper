import type { Branch, GapView, Id, WorkspaceState } from '@journeymapper/model';
import { useId } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

import { formatDate } from '../format.js';
import { groupByStage, isOwnBranch } from './modes.js';
import type { JourneyGaps } from './modes.js';
import {
  BRANCHES_AND_GAPS,
  BRANCHES_LABEL,
  BRANCHES_TAB,
  changesText,
  GAPS_EMPTY_TEXT,
  GAPS_TAB,
  gapKindText,
  GONE_JOURNEY_NAME,
  LOAD_FAILED_TEXT,
  LOADING_TEXT,
  READY_TEXT,
  rolesText,
  SHARED_EMPTY_TEXT,
  SHARED_HEADING,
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

/** One gap as a button: its title, its kind and count in words, its roles, and the threshold. */
function GapItem({ view, onOpen }: { view: GapView; onOpen: (gap: GapView) => void }) {
  return (
    <li>
      <button
        type="button"
        className="jm-gap-item"
        onClick={() => {
          onOpen(view);
        }}
      >
        <span className="jm-gap-item__title">{view.title}</span>{' '}
        <span className="jm-gap-item__kind">
          {gapKindText(view.gap.kind, view.gap.branchIds.length)}
        </span>{' '}
        <span className="jm-gap-item__roles">{rolesText(view.roles)}</span>
        {view.reachedThreshold && (
          <>
            {' '}
            <span className="jm-gap-item__ready">{READY_TEXT}</span>
          </>
        )}
      </button>
    </li>
  );
}

/** The Gaps tab: each journey's gaps, grouped by stage. */
function GapLists({
  gaps,
  onOpen,
}: {
  gaps: readonly JourneyGaps[];
  onOpen: (gap: GapView) => void;
}) {
  if (gaps.length === 0) {
    return <p className="jm-branches__note">{GAPS_EMPTY_TEXT}</p>;
  }
  return (
    <>
      {gaps.map((journey) => (
        <div key={journey.journeyId} className="jm-branches__group">
          <h3 className="jm-branches__heading">{journey.journeyName}</h3>
          {groupByStage(journey.version, journey.views).map((group) => (
            <div key={group.stageId} className="jm-branches__stage">
              <h4 className="jm-branches__subheading">{group.stageName}</h4>
              <ul className="jm-branches__list">
                {group.views.map((view) => (
                  <GapItem key={view.gap.id} view={view} onOpen={onOpen} />
                ))}
              </ul>
            </div>
          ))}
        </div>
      ))}
    </>
  );
}

/**
 * The Branches panel (BRANCH-CONTRACT 6.3), in the side panel's place: two tabs, as an ARIA
 * tablist. `Branches` lists the person's own branches in every status and the branches others
 * have shared; `Gaps` lists where shared branches differ from each journey's official version,
 * grouped by stage, with the threshold reached in words. Every item is a button that shows its
 * branch on the grid. It fetches nothing; everything arrives through its props.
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
          <GapLists gaps={gaps} onOpen={onOpenGap} />
        )}
      </div>
    </aside>
  );
}
