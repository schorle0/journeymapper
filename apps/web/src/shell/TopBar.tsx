import type { LiveStatus as LiveConnection } from '../api/live';
import type { Level } from '../view';
import { Breadcrumb } from './Breadcrumb';
import type { Crumb } from './crumbs';
import type { ExportFormat } from './export-journey';
import { LiveStatus } from './LiveStatus';
import { ToolButton } from './ToolButton';
import { APP_NAME } from './words';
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
  live: LiveConnection;
}

/**
 * The bar across the top (docs/APP-CONTRACT.md 9.1): the breadcrumb, Undo and Redo for the
 * journey in focus, the export buttons and the live status. The page's heading is here too,
 * for screen readers; the breadcrumb already says where you are.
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
        <LiveStatus live={live} />
      </div>
    </header>
  );
}
