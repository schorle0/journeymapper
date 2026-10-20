import type { DatabaseSync, StatementSync } from 'node:sqlite';

import {
  BoardNarrativeSchema,
  branchSnapshot,
  computeGaps,
  computeImpact,
  DecisionSchema,
  describeCommands,
  diffSnapshots,
  GapLabelSchema,
  InvestigationSchema,
  isEmptyDiff,
  IsoDateTimeSchema,
  LOCAL_USER,
  MAX_GAP_LABEL_LENGTH,
  MAX_HYPOTHESIS_LENGTH,
  MAX_NARRATIVE_LENGTH,
  MAX_OWNER_ROLE_LENGTH,
  MAX_PROPOSAL_TITLE_LENGTH,
  MAX_RATIONALE_LENGTH,
  officialVersion,
  proposalReview,
  ProposalSchema,
  removeProposalLines,
  resolveDraft,
} from '@journeymapper/model';
import type {
  Actor,
  AnyCommand,
  BoardNarrative,
  Branch,
  CommandError,
  Decision,
  DescribeNames,
  Gap,
  GapInput,
  GapLabel,
  Id,
  Investigation,
  JourneyState,
  Proposal,
  SuggestionIssue,
  Version,
  WorkspaceState,
} from '@journeymapper/model';

import {
  failure,
  formatIssues,
  journeyNotFound,
  json,
  own,
  parseRow,
  parseStamp,
  parseTime,
  revOf,
  shown,
  text,
  withCommas,
} from './common.js';
import type { Failure, Row, StoreResult, WriteResult } from './common.js';

// The decision flow in the store (DECISION-CONTRACT 3, decisions B56 to B59 and B63): proposals,
// decisions, investigations, board summaries and gap labels. Like suggestions and branches they
// live outside the command log, in five tables that share one rev counter, kept in `meta` under
// `flow_rev`: every write to any of them takes the next rev, a removal included, so the counter
// never goes back and live updates can announce any change with one number (B56).
//
// Only a merge writes the log: a `do` entry with the proposal's commands, when it has any, and a
// workspace entry that releases the next version with the decision's id, both tagged with the
// decision (D32), through the store's own append, so the tables and the log stay in step and
// replaying the log rebuilds the version (B58). Everything a merge does is worked out by the
// model's `proposalReview`, the same function the app's proposal view calls, so what the person
// sees is what they get (B57).
//
// `BlueprintStore` runs each operation here in one `BEGIN IMMEDIATE` transaction and hands it a
// `FlowWork`: the staged state, the store's append, and its branch reads and writes. An operation
// that returns an error, or throws, leaves every table as it was. The flow tables are read on
// every call, never cached, so another connection's writes show at once (B17).

// --- Public types ------------------------------------------------------------------------------

/**
 * A proposal to file (contract 3.2). For `branches` and `assistant`, `commands` are draft
 * commands against the journey's official version; a person's proposal releases the draft and
 * carries none (B59).
 */
export type FileProposalInput = {
  journeyId: Id;
  title: string;
  rationale: string;
  source: { kind: 'branches'; branchIds: Id[] } | { kind: 'assistant' } | { kind: 'person' };
  commands: unknown[];
  evidenceIds: Id[];
};

/** A filed proposal, the id each placeholder got, and one readable line per command. */
export interface FiledProposal {
  proposal: Proposal;
  ids: Record<string, Id>;
  /** `describeCommands(official.snapshot, commands)`, with the journey's metric names. */
  lines: string[];
}

/** What a person changes in an open proposal: at least one of these. */
export interface ProposalPatch {
  title?: string;
  rationale?: string;
  /** 0-based lines to remove; every line that needs one of them goes too. */
  removeLines?: number[];
}

/** An edited proposal, and every line removed, ascending. */
export interface EditedProposal {
  proposal: Proposal;
  removed: number[];
}

/** A person's decision on an open proposal (contract 3.3). */
export type DecideInput =
  | { outcome: 'merge'; rationale: string; loop: Decision['loop']; note?: string }
  | { outcome: 'decline'; rationale: string; loop: Decision['loop'] }
  | {
      outcome: 'investigate';
      rationale: string;
      loop: Decision['loop'];
      investigation: { hypothesis: string; ownerRole: string; dueAt?: string; elementId?: Id };
    };

/** What a decision wrote. */
export interface DecideResult {
  decision: Decision;
  proposal: Proposal;
  /** The version a merge released. */
  version?: Version;
  /** The investigation an `investigate` decision opened. */
  investigation?: Investigation;
  /** The log entries a merge wrote, in seq order; empty for a decline or an investigation. */
  writes: WriteResult[];
}

/** An investigation to open, from a gap, an element, or both. */
export type InvestigationInput = {
  journeyId: Id;
  gapId?: Id;
  elementId?: Id;
  hypothesis: string;
  ownerRole: string;
  dueAt?: string;
};

/** Which proposals `listProposals` returns: those matching every field given. */
export interface ProposalFilter {
  journeyId?: Id;
  status?: Proposal['status'];
}

/** Which decisions `listDecisions` returns: those matching every field given. */
export interface DecisionFilter {
  journeyId?: Id;
  proposalId?: Id;
}

/** Which investigations `listInvestigations` returns: those matching every field given. */
export interface InvestigationFilter {
  journeyId?: Id;
  status?: Investigation['status'];
}

/** A log entry a merge appends: always a `do`, always tagged with its decision (D32). */
export interface FlowEntry {
  journeyId: Id | null;
  commands: AnyCommand[];
  actor: Actor;
  at: string;
  source: { kind: 'decision'; decisionId: Id };
}

/** What an operation needs from the store, inside the transaction it runs in. */
export interface FlowWork {
  tables: FlowTables;
  /** The state after every entry appended so far in this transaction. */
  state(): WorkspaceState;
  /** Appends an entry to the log, applying it to the staged state, or says why it can't. */
  append(entry: FlowEntry): StoreResult<WriteResult>;
  /** The entries appended so far in this transaction, in seq order. */
  writes(): readonly WriteResult[];
  getBranch(id: Id): Branch | undefined;
  /** The journey's branches, in any status. */
  journeyBranches(journeyId: Id): Branch[];
  /** Writes a branch's new status with the next branches rev, as every branch write does. */
  updateBranch(branch: Branch): Branch;
}

// --- Words -------------------------------------------------------------------------------------

/** The most labels one `labelGaps` call can write (contract 5.2). */
const MAX_LABELS_PER_CALL = 100;

const DECISION_LOOPS: ReadonlySet<unknown> = new Set(['single', 'double', 'triple']);

const INVESTIGATION_STATUSES: ReadonlySet<unknown> = new Set(['open', 'reporting', 'closed']);

/** Statuses in which other people's branches are visible (BRANCH-CONTRACT 4). */
const SHARED_STATUSES: ReadonlySet<Branch['status']> = new Set([
  'shared',
  'proposed',
  'merged',
  'declined',
]);

/** Why a branch in each status but `shared` can't go into a proposal, after `The GP's branch`. */
const NOT_SHARED: Record<Exclude<Branch['status'], 'shared'>, string> = {
  pending: "isn't shared yet.",
  draft: "isn't shared yet.",
  private: 'is private.',
  proposed: 'is already in a proposal.',
  merged: 'was already merged.',
  declined: 'was declined.',
};

const ALREADY_DECIDED = 'This proposal was already decided.';

/** Text a person or Claude writes: how messages name it, its limit, and its blank rule. */
interface TextRule {
  /** `The title`: the start of the message about its length. */
  name: string;
  max: number;
  /** The whole message for blank text. */
  blank: string;
}

const TITLE: TextRule = {
  name: 'The title',
  max: MAX_PROPOSAL_TITLE_LENGTH,
  blank: 'The title is blank. Give the proposal a short title that says what it changes.',
};

const PROPOSAL_RATIONALE: TextRule = {
  name: 'The rationale',
  max: MAX_RATIONALE_LENGTH,
  blank: 'The rationale is blank. Say why the journey should change, and what that rests on.',
};

const DECISION_RATIONALE: TextRule = {
  name: 'The rationale',
  max: MAX_RATIONALE_LENGTH,
  blank: 'Write why you decided this.',
};

const HYPOTHESIS: TextRule = {
  name: 'The hypothesis',
  max: MAX_HYPOTHESIS_LENGTH,
  blank: 'The hypothesis is blank. Say what you think is happening, and what would show it.',
};

const OWNER_ROLE: TextRule = {
  name: 'The owner role',
  max: MAX_OWNER_ROLE_LENGTH,
  blank:
    'The owner role is blank. Say who leads the investigation by their role, for example ' +
    '"Pharmacist".',
};

const NARRATIVE: TextRule = {
  name: 'The board summary',
  max: MAX_NARRATIVE_LENGTH,
  blank: 'The board summary is blank. Write a short summary for leaders, then send it again.',
};

/**
 * Text as the store saves it: trimmed, non-blank and within its limit, which it counts after
 * trimming (contract 2.1). Text that isn't a string reads as blank.
 */
function checkText(
  value: unknown,
  rule: TextRule,
  code: CommandError['code'],
): StoreResult<string> {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (trimmed === '') {
    return failure(code, rule.blank);
  }
  if (trimmed.length > rule.max) {
    return failure(
      code,
      `${rule.name} has ${withCommas(trimmed.length)} characters, and the most is ` +
        `${withCommas(rule.max)}. Shorten it, then send it again.`,
    );
  }
  return { ok: true, value: trimmed };
}

/** A role as a possessive, for naming whose branch: `GP's`, and `Carers'` for a role in s. */
function possessive(role: string): string {
  const trimmed = role.trim();
  return trimmed.endsWith('s') ? `${trimmed}'` : `${trimmed}'s`;
}

/** An id from a request, for a message: as it is when it's text, else as JSON. */
function idText(id: unknown): string {
  return typeof id === 'string' ? id : shown(id);
}

/** `The GP's branch`: how messages name a branch, by its author's role, never by id. */
function whoseBranch(branch: Branch): string {
  return `The ${possessive(branch.authorRole)} branch`;
}

function noVersion(name: string): Failure {
  return failure('NO_VERSION', `"${name}" has no official version yet. Release version 1 first.`);
}

function proposalNotFound(id: Id): Failure {
  return failure(
    'NOT_FOUND',
    `There is no proposal with the id ${id}. Check the id and try again.`,
  );
}

function branchNotFound(id: unknown): Failure {
  return failure(
    'NOT_FOUND',
    `There is no branch with the id ${idText(id)}. Check the id and try again.`,
  );
}

function gapNotFound(gapId: unknown, name: string): Failure {
  return failure('NOT_FOUND', `There is no gap with the id ${idText(gapId)} in "${name}" now.`);
}

/** Draft commands that don't resolve: nothing is filed, and every issue comes back. */
function invalidProposal(issues: SuggestionIssue[]): Failure {
  const message =
    issues.length === 1
      ? 'The proposal has 1 problem, so nothing was filed. Fix it and send it again.'
      : `The proposal has ${issues.length} problems, so nothing was filed. ` +
        'Fix them and send it again.';
  return { ok: false, error: { code: 'INVALID_PROPOSAL', message }, issues };
}

/** Checks a record the store built, so a bad id from `newId` is an error rather than a throw. */
function checked<T>(
  schema: {
    safeParse: (
      value: unknown,
    ) =>
      | { success: true; data: T }
      | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
  },
  value: T,
  code: CommandError['code'],
  what: string,
): StoreResult<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    return failure(
      code,
      `The ${what} isn't valid. ${formatIssues(parsed.error.issues, `(${what})`)}`,
    );
  }
  return { ok: true, value: parsed.data };
}

// --- Reading rows ------------------------------------------------------------------------------

/** Throws unless each column says what the data says: the store filters and sorts on them. */
function matchColumns(row: Row, where: string, columns: [string, string][]): void {
  for (const [column, value] of columns) {
    if (row[column] !== value) {
      throw new Error(`${where} is corrupt: the column ${column} doesn't match its data.`);
    }
  }
}

function proposalFromRow(row: Row): Proposal {
  const id = text(row, 'id', 'A proposals row');
  const where = `The proposals row ${id}`;
  const proposal = parseRow(ProposalSchema, json(row, 'data', where), where);
  revOf(row, where);
  matchColumns(row, where, [
    ['id', proposal.id],
    ['journey_id', proposal.journeyId],
    ['status', proposal.status],
    ['created_at', proposal.createdAt],
  ]);
  return proposal;
}

function decisionFromRow(row: Row): Decision {
  const id = text(row, 'id', 'A decisions row');
  const where = `The decisions row ${id}`;
  const decision = parseRow(DecisionSchema, json(row, 'data', where), where);
  revOf(row, where);
  text(row, 'journey_id', where);
  matchColumns(row, where, [
    ['id', decision.id],
    ['proposal_id', decision.proposalId],
    ['decided_at', decision.decidedAt],
  ]);
  return decision;
}

function investigationFromRow(row: Row): Investigation {
  const id = text(row, 'id', 'An investigations row');
  const where = `The investigations row ${id}`;
  const investigation = parseRow(InvestigationSchema, json(row, 'data', where), where);
  revOf(row, where);
  matchColumns(row, where, [
    ['id', investigation.id],
    ['journey_id', investigation.journeyId],
    ['status', investigation.status],
  ]);
  return investigation;
}

function narrativeFromRow(row: Row): BoardNarrative {
  const journeyId = text(row, 'journey_id', 'A board_narratives row');
  const where = `The board_narratives row ${journeyId}`;
  const narrative = parseRow(BoardNarrativeSchema, json(row, 'data', where), where);
  revOf(row, where);
  matchColumns(row, where, [['journey_id', narrative.journeyId]]);
  return narrative;
}

function gapLabelFromRow(row: Row): GapLabel {
  const gapId = text(row, 'gap_id', 'A gap_labels row');
  const where = `The gap_labels row ${gapId}`;
  const label = parseRow(GapLabelSchema, json(row, 'data', where), where);
  revOf(row, where);
  matchColumns(row, where, [
    ['gap_id', label.gapId],
    ['journey_id', label.journeyId],
  ]);
  return label;
}

/** Newest first: by the date, then by the id, both descending (contract 3.2). */
function newestFirst<T>(date: (item: T) => string, id: (item: T) => Id): (a: T, b: T) => number {
  return (left, right) => {
    const byTime = Date.parse(date(right)) - Date.parse(date(left));
    if (byTime !== 0) {
      return byTime;
    }
    const [a, b] = [id(left), id(right)];
    if (a === b) {
      return 0;
    }
    return a < b ? 1 : -1;
  };
}

const byProposal = newestFirst<Proposal>(
  (proposal) => proposal.createdAt,
  (proposal) => proposal.id,
);
const byDecision = newestFirst<Decision>(
  (decision) => decision.decidedAt,
  (decision) => decision.id,
);
const byInvestigation = newestFirst<Investigation>(
  (investigation) => investigation.openedAt,
  (investigation) => investigation.id,
);
const byNarrative = newestFirst<BoardNarrative>(
  (narrative) => narrative.writtenAt,
  (narrative) => narrative.journeyId,
);
const byLabel = newestFirst<GapLabel>(
  (label) => label.labelledAt,
  (label) => label.gapId,
);

// --- The tables --------------------------------------------------------------------------------

/**
 * The five decision-flow tables and their one rev counter. Reads go to the tables every time;
 * writes run inside the caller's open transaction, each taking the next rev, and return the row
 * read back through its schema, exactly as a later read gives it.
 */
export class FlowTables {
  readonly #sql: {
    readRev: StatementSync;
    writeRev: StatementSync;
    readProposal: StatementSync;
    readProposals: StatementSync;
    insertProposal: StatementSync;
    updateProposal: StatementSync;
    readDecision: StatementSync;
    readDecisions: StatementSync;
    insertDecision: StatementSync;
    readInvestigation: StatementSync;
    readInvestigations: StatementSync;
    insertInvestigation: StatementSync;
    updateInvestigation: StatementSync;
    readNarrative: StatementSync;
    readNarratives: StatementSync;
    upsertNarrative: StatementSync;
    deleteNarrative: StatementSync;
    readGapLabels: StatementSync;
    upsertGapLabel: StatementSync;
  };

  constructor(db: DatabaseSync) {
    this.#sql = {
      readRev: db.prepare("SELECT value FROM meta WHERE key = 'flow_rev'"),
      writeRev: db.prepare(
        "INSERT INTO meta (key, value) VALUES ('flow_rev', ?) " +
          'ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      ),
      readProposal: db.prepare('SELECT * FROM proposals WHERE id = ?'),
      readProposals: db.prepare(
        'SELECT * FROM proposals ' +
          'WHERE ($status IS NULL OR status = $status) ' +
          'AND ($journeyId IS NULL OR journey_id = $journeyId)',
      ),
      insertProposal: db.prepare(
        'INSERT INTO proposals (id, journey_id, status, created_at, rev, data) ' +
          'VALUES (?, ?, ?, ?, ?, ?)',
      ),
      updateProposal: db.prepare('UPDATE proposals SET status = ?, rev = ?, data = ? WHERE id = ?'),
      readDecision: db.prepare('SELECT * FROM decisions WHERE id = ?'),
      readDecisions: db.prepare(
        'SELECT * FROM decisions ' +
          'WHERE ($journeyId IS NULL OR journey_id = $journeyId) ' +
          'AND ($proposalId IS NULL OR proposal_id = $proposalId)',
      ),
      insertDecision: db.prepare(
        'INSERT INTO decisions (id, journey_id, proposal_id, decided_at, rev, data) ' +
          'VALUES (?, ?, ?, ?, ?, ?)',
      ),
      readInvestigation: db.prepare('SELECT * FROM investigations WHERE id = ?'),
      readInvestigations: db.prepare(
        'SELECT * FROM investigations ' +
          'WHERE ($status IS NULL OR status = $status) ' +
          'AND ($journeyId IS NULL OR journey_id = $journeyId)',
      ),
      insertInvestigation: db.prepare(
        'INSERT INTO investigations (id, journey_id, status, rev, data) VALUES (?, ?, ?, ?, ?)',
      ),
      updateInvestigation: db.prepare(
        'UPDATE investigations SET status = ?, rev = ?, data = ? WHERE id = ?',
      ),
      readNarrative: db.prepare('SELECT * FROM board_narratives WHERE journey_id = ?'),
      readNarratives: db.prepare('SELECT * FROM board_narratives'),
      upsertNarrative: db.prepare(
        'INSERT INTO board_narratives (journey_id, rev, data) VALUES (?, ?, ?) ' +
          'ON CONFLICT (journey_id) DO UPDATE SET rev = excluded.rev, data = excluded.data',
      ),
      deleteNarrative: db.prepare('DELETE FROM board_narratives WHERE journey_id = ?'),
      readGapLabels: db.prepare(
        'SELECT * FROM gap_labels WHERE ($journeyId IS NULL OR journey_id = $journeyId)',
      ),
      upsertGapLabel: db.prepare(
        'INSERT INTO gap_labels (gap_id, journey_id, rev, data) VALUES (?, ?, ?, ?) ' +
          'ON CONFLICT (gap_id) DO UPDATE SET ' +
          'journey_id = excluded.journey_id, rev = excluded.rev, data = excluded.data',
      ),
    };
  }

  /** The rev of the latest write to the decision flow, a removal included: 0 before any. */
  rev(): number {
    const value = this.#sql.readRev.get()?.value;
    if (value === undefined) {
      return 0;
    }
    if (typeof value !== 'string' || !/^[1-9][0-9]*$/.test(value)) {
      throw new Error(
        `The meta row flow_rev is corrupt: it holds ${shown(value)}, not a whole number from 1.`,
      );
    }
    return Number(value);
  }

  /** Inside the open transaction, moves the counter on by one and returns the new rev. */
  #nextRev(): number {
    const rev = this.rev() + 1;
    this.#sql.writeRev.run(String(rev));
    return rev;
  }

  // Proposals

  getProposal(id: Id): Proposal | undefined {
    const row = this.#sql.readProposal.get(id);
    return row === undefined ? undefined : proposalFromRow(row);
  }

  listProposals(filter: ProposalFilter = {}): Proposal[] {
    return this.#sql.readProposals
      .all({ status: filter.status ?? null, journeyId: filter.journeyId ?? null })
      .map(proposalFromRow)
      .sort(byProposal);
  }

  writeProposal(proposal: Proposal, write: 'insert' | 'update'): Proposal {
    const row = {
      id: proposal.id,
      journey_id: proposal.journeyId,
      status: proposal.status,
      created_at: proposal.createdAt,
      rev: this.#nextRev(),
      data: JSON.stringify(proposal),
    };
    const written = proposalFromRow(row);
    if (write === 'insert') {
      this.#sql.insertProposal.run(
        row.id,
        row.journey_id,
        row.status,
        row.created_at,
        row.rev,
        row.data,
      );
    } else {
      this.#sql.updateProposal.run(row.status, row.rev, row.data, row.id);
    }
    return written;
  }

  // Decisions: insert only.

  getDecision(id: Id): Decision | undefined {
    const row = this.#sql.readDecision.get(id);
    return row === undefined ? undefined : decisionFromRow(row);
  }

  listDecisions(filter: DecisionFilter = {}): Decision[] {
    return this.#sql.readDecisions
      .all({ journeyId: filter.journeyId ?? null, proposalId: filter.proposalId ?? null })
      .map(decisionFromRow)
      .sort(byDecision);
  }

  /** Inserts a decision on a proposal of the journey `journeyId`. */
  insertDecision(decision: Decision, journeyId: Id): Decision {
    const row = {
      id: decision.id,
      journey_id: journeyId,
      proposal_id: decision.proposalId,
      decided_at: decision.decidedAt,
      rev: this.#nextRev(),
      data: JSON.stringify(decision),
    };
    const written = decisionFromRow(row);
    this.#sql.insertDecision.run(
      row.id,
      row.journey_id,
      row.proposal_id,
      row.decided_at,
      row.rev,
      row.data,
    );
    return written;
  }

  // Investigations

  getInvestigation(id: Id): Investigation | undefined {
    const row = this.#sql.readInvestigation.get(id);
    return row === undefined ? undefined : investigationFromRow(row);
  }

  listInvestigations(filter: InvestigationFilter = {}): Investigation[] {
    return this.#sql.readInvestigations
      .all({ status: filter.status ?? null, journeyId: filter.journeyId ?? null })
      .map(investigationFromRow)
      .sort(byInvestigation);
  }

  writeInvestigation(investigation: Investigation, write: 'insert' | 'update'): Investigation {
    const row = {
      id: investigation.id,
      journey_id: investigation.journeyId,
      status: investigation.status,
      rev: this.#nextRev(),
      data: JSON.stringify(investigation),
    };
    const written = investigationFromRow(row);
    if (write === 'insert') {
      this.#sql.insertInvestigation.run(row.id, row.journey_id, row.status, row.rev, row.data);
    } else {
      this.#sql.updateInvestigation.run(row.status, row.rev, row.data, row.id);
    }
    return written;
  }

  // Board summaries: one per journey.

  getNarrative(journeyId: Id): BoardNarrative | undefined {
    const row = this.#sql.readNarrative.get(journeyId);
    return row === undefined ? undefined : narrativeFromRow(row);
  }

  listNarratives(): BoardNarrative[] {
    return this.#sql.readNarratives.all().map(narrativeFromRow).sort(byNarrative);
  }

  /** Writes the journey's summary, replacing the one it had. */
  writeNarrative(narrative: BoardNarrative): BoardNarrative {
    const row = {
      journey_id: narrative.journeyId,
      rev: this.#nextRev(),
      data: JSON.stringify(narrative),
    };
    const written = narrativeFromRow(row);
    this.#sql.upsertNarrative.run(row.journey_id, row.rev, row.data);
    return written;
  }

  /** Deletes the journey's summary. The removal still takes a rev, so the counter moves on. */
  deleteNarrative(journeyId: Id): void {
    this.#nextRev();
    this.#sql.deleteNarrative.run(journeyId);
  }

  // Gap labels: one per gap.

  listGapLabels(journeyId?: Id): GapLabel[] {
    return this.#sql.readGapLabels
      .all({ journeyId: journeyId ?? null })
      .map(gapLabelFromRow)
      .sort(byLabel);
  }

  /** Writes a gap's label, replacing the one it had. */
  writeGapLabel(label: GapLabel): GapLabel {
    const row = {
      gap_id: label.gapId,
      journey_id: label.journeyId,
      rev: this.#nextRev(),
      data: JSON.stringify(label),
    };
    const written = gapLabelFromRow(row);
    this.#sql.upsertGapLabel.run(row.gap_id, row.journey_id, row.rev, row.data);
    return written;
  }
}

// --- Shared checks -----------------------------------------------------------------------------

/** Whether the local user may see the branch: their own in every status, others' once shared. */
function visibleToLocalUser(branch: Branch): boolean {
  const { author } = branch;
  return (
    (author.kind === 'person' && author.userId === LOCAL_USER.userId) ||
    SHARED_STATUSES.has(branch.status)
  );
}

/** The journey, its name, and its official version, or why there is none. */
function journeyWithVersion(
  state: WorkspaceState,
  journeyId: Id,
): StoreResult<{ journey: JourneyState; name: string; official: Version }> {
  const journey = own(state.journeys, journeyId);
  if (journey === undefined) {
    return journeyNotFound(journeyId);
  }
  const name = journey.draft.journey.name;
  const official = officialVersion(state, journeyId);
  if (official === undefined) {
    return noVersion(name);
  }
  return { ok: true, value: { journey, name, official } };
}

/** The names summary lines need that aren't in a snapshot, as the server's other lines use them. */
function namesFor(state: WorkspaceState, journey: JourneyState): DescribeNames {
  return {
    metrics: Object.fromEntries(
      Object.values(journey.records.metrics).map((metric) => [metric.id, metric.name]),
    ),
    journeys: Object.fromEntries(
      Object.values(state.journeys).map((other) => [
        other.draft.journey.id,
        other.draft.journey.name,
      ]),
    ),
  };
}

/**
 * The journey's gaps now: `computeGaps` over its shared and proposed branches on the official
 * version (contract 2.6, B61). A journey without an official version has none.
 */
function gapsNow(work: FlowWork, journeyId: Id): Gap[] {
  const state = work.state();
  const official = officialVersion(state, journeyId);
  if (official === undefined) {
    return [];
  }
  const inputs = work
    .journeyBranches(journeyId)
    .filter(
      (branch) =>
        (branch.status === 'shared' || branch.status === 'proposed') &&
        branch.baseVersionId === official.id,
    )
    .flatMap((branch): GapInput[] => {
      const built = branchSnapshot(state, branch);
      // The store only keeps branches whose commands apply to their version, so none is left out.
      return built.ok ? [{ branch, base: built.base, after: built.snapshot }] : [];
    });
  return computeGaps(official, inputs);
}

/** An element of the journey's draft or its official version, or `NOT_FOUND`. */
function elementOfJourney(
  state: WorkspaceState,
  journeyId: Id,
  elementId: unknown,
): StoreResult<Id> {
  const journey = own(state.journeys, journeyId);
  if (journey === undefined) {
    return journeyNotFound(journeyId);
  }
  const official = officialVersion(state, journeyId);
  if (
    typeof elementId === 'string' &&
    (Object.hasOwn(journey.draft.elements, elementId) ||
      (official !== undefined && Object.hasOwn(official.snapshot.elements, elementId)))
  ) {
    return { ok: true, value: elementId };
  }
  return failure(
    'NOT_FOUND',
    `There is no element with the id ${idText(elementId)} ` +
      `in the draft or the official version of "${journey.draft.journey.name}".`,
  );
}

/** An optional due date: absent, or an ISO 8601 datetime in UTC. */
function checkDueAt(dueAt: unknown): StoreResult<string | undefined> {
  if (dueAt === undefined) {
    return { ok: true, value: undefined };
  }
  const parsed = IsoDateTimeSchema.safeParse(dueAt);
  if (!parsed.success) {
    return failure(
      'INVALID_COMMAND',
      `The due date ${shown(dueAt)} isn't valid. Send an ISO 8601 datetime in UTC, ` +
        'for example 2026-11-03T12:00:00.000Z, or leave it out.',
    );
  }
  return { ok: true, value: parsed.data };
}

/** The hypothesis, owner role and due date of an investigation, checked and trimmed. */
function investigationText(input: {
  hypothesis: unknown;
  ownerRole: unknown;
  dueAt?: unknown;
}): StoreResult<{ hypothesis: string; ownerRole: string; dueAt: string | undefined }> {
  const hypothesis = checkText(input.hypothesis, HYPOTHESIS, 'INVALID_COMMAND');
  if (!hypothesis.ok) {
    return hypothesis;
  }
  const ownerRole = checkText(input.ownerRole, OWNER_ROLE, 'INVALID_COMMAND');
  if (!ownerRole.ok) {
    return ownerRole;
  }
  const dueAt = checkDueAt(input.dueAt);
  if (!dueAt.ok) {
    return dueAt;
  }
  return {
    ok: true,
    value: { hypothesis: hypothesis.value, ownerRole: ownerRole.value, dueAt: dueAt.value },
  };
}

/** Sets each branch a decided `branches` proposal names to `status`, each with the next rev. */
function setSourceBranches(
  work: FlowWork,
  proposal: Proposal,
  status: 'merged' | 'declined',
): void {
  if (proposal.source.kind !== 'branches') {
    return;
  }
  for (const id of proposal.source.branchIds) {
    const branch = work.getBranch(id);
    // A branch in a proposal can't be discarded, so each is still there.
    if (branch !== undefined) {
      work.updateBranch({ ...branch, status });
    }
  }
}

// --- Filing a proposal (contract 3.2) ----------------------------------------------------------

/** The evidence ids, each the journey's evidence and listed once. */
function checkEvidence(
  journey: JourneyState,
  name: string,
  evidenceIds: unknown,
): StoreResult<Id[]> {
  if (!Array.isArray(evidenceIds)) {
    return failure(
      'INVALID_PROPOSAL',
      'Send the evidence ids as a list, or an empty list when there is none.',
    );
  }
  const seen = new Set<unknown>();
  for (const id of evidenceIds as unknown[]) {
    if (typeof id !== 'string' || own(journey.records.evidence, id) === undefined) {
      return failure(
        'NOT_FOUND',
        `There is no evidence with the id ${idText(id)} in ` +
          `"${name}". Add it with add_evidence first, or leave it out.`,
      );
    }
    if (seen.has(id)) {
      return failure(
        'INVALID_PROPOSAL',
        `The evidence ${id} is listed twice. List each piece of evidence once.`,
      );
    }
    seen.add(id);
  }
  return { ok: true, value: evidenceIds as Id[] };
}

/**
 * The branches a proposal answers: each exists and is visible to the local user, is of this
 * journey (a branch of another journey reads as missing), is shared, and is on the official
 * version. Messages name a branch by its author's role.
 */
function checkBranches(
  work: FlowWork,
  journeyId: Id,
  official: Version,
  branchIds: unknown,
): StoreResult<Branch[]> {
  if (!Array.isArray(branchIds) || branchIds.length === 0) {
    return failure(
      'INVALID_PROPOSAL',
      'A proposal from branches names at least one shared branch. Send their ids, or file it ' +
        "as the assistant's.",
    );
  }
  const branches: Branch[] = [];
  const seen = new Set<unknown>();
  for (const id of branchIds as unknown[]) {
    if (seen.has(id)) {
      return failure(
        'INVALID_PROPOSAL',
        `The branch ${idText(id)} is listed twice. List each branch once.`,
      );
    }
    seen.add(id);
    const branch = typeof id === 'string' ? work.getBranch(id) : undefined;
    if (branch === undefined || !visibleToLocalUser(branch) || branch.journeyId !== journeyId) {
      return branchNotFound(id);
    }
    if (branch.status !== 'shared') {
      return failure('WRONG_STATUS', `${whoseBranch(branch)} ${NOT_SHARED[branch.status]}`);
    }
    if (branch.baseVersionId !== official.id) {
      const number = own(work.state().versions, branch.baseVersionId)?.number;
      const on = number === undefined ? 'on a version that is gone' : `on version ${number}`;
      return failure(
        'WRONG_STATUS',
        `${whoseBranch(branch)} is ${on}, but the official version is ${official.number}.`,
      );
    }
    branches.push(branch);
  }
  return { ok: true, value: branches };
}

/**
 * Files an open proposal against the journey's official version (contract 3.2). A `branches`
 * proposal sets its branches to `proposed`. The proposal's id is the first id `newId` gives;
 * resolving the draft commands draws the rest.
 */
export function fileProposal(
  work: FlowWork,
  input: FileProposalInput,
  actor: Actor,
  at: string,
  newId: () => Id,
): StoreResult<FiledProposal> {
  const stamp = parseStamp(actor, at);
  if (!stamp.ok) {
    return stamp;
  }
  const state = work.state();
  const found = journeyWithVersion(state, input.journeyId);
  if (!found.ok) {
    return found;
  }
  const { journey, name, official } = found.value;
  const title = checkText(input.title, TITLE, 'INVALID_PROPOSAL');
  if (!title.ok) {
    return title;
  }
  const rationale = checkText(input.rationale, PROPOSAL_RATIONALE, 'INVALID_PROPOSAL');
  if (!rationale.ok) {
    return rationale;
  }
  const evidenceIds = checkEvidence(journey, name, input.evidenceIds);
  if (!evidenceIds.ok) {
    return evidenceIds;
  }

  // From a request, the source may be anything.
  const source = input.source as { kind?: unknown; branchIds?: unknown } | null | undefined;
  let proposalSource: Proposal['source'];
  let branches: Branch[] = [];
  let id: Id;
  let commands: Proposal['commands'] = [];
  let ids: Record<string, Id> = {};
  switch (source?.kind) {
    case 'person': {
      const who = stamp.value.actor;
      if (who.kind !== 'person') {
        return failure('INVALID_COMMAND', 'Only a person can propose releasing the draft.');
      }
      if (!Array.isArray(input.commands) || input.commands.length > 0) {
        return failure(
          'INVALID_PROPOSAL',
          'A proposal to release the draft carries no commands of its own.',
        );
      }
      if (isEmptyDiff(diffSnapshots(official.snapshot, journey.draft))) {
        return failure(
          'NOTHING_TO_RELEASE',
          `The draft is the same as version ${official.number}, so there is nothing to propose.`,
        );
      }
      proposalSource = { kind: 'person', userId: who.userId };
      id = newId();
      break;
    }
    case 'branches':
    case 'assistant': {
      if (source.kind === 'branches') {
        const named = checkBranches(work, input.journeyId, official, source.branchIds);
        if (!named.ok) {
          return named;
        }
        branches = named.value;
        proposalSource = { kind: 'branches', branchIds: branches.map((branch) => branch.id) };
      } else {
        proposalSource = { kind: 'assistant' };
      }
      id = newId();
      const resolved = resolveDraft(official.snapshot, input.commands, {
        newId,
        now: stamp.value.at,
        actor: stamp.value.actor,
        subject: 'proposal',
      });
      if (!resolved.ok) {
        return invalidProposal(resolved.issues);
      }
      commands = resolved.commands;
      ids = resolved.ids;
      break;
    }
    default:
      return failure(
        'INVALID_PROPOSAL',
        `The proposal's source is ${shown(source?.kind)}, but it must be "branches", ` +
          '"assistant" or "person".',
      );
  }

  if (work.tables.getProposal(id) !== undefined) {
    return failure(
      'DUPLICATE_ID',
      `The id ${id} is already used by another proposal. Give the proposal a new id.`,
    );
  }
  const impact = computeImpact({
    draft: journey.draft,
    base: official.snapshot,
    commands,
    evidence: journey.records.evidence,
    now: stamp.value.at,
  }).summary;
  const proposal = checked<Proposal>(
    ProposalSchema,
    {
      id,
      journeyId: input.journeyId,
      baseVersionId: official.id,
      title: title.value,
      source: proposalSource,
      commands,
      rationale: rationale.value,
      evidenceIds: evidenceIds.value,
      impact,
      status: 'open',
      createdAt: stamp.value.at,
    },
    'INVALID_PROPOSAL',
    'proposal',
  );
  if (!proposal.ok) {
    return proposal;
  }

  const filed = work.tables.writeProposal(proposal.value, 'insert');
  for (const branch of branches) {
    work.updateBranch({ ...branch, status: 'proposed' });
  }
  return {
    ok: true,
    value: {
      proposal: filed,
      ids,
      lines: describeCommands(official.snapshot, filed.commands, namesFor(state, journey)),
    },
  };
}

// --- Editing a proposal ------------------------------------------------------------------------

/**
 * Checks the lines to remove: integers, each a line of the proposal, no repeats, at least one,
 * in any order.
 */
function parseRemoveLines(lines: unknown, count: number): StoreResult<number[]> {
  if (!Array.isArray(lines) || lines.length === 0) {
    return failure(
      'INVALID_COMMAND',
      'Choose at least one line to remove, or leave removeLines out to keep every line.',
    );
  }
  let range = `this proposal's lines are 0 to ${count - 1}`;
  if (count === 0) {
    range = 'this proposal has no lines';
  } else if (count === 1) {
    range = "this proposal's only line is 0";
  }
  const seen = new Set<number>();
  for (const [position, line] of (lines as unknown[]).entries()) {
    if (typeof line !== 'number' || !Number.isInteger(line) || line < 0 || line >= count) {
      return failure(
        'INVALID_COMMAND',
        `removeLines[${position}] is ${shown(line)}, but ${range}. ` +
          "Send each line's 0-based position.",
      );
    }
    if (seen.has(line)) {
      return failure(
        'INVALID_COMMAND',
        `removeLines[${position}] repeats the line ${line}. List each line once.`,
      );
    }
    seen.add(line);
  }
  return { ok: true, value: [...seen] };
}

/**
 * Changes an open proposal's title or rationale, or removes lines with every line that needs
 * them, by `removeProposalLines` on the version it was written against. The impact is worked out
 * again at `at`, on the draft as it is now.
 */
export function editProposal(
  work: FlowWork,
  id: Id,
  patch: ProposalPatch,
  at: string,
): StoreResult<EditedProposal> {
  const time = parseTime(at);
  if (!time.ok) {
    return time;
  }
  const proposal = work.tables.getProposal(id);
  if (proposal === undefined) {
    return proposalNotFound(id);
  }
  if (proposal.status !== 'open') {
    return failure('NOT_OPEN', ALREADY_DECIDED);
  }
  const { title, rationale, removeLines } = patch;
  if (title === undefined && rationale === undefined && removeLines === undefined) {
    return failure(
      'INVALID_COMMAND',
      'There is nothing to change. Send a new title, a new rationale or the lines to remove.',
    );
  }
  let edited: Proposal = proposal;
  if (title !== undefined) {
    const checkedTitle = checkText(title, TITLE, 'INVALID_PROPOSAL');
    if (!checkedTitle.ok) {
      return checkedTitle;
    }
    edited = { ...edited, title: checkedTitle.value };
  }
  if (rationale !== undefined) {
    const checkedRationale = checkText(rationale, PROPOSAL_RATIONALE, 'INVALID_PROPOSAL');
    if (!checkedRationale.ok) {
      return checkedRationale;
    }
    edited = { ...edited, rationale: checkedRationale.value };
  }

  const state = work.state();
  const journey = own(state.journeys, proposal.journeyId);
  if (journey === undefined) {
    return journeyNotFound(proposal.journeyId);
  }
  const base = own(state.versions, proposal.baseVersionId);
  if (base === undefined) {
    return failure('NOT_FOUND', 'The version this proposal was written against is gone.');
  }
  let removed: number[] = [];
  if (removeLines !== undefined) {
    const lines = parseRemoveLines(removeLines, proposal.commands.length);
    if (!lines.ok) {
      return lines;
    }
    const kept = removeProposalLines(base.snapshot, proposal.commands, lines.value);
    edited = { ...edited, commands: kept.commands };
    removed = kept.removed;
  }
  edited = {
    ...edited,
    impact: computeImpact({
      draft: journey.draft,
      base: base.snapshot,
      commands: edited.commands,
      evidence: journey.records.evidence,
      now: time.value,
    }).summary,
  };
  return { ok: true, value: { proposal: work.tables.writeProposal(edited, 'update'), removed } };
}

// --- Deciding (contract 3.3) -------------------------------------------------------------------

/**
 * Decides an open proposal, as a person (contract 3.3). A merge needs a review with no conflicts
 * and something to release: it appends the proposal's commands to the draft (when it has any)
 * and releases the draft as the next version, both tagged with the decision, then records the
 * decision, closes the proposal and marks its branches merged. A decline records the decision,
 * closes the proposal and marks its branches declined. An investigation opens one and records the
 * decision, and the proposal stays open with its branches proposed (D34). `newId` gives the
 * decision's id first, then the version's or the investigation's.
 */
export function decideProposal(
  work: FlowWork,
  id: Id,
  input: DecideInput,
  actor: Actor,
  at: string,
  newId: () => Id,
): StoreResult<DecideResult> {
  const stamp = parseStamp(actor, at);
  if (!stamp.ok) {
    return stamp;
  }
  const proposal = work.tables.getProposal(id);
  if (proposal === undefined) {
    return proposalNotFound(id);
  }
  if (proposal.status !== 'open') {
    return failure('NOT_OPEN', ALREADY_DECIDED);
  }
  const person = stamp.value.actor;
  if (person.kind !== 'person') {
    return failure('INVALID_COMMAND', 'Only a person can decide.');
  }
  const rationale = checkText(input.rationale, DECISION_RATIONALE, 'INVALID_COMMAND');
  if (!rationale.ok) {
    return rationale;
  }
  if (!DECISION_LOOPS.has(input.loop)) {
    return failure(
      'INVALID_COMMAND',
      `The loop is ${shown(input.loop)}, but it must be "single", "double" or "triple".`,
    );
  }
  const decided = {
    work,
    proposal,
    rationale: rationale.value,
    person,
    at: stamp.value.at,
    newId,
  };
  switch (input.outcome) {
    case 'merge':
      return merge(decided, input);
    case 'decline':
      return decline(decided, input);
    case 'investigate':
      return investigate(decided, input);
    default:
      return failure(
        'INVALID_COMMAND',
        `The outcome is ${shown((input as { outcome?: unknown }).outcome)}, but it must be ` +
          '"merge", "decline" or "investigate".',
      );
  }
}

/** What every outcome works from, after the checks they share. */
interface Deciding {
  work: FlowWork;
  proposal: Proposal;
  rationale: string;
  person: Extract<Actor, { kind: 'person' }>;
  at: string;
  newId: () => Id;
}

/** The decision's id from `newId`, or `DUPLICATE_ID` if a decision already has it. */
function decisionId({ work, newId }: Deciding): StoreResult<Id> {
  const id = newId();
  if (work.tables.getDecision(id) !== undefined) {
    return failure(
      'DUPLICATE_ID',
      `The id ${id} is already used by another decision. Give the decision a new id.`,
    );
  }
  return { ok: true, value: id };
}

/** Records the decision, after its schema check. */
function recordDecision(deciding: Deciding, decision: Decision): StoreResult<Decision> {
  const valid = checked(DecisionSchema, decision, 'INVALID_COMMAND', 'decision');
  if (!valid.ok) {
    return valid;
  }
  return {
    ok: true,
    value: deciding.work.tables.insertDecision(valid.value, deciding.proposal.journeyId),
  };
}

function merge(
  deciding: Deciding,
  input: Extract<DecideInput, { outcome: 'merge' }>,
): StoreResult<DecideResult> {
  const { work, proposal, person, at } = deciding;
  const reviewed = proposalReview(work.state(), proposal, at);
  if (!reviewed.ok) {
    return { ok: false, error: reviewed.error };
  }
  const { review } = reviewed;
  if (review.blocked !== null) {
    return failure(
      review.impact.conflicts.length > 0 ? 'CONFLICTS' : 'NOTHING_TO_RELEASE',
      review.blocked,
    );
  }
  const id = decisionId(deciding);
  if (!id.ok) {
    return id;
  }
  const versionId = deciding.newId();
  const note =
    typeof input.note === 'string' && input.note.trim() !== '' ? input.note.trim() : proposal.title;

  const source = { kind: 'decision', decisionId: id.value } as const;
  if (proposal.commands.length > 0) {
    // The review found no conflicts, so every line applies to the draft as it is now.
    const applied = work.append({
      journeyId: proposal.journeyId,
      commands: proposal.commands,
      actor: person,
      at,
      source,
    });
    if (!applied.ok) {
      return applied;
    }
  }
  const released = work.append({
    journeyId: null,
    commands: [
      {
        type: 'releaseVersion',
        version: {
          id: versionId,
          journeyId: proposal.journeyId,
          number: review.nextVersion,
          note,
          releasedAt: at,
          decisionId: id.value,
        },
      },
    ],
    actor: person,
    at,
    source,
  });
  if (!released.ok) {
    // No line is to blame: the version itself can't be released.
    return { ok: false, error: released.error };
  }
  const version = own(work.state().versions, versionId);
  if (version === undefined) {
    throw new Error(`Releasing the version ${versionId} left no version in the state.`);
  }

  const decision = recordDecision(deciding, {
    id: id.value,
    proposalId: proposal.id,
    outcome: 'merge',
    rationale: deciding.rationale,
    decidedBy: [person.userId],
    loop: input.loop,
    decidedAt: at,
    versionId,
  });
  if (!decision.ok) {
    return decision;
  }
  const closed = work.tables.writeProposal({ ...proposal, status: 'decided' }, 'update');
  setSourceBranches(work, proposal, 'merged');
  return {
    ok: true,
    value: { decision: decision.value, proposal: closed, version, writes: [...work.writes()] },
  };
}

function decline(
  deciding: Deciding,
  input: Extract<DecideInput, { outcome: 'decline' }>,
): StoreResult<DecideResult> {
  const { work, proposal, person, at } = deciding;
  const id = decisionId(deciding);
  if (!id.ok) {
    return id;
  }
  const decision = recordDecision(deciding, {
    id: id.value,
    proposalId: proposal.id,
    outcome: 'decline',
    rationale: deciding.rationale,
    decidedBy: [person.userId],
    loop: input.loop,
    decidedAt: at,
  });
  if (!decision.ok) {
    return decision;
  }
  const closed = work.tables.writeProposal({ ...proposal, status: 'decided' }, 'update');
  setSourceBranches(work, proposal, 'declined');
  return { ok: true, value: { decision: decision.value, proposal: closed, writes: [] } };
}

function investigate(
  deciding: Deciding,
  input: Extract<DecideInput, { outcome: 'investigate' }>,
): StoreResult<DecideResult> {
  const { work, proposal, person, at } = deciding;
  // From a request, the investigation may be missing or anything.
  const asked = input.investigation as Record<string, unknown> | null | undefined;
  if (typeof asked !== 'object' || asked === null) {
    return failure(
      'INVALID_COMMAND',
      'Say what to investigate: a hypothesis and the owner role, and if you like a due date ' +
        'and a step.',
    );
  }
  const words = investigationText({
    hypothesis: asked.hypothesis,
    ownerRole: asked.ownerRole,
    dueAt: asked.dueAt,
  });
  if (!words.ok) {
    return words;
  }
  let elementId: Id | undefined;
  if (asked.elementId !== undefined) {
    const element = elementOfJourney(work.state(), proposal.journeyId, asked.elementId);
    if (!element.ok) {
      return element;
    }
    elementId = element.value;
  }

  const id = decisionId(deciding);
  if (!id.ok) {
    return id;
  }
  const opened = insertInvestigation(work, {
    id: deciding.newId(),
    journeyId: proposal.journeyId,
    ...(elementId === undefined ? {} : { elementId }),
    hypothesis: words.value.hypothesis,
    ownerRole: words.value.ownerRole,
    status: 'open',
    ...(words.value.dueAt === undefined ? {} : { dueAt: words.value.dueAt }),
    openedAt: at,
  });
  if (!opened.ok) {
    return opened;
  }
  const decision = recordDecision(deciding, {
    id: id.value,
    proposalId: proposal.id,
    outcome: 'investigate',
    rationale: deciding.rationale,
    decidedBy: [person.userId],
    loop: input.loop,
    decidedAt: at,
    investigationId: opened.value.id,
  });
  if (!decision.ok) {
    return decision;
  }
  return {
    ok: true,
    value: { decision: decision.value, proposal, investigation: opened.value, writes: [] },
  };
}

// --- Investigations ----------------------------------------------------------------------------

/** Inserts a new investigation, after its schema check and that no investigation has its id. */
function insertInvestigation(
  work: FlowWork,
  investigation: Investigation,
): StoreResult<Investigation> {
  const valid = checked(InvestigationSchema, investigation, 'INVALID_COMMAND', 'investigation');
  if (!valid.ok) {
    return valid;
  }
  if (work.tables.getInvestigation(valid.value.id) !== undefined) {
    return failure(
      'DUPLICATE_ID',
      `The id ${valid.value.id} is already used by another investigation. Give the ` +
        'investigation a new id.',
    );
  }
  return { ok: true, value: work.tables.writeInvestigation(valid.value, 'insert') };
}

/**
 * Opens an investigation from a gap of the journey now, an element of its draft or official
 * version, or both. With only a gap, the element is the gap's, when it has one.
 */
export function openInvestigation(
  work: FlowWork,
  input: InvestigationInput,
  at: string,
  id: Id,
): StoreResult<Investigation> {
  const time = parseTime(at);
  if (!time.ok) {
    return time;
  }
  const state = work.state();
  const journey = own(state.journeys, input.journeyId);
  if (journey === undefined) {
    return journeyNotFound(input.journeyId);
  }
  const { gapId } = input;
  if (gapId === undefined && input.elementId === undefined) {
    return failure(
      'INVALID_COMMAND',
      'Say what to investigate: a gap, an element, or both. Send a gapId, an elementId or both.',
    );
  }
  let gapElement: Id | undefined;
  if (gapId !== undefined) {
    const gap = gapsNow(work, input.journeyId).find((candidate) => candidate.id === gapId);
    if (gap === undefined) {
      return gapNotFound(gapId, journey.draft.journey.name);
    }
    gapElement = gap.elementId;
  }
  if (input.elementId !== undefined) {
    const element = elementOfJourney(state, input.journeyId, input.elementId);
    if (!element.ok) {
      return element;
    }
  }
  // With only a gap, the investigation is on the gap's element, when it has one.
  const elementId = input.elementId ?? gapElement;
  const words = investigationText(input);
  if (!words.ok) {
    return words;
  }
  return insertInvestigation(work, {
    id,
    journeyId: input.journeyId,
    ...(gapId === undefined ? {} : { gapId }),
    ...(elementId === undefined ? {} : { elementId }),
    hypothesis: words.value.hypothesis,
    ownerRole: words.value.ownerRole,
    status: 'open',
    ...(words.value.dueAt === undefined ? {} : { dueAt: words.value.dueAt }),
    openedAt: time.value,
  });
}

/** Moves an investigation that isn't closed to another status. */
export function setInvestigationStatus(
  work: FlowWork,
  id: Id,
  status: Investigation['status'],
): StoreResult<Investigation> {
  // From a request, the status may be anything.
  if (!INVESTIGATION_STATUSES.has(status)) {
    return failure(
      'INVALID_COMMAND',
      `An investigation can't be set to ${shown(status)}. Send "open", "reporting" or "closed".`,
    );
  }
  const investigation = work.tables.getInvestigation(id);
  if (investigation === undefined) {
    return failure(
      'NOT_FOUND',
      `There is no investigation with the id ${id}. Check the id and try again.`,
    );
  }
  if (investigation.status === 'closed') {
    return failure('WRONG_STATUS', 'This investigation is closed.');
  }
  if (investigation.status === status) {
    return failure('WRONG_STATUS', `This investigation is already ${status}.`);
  }
  return {
    ok: true,
    value: work.tables.writeInvestigation({ ...investigation, status }, 'update'),
  };
}

// --- Board summaries and gap labels (D33) ------------------------------------------------------

/** Writes the journey's board summary, replacing the one it had. */
export function setNarrative(
  work: FlowWork,
  journeyId: Id,
  text: string,
  author: Actor,
  at: string,
): StoreResult<BoardNarrative> {
  const stamp = parseStamp(author, at);
  if (!stamp.ok) {
    return stamp;
  }
  if (own(work.state().journeys, journeyId) === undefined) {
    return journeyNotFound(journeyId);
  }
  const words = checkText(text, NARRATIVE, 'INVALID_COMMAND');
  if (!words.ok) {
    return words;
  }
  return {
    ok: true,
    value: work.tables.writeNarrative({
      journeyId,
      text: words.value,
      author: stamp.value.actor,
      writtenAt: stamp.value.at,
    }),
  };
}

/** Removes the journey's board summary. The flow rev still moves on. */
export function clearNarrative(work: FlowWork, journeyId: Id): StoreResult<null> {
  const journey = own(work.state().journeys, journeyId);
  if (journey === undefined) {
    return journeyNotFound(journeyId);
  }
  if (work.tables.getNarrative(journeyId) === undefined) {
    return failure('NOT_FOUND', `"${journey.draft.journey.name}" has no board summary.`);
  }
  work.tables.deleteNarrative(journeyId);
  return { ok: true, value: null };
}

/**
 * Labels gaps of the journey now, each replacing the label the gap had. Returns the journey's
 * labels by gap id. A message about one label names its position in `labels`.
 */
export function labelGaps(
  work: FlowWork,
  journeyId: Id,
  labels: { gapId: Id; label: string }[],
  author: Actor,
  at: string,
): StoreResult<GapLabel[]> {
  const stamp = parseStamp(author, at);
  if (!stamp.ok) {
    return stamp;
  }
  const journey = own(work.state().journeys, journeyId);
  if (journey === undefined) {
    return journeyNotFound(journeyId);
  }
  const name = journey.draft.journey.name;
  if (!Array.isArray(labels) || labels.length === 0) {
    return failure(
      'INVALID_COMMAND',
      'There are no labels. Send at least one: a gap id and a short label for it.',
    );
  }
  if (labels.length > MAX_LABELS_PER_CALL) {
    return failure(
      'INVALID_COMMAND',
      `There are ${withCommas(labels.length)} labels, and the most in one call is ` +
        `${MAX_LABELS_PER_CALL}. Send them in several calls.`,
    );
  }

  const gapIds = new Set(gapsNow(work, journeyId).map((gap) => gap.id));
  const written: GapLabel[] = [];
  const seen = new Set<Id>();
  for (const [position, item] of (labels as unknown[]).entries()) {
    const { gapId, label } = (item ?? {}) as { gapId?: unknown; label?: unknown };
    if (typeof gapId !== 'string' || !gapIds.has(gapId)) {
      return gapNotFound(gapId, name);
    }
    if (seen.has(gapId)) {
      return failure(
        'INVALID_COMMAND',
        `labels[${position}] repeats the gap ${gapId}. Give each gap one label.`,
      );
    }
    seen.add(gapId);
    const words = checkText(
      label,
      {
        name: `labels[${position}]`,
        max: MAX_GAP_LABEL_LENGTH,
        blank:
          `labels[${position}] is blank. Give each gap a short label, for example ` +
          '"Medicines at home".',
      },
      'INVALID_COMMAND',
    );
    if (!words.ok) {
      return words;
    }
    written.push({
      gapId,
      journeyId,
      label: words.value,
      author: stamp.value.actor,
      labelledAt: stamp.value.at,
    });
  }
  for (const label of written) {
    work.tables.writeGapLabel(label);
  }
  return {
    ok: true,
    value: work.tables
      .listGapLabels(journeyId)
      .sort((left, right) => (left.gapId < right.gapId ? -1 : left.gapId > right.gapId ? 1 : 0)),
  };
}

// --- The seed loader ---------------------------------------------------------------------------

/**
 * Inserts a whole proposal as it is, with the next flow rev: for the seed loader only. Checks it
 * with `ProposalSchema` (`INVALID_PROPOSAL`), that no proposal has its id (`DUPLICATE_ID`), that
 * its journey exists, and that its base is a version of that journey (`NOT_FOUND`).
 */
export function insertProposal(work: FlowWork, proposal: Proposal): StoreResult<Proposal> {
  const parsed = ProposalSchema.safeParse(proposal);
  if (!parsed.success) {
    return failure(
      'INVALID_PROPOSAL',
      `The proposal isn't valid. ${formatIssues(parsed.error.issues, '(proposal)')}`,
    );
  }
  const valid = parsed.data;
  if (work.tables.getProposal(valid.id) !== undefined) {
    return failure(
      'DUPLICATE_ID',
      `The id ${valid.id} is already used by another proposal. Give the proposal a new id.`,
    );
  }
  const state = work.state();
  const journey = own(state.journeys, valid.journeyId);
  if (journey === undefined) {
    return journeyNotFound(valid.journeyId);
  }
  if (own(state.versions, valid.baseVersionId)?.journeyId !== valid.journeyId) {
    return failure(
      'NOT_FOUND',
      `There is no version with the id ${valid.baseVersionId} of ` +
        `"${journey.draft.journey.name}". Base the proposal on one of its versions.`,
    );
  }
  return { ok: true, value: work.tables.writeProposal(valid, 'insert') };
}
