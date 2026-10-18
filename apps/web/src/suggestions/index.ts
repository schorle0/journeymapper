// The Suggestions panel (MCP contract 8.2 and 8.3): the inbox, a suggestion's review, and the pure
// review model behind it. The shell renders them in the side panel's place, keeps the `Review`,
// and gives the canvas the `display` and `marks` that `reviewPreview` works out (MCP contract 8.4
// and 8.5).
export { SuggestionInbox } from './SuggestionInbox';
export type { SuggestionInboxProps } from './SuggestionInbox';
export { SuggestionReview } from './SuggestionReview';
export type { ReviewActionResult, SuggestionReviewProps } from './SuggestionReview';
export {
  acceptLines,
  reviewBase,
  reviewPreview,
  reviewProblems,
  setAll,
  startReview,
  toggleLine,
} from './review';
export type { Review } from './review';
