// The interactive canvas the shell renders (contract 7 and 8), and the DOM ids it gives each
// focusable item, so the shell can send focus back to the selection.
export { Canvas } from './Canvas';
export type { CanvasProps, CanvasSendResult } from './Canvas';
export { entityDomId, sameEntity } from './dom-ids';
