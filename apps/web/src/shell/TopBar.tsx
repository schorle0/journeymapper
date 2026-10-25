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
import { mainActionOf, OfficialLine } from './OfficialLine';
import type { OfficialLineProps } from './OfficialLine';
import { PageLink } from './PageLink';
import { MY_STEP_PATH } from './route';
import type { Navigate } from './route';
import { SuggestionsButton } from './SuggestionsButton';
import type { SuggestionsButtonProps } from './SuggestionsButton';
import { ToolButton } from './ToolButton';
import { APP_NAME, BLUEPRINT_TAG, BOARD_LINK, MY_STEP_LINK, REDO_LABEL, UNDO_LABEL } from './words';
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
  /**
   * The official line (DECISION-CONTRACT 6.7), at levels 1 to 3 of the plain grid; `null` hides
   * it. Its action that moves the work on is the bar's primary button.
   */
  line?: OfficialLineProps | null;
}

/** The logo mark: lines of a blueprint in the navy square, the one place navy is used. */
function LogoMark() {
  return (
    <span className="jm-topbar__mark" aria-hidden="true">
      <svg
        width="14"
        height="14"
        viewBox="0 0 18 18"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        focusable="false"
      >
        <path d="M2 5h5M11 5h5M2 9h3M8 9h8M2 13h9M14 13h2" />
      </svg>
    </span>
  );
}

/** Undo's and redo's arrows. */
function TurnIcon({ redo }: { redo: boolean }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {redo ? (
        <>
          <path d="M12 4l3.5 3.5L12 11" />
          <path d="M15 7.5H7.5a4.5 4.5 0 0 0 0 9H10" />
        </>
      ) : (
        <>
          <path d="M6 4L2.5 7.5 6 11" />
          <path d="M3 7.5h7.5a4.5 4.5 0 0 1 0 9H8" />
        </>
      )}
    </svg>
  );
}

/**
 * The bar across the top (docs/APP-CONTRACT.md 9.1, VISUAL-CONTRACT 5.3), as round 4 draws it.
 *
 * - At the left: the logo mark, `journeymapper` (the page's heading), the breadcrumb and a
 *   `Blueprint` tag.
 * - At the right: Undo and Redo as icons; Suggestions, Branches, Decisions and Audit as ghost
 *   buttons with their counts in grey (Audit's in red); Export as a default button, whose menu
 *   holds the journey as SVG, PNG and Mermaid and the backup of everything; and the main action as
 *   the one primary button.
 * - Below, quiet: the official line, then My step, Board and the live status.
 *
 * The left and right parts wrap under each other on a narrow window rather than cut anything off
 * (B82).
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
  line = null,
}: TopBarProps) {
  const action = mainActionOf(line);
  return (
    <header className="jm-topbar">
      <div className="jm-topbar__row">
        <div className="jm-topbar__where">
          <LogoMark />
          <h1 className="jm-topbar__name">{APP_NAME}</h1>
          <span className="jm-topbar__slash" aria-hidden="true">
            /
          </span>
          <Breadcrumb crumbs={crumbs} onGo={onGo} />
          <span className="jm-topbar__tag">{BLUEPRINT_TAG}</span>
        </div>
        <div className="jm-topbar__actions">
          <div className="jm-topbar__group">
            <ToolButton
              variant="icon"
              unavailable={!canUndo}
              onClick={onUndo}
              aria-label={UNDO_LABEL}
              aria-keyshortcuts="Control+Z Meta+Z"
            >
              <TurnIcon redo={false} />
            </ToolButton>
            <ToolButton
              variant="icon"
              unavailable={!canRedo}
              onClick={onRedo}
              aria-label={REDO_LABEL}
              aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y"
            >
              <TurnIcon redo />
            </ToolButton>
          </div>
          <span className="jm-topbar__rule" aria-hidden="true" />
          <div className="jm-topbar__group jm-topbar__group--panels">
            <SuggestionsButton {...suggestions} />
            <BranchesButton {...branches} />
            <DecisionsButton {...decisions} />
            <AuditButton {...audit} />
          </div>
          <span className="jm-topbar__rule" aria-hidden="true" />
          <ExportMenu
            canExport={canExport}
            exporting={exporting}
            onExport={onExport}
            backingUp={backingUp}
            onBackup={onBackup}
          />
          {action !== null && (
            <ToolButton
              variant="primary"
              className="jm-topbar__main"
              unavailable={action.unavailable}
              onClick={action.onClick}
            >
              {action.label}
            </ToolButton>
          )}
        </div>
      </div>
      <div className="jm-topbar__row jm-topbar__row--quiet">
        {line === null ? <span className="jm-topbar__spacer" /> : <OfficialLine {...line} />}
        <div className="jm-topbar__links">
          <PageLink href={MY_STEP_PATH} onNavigate={onNavigate}>
            {MY_STEP_LINK}
          </PageLink>
          <PageLink href={boardHref} onNavigate={onNavigate}>
            {BOARD_LINK}
          </PageLink>
          <LiveStatus live={live} />
        </div>
      </div>
    </header>
  );
}
