import type {
  ElementType,
  EvidenceStrength,
  LaneKind,
  Link,
  Outcome,
  AgentBinding,
} from '@journeymapper/model';

export const ELEMENT_TYPE_LABELS: Record<ElementType, string> = {
  action: 'Action',
  touchpoint: 'Touchpoint',
  handoff: 'Handoff',
  decision: 'Decision',
  system: 'System',
  agentTask: 'Agent task',
};
export const LANE_KIND_LABELS: Record<LaneKind, string> = {
  person: 'Person',
  frontstage: 'Frontstage',
  backstage: 'Backstage',
  support: 'Support',
  data: 'Data',
  agent: 'Agent',
};
export const LINK_KIND_LABELS: Record<Link['kind'], string> = {
  flow: 'Flow',
  handoff: 'Handoff',
  escalation: 'Escalation',
};
export const AUTHORITY_LABELS: Record<AgentBinding['authority'], string> = {
  assistive: 'Assistive',
  collaborative: 'Collaborative',
  delegated: 'Delegated',
  autonomous: 'Autonomous',
};
export const STRENGTH_LABELS: Record<EvidenceStrength, string> = {
  assumption: 'Assumption',
  anecdote: 'Anecdote',
  qualitative: 'Qualitative',
  quantitative: 'Quantitative',
  tested: 'Tested',
};
export const OUTCOME_LEVEL_LABELS: Record<Outcome['level'], string> = {
  person: 'Person',
  business: 'Business',
  operations: 'Operations',
};
