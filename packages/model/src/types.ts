import type { AnyCommand, Command } from './schemas/commands.js';

// The model's types, hand-written. They are the spec's Data model (docs/MVP-BUILD-SPEC.md) with
// the changes and additions of docs/MODEL-CONTRACT.md sections 1.1 and 1.2 (D21, D22). The Zod
// schemas in `./schemas` must match them exactly; types.test.ts proves it.
//
// The command types are derived from their schemas, so they are re-exported rather than written.
export type { AnyCommand, Command, RecordCommand, WorkspaceCommand } from './schemas/commands.js';

export type Id = string; // ULID

export type Actor =
  | { kind: 'person'; userId: Id } // in the MVP, the single local user
  | { kind: 'assistant'; client: string } // Claude via MCP, e.g. 'claude-code', 'claude-desktop'
  | { kind: 'agent'; agentId: Id }; // later: operational agents with their own tokens

export type Freshness = {
  verifiedAt: string; // ISO datetime, UTC
  verifiedBy: Actor | { kind: 'feed'; source: string } | { kind: 'branch'; branchId: Id };
};

// D21: purpose lives on each journey's snapshot, so the service no longer points to one.
export interface Service {
  id: Id;
  name: string;
  audience: string;
  journeyIds: Id[];
}

// MVP: three text fields plus hard limits. Ben Reason's nine levers come later.
export interface Purpose {
  id: Id;
  identity: string;
  intent: string;
  operations: string;
  hardLimits: HardLimit[];
}
export interface HardLimit {
  id: Id;
  text: string;
  appliesTo: Id[]; // element or stage ids
}

export interface Journey {
  id: Id;
  serviceId: Id;
  name: string;
  stageIds: Id[];
  laneIds: Id[];
  officialVersionId?: Id;
  gapThreshold: number; // default 3
}
export interface Stage {
  id: Id;
  name: string;
  intendedOutcome: string;
  order: number;
}

export type LaneKind = 'person' | 'frontstage' | 'backstage' | 'support' | 'data' | 'agent';
export interface Lane {
  id: Id;
  kind: LaneKind;
  name: string;
  order: number;
}

export type ElementType = 'action' | 'touchpoint' | 'handoff' | 'decision' | 'system' | 'agentTask';
export interface Element {
  id: Id;
  stageId: Id;
  laneId: Id;
  slot: number;
  type: ElementType;
  title: string;
  description?: string;
  ownerRole?: string;
  freshness: Freshness;
  agent?: AgentBinding;
  detailIds?: Id[]; // present only when the element has detail pages
  childJourneyId?: Id;
  sources?: Source[]; // D38: present only when the element has sources, in the order shown
  // M8 (VISUAL-CONTRACT 2.1): what the step looks like, how the person feels, where it stands,
  // and the touchpoints it uses.
  picture?: Picture;
  feeling?: Feeling; // B95: on any step; the app shows it for person lanes only
  status?: StepStatus; // absent means 'live', which is never stored
  plannedFor?: string; // only with status 'planned': non-blank, one line, at most 40 characters
  touchpointIds?: Id[]; // placed touchpoints, in the order shown; present only when non-empty
}
// D38 (CONTEXT-CONTRACT 2.1): where what a step relies on is written down, and when someone last
// checked it. Source ids are unique across the journey snapshot.
export interface Source {
  id: Id;
  label: string; // non-blank, at most 200 characters, one line
  url?: string; // non-blank, at most 2,000 characters; any text (a web address, a path)
  system?: string; // non-blank, at most 100 characters, one line: where it lives, e.g. "SharePoint"
  freshness: Freshness;
}

// --- M8: pictures, feelings, status, touchpoints and the cast (VISUAL-CONTRACT 2.1) -------------

/**
 * The picture kit's recipe for a scene. The model checks only its shape (B93): `v: 1`, a `setting`
 * with a string `kind`, `people` whose `who` values are ids in the snapshot's cast, a `props`
 * array, plain JSON throughout, and at most 8,000 characters as JSON. `packages/scenes` checks the
 * vocabulary and draws it.
 */
export interface SceneRecipe {
  v: 1;
  setting: { kind: string; [key: string]: unknown };
  people: { who: Id; [key: string]: unknown }[];
  props: unknown[];
  [key: string]: unknown;
}

/** A step's picture. `description` is non-blank, at most 300 characters: what the picture shows. */
export type Picture =
  | { kind: 'scene'; recipe: SceneRecipe; description: string } // drawn on this computer
  | { kind: 'image'; imageId: string; description: string }; // the SHA-256 of its bytes, lower-case hex

/** How the person feels at a step. */
export interface Feeling {
  score: -2 | -1 | 0 | 1 | 2; // very bad, bad, neutral, good, very good
  word: string; // non-blank, one line, at most 40 characters: "Anxious"
  quote?: string; // non-blank, at most 280 characters: the person's own words
  basis: EvidenceStrength; // 'assumption' shows as assumed
}

/** Where a step stands. An element without a status is `live`. */
export type StepStatus = 'proposed' | 'planned' | 'built' | 'live' | 'atRisk' | 'retired';

export type TouchpointKind = 'channel' | 'system' | 'document' | 'place' | 'device';

/** B92: a touchpoint in the journey's own registry, placed on the steps that use it. */
export interface Touchpoint {
  id: Id;
  name: string; // non-blank, one line, at most 80 characters; unique in the journey, ignoring case
  kind: TouchpointKind;
  description?: string; // non-blank, at most 300 characters
  ownerRole?: string; // non-blank, one line, at most 100 characters
}

/** A person who appears in the journey's pictures. */
export interface CastMember {
  id: Id;
  name: string; // non-blank, one line, at most 60 characters: "Grace"
  role: string; // non-blank, one line, at most 100 characters: "Older person"
  look: Record<string, unknown>; // the kit's appearance fields; a JSON object, at most 2,000 characters as JSON
}

export interface AgentBinding {
  agentName: string;
  authority: 'assistive' | 'collaborative' | 'delegated' | 'autonomous';
  escalatesTo: string;
  accountableRole: string;
}
export interface Link {
  id: Id;
  from: Id;
  to: Id;
  kind: 'flow' | 'handoff' | 'escalation';
}

export interface Outcome {
  id: Id;
  stageId: Id;
  level: 'person' | 'business' | 'operations';
  statement: string;
  metricIds: Id[];
}
export interface Metric {
  id: Id;
  name: string;
  unit: string;
  source: 'csv' | 'manual';
  synthetic: boolean;
  series: { at: string; value: number }[];
  threshold?: { op: '<' | '>'; value: number };
}

export type EvidenceStrength =
  'assumption' | 'anecdote' | 'qualitative' | 'quantitative' | 'tested';
export interface Evidence {
  id: Id;
  attachedTo: Id;
  strength: EvidenceStrength;
  summary: string;
  source: string;
  addedBy: Actor;
  addedAt: string;
}

// What Claude wrote through MCP, waiting for a person to accept it.
export interface Suggestion {
  id: Id;
  journeyId: Id;
  // D24: a new journey, created only when the suggestion is accepted.
  target:
    | { kind: 'draft' }
    | { kind: 'newJourney'; serviceId: Id; name: string }
    | { kind: 'branch'; branchId: Id };
  commands: Command[];
  summary: string[]; // one readable line per command
  source: Actor;
  sourceText?: string; // the account or document it came from
  status: 'pending' | 'accepted' | 'partly' | 'rejected';
  createdAt: string;
}

export interface Branch {
  id: Id;
  journeyId: Id;
  baseVersionId: Id;
  author: Actor;
  authorRole: string;
  showName: boolean;
  account: { text: string; stageId?: Id }; // D28: stageId names the stage the account is about
  commands: Command[];
  // D28: 'pending' is an account saved in My step, not yet structured into commands.
  status: 'pending' | 'draft' | 'private' | 'shared' | 'proposed' | 'merged' | 'declined';
  createdAt: string;
}
export interface Gap {
  id: Id;
  journeyId: Id;
  stageId: Id;
  elementId?: Id;
  kind: 'differs' | 'missing' | 'extra' | 'moved';
  branchIds: Id[];
}
export interface Investigation {
  id: Id;
  journeyId: Id; // D32
  gapId?: Id;
  elementId?: Id;
  hypothesis: string; // non-blank, at most 2,000 characters
  ownerRole: string; // non-blank, at most 120 characters
  status: 'open' | 'reporting' | 'closed';
  dueAt?: string;
  openedAt: string; // D32
}

export interface Proposal {
  id: Id;
  journeyId: Id;
  baseVersionId: Id;
  title: string; // D32: non-blank, at most 120 characters
  source:
    { kind: 'branches'; branchIds: Id[] } | { kind: 'assistant' } | { kind: 'person'; userId: Id };
  commands: Command[]; // at most 500
  rationale: string; // non-blank, at most 20,000 characters
  evidenceIds: Id[];
  impact: ImpactSummary;
  status: 'open' | 'decided';
  createdAt: string; // D32
}
export interface ImpactSummary {
  stagesTouched: Id[];
  elementsTouched: Id[];
  rolesTouched: string[];
  agentsTouched: string[];
  outcomesTouched: Id[];
  lintAfter: LintIssue[];
  conflicts: Conflict[];
}
export interface Decision {
  id: Id;
  proposalId: Id;
  outcome: 'merge' | 'decline' | 'investigate';
  rationale: string; // non-blank, at most 20,000 characters
  decidedBy: Id[]; // non-empty
  loop: 'single' | 'double' | 'triple';
  decidedAt: string;
  versionId?: Id;
  investigationId?: Id;
}
export interface Version {
  id: Id;
  journeyId: Id;
  number: number;
  snapshot: JourneySnapshot;
  note: string;
  decisionId?: Id;
  releasedAt: string;
}

// D33: one narrative per journey, replaced on each write.
export interface BoardNarrative {
  journeyId: Id;
  text: string; // non-blank, at most 4,000 characters
  author: Actor;
  writtenAt: string;
}
// D33: one label per gap; gaps with the same label form a group.
export interface GapLabel {
  gapId: Id;
  journeyId: Id;
  label: string; // non-blank, at most 60 characters
  author: Actor;
  labelledAt: string;
}

// Normalised, keyed by id. Diff, impact and exports all work on snapshots.
// D21: purpose (with its hard limits) and detail pages are part of the snapshot.
export interface JourneySnapshot {
  journey: Journey;
  stages: Record<Id, Stage>;
  lanes: Record<Id, Lane>;
  elements: Record<Id, Element>;
  links: Record<Id, Link>;
  outcomes: Record<Id, Outcome>;
  purpose?: Purpose;
  detailPages: Record<Id, DetailPage>;
  touchpoints?: Record<Id, Touchpoint>; // M8: present only when non-empty
  cast?: Record<Id, CastMember>; // M8: present only when non-empty
}

// D22: evidence and metrics are live records beside each journey, never inside a version.
export interface JourneyRecords {
  evidence: Record<Id, Evidence>;
  metrics: Record<Id, Metric>;
}

export interface DetailPage {
  id: Id;
  elementId: Id;
  kind: 'technical' | 'manual' | 'note';
  title: string;
  body: string; // Markdown
  audienceRoles: string[]; // who it is for; drives the delivery manual
  refs: { label: string; url?: string; system?: string }[]; // systems, APIs, documents
  freshness: Freshness;
}

// --- Contract section 1.2: types the spec names but doesn't define -----------------------------

export type EntityKind =
  | 'stage'
  | 'lane'
  | 'element'
  | 'link'
  | 'outcome'
  | 'detailPage'
  | 'purpose'
  | 'hardLimit'
  | 'evidence'
  | 'metric'
  | 'service'
  | 'journey'
  | 'version'
  | 'touchpoint' // M8
  | 'castMember';
export interface DomainEvent {
  type: 'added' | 'removed' | 'changed' | 'moved';
  entity: EntityKind;
  id: Id;
}

export type ErrorCode =
  | 'INVALID_COMMAND'
  | 'WRONG_SCOPE'
  | 'NOT_FOUND'
  | 'DUPLICATE_ID'
  | 'INVALID_POSITION'
  | 'STAGE_NOT_EMPTY'
  | 'LANE_NOT_EMPTY'
  | 'AGENT_LANE_REQUIRED'
  | 'AGENT_BINDING_REQUIRED'
  | 'SELF_LINK'
  | 'DUPLICATE_LINK'
  | 'NO_PURPOSE'
  | 'PURPOSE_ID_MISMATCH'
  | 'ALREADY_ATTACHED'
  | 'NOT_ATTACHED'
  | 'CHILD_JOURNEY_SELF'
  | 'CHILD_JOURNEY_CYCLE'
  | 'INVARIANT_VIOLATION'
  | 'INVALID_SUGGESTION'
  | 'NOT_PENDING'
  | 'INVALID_BRANCH'
  | 'NO_VERSION'
  | 'WRONG_STATUS'
  | 'INVALID_PROPOSAL'
  | 'NOT_OPEN'
  | 'CONFLICTS'
  | 'NOTHING_TO_RELEASE'
  | 'INVALID_VALUE' // M8: a value the step's other fields rule out
  | 'DUPLICATE_NAME' // M8: a touchpoint name already used, ignoring case
  | 'IN_USE'; // M8: a touchpoint or cast member that a step still uses
export interface CommandError {
  code: ErrorCode;
  message: string;
}

export type LintRule =
  | 'stage-without-intended-outcome'
  | 'element-without-owner'
  | 'decision-on-weak-evidence'
  | 'element-not-verified'
  | 'handoff-without-link'
  | 'agent-without-escalation'
  | 'hard-limit-unattached'
  | 'source-stale' // D38 (CONTEXT-CONTRACT 3.1)
  | 'agent-free-under-hard-limit'
  | 'step-at-risk'; // M8 (VISUAL-CONTRACT 2.4)
export interface LintIssue {
  rule: LintRule;
  severity: 'warning';
  targetKind: 'stage' | 'element' | 'hardLimit';
  targetId: Id;
  message: string;
}

// D38 (CONTEXT-CONTRACT 3.2): one lint warning ranked by what to fix first, with a fixed sentence
// on what to do about it. `target` is the warning's `targetKind` and `targetId`.
export interface AuditFinding {
  tier: 1 | 2 | 3 | 4;
  tierName: 'Agents and hard limits' | 'Ownership and hand-offs' | 'Freshness' | 'Tidiness';
  rule: LintRule;
  message: string; // lint's message
  fix: string; // one plain sentence on what to do about it
  target: { kind: LintIssue['targetKind']; id: Id };
}

export interface Conflict {
  commandIndex: number; // position in the replayed command list
  kind: 'missing-target' | 'slot-taken' | 'rejected';
  targetId?: Id;
  message: string;
}

export interface InvariantViolation {
  code: string;
  message: string;
  ids: Id[];
}

// --- Contract section 2: state and results -----------------------------------------------------

export type ApplyResult =
  | { ok: true; snapshot: JourneySnapshot; events: DomainEvent[]; inverse: Command[] }
  | { ok: false; error: CommandError };

export interface JourneyState {
  draft: JourneySnapshot;
  records: JourneyRecords;
}
export interface WorkspaceState {
  services: Record<Id, Service>;
  journeys: Record<Id, JourneyState>;
  versions: Record<Id, Version>; // released versions; once here, a version never changes
}

// --- Contract section 10: the command log entry ------------------------------------------------

export interface LogEntry {
  seq: number; // 1, 2, 3, … with no gaps
  at: string; // ISO datetime when it was applied
  actor: Actor;
  journeyId: Id | null; // null for workspace commands
  kind: 'do' | 'undo' | 'redo';
  targetSeq: number | null; // undo: the entry it undoes; redo: the undo entry it reverses
  commands: AnyCommand[];
  inverse: AnyCommand[]; // what undoes this entry, in the order to apply it
  // D25: only on entries that apply an accepted suggestion; D32: and on the two a merge writes.
  source?: { kind: 'suggestion'; suggestionId: Id } | { kind: 'decision'; decisionId: Id };
}
