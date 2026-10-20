// The board page (DECISION-CONTRACT 6.8): one journey on one A4 page for leaders, with its metrics
// and traffic lights, the top gaps, open investigations, decisions waiting, the last decisions and
// Claude's summary. The host mounts `BoardPage` on `/board` with the workspace, the visible
// branches and the decision flow, and owns the route and the address bar.
export { BoardPage } from './BoardPage.js';
export type { BoardPageProps } from './BoardPage.js';
export { BOARD_TITLE } from './words.js';
