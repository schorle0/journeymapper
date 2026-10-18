// The interactive canvas the shell renders (contract 7 and 8), and the DOM ids it gives each
// focusable item, so the shell can send focus back to the selection. While a suggestion is
// previewed, the shell passes `readOnly` and the suggestion's `CanvasMarks` (MCP contract 8.4).
export { Canvas } from './Canvas';
export type { CanvasMarks, CanvasProps, CanvasSendResult } from './Canvas';
export { entityDomId, sameEntity } from './dom-ids';
