import type { LiveStatus as LiveConnection } from '../api/live';
import type { Level } from '../view';
import { BranchesButton } from './BranchesButton';
import type { BranchesButtonProps } from './BranchesButton';
import { Breadcrumb } from './Breadcrumb';
import type { Crumb } from './crumbs';
import type { ExportFormat } from './export-journey';
import { LiveStatus } from './LiveStatus';
import { PageLink } from './PageLink';
import { MY_STEP_PATH } from './route';
import type { Navigate } from './route';
import { SuggestionsButton } from './SuggestionsButton';
import type { SuggestionsButtonProps } from './SuggestionsButton';
import { ToolButton } from './ToolButton';
import { APP_NAME, MY_STEP_LINK } from './words';
import './TopBar.css';

export interface TopBarProps {
  crumbs: readonly Crumb[];
  onGo: (level: Level) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** Whether the export buttons show: at levels 1 to 3, where a journey is in focus. */
  canExport: boolean;
  /** While a file is being made; both export buttons wait. */
  exporting: boolean;
  onExport: (format: ExportFormat) => void;
  /** The Suggestions button, at every level (MCP contract 8.5). */
  suggestions: SuggestionsButtonProps;
  /** The Branches button, beside Suggestions (BRANCH-CONTRACT 6.3). */
  branches: BranchesButtonProps;
  /** Goes to My step in place; without it, the link loads the page. */
  onNavigate?: Navigate;
  live: LiveConnection;
}

/**
 * The bar across the top (docs/APP-CONTRACT.md 9.1, MCP contract 8.5, BRANCH-CONTRACT 6.3 and
 * 6.7): the breadcrumb, Undo and Redo for the journey in focus, the export buttons, the
 * Suggestions and Branches buttons, the link to My step and the live status. The page's heading
 * is here too, for screen readers; the breadcrumb already says where you are.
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
  suggestions,
  branches,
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
        {canExport && (
          <div className="jm-topbar__group">
            <ToolButton
              unavailable={exporting}
              onClick={() => {
                onExport('svg');
              }}
            >
              Export as SVG
            </ToolButton>
            <ToolButton
              unavailable={exporting}
              onClick={() => {
                onExport('png');
              }}
            >
              Export as PNG
            </ToolButton>
          </div>
        )}
        <SuggestionsButton {...suggestions} />
        <BranchesButton {...branches} />
        <PageLink href={MY_STEP_PATH} onNavigate={onNavigate}>
          {MY_STEP_LINK}
        </PageLink>
        <LiveStatus live={live} />
      </div>
    </header>
  );
}
