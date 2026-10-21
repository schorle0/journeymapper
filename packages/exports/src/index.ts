// The exports package's public API (DEPTH-CONTRACT 3): pure functions that turn a released version
// into its files (an index, the journey's Mermaid diagram, one SKILL.md per stage and one delivery
// manual per role), and the diagram on its own.
export const EXPORTS_PACKAGE = '@journeymapper/exports';

export { exportVersion } from './export.js';
export { deliveryManual, manualRoles } from './manual.js';
export { journeyMermaid } from './mermaid.js';
export { stageSkill } from './skill.js';
export { slug } from './slug.js';
export type { ExportFile } from './types.js';
