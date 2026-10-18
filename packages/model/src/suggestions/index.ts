// Suggestions (MCP-CONTRACT 3.2 to 3.5): the draft commands Claude writes and how the server
// resolves them, the readable line for each command, and the preview a person accepts from.
export { describeCommand, describeCommands } from './describe.js';
export * from './draft.js';
export type { DescribeNames } from './describe.js';
export {
  clampPositions,
  dependencyClosure,
  lineDependencies,
  previewSuggestion,
} from './preview.js';
export type { LinePreview, SuggestionPreview } from './preview.js';
