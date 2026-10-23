import type { LiveStatus as LiveConnection } from '../api/live';
import type { Level } from '../view';
import { AuditButton } from './AuditButton';
import type { AuditButtonProps } from './AuditButton';
import { BranchesButton } from './BranchesButton';
import type { BranchesButtonProps } from './BranchesButton';
import { Breadcrumb } from './Breadcrumb';
import type { Crumb } from './crumbs';
import { DecisionsButton } from './DecisionsButton';
import type { DecisionsButtonProps } from './DecisionsButton';
import { ExportMenu } from './ExportMenu';
import type { ExportFormat } from './export-journey';
import { LiveStatus } from './LiveStatus';
import { PageLink } from './PageLink';
import { MY_STEP_PATH } from './route';
import type { Navigate } from './route';
import { SuggestionsButton } from './SuggestionsButton';
import type { SuggestionsButtonProps } from './SuggestionsButton';
import { ToolButton } from './ToolButton';
import { APP_NAME, BOARD_LINK, MY_STEP_LINK } from './words';
import './TopBar.css';

export interface TopBarProps {
  crumbs: readonly Crumb[];
  onGo: (level: Level) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /**
   * Whether the Export menu holds the journey's items (SVG, PNG and Mermaid): at levels 1 to 3,
   * where a journey is in focus. The backup item is there whatever is in focus.
   */
  canExport: boolean;
  /** While a journey's file is being made; the journey's items in the Export menu wait. */
  exporting: boolean;
  onExport: (format: ExportFormat) => void;
  /** While the backup is being fetched; its item waits, and a second press does nothing. */
  backingUp: boolean;
  onBackup: () => void;
  /** The Suggestions button, at every level (MCP contract 8.5). */
  suggestions: SuggestionsButtonProps;
  /** The Branches button, beside Suggestions (BRANCH-CONTRACT 6.3). */
  branches: BranchesButtonProps;
  /** The Decisions button, beside Branches (DECISION-CONTRACT 6.2). */
  decisions: DecisionsButtonProps;
  /** The Audit button, after Decisions (CONTEXT-CONTRACT 3.4). */
  audit: AuditButtonProps;
  /** Where the `Board` link goes: the focus journey's board, or the board (DECISION-CONTRACT 6.9). */
  boardHref: string;
  /** Goes to My step or the board in place; without it, the links load the page. */
  onNavigate?: Navigate;
  live: LiveConnection;
}

/**
 * The bar across the top (docs/APP-CONTRACT.md 9.1, MCP contract 8.5, BRANCH-CONTRACT 6.3 and
 * 6.7, DECISION-CONTRACT 6.2 and 6.9, PACKAGING-CONTRACT 3.5 and 4.3, CONTEXT-CONTRACT 3.4): the
 * breadcrumb, Undo and Redo for the journey in focus, the Export menu (the journey as SVG, PNG and
 * Mermaid, then the backup of everything, which is there with no journey open too), the
 * Suggestions, Branches, Decisions and Audit buttons, the links to My step and the board, and the
 * live status. The page's heading is here too, for screen readers; the breadcrumb already says
 * where you are.
 */
export function TopBar({
  crumbs,
  onGo,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  canExport,
  exporting,
  onExport,
  backingUp,
  onBackup,
  suggestions,
  branches,
  decisions,
  audit,
  boardHref,
  onNavigate,
  live,
}: TopBarProps) {
  return (
    <header className="jm-topbar">
      <h1 className="jm-visually-hidden">{APP_NAME}</h1>
      <Breadcrumb crumbs={crumbs} onGo={onGo} />
      <div className="jm-topbar__actions">
        <div className="jm-topbar__group">
          <ToolButton unavailable={!canUndo} onClick={onUndo} aria-keyshortcuts="Control+Z Meta+Z">
            Undo
          </ToolButton>
          <ToolButton
            unavailable={!canRedo}
            onClick={onRedo}
            aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y"
          >
            Redo
          </ToolButton>
        </div>
        <ExportMenu
          canExport={canExport}
          exporting={exporting}
          onExport={onExport}
          backingUp={backingUp}
          onBackup={onBackup}
        />
        <SuggestionsButton {...suggestions} />
        <BranchesButton {...branches} />
        <DecisionsButton {...decisions} />
        <AuditButton {...audit} />
        <PageLink href={MY_STEP_PATH} onNavigate={onNavigate}>
          {MY_STEP_LINK}
        </PageLink>
        <PageLink href={boardHref} onNavigate={onNavigate}>
          {BOARD_LINK}
        </PageLink>
        <LiveStatus live={live} />
      </div>
    </header>
  );
}
