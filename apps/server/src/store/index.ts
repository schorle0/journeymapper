// The local SQLite store: the command log, the current state, replay, undo and redo, from M2
// the suggestions Claude files and a person accepts or rejects, and from M3 released versions
// and branches.
export { SCHEMA_VERSION } from './schema.js';
export { BlueprintStore } from './store.js';
export type {
  AcceptedSuggestion,
  AccountInput,
  BranchAtRev,
  BranchFilter,
  DiscardedBranch,
  RecordBranchInput,
  RecordedBranch,
  StoreResult,
  SuggestionAtRev,
  SuggestionFilter,
  WriteResult,
} from './store.js';
