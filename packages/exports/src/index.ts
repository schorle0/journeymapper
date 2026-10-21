// The exports package's public API (DEPTH-CONTRACT 3): pure functions that turn a released version
// into its files, one SKILL.md per stage and one delivery manual per role, with an index.
export const EXPORTS_PACKAGE = '@journeymapper/exports';

export { exportVersion } from './export.js';
export { deliveryManual, manualRoles } from './manual.js';
export { stageSkill } from './skill.js';
export { slug } from './slug.js';
export type { ExportFile } from './types.js';
