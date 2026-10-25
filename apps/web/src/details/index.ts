// The read-only detail components the level 3 card and the side panel share (contract 9.5, 9.6).
export { EvidenceList } from './EvidenceList';
export type { EvidenceListProps } from './EvidenceList';
export { ExpandedCardBody } from './ExpandedCardBody';
export type { ExpandedCardBodyProps, ExpandedCardHistory } from './ExpandedCardBody';
export { FreshnessBadge } from './FreshnessBadge';
export type { FreshnessBadgeProps } from './FreshnessBadge';
export { HEALTH_WORDS, HealthBadge } from './HealthBadge';
export type { HealthBadgeProps } from './HealthBadge';
export { HistoryList } from './HistoryList';
export type { HistoryListProps } from './HistoryList';
export { elementEvidence, historyLabel, historySource, stageOutcomes, targetText } from './helpers';
export { Markdown, type MarkdownProps } from './markdown';
export { MetricSummary } from './MetricSummary';
export type { MetricSummaryProps } from './MetricSummary';
export { OpenDetailButton, openDetailLabel } from './OpenDetailButton';
export type { OpenDetailButtonProps, OpenDetailContents } from './OpenDetailButton';
export { OutcomeList } from './OutcomeList';
export type { OutcomeListProps } from './OutcomeList';
export { checkedText, SourceLine, SourceList } from './SourceList';
export type { SourceLineProps, SourceListProps } from './SourceList';
// M8 (VISUAL-CONTRACT 5.2, 5.5): faces, touchpoint chips and the words for status and feelings.
export { FeelingFace, mouthPath } from './FeelingFace';
export type { FeelingFaceProps } from './FeelingFace';
export { TouchpointChip, TouchpointIcon } from './TouchpointChip';
export type { TouchpointChipProps } from './TouchpointChip';
export {
  feelingText,
  FeelingSummary,
  isPersonStep,
  placedTouchpoints,
  TouchpointList,
} from './VisualDetails';
export {
  BASES,
  BASIS_LABELS,
  FEELING_NAMES,
  FEELING_SCORES,
  scoreText,
  STATUS_HINTS,
  STATUS_LABELS,
  STATUSES,
  statusOf,
  statusText,
  TOUCHPOINT_KIND_LABELS,
  TOUCHPOINT_KINDS,
} from './visual-labels';
