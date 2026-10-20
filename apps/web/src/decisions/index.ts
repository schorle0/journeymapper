// The decision flow in the app (DECISION-CONTRACT 6.2 to 6.5): the Decisions panel, the proposal
// and decision views, versions and investigations.
export type { ActionResult, DecideInput, FlowData, InvestigationInput } from './types';
export { DecisionsPanel } from './DecisionsPanel';
export type { DecisionsPanelProps, DecisionsTab } from './DecisionsPanel';
export { InvestigationForm } from './InvestigationForm';
export type { InvestigationFormProps } from './InvestigationForm';
export { InvestigationsList } from './InvestigationsList';
export type { InvestigationsListProps } from './InvestigationsList';
export { ReleaseForm } from './ReleaseForm';
export type { ReleaseFormProps, ReleaseInput } from './ReleaseForm';
export { VersionsList } from './VersionsList';
export type { VersionsListProps } from './VersionsList';
export { DecideForm } from './DecideForm';
export type { DecideFormProps } from './DecideForm';
export { DecisionView } from './DecisionView';
export type { DecisionViewProps } from './DecisionView';
export { ProposalView } from './ProposalView';
export type { ProposalViewProps } from './ProposalView';
export {
  DECLINED_DONE_TEXT,
  INVESTIGATION_OPENED_TEXT,
  releasedVersionText,
} from './proposal-words';
