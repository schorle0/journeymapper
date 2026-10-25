// The model package's public API: types, Zod schemas, ids, the pure command functions,
// invariants, lint, the ranked audit, diff, diff to commands, impact, layout, health and freshness,
// and from M2 suggestions and the context Claude reads, from M3 branches, and from M4 decisions and
// the board.
export const MODEL_PACKAGE = '@journeymapper/model';

export { apply, applyAll } from './apply/index.js';
export { applyRecord } from './apply/records.js';
export type { ApplyRecordResult } from './apply/records.js';
export { audit } from './audit.js';
export * from './context/index.js';
export * from './board/index.js';
export * from './brief/index.js';
export * from './branches/index.js';
export * from './decisions/index.js';
export * from './diff.js';
export { diffToCommands } from './diff-to-commands.js';
export * from './freshness.js';
export * from './health.js';
export * from './ids.js';
export { derivedId } from './ids-derived.js';
export {
  castChanges,
  computeImpact,
  feelingChanges,
  sourceChanges,
  touchpointChanges,
} from './impact.js';
export type {
  FeelingChange,
  ImpactInput,
  ImpactResult,
  RegistryChanges,
  SourceChanges,
} from './impact.js';
export { checkInvariants, INVARIANT_CODES } from './invariants.js';
export type { InvariantCode } from './invariants.js';
export * from './layout/index.js';
export * from './lint.js';
export * from './mystep.js';
export * from './schemas/index.js';
export { emptyRecords, emptySnapshot } from './snapshot.js';
export * from './suggestions/index.js';
export type * from './types.js';
export {
  applyToWorkspace,
  emptyWorkspace,
  journeyVersions,
  officialVersion,
  replayLog,
  undoTargets,
} from './workspace.js';
export type { ApplyToWorkspaceResult } from './workspace.js';
