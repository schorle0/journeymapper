// Branches on the grid (BRANCH-CONTRACT 6.3 to 6.6): the Branches panel with its gap list, and
// the pure helpers that say what the overlay, side by side and adjusting draw. The shell keeps
// which branch is shown and how, renders the panel in the side panel's place, and gives the
// canvas the display and marks these work out.
export { BranchesPanel } from './BranchesPanel.js';
export type { BranchesPanelProps, BranchesTab } from './BranchesPanel.js';
export {
  allGaps,
  branchDisplay,
  branchMarks,
  canAdjust,
  gapsOf,
  groupByLabel,
  groupByStage,
  isOwnBranch,
  officialMarks,
  overlayMarks,
  sharedCount,
  withDraft,
} from './modes.js';
export type { BranchDisplay, GapGroup, JourneyGaps, LabelGroup } from './modes.js';
