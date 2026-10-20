// The interactive canvas the shell renders (contract 7 and 8), and the DOM ids it gives each
// focusable item, so the shell can send focus back to the selection. While a suggestion is
// previewed, the shell passes `readOnly` and the suggestion's `CanvasMarks` (MCP contract 8.4);
// a branch's overlay comes the same way, with `marksContext` set to `branch`, and side by side
// shows the official version and the branch on two read-only canvases (BRANCH-CONTRACT 6.4, 6.5).
// A proposal's preview and a version compare come the same way, with `marksContext` set to
// `proposal` or `version`; on the plain grid the shell passes `investigations` and `counts`
// (DECISION-CONTRACT 6.6).
export { Canvas } from './Canvas';
export type {
  CanvasMarks,
  CanvasProps,
  CanvasSendResult,
  JourneyCounts,
  MarksContext,
} from './Canvas';
export { entityDomId, sameEntity } from './dom-ids';
export { SideBySide } from './SideBySide';
export type { SideBySidePane, SideBySideProps } from './SideBySide';
