import { emptySnapshot, emptyWorkspace } from '@journeymapper/model';
import type {
  AnyCommand,
  BoardData,
  BoardMetric,
  BoardNarrative,
  Branch,
  Command,
  Decision,
  GapLabel,
  GapView,
  Investigation,
  LogEntry,
  Proposal,
  Suggestion,
  Version,
} from '@journeymapper/model';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  acceptSuggestion,
  appendBranchCommands,
  clearNarrative,
  createClient,
  decideProposal,
  discardBranch,
  editProposal,
  fetchBackup,
  fetchBoard,
  fetchBranches,
  fetchDecision,
  fetchExports,
  fetchFlow,
  fetchGaps,
  fetchHistory,
  fetchRender,
  fetchState,
  fetchSuggestions,
  fetchUndoState,
  fileReleaseProposal,
  openInvestigation,
  postCommands,
  postRedo,
  pictureUrl,
  postUndo,
  putRender,
  rejectSuggestion,
  releaseVersion,
  renderUrl,
  saveAccount,
  saveBranch,
  setInvestigationStatus,
  shareBranch,
  undoBranch,
  uploadPicture,
} from './client';
import type { FetchLike } from './client';
import type {
  ApiResult,
  Backup,
  DecideInput,
  ExportFile,
  ExportsResponse,
  InvestigationInput,
} from './types';

// A fake `fetch` answers each test's request, and the test reads back what was sent.

const NETWORK_MESSAGE = "Can't reach the local server. Start it with pnpm start.";
const BAD_RESPONSE_MESSAGE = "The local server sent a response the app can't read.";

const JOURNEY = '01JOURNEY';
const COMMANDS: AnyCommand[] = [
  { type: 'renameStage', stageId: 'S1', name: 'Arrival' },
  { type: 'removeElement', elementId: 'E1' },
];
const UNDO_STATE = { canUndo: true, canRedo: false };
const WRITE_RESPONSE = {
  seq: 7,
  journeyId: JOURNEY,
  kind: 'do',
  events: [],
  undo: UNDO_STATE,
};
const LOG_ENTRY: LogEntry = {
  seq: 7,
  at: '2026-10-17T12:00:00.000Z',
  actor: { kind: 'person', userId: 'local' },
  journeyId: JOURNEY,
  kind: 'do',
  targetSeq: null,
  commands: COMMANDS,
  inverse: [],
};

const SUGGESTION: Suggestion = {
  id: '01SUGGESTION',
  journeyId: JOURNEY,
  target: { kind: 'draft' },
  commands: [{ type: 'renameStage', stageId: 'S1', name: 'Arrival' }],
  summary: ["Rename the stage 'Access care' to 'Arrival'"],
  source: { kind: 'assistant', client: 'claude-code' },
  status: 'pending',
  createdAt: '2026-10-17T12:00:00.000Z',
};
const ISSUES = [
  {
    index: 3,
    path: 'element.stageId',
    code: 'UNKNOWN_PLACEHOLDER',
    message: 'Command 4 (addElement "Call"), element.stageId: "$return" isn\u2019t defined.',
  },
  { index: null, path: '', code: 'EMPTY', message: 'The suggestion has no commands.' },
];

const BRANCH: Branch = {
  id: '01BRANCH',
  journeyId: JOURNEY,
  baseVersionId: '01VERSION',
  author: { kind: 'person', userId: 'local' },
  authorRole: 'Community nurse',
  showName: false,
  account: { text: 'I visit at home and the plan is rarely there.', stageId: '01STAGE' },
  commands: [],
  status: 'pending',
  createdAt: '2026-10-19T12:00:00.000Z',
};
// An account as My step saves it.
const ACCOUNT = {
  journeyId: JOURNEY,
  authorRole: 'Community nurse',
  text: 'I visit at home and the plan is rarely there.',
  stageId: '01STAGE',
};
const BRANCH_COMMANDS: Command[] = [
  { type: 'renameStage', stageId: 'S1', name: 'Arrival' },
  { type: 'removeElement', elementId: 'E1' },
];
const GAP_VIEW: GapView = {
  gap: {
    id: '01GAP',
    journeyId: JOURNEY,
    stageId: '01STAGE',
    elementId: '01E1',
    kind: 'missing',
    branchIds: ['01BRANCH', '01OTHERBRANCH'],
  },
  stageName: 'Access care',
  title: 'Call the family',
  roles: ['Community nurse', 'GP'],
  reachedThreshold: false,
};
const BRANCH_ISSUES = [
  {
    index: 1,
    path: 'element.stageId',
    code: 'NOT_FOUND',
    message: 'Command 2 (addElement "Call"), element.stageId: there is no stage 01NOPE.',
  },
  { index: null, path: '', code: 'EMPTY', message: 'The branch has no commands.' },
];

// The decision flow's records, as the server sends them (decisions contract 2.1 and 4).
const PROPOSAL: Proposal = {
  id: '01PROPOSAL',
  journeyId: JOURNEY,
  baseVersionId: '01VERSION',
  title: 'Call the pharmacy before discharge',
  source: { kind: 'branches', branchIds: ['01BRANCH', '01OTHERBRANCH'] },
  commands: [{ type: 'renameStage', stageId: 'S1', name: 'Arrival' }],
  rationale: 'Two roles say the pharmacy call is missing.',
  evidenceIds: ['01EVIDENCE'],
  impact: {
    stagesTouched: ['01STAGE'],
    elementsTouched: [],
    rolesTouched: ['Community nurse'],
    agentsTouched: [],
    outcomesTouched: [],
    lintAfter: [],
    conflicts: [],
  },
  status: 'open',
  createdAt: '2026-10-19T12:00:00.000Z',
};
const DECISION: Decision = {
  id: '01DECISION',
  proposalId: PROPOSAL.id,
  outcome: 'merge',
  rationale: 'The call belongs before discharge.',
  decidedBy: ['local'],
  loop: 'double',
  decidedAt: '2026-10-20T09:00:00.000Z',
  versionId: '01VERSION2',
};
const INVESTIGATION: Investigation = {
  id: '01INVESTIGATION',
  journeyId: JOURNEY,
  gapId: '01GAP',
  elementId: '01E1',
  hypothesis: 'The pharmacy call is skipped when the discharge is late in the day.',
  ownerRole: 'Community nurse',
  status: 'open',
  dueAt: '2026-11-01T00:00:00.000Z',
  openedAt: '2026-10-19T12:00:00.000Z',
};
const VERSION: Version = {
  id: '01VERSION2',
  journeyId: JOURNEY,
  number: 2,
  snapshot: emptySnapshot({
    id: JOURNEY,
    serviceId: '01SERVICE',
    name: 'Frailty pathway',
    stageIds: [],
    laneIds: [],
    gapThreshold: 3,
  }),
  note: 'Pharmacy call added',
  decisionId: DECISION.id,
  releasedAt: '2026-10-20T09:00:00.000Z',
};
const NARRATIVE: BoardNarrative = {
  journeyId: JOURNEY,
  text: 'Medicines checks are slower than the target.',
  author: { kind: 'assistant', client: 'claude-code' },
  writtenAt: '2026-10-20T08:00:00.000Z',
};
const GAP_LABEL: GapLabel = {
  gapId: '01GAP',
  journeyId: JOURNEY,
  label: 'Medicines',
  author: { kind: 'assistant', client: 'claude-code' },
  labelledAt: '2026-10-20T08:00:00.000Z',
};
const FLOW = {
  rev: 12,
  proposals: [PROPOSAL],
  decisions: [DECISION],
  investigations: [INVESTIGATION],
  narratives: [NARRATIVE],
  gapLabels: [GAP_LABEL],
};
const EXPORT_FILES: ExportFile[] = [
  { path: 'README.md', kind: 'index', title: 'Index (README.md)', text: '# Index\n' },
  {
    path: 'journey.mmd',
    kind: 'diagram',
    title: 'Journey diagram (Mermaid)',
    text: '%% Frailty pathway, from journeymapper\nflowchart LR\n  %% No stages are recorded.\n',
  },
  {
    path: 'skills/frailty-access-care/SKILL.md',
    kind: 'skill',
    title: 'Access care (SKILL.md)',
    text: '---\nname: frailty-access-care\n---\n',
  },
  {
    path: 'manuals/community-nurse.md',
    kind: 'manual',
    title: 'Delivery manual: Community nurse',
    text: '# Delivery manual: Community nurse\n',
  },
];
const EXPORTS: ExportsResponse = {
  versionId: '01VERSION2',
  journeyId: JOURNEY,
  number: 2,
  journeySlug: 'frailty-pathway',
  files: EXPORT_FILES,
};
// An image someone added, and a drawing the app made (visual contract 4).
const IMAGE_ID = '0123456789abcdef'.repeat(4);
const RENDER_KEY = 'abcdef0123456789'.repeat(4);
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 255]);
const BACKUP: Backup = {
  format: 'journeymapper-backup',
  formatVersion: 2,
  schemaVersion: 7,
  exportedAt: '2026-10-21T14:03:22.123Z',
  tables: {
    meta: [{ key: 'schema_version', value: '7' }],
    command_log: [
      {
        seq: 1,
        journey_id: JOURNEY,
        kind: 'do',
        actor: { kind: 'person', userId: 'local' },
        commands: [{ type: 'renameStage', stageId: 'S1', name: 'Arrival' }],
        inverse: null,
      },
    ],
    services: [],
    journeys: [],
    // M8: each image's bytes in base64.
    pictures: [
      {
        id: IMAGE_ID,
        mime: 'image/png',
        bytes: 'iVBORw0KGgoBAgP/',
        created_at: '2026-10-25T09:00:00.000Z',
      },
    ],
  },
};
// A backup from before M8: format 1, with no pictures table.
const BACKUP_BEFORE_PICTURES: Backup = {
  ...BACKUP,
  formatVersion: 1,
  tables: Object.fromEntries(Object.entries(BACKUP.tables).filter(([name]) => name !== 'pictures')),
};
const BOARD_METRIC: BoardMetric = {
  metricId: '01METRIC',
  name: 'Days to a medicines check',
  unit: 'days',
  synthetic: true,
  outcome: 'People get their medicines checked soon after they come home',
  stageName: 'Return home',
  status: 'off-target',
  latest: { at: '2026-10-19T00:00:00.000Z', value: 6 },
  threshold: { op: '<', value: 3 },
};
// A metric with no data point and no target yet.
const BOARD_METRIC_PLAIN: BoardMetric = {
  metricId: '01METRIC2',
  name: 'Calls answered',
  unit: 'calls',
  synthetic: false,
  outcome: 'People reach the service',
  stageName: 'Access care',
  status: 'unknown',
};
const BOARD: BoardData = {
  journey: { id: JOURNEY, name: 'Frailty pathway', serviceName: 'Community care' },
  official: { id: '01VERSION2', number: 2, releasedAt: '2026-10-20T09:00:00.000Z' },
  narrative: NARRATIVE,
  metrics: { person: [BOARD_METRIC], business: [] },
  gaps: [{ ...GAP_VIEW, proposalIds: [PROPOSAL.id], label: 'Medicines' }],
  gapCount: 4,
  investigations: [INVESTIGATION],
  waiting: [{ proposal: PROPOSAL, state: 'waiting' }],
  lastDecisions: [{ decision: DECISION, proposalTitle: PROPOSAL.title, versionNumber: 2 }],
};
// What the app sends to file, edit and decide on proposals and to open investigations.
const RELEASE_PROPOSAL = {
  journeyId: JOURNEY,
  title: 'Release the draft changes',
  rationale: 'The draft is ready for the next version.',
};
const MERGE = {
  outcome: 'merge',
  rationale: 'The call belongs before discharge.',
  loop: 'double',
  note: 'Pharmacy call added',
} satisfies DecideInput;
const DECLINE = {
  outcome: 'decline',
  rationale: 'The hospital already does this.',
  loop: 'single',
} satisfies DecideInput;
const INVESTIGATE = {
  outcome: 'investigate',
  rationale: 'We need to see how often it is skipped first.',
  loop: 'triple',
  investigation: {
    hypothesis: 'It is skipped late in the day.',
    ownerRole: 'Community nurse',
    dueAt: '2026-11-01T00:00:00.000Z',
    elementId: '01E1',
  },
} satisfies DecideInput;
const OPEN_INVESTIGATION = {
  journeyId: JOURNEY,
  gapId: '01GAP',
  elementId: '01E1',
  hypothesis: 'The pharmacy call is skipped when the discharge is late in the day.',
  ownerRole: 'Community nurse',
  dueAt: '2026-11-01T00:00:00.000Z',
};
const PROPOSAL_ISSUES = [
  {
    index: 0,
    path: 'commands',
    code: 'NOT_FOUND',
    message: 'Command 1 (renameStage), stageId: there is no stage S1.',
  },
  { index: null, path: '', code: 'EMPTY', message: 'The proposal has no commands.' },
];

// Records with one wrong field each, which no call accepts in place of a real one.
const WRONG_PROPOSALS: unknown[] = [
  null,
  'P',
  {},
  { ...PROPOSAL, id: 7 },
  { ...PROPOSAL, journeyId: undefined },
  { ...PROPOSAL, baseVersionId: undefined },
  { ...PROPOSAL, title: 4 },
  { ...PROPOSAL, source: 'branches' },
  { ...PROPOSAL, commands: {} },
  { ...PROPOSAL, rationale: undefined },
  { ...PROPOSAL, evidenceIds: 'E' },
  { ...PROPOSAL, evidenceIds: [1] },
  { ...PROPOSAL, impact: null },
  { ...PROPOSAL, status: 'merged' },
  { ...PROPOSAL, createdAt: 3 },
];
const WRONG_DECISIONS: unknown[] = [
  null,
  'D',
  {},
  { ...DECISION, id: 7 },
  { ...DECISION, proposalId: undefined },
  { ...DECISION, outcome: 'approve' },
  { ...DECISION, rationale: undefined },
  { ...DECISION, decidedBy: 'local' },
  { ...DECISION, decidedBy: [7] },
  { ...DECISION, loop: 'quadruple' },
  { ...DECISION, decidedAt: 3 },
  { ...DECISION, versionId: 7 },
  { ...DECISION, investigationId: 7 },
];
const WRONG_INVESTIGATIONS: unknown[] = [
  null,
  'I',
  {},
  { ...INVESTIGATION, id: 7 },
  { ...INVESTIGATION, journeyId: undefined },
  { ...INVESTIGATION, gapId: 7 },
  { ...INVESTIGATION, elementId: 7 },
  { ...INVESTIGATION, hypothesis: undefined },
  { ...INVESTIGATION, ownerRole: 4 },
  { ...INVESTIGATION, status: 'done' },
  { ...INVESTIGATION, dueAt: 7 },
  { ...INVESTIGATION, openedAt: 3 },
];
const WRONG_VERSIONS: unknown[] = [
  {},
  'V',
  { ...VERSION, id: 7 },
  { ...VERSION, journeyId: undefined },
  { ...VERSION, number: '2' },
  { ...VERSION, snapshot: null },
  { ...VERSION, note: undefined },
  { ...VERSION, decisionId: 7 },
  { ...VERSION, releasedAt: 3 },
];
const WRONG_NARRATIVES: unknown[] = [
  'N',
  {},
  { ...NARRATIVE, journeyId: undefined },
  { ...NARRATIVE, text: 3 },
  { ...NARRATIVE, author: 'claude' },
  { ...NARRATIVE, writtenAt: 3 },
];
const WRONG_GAP_LABELS: unknown[] = [
  null,
  'L',
  {},
  { ...GAP_LABEL, gapId: 7 },
  { ...GAP_LABEL, journeyId: undefined },
  { ...GAP_LABEL, label: 3 },
  { ...GAP_LABEL, author: 'claude' },
  { ...GAP_LABEL, labelledAt: 3 },
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** A fake fetch that answers with `response` once. */
function answering(response: Response | Promise<Response>) {
  return vi.fn<FetchLike>().mockImplementation(() => Promise.resolve(response));
}

/** The request the fake received: its URL and the options it was given. */
function sentRequest(fake: ReturnType<typeof answering>): { url: string; init: RequestInit } {
  expect(fake).toHaveBeenCalledTimes(1);
  const [url, init] = fake.mock.calls[0] ?? [];
  expect(url).toBeTypeOf('string');
  return { url: url ?? '', init: init ?? {} };
}

function headersOf(init: RequestInit): Headers {
  return new Headers(init.headers);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('fetchState', () => {
  it('gets /api/state and returns the response', async () => {
    const body = { seq: 12, state: emptyWorkspace() };
    const fake = answering(jsonResponse(body));

    const result = await createClient(fake).fetchState();

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/state');
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(result).toEqual({ ok: true, value: body });
  });
});

describe('postCommands', () => {
  it('posts { journeyId, commands } as JSON to /api/commands', async () => {
    const fake = answering(jsonResponse(WRITE_RESPONSE));

    const result = await createClient(fake).postCommands(JOURNEY, COMMANDS);

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/commands');
    expect(init.method).toBe('POST');
    expect(headersOf(init).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual({ journeyId: JOURNEY, commands: COMMANDS });
    expect(result).toEqual({ ok: true, value: WRITE_RESPONSE });
  });

  it('sends a null journeyId for workspace commands and accepts a null undo state', async () => {
    const reply = { ...WRITE_RESPONSE, journeyId: null, undo: null };
    const fake = answering(jsonResponse(reply));

    const result = await createClient(fake).postCommands(null, COMMANDS);

    const { init } = sentRequest(fake);
    expect(JSON.parse(init.body as string)).toEqual({ journeyId: null, commands: COMMANDS });
    expect(result).toEqual({ ok: true, value: reply });
  });
});

describe('postUndo and postRedo', () => {
  it('post to the journey with no body', async () => {
    const undoFake = answering(jsonResponse({ ...WRITE_RESPONSE, kind: 'undo' }));
    const redoFake = answering(jsonResponse({ ...WRITE_RESPONSE, kind: 'redo' }));

    const undone = await createClient(undoFake).postUndo(JOURNEY);
    const redone = await createClient(redoFake).postRedo(JOURNEY);

    const undoRequest = sentRequest(undoFake);
    expect(undoRequest.url).toBe(`/api/journeys/${JOURNEY}/undo`);
    expect(undoRequest.init.method).toBe('POST');
    expect(undoRequest.init.body).toBeUndefined();
    expect(headersOf(undoRequest.init).has('Content-Type')).toBe(false);
    const redoRequest = sentRequest(redoFake);
    expect(redoRequest.url).toBe(`/api/journeys/${JOURNEY}/redo`);
    expect(redoRequest.init.method).toBe('POST');
    expect(redoRequest.init.body).toBeUndefined();
    expect(undone).toEqual({ ok: true, value: { ...WRITE_RESPONSE, kind: 'undo' } });
    expect(redone).toEqual({ ok: true, value: { ...WRITE_RESPONSE, kind: 'redo' } });
  });

  it('encode the journey id in the path', async () => {
    const fake = answering(jsonResponse(WRITE_RESPONSE));

    await createClient(fake).postUndo('a/b c');

    expect(sentRequest(fake).url).toBe('/api/journeys/a%2Fb%20c/undo');
  });
});

describe('fetchUndoState', () => {
  it('gets the journey’s undo state', async () => {
    const fake = answering(jsonResponse(UNDO_STATE));

    const result = await createClient(fake).fetchUndoState(JOURNEY);

    const { url, init } = sentRequest(fake);
    expect(url).toBe(`/api/journeys/${JOURNEY}/undo-state`);
    expect(init.method).toBe('GET');
    expect(result).toEqual({ ok: true, value: UNDO_STATE });
  });
});

describe('fetchHistory', () => {
  it('gets the history with no query when it is given only a journey', async () => {
    const fake = answering(jsonResponse({ entries: [LOG_ENTRY] }));

    const result = await createClient(fake).fetchHistory(JOURNEY);

    const { url, init } = sentRequest(fake);
    expect(url).toBe(`/api/journeys/${JOURNEY}/history`);
    expect(init.method).toBe('GET');
    expect(result).toEqual({ ok: true, value: [LOG_ENTRY] });
  });

  it('sends elementId and limit as query parameters', async () => {
    const both = answering(jsonResponse({ entries: [] }));
    const elementOnly = answering(jsonResponse({ entries: [] }));
    const limitOnly = answering(jsonResponse({ entries: [] }));

    await createClient(both).fetchHistory(JOURNEY, 'E1', 25);
    await createClient(elementOnly).fetchHistory(JOURNEY, 'E1');
    await createClient(limitOnly).fetchHistory(JOURNEY, undefined, 25);

    expect(sentRequest(both).url).toBe(`/api/journeys/${JOURNEY}/history?elementId=E1&limit=25`);
    expect(sentRequest(elementOnly).url).toBe(`/api/journeys/${JOURNEY}/history?elementId=E1`);
    expect(sentRequest(limitOnly).url).toBe(`/api/journeys/${JOURNEY}/history?limit=25`);
  });

  it('encodes the element id so it cannot add parameters', async () => {
    const fake = answering(jsonResponse({ entries: [] }));

    await createClient(fake).fetchHistory(JOURNEY, 'a&limit=1 b');

    const query = new URL(sentRequest(fake).url, 'http://localhost').searchParams;
    expect(query.get('elementId')).toBe('a&limit=1 b');
    expect(query.has('limit')).toBe(false);
  });

  it('returns the entries list, not the body around it', async () => {
    const fake = answering(jsonResponse({ entries: [LOG_ENTRY, { ...LOG_ENTRY, seq: 6 }] }));

    const result = await createClient(fake).fetchHistory(JOURNEY);

    expect(result).toEqual({ ok: true, value: [LOG_ENTRY, { ...LOG_ENTRY, seq: 6 }] });
  });
});

describe('fetchSuggestions', () => {
  it('gets /api/suggestions with no query when it is given none', async () => {
    const body = { rev: 4, suggestions: [SUGGESTION] };
    const fake = answering(jsonResponse(body));

    const result = await createClient(fake).fetchSuggestions();

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/suggestions');
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(result).toEqual({ ok: true, value: body });
  });

  it('sends status and journeyId as query parameters, and only the ones it is given', async () => {
    const both = answering(jsonResponse({ rev: 0, suggestions: [] }));
    const statusOnly = answering(jsonResponse({ rev: 0, suggestions: [] }));
    const journeyOnly = answering(jsonResponse({ rev: 0, suggestions: [] }));
    const neither = answering(jsonResponse({ rev: 0, suggestions: [] }));

    await createClient(both).fetchSuggestions({ status: 'pending', journeyId: JOURNEY });
    await createClient(statusOnly).fetchSuggestions({ status: 'partly' });
    await createClient(journeyOnly).fetchSuggestions({ journeyId: JOURNEY });
    await createClient(neither).fetchSuggestions({});

    expect(sentRequest(both).url).toBe(`/api/suggestions?status=pending&journeyId=${JOURNEY}`);
    expect(sentRequest(statusOnly).url).toBe('/api/suggestions?status=partly');
    expect(sentRequest(journeyOnly).url).toBe(`/api/suggestions?journeyId=${JOURNEY}`);
    expect(sentRequest(neither).url).toBe('/api/suggestions');
  });

  it('encodes the journey id so it cannot add parameters', async () => {
    const fake = answering(jsonResponse({ rev: 0, suggestions: [] }));

    await createClient(fake).fetchSuggestions({ journeyId: 'a&status=rejected b#c' });

    const query = new URL(sentRequest(fake).url, 'http://localhost').searchParams;
    expect(query.get('journeyId')).toBe('a&status=rejected b#c');
    expect(query.has('status')).toBe(false);
  });

  it('returns the rev and the suggestions in the server’s order', async () => {
    const older = { ...SUGGESTION, id: '01OLDER', status: 'rejected' } as const;
    const fake = answering(jsonResponse({ rev: 9, suggestions: [SUGGESTION, older] }));

    const result = await createClient(fake).fetchSuggestions();

    expect(result).toEqual({ ok: true, value: { rev: 9, suggestions: [SUGGESTION, older] } });
  });

  it('accepts an empty list', async () => {
    const result = await createClient(
      answering(jsonResponse({ rev: 0, suggestions: [] })),
    ).fetchSuggestions({ status: 'pending' });

    expect(result).toEqual({ ok: true, value: { rev: 0, suggestions: [] } });
  });

  it('is BAD_RESPONSE when the body is not a rev and a list of suggestions', async () => {
    const wrong = [
      {},
      [],
      null,
      'ok',
      [SUGGESTION],
      { suggestions: [] },
      { rev: '4', suggestions: [] },
      { rev: 4 },
      { rev: 4, suggestions: {} },
      { rev: 4, suggestions: [{}] },
      { rev: 4, suggestions: [SUGGESTION, null] },
      { rev: 4, suggestions: [{ ...SUGGESTION, status: 'done' }] },
      { rev: 4, suggestions: [{ ...SUGGESTION, id: 7 }] },
      { rev: 4, suggestions: [{ ...SUGGESTION, journeyId: undefined }] },
      { rev: 4, suggestions: [{ ...SUGGESTION, target: 'draft' }] },
      { rev: 4, suggestions: [{ ...SUGGESTION, commands: {} }] },
      { rev: 4, suggestions: [{ ...SUGGESTION, summary: 'one line' }] },
    ];
    for (const body of wrong) {
      expect(await createClient(answering(jsonResponse(body))).fetchSuggestions()).toStrictEqual({
        ok: false,
        error: { status: 200, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE },
      });
    }
  });
});

describe('acceptSuggestion', () => {
  const ACCEPTED: Suggestion = { ...SUGGESTION, status: 'partly' };

  it('posts { lines } as JSON to the suggestion’s accept route', async () => {
    const body = { suggestion: ACCEPTED, writes: [WRITE_RESPONSE] };
    const fake = answering(jsonResponse(body));

    const result = await createClient(fake).acceptSuggestion('01SUGGESTION', [0, 2, 3]);

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/suggestions/01SUGGESTION/accept');
    expect(init.method).toBe('POST');
    expect(headersOf(init).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toStrictEqual({ lines: [0, 2, 3] });
    expect(result).toEqual({ ok: true, value: body });
  });

  it('returns every write, as a new journey’s accept makes two', async () => {
    const body = {
      suggestion: { ...ACCEPTED, status: 'accepted' },
      writes: [
        { ...WRITE_RESPONSE, seq: 7, journeyId: null, undo: null },
        { ...WRITE_RESPONSE, seq: 8 },
      ],
    };

    const result = await createClient(answering(jsonResponse(body))).acceptSuggestion('S', [0]);

    expect(result).toEqual({ ok: true, value: body });
  });

  it('encodes the id in the path', async () => {
    const fake = answering(jsonResponse({ suggestion: ACCEPTED, writes: [] }));

    await createClient(fake).acceptSuggestion('a/b c?d', [0]);

    expect(sentRequest(fake).url).toBe('/api/suggestions/a%2Fb%20c%3Fd/accept');
  });

  it('sends the lines it is given, even none, and leaves it to the server to refuse', async () => {
    const fake = answering(jsonResponse({ suggestion: ACCEPTED, writes: [] }));

    await createClient(fake).acceptSuggestion('S', []);

    expect(JSON.parse(sentRequest(fake).init.body as string)).toStrictEqual({ lines: [] });
  });

  it('is BAD_RESPONSE when the body is not a suggestion and its writes', async () => {
    const wrong = [
      {},
      [],
      null,
      { suggestion: ACCEPTED },
      { writes: [] },
      { suggestion: {}, writes: [] },
      { suggestion: { ...ACCEPTED, status: 'done' }, writes: [] },
      { suggestion: ACCEPTED, writes: {} },
      { suggestion: ACCEPTED, writes: [{}] },
      { suggestion: ACCEPTED, writes: [WRITE_RESPONSE, { ...WRITE_RESPONSE, seq: '8' }] },
      { suggestion: ACCEPTED, writes: [{ ...WRITE_RESPONSE, kind: 'redone' }] },
      WRITE_RESPONSE,
    ];
    for (const body of wrong) {
      expect(
        await createClient(answering(jsonResponse(body))).acceptSuggestion('S', [0]),
      ).toStrictEqual({
        ok: false,
        error: { status: 200, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE },
      });
    }
  });
});

describe('rejectSuggestion', () => {
  const REJECTED: Suggestion = { ...SUGGESTION, status: 'rejected' };

  it('posts an empty JSON object to the suggestion’s reject route', async () => {
    const body = { suggestion: REJECTED };
    const fake = answering(jsonResponse(body));

    const result = await createClient(fake).rejectSuggestion('01SUGGESTION');

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/suggestions/01SUGGESTION/reject');
    expect(init.method).toBe('POST');
    expect(headersOf(init).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toStrictEqual({});
    expect(result).toEqual({ ok: true, value: body });
  });

  it('encodes the id in the path', async () => {
    const fake = answering(jsonResponse({ suggestion: REJECTED }));

    await createClient(fake).rejectSuggestion('a/b c');

    expect(sentRequest(fake).url).toBe('/api/suggestions/a%2Fb%20c/reject');
  });

  it('is BAD_RESPONSE when the body is not a suggestion', async () => {
    const wrong = [
      {},
      [],
      null,
      'ok',
      { suggestion: null },
      { suggestion: {} },
      { suggestion: { ...REJECTED, summary: undefined } },
      REJECTED,
    ];
    for (const body of wrong) {
      expect(await createClient(answering(jsonResponse(body))).rejectSuggestion('S')).toStrictEqual(
        {
          ok: false,
          error: { status: 200, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE },
        },
      );
    }
  });
});

describe('fetchBranches', () => {
  const SHARED: Branch = { ...BRANCH, id: '01SHARED', status: 'shared' };

  it('gets /api/branches with no query when it is given none', async () => {
    const body = { rev: 4, branches: [BRANCH] };
    const fake = answering(jsonResponse(body));

    const result = await createClient(fake).fetchBranches();

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/branches');
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(result).toEqual({ ok: true, value: body });
  });

  it('sends journeyId and status as query parameters, and only the ones it is given', async () => {
    const answer = () => answering(jsonResponse({ rev: 0, branches: [] }));
    const both = answer();
    const journeyOnly = answer();
    const statusOnly = answer();
    const neither = answer();

    await createClient(both).fetchBranches({ journeyId: JOURNEY, status: 'shared' });
    await createClient(journeyOnly).fetchBranches({ journeyId: JOURNEY });
    await createClient(statusOnly).fetchBranches({ status: 'draft' });
    await createClient(neither).fetchBranches({});

    expect(sentRequest(both).url).toBe(`/api/branches?journeyId=${JOURNEY}&status=shared`);
    expect(sentRequest(journeyOnly).url).toBe(`/api/branches?journeyId=${JOURNEY}`);
    expect(sentRequest(statusOnly).url).toBe('/api/branches?status=draft');
    expect(sentRequest(neither).url).toBe('/api/branches');
  });

  it('encodes the journey id so it cannot add parameters', async () => {
    const fake = answering(jsonResponse({ rev: 0, branches: [] }));

    await createClient(fake).fetchBranches({ journeyId: 'a&status=shared b#c' });

    const query = new URL(sentRequest(fake).url, 'http://localhost').searchParams;
    expect(query.get('journeyId')).toBe('a&status=shared b#c');
    expect(query.has('status')).toBe(false);
  });

  it('returns the rev and the branches in the server’s order, whatever their status', async () => {
    const declined = { ...BRANCH, id: '01DECLINED', status: 'declined' } as const;
    const fake = answering(jsonResponse({ rev: 9, branches: [SHARED, BRANCH, declined] }));

    const result = await createClient(fake).fetchBranches();

    expect(result).toStrictEqual({
      ok: true,
      value: { rev: 9, branches: [SHARED, BRANCH, declined] },
    });
  });

  it('accepts an empty list, and a branch with no stage on its account', async () => {
    const noStage: Branch = { ...BRANCH, account: { text: 'Visits are rushed.' } };

    expect(
      await createClient(answering(jsonResponse({ rev: 0, branches: [] }))).fetchBranches(),
    ).toStrictEqual({ ok: true, value: { rev: 0, branches: [] } });
    expect(
      await createClient(answering(jsonResponse({ rev: 1, branches: [noStage] }))).fetchBranches(),
    ).toStrictEqual({ ok: true, value: { rev: 1, branches: [noStage] } });
  });

  it('is BAD_RESPONSE when the body is not a rev and a list of branches', async () => {
    const wrong = [
      {},
      [],
      null,
      'ok',
      [BRANCH],
      { branches: [] },
      { rev: '4', branches: [] },
      { rev: 4 },
      { rev: 4, branches: {} },
      { rev: 4, branches: [{}] },
      { rev: 4, branches: [BRANCH, null] },
      { rev: 4, branches: [{ ...BRANCH, status: 'done' }] },
      { rev: 4, branches: [{ ...BRANCH, status: 'discarded' }] },
      { rev: 4, branches: [{ ...BRANCH, id: 7 }] },
      { rev: 4, branches: [{ ...BRANCH, journeyId: undefined }] },
      { rev: 4, branches: [{ ...BRANCH, baseVersionId: undefined }] },
      { rev: 4, branches: [{ ...BRANCH, author: 'local' }] },
      { rev: 4, branches: [{ ...BRANCH, authorRole: null }] },
      { rev: 4, branches: [{ ...BRANCH, showName: 'no' }] },
      { rev: 4, branches: [{ ...BRANCH, account: 'text' }] },
      { rev: 4, branches: [{ ...BRANCH, account: { stageId: '01STAGE' } }] },
      { rev: 4, branches: [{ ...BRANCH, commands: {} }] },
      { rev: 4, branches: [{ ...BRANCH, createdAt: 3 }] },
    ];
    for (const body of wrong) {
      expect(await createClient(answering(jsonResponse(body))).fetchBranches()).toStrictEqual({
        ok: false,
        error: { status: 200, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE },
      });
    }
  });
});

describe('saveAccount', () => {
  it('posts the account as JSON to /api/branches and returns the branch from the 201', async () => {
    const body = { branch: BRANCH };
    const fake = answering(jsonResponse(body, 201));

    const result = await createClient(fake).saveAccount(ACCOUNT);

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/branches');
    expect(init.method).toBe('POST');
    expect(headersOf(init).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toStrictEqual(ACCOUNT);
    expect(result).toStrictEqual({ ok: true, value: body });
  });

  it('leaves the stage out of the body when the account is not about one', async () => {
    const fake = answering(jsonResponse({ branch: BRANCH }, 201));
    const withoutStage = {
      journeyId: ACCOUNT.journeyId,
      authorRole: ACCOUNT.authorRole,
      text: ACCOUNT.text,
    };

    await createClient(fake).saveAccount(withoutStage);

    const sent = JSON.parse(sentRequest(fake).init.body as string) as Record<string, unknown>;
    expect(sent).toStrictEqual(withoutStage);
    expect('stageId' in sent).toBe(false);
  });

  it('sends only the four fields of an account, whatever else the input object holds', async () => {
    const fake = answering(jsonResponse({ branch: BRANCH }, 201));
    const crowded = { ...ACCOUNT, status: 'shared', author: 'someone' };

    await createClient(fake).saveAccount(crowded);

    expect(JSON.parse(sentRequest(fake).init.body as string)).toStrictEqual(ACCOUNT);
  });

  it('passes a 409 NO_VERSION, a 422 and a 403 FORBIDDEN through in the server’s words', async () => {
    const noVersion = {
      error: {
        code: 'NO_VERSION',
        message: '"Frailty pathway" has no official version yet. Release version 1 first.',
      },
    };
    const invalid = { error: { code: 'INVALID_COMMAND', message: 'Write a role first.' } };
    const forbidden = {
      error: {
        code: 'FORBIDDEN',
        message:
          'Branches are saved, changed and shared in the app. Open http://127.0.0.1:4280/my-step.',
      },
    };

    expect(
      await createClient(answering(jsonResponse(noVersion, 409))).saveAccount(ACCOUNT),
    ).toStrictEqual({ ok: false, error: { status: 409, ...noVersion.error } });
    expect(
      await createClient(answering(jsonResponse(invalid, 422))).saveAccount(ACCOUNT),
    ).toStrictEqual({ ok: false, error: { status: 422, ...invalid.error } });
    expect(
      await createClient(answering(jsonResponse(forbidden, 403))).saveAccount(ACCOUNT),
    ).toStrictEqual({ ok: false, error: { status: 403, ...forbidden.error } });
  });

  it('is BAD_RESPONSE when the body is not a branch', async () => {
    const wrong = [{}, [], null, 'ok', { branch: null }, { branch: {} }, BRANCH];
    for (const body of wrong) {
      expect(
        await createClient(answering(jsonResponse(body, 201))).saveAccount(ACCOUNT),
      ).toStrictEqual({
        ok: false,
        error: { status: 201, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE },
      });
    }
  });
});

describe('appendBranchCommands', () => {
  const ADJUSTED: Branch = { ...BRANCH, status: 'draft', commands: BRANCH_COMMANDS };

  it('posts { commands } as JSON to the branch’s commands route', async () => {
    const body = { branch: ADJUSTED };
    const fake = answering(jsonResponse(body));

    const result = await createClient(fake).appendBranchCommands('01BRANCH', BRANCH_COMMANDS);

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/branches/01BRANCH/commands');
    expect(init.method).toBe('POST');
    expect(headersOf(init).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toStrictEqual({ commands: BRANCH_COMMANDS });
    expect(result).toStrictEqual({ ok: true, value: body });
  });

  it('encodes the id in the path', async () => {
    const fake = answering(jsonResponse({ branch: ADJUSTED }));

    await createClient(fake).appendBranchCommands('a/b c?d', BRANCH_COMMANDS);

    expect(sentRequest(fake).url).toBe('/api/branches/a%2Fb%20c%3Fd/commands');
  });

  it('passes the failing command’s index and a WRONG_STATUS through', async () => {
    const notApplied = {
      error: { code: 'NOT_FOUND', message: 'There is no element 01E1 in this journey.', index: 1 },
    };
    const wrongStatus = {
      error: { code: 'WRONG_STATUS', message: "A shared branch can't change." },
    };

    expect(
      await createClient(answering(jsonResponse(notApplied, 422))).appendBranchCommands(
        '01BRANCH',
        BRANCH_COMMANDS,
      ),
    ).toStrictEqual({ ok: false, error: { status: 422, ...notApplied.error } });
    expect(
      await createClient(answering(jsonResponse(wrongStatus, 409))).appendBranchCommands(
        '01BRANCH',
        BRANCH_COMMANDS,
      ),
    ).toStrictEqual({ ok: false, error: { status: 409, ...wrongStatus.error } });
  });

  it('is BAD_RESPONSE when the body is not a branch', async () => {
    const wrong = [{}, [], null, { branch: {} }, { branch: { ...ADJUSTED, status: 'done' } }];
    for (const body of wrong) {
      expect(
        await createClient(answering(jsonResponse(body))).appendBranchCommands('B', []),
      ).toStrictEqual({
        ok: false,
        error: { status: 200, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE },
      });
    }
  });
});

describe.each([
  ['undoBranch', 'undo'],
  ['saveBranch', 'save'],
  ['shareBranch', 'share'],
] as const)('%s', (name, route) => {
  const CHANGED: Branch = { ...BRANCH, status: route === 'share' ? 'shared' : 'private' };

  it(`posts to the branch’s ${route} route with no body and returns the branch`, async () => {
    const body = { branch: CHANGED };
    const fake = answering(jsonResponse(body));

    const result = await createClient(fake)[name]('01BRANCH');

    const { url, init } = sentRequest(fake);
    expect(url).toBe(`/api/branches/01BRANCH/${route}`);
    expect(init.method).toBe('POST');
    expect(init.body).toBeUndefined();
    expect(headersOf(init).has('Content-Type')).toBe(false);
    expect(result).toStrictEqual({ ok: true, value: body });
  });

  it('encodes the id in the path', async () => {
    const fake = answering(jsonResponse({ branch: CHANGED }));

    await createClient(fake)[name]('a/b c');

    expect(sentRequest(fake).url).toBe(`/api/branches/a%2Fb%20c/${route}`);
  });

  it('passes a 409 WRONG_STATUS and a 404 through in the server’s words', async () => {
    const wrongStatus = {
      error: { code: 'WRONG_STATUS', message: 'Only the author can change a branch.' },
    };
    const missing = { error: { code: 'NOT_FOUND', message: 'There is no such branch.' } };

    expect(await createClient(answering(jsonResponse(wrongStatus, 409)))[name]('B')).toStrictEqual({
      ok: false,
      error: { status: 409, ...wrongStatus.error },
    });
    expect(await createClient(answering(jsonResponse(missing, 404)))[name]('B')).toStrictEqual({
      ok: false,
      error: { status: 404, ...missing.error },
    });
  });

  it('is BAD_RESPONSE when the body is not a branch', async () => {
    const wrong = [
      {},
      [],
      null,
      'ok',
      { branch: null },
      { branch: { ...CHANGED, id: 7 } },
      CHANGED,
    ];
    for (const body of wrong) {
      expect(await createClient(answering(jsonResponse(body)))[name]('B')).toStrictEqual({
        ok: false,
        error: { status: 200, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE },
      });
    }
  });
});

describe('discardBranch', () => {
  it('posts to the branch’s discard route with no body and returns the empty object', async () => {
    const fake = answering(jsonResponse({}));

    const result = await createClient(fake).discardBranch('01BRANCH');

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/branches/01BRANCH/discard');
    expect(init.method).toBe('POST');
    expect(init.body).toBeUndefined();
    expect(headersOf(init).has('Content-Type')).toBe(false);
    expect(result).toStrictEqual({ ok: true, value: {} });
  });

  it('encodes the id in the path', async () => {
    const fake = answering(jsonResponse({}));

    await createClient(fake).discardBranch('a/b c');

    expect(sentRequest(fake).url).toBe('/api/branches/a%2Fb%20c/discard');
  });

  it('passes a 409 WRONG_STATUS through in the server’s words', async () => {
    const wrongStatus = {
      error: { code: 'WRONG_STATUS', message: "A shared branch can't change." },
    };

    expect(
      await createClient(answering(jsonResponse(wrongStatus, 409))).discardBranch('B'),
    ).toStrictEqual({ ok: false, error: { status: 409, ...wrongStatus.error } });
  });

  it('is BAD_RESPONSE when the body is not an object', async () => {
    for (const body of [[], null, 'ok', 7]) {
      expect(await createClient(answering(jsonResponse(body))).discardBranch('B')).toStrictEqual({
        ok: false,
        error: { status: 200, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE },
      });
    }
  });
});

describe('releaseVersion', () => {
  const RELEASED = { ...WRITE_RESPONSE, journeyId: null, undo: null };

  it('posts an empty JSON object to the journey’s versions route when it has no note', async () => {
    const fake = answering(jsonResponse(RELEASED));

    const result = await createClient(fake).releaseVersion(JOURNEY);

    const { url, init } = sentRequest(fake);
    expect(url).toBe(`/api/journeys/${JOURNEY}/versions`);
    expect(init.method).toBe('POST');
    expect(headersOf(init).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toStrictEqual({});
    expect(result).toStrictEqual({ ok: true, value: RELEASED });
  });

  it('posts the note when it has one', async () => {
    const fake = answering(jsonResponse(RELEASED));

    await createClient(fake).releaseVersion(JOURNEY, 'Version 1 (pilot)');

    expect(JSON.parse(sentRequest(fake).init.body as string)).toStrictEqual({
      note: 'Version 1 (pilot)',
    });
  });

  it('encodes the journey id in the path', async () => {
    const fake = answering(jsonResponse(RELEASED));

    await createClient(fake).releaseVersion('a/b c');

    expect(sentRequest(fake).url).toBe('/api/journeys/a%2Fb%20c/versions');
  });

  it('passes a rejection through in the server’s words', async () => {
    const already = {
      error: {
        code: 'INVALID_COMMAND',
        message:
          '"Frailty pathway" already has version 1. Later versions come from a recorded decision.',
      },
    };
    const forbidden = {
      error: { code: 'FORBIDDEN', message: 'Versions are released in the app.' },
    };

    expect(
      await createClient(answering(jsonResponse(already, 422))).releaseVersion(JOURNEY),
    ).toStrictEqual({ ok: false, error: { status: 422, ...already.error } });
    expect(
      await createClient(answering(jsonResponse(forbidden, 403))).releaseVersion(JOURNEY),
    ).toStrictEqual({ ok: false, error: { status: 403, ...forbidden.error } });
  });

  it('is BAD_RESPONSE when the body is not a write response', async () => {
    const wrong = [{}, [], null, { ...RELEASED, seq: '7' }, { ...RELEASED, kind: 'redone' }];
    for (const body of wrong) {
      expect(
        await createClient(answering(jsonResponse(body))).releaseVersion(JOURNEY),
      ).toStrictEqual({
        ok: false,
        error: { status: 200, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE },
      });
    }
  });
});

describe('fetchGaps', () => {
  it('gets the journey’s gaps and returns the version id with them', async () => {
    const body = { versionId: '01VERSION', gaps: [GAP_VIEW] };
    const fake = answering(jsonResponse(body));

    const result = await createClient(fake).fetchGaps(JOURNEY);

    const { url, init } = sentRequest(fake);
    expect(url).toBe(`/api/journeys/${JOURNEY}/gaps`);
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(result).toStrictEqual({ ok: true, value: body });
  });

  it('accepts a journey with no version: a null version id and no gaps', async () => {
    const body = { versionId: null, gaps: [] };

    const result = await createClient(answering(jsonResponse(body))).fetchGaps(JOURNEY);

    expect(result).toStrictEqual({ ok: true, value: body });
  });

  it('accepts a gap with no element, as an extra step has none', async () => {
    const extra: GapView = {
      ...GAP_VIEW,
      gap: {
        id: '01GAP2',
        journeyId: JOURNEY,
        stageId: '01STAGE',
        kind: 'extra',
        branchIds: ['01BRANCH'],
      },
    };
    const body = { versionId: '01VERSION', gaps: [extra] };

    const result = await createClient(answering(jsonResponse(body))).fetchGaps(JOURNEY);

    expect(result).toStrictEqual({ ok: true, value: body });
  });

  it('accepts a gap with the proposals behind it and a label, which the board also lists', async () => {
    const labelled: GapView = { ...GAP_VIEW, proposalIds: ['01PROPOSAL'], label: 'Medicines' };
    const body = { versionId: '01VERSION', gaps: [labelled, GAP_VIEW] };

    const result = await createClient(answering(jsonResponse(body))).fetchGaps(JOURNEY);

    expect(result).toStrictEqual({ ok: true, value: body });
  });

  it('is BAD_RESPONSE when a gap’s proposals are not a list of ids or its label is not text', async () => {
    const wrong = [
      { ...GAP_VIEW, proposalIds: '01PROPOSAL' },
      { ...GAP_VIEW, proposalIds: [7] },
      { ...GAP_VIEW, proposalIds: null },
      { ...GAP_VIEW, label: 7 },
      { ...GAP_VIEW, label: null },
    ];
    for (const gap of wrong) {
      expect(
        await createClient(
          answering(jsonResponse({ versionId: '01VERSION', gaps: [gap] })),
        ).fetchGaps(JOURNEY),
      ).toStrictEqual(unreadable());
    }
  });

  it('encodes the journey id in the path', async () => {
    const fake = answering(jsonResponse({ versionId: null, gaps: [] }));

    await createClient(fake).fetchGaps('a/b c');

    expect(sentRequest(fake).url).toBe('/api/journeys/a%2Fb%20c/gaps');
  });

  it('is BAD_RESPONSE when the body is not a version id and a list of gap views', async () => {
    const wrong = [
      {},
      [],
      null,
      'ok',
      { gaps: [] },
      { versionId: 3, gaps: [] },
      { versionId: undefined, gaps: [] },
      { versionId: null },
      { versionId: null, gaps: {} },
      { versionId: 'V', gaps: [{}] },
      { versionId: 'V', gaps: [GAP_VIEW, null] },
      { versionId: 'V', gaps: [GAP_VIEW.gap] },
      { versionId: 'V', gaps: [{ ...GAP_VIEW, gap: null }] },
      { versionId: 'V', gaps: [{ ...GAP_VIEW, gap: { ...GAP_VIEW.gap, kind: 'wrong' } }] },
      { versionId: 'V', gaps: [{ ...GAP_VIEW, gap: { ...GAP_VIEW.gap, id: 7 } }] },
      { versionId: 'V', gaps: [{ ...GAP_VIEW, gap: { ...GAP_VIEW.gap, branchIds: 'B' } }] },
      { versionId: 'V', gaps: [{ ...GAP_VIEW, gap: { ...GAP_VIEW.gap, branchIds: [1] } }] },
      { versionId: 'V', gaps: [{ ...GAP_VIEW, stageName: undefined }] },
      { versionId: 'V', gaps: [{ ...GAP_VIEW, title: 4 }] },
      { versionId: 'V', gaps: [{ ...GAP_VIEW, roles: 'GP' }] },
      { versionId: 'V', gaps: [{ ...GAP_VIEW, roles: ['GP', null] }] },
      { versionId: 'V', gaps: [{ ...GAP_VIEW, reachedThreshold: 'yes' }] },
    ];
    for (const body of wrong) {
      expect(await createClient(answering(jsonResponse(body))).fetchGaps(JOURNEY)).toStrictEqual({
        ok: false,
        error: { status: 200, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE },
      });
    }
  });
});

/** A value as it reads back from JSON: a field that is undefined is gone. */
function onTheWire(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value)) as unknown;
}

/** What a call gives for a body the app can't read, answered with `status`. */
function unreadable(status = 200) {
  return { ok: false, error: { status, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE } };
}

describe('fetchFlow', () => {
  it('gets /api/flow with no query when it is given no journey', async () => {
    const fake = answering(jsonResponse(FLOW));

    const result = await createClient(fake).fetchFlow();

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/flow');
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(result).toStrictEqual({ ok: true, value: FLOW });
  });

  it('sends journeyId as a query parameter when it is given one', async () => {
    const fake = answering(jsonResponse(FLOW));

    await createClient(fake).fetchFlow(JOURNEY);

    expect(sentRequest(fake).url).toBe(`/api/flow?journeyId=${JOURNEY}`);
  });

  it('encodes the journey id so it cannot add parameters', async () => {
    const fake = answering(jsonResponse(FLOW));

    await createClient(fake).fetchFlow('a&x=1 b#c');

    const query = new URL(sentRequest(fake).url, 'http://localhost').searchParams;
    expect(query.get('journeyId')).toBe('a&x=1 b#c');
    expect([...query.keys()]).toEqual(['journeyId']);
  });

  it('returns the rev and every list in the server’s order', async () => {
    const second = { ...PROPOSAL, id: '01SECOND', source: { kind: 'assistant' } } as const;
    const declined = { ...DECISION, id: '01DECLINED', outcome: 'decline' } as const;
    const body = {
      ...FLOW,
      proposals: [second, PROPOSAL],
      decisions: [declined, DECISION],
      gapLabels: [GAP_LABEL, { ...GAP_LABEL, gapId: '01GAP2' }],
    };

    const result = await createClient(answering(jsonResponse(body))).fetchFlow();

    expect(result).toStrictEqual({ ok: true, value: body });
  });

  it('accepts an empty flow, and records with none of their optional fields', async () => {
    const empty = {
      rev: 0,
      proposals: [],
      decisions: [],
      investigations: [],
      narratives: [],
      gapLabels: [],
    };
    const decided: Decision = { ...DECISION, versionId: undefined, outcome: 'decline' };
    const bare: Investigation = {
      id: '01BARE',
      journeyId: JOURNEY,
      hypothesis: 'It is skipped.',
      ownerRole: 'GP',
      status: 'reporting',
      openedAt: '2026-10-19T12:00:00.000Z',
    };
    const person: Proposal = { ...PROPOSAL, source: { kind: 'person', userId: 'local' } };
    const sparse = {
      ...FLOW,
      proposals: [person],
      decisions: [decided],
      investigations: [bare],
    };

    expect(await createClient(answering(jsonResponse(empty))).fetchFlow()).toStrictEqual({
      ok: true,
      value: empty,
    });
    expect(await createClient(answering(jsonResponse(sparse))).fetchFlow()).toStrictEqual({
      ok: true,
      value: onTheWire(sparse),
    });
  });

  it('is BAD_RESPONSE when the body is not a rev and five lists of records', async () => {
    const lists = {
      proposals: WRONG_PROPOSALS,
      decisions: WRONG_DECISIONS,
      investigations: WRONG_INVESTIGATIONS,
      narratives: WRONG_NARRATIVES,
      gapLabels: WRONG_GAP_LABELS,
    };
    const wrong: unknown[] = [
      {},
      [],
      null,
      'ok',
      { ...FLOW, rev: '12' },
      { ...FLOW, rev: null },
      { ...FLOW, rev: undefined },
    ];
    for (const [key, bad] of Object.entries(lists)) {
      wrong.push({ ...FLOW, [key]: undefined }, { ...FLOW, [key]: {} }, { ...FLOW, [key]: 'none' });
      for (const record of bad) {
        wrong.push({ ...FLOW, [key]: [record] });
        wrong.push({ ...FLOW, [key]: [...FLOW[key as keyof typeof lists], record] });
      }
    }
    for (const body of wrong) {
      expect(await createClient(answering(jsonResponse(body))).fetchFlow()).toStrictEqual(
        unreadable(),
      );
    }
  });
});

describe('fileReleaseProposal', () => {
  const FILED = {
    proposal: { ...PROPOSAL, source: { kind: 'person', userId: 'local' } },
    ids: {},
    lines: [],
    reviewUrl: 'http://127.0.0.1:4280/?proposal=01PROPOSAL',
  };

  it('posts the journey, the title and the rationale as JSON to /api/proposals and returns the 201', async () => {
    const fake = answering(jsonResponse(FILED, 201));

    const result = await createClient(fake).fileReleaseProposal(RELEASE_PROPOSAL);

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/proposals');
    expect(init.method).toBe('POST');
    expect(headersOf(init).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toStrictEqual(RELEASE_PROPOSAL);
    expect(result).toStrictEqual({ ok: true, value: FILED });
  });

  it('sends only those three fields, whatever else the input object holds: a body with a client is Claude’s', async () => {
    const fake = answering(jsonResponse(FILED, 201));
    const crowded = {
      ...RELEASE_PROPOSAL,
      client: 'claude-code',
      source: { kind: 'assistant' },
      commands: [],
    };

    await createClient(fake).fileReleaseProposal(crowded);

    const sent = JSON.parse(sentRequest(fake).init.body as string) as Record<string, unknown>;
    expect(sent).toStrictEqual(RELEASE_PROPOSAL);
    expect('client' in sent).toBe(false);
  });

  it('returns a proposal that has lines and ids from Claude’s commands', async () => {
    const body = {
      ...FILED,
      ids: { $stage: '01NEW' },
      lines: ["Add the stage 'Check-in'", "Rename the stage 'Access care' to 'Arrival'"],
    };

    const result = await createClient(answering(jsonResponse(body, 201))).fileReleaseProposal(
      RELEASE_PROPOSAL,
    );

    expect(result).toStrictEqual({ ok: true, value: body });
  });

  it('passes a 403, a 409 NO_VERSION, a 409 NOTHING_TO_RELEASE and a 422 with issues through in the server’s words', async () => {
    const forbidden = {
      error: {
        code: 'FORBIDDEN',
        message:
          'Decisions are made in the app. Open http://127.0.0.1:4280/ and use the Decisions panel.',
      },
    };
    const noVersion = {
      error: {
        code: 'NO_VERSION',
        message: '"Frailty pathway" has no official version yet. Release version 1 first.',
      },
    };
    const nothing = {
      error: {
        code: 'NOTHING_TO_RELEASE',
        message: 'The draft is the same as version 2, so there is nothing to propose.',
      },
    };
    const invalid = {
      error: {
        code: 'INVALID_PROPOSAL',
        message: 'The proposal has 2 problems, so nothing was filed. Fix them and send it again.',
        issues: PROPOSAL_ISSUES,
      },
    };
    const call = (body: unknown, status: number) =>
      createClient(answering(jsonResponse(body, status))).fileReleaseProposal(RELEASE_PROPOSAL);

    expect(await call(forbidden, 403)).toStrictEqual({
      ok: false,
      error: { status: 403, ...forbidden.error },
    });
    expect(await call(noVersion, 409)).toStrictEqual({
      ok: false,
      error: { status: 409, ...noVersion.error },
    });
    expect(await call(nothing, 409)).toStrictEqual({
      ok: false,
      error: { status: 409, ...nothing.error },
    });
    expect(await call(invalid, 422)).toStrictEqual({
      ok: false,
      error: { status: 422, ...invalid.error },
    });
  });

  it('is BAD_RESPONSE when the body is not a proposal with its ids, lines and link', async () => {
    const wrong: unknown[] = [
      {},
      [],
      null,
      'ok',
      FILED.proposal,
      { ...FILED, proposal: undefined },
      { ...FILED, ids: undefined },
      { ...FILED, ids: [] },
      { ...FILED, lines: undefined },
      { ...FILED, lines: [1] },
      { ...FILED, lines: 'one' },
      { ...FILED, reviewUrl: undefined },
      { ...FILED, reviewUrl: 7 },
      ...WRONG_PROPOSALS.map((proposal) => ({ ...FILED, proposal })),
    ];
    for (const body of wrong) {
      expect(
        await createClient(answering(jsonResponse(body, 201))).fileReleaseProposal(
          RELEASE_PROPOSAL,
        ),
      ).toStrictEqual(unreadable(201));
    }
  });
});

describe('editProposal', () => {
  const EDITED = { proposal: PROPOSAL, removed: [1, 2] };

  it('posts the patch as JSON to the proposal’s edit route and returns the proposal and the removed lines', async () => {
    const fake = answering(jsonResponse(EDITED));
    const patch = { title: 'A clearer title', rationale: 'A clearer reason.', removeLines: [1] };

    const result = await createClient(fake).editProposal('01PROPOSAL', patch);

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/proposals/01PROPOSAL/edit');
    expect(init.method).toBe('POST');
    expect(headersOf(init).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toStrictEqual(patch);
    expect(result).toStrictEqual({ ok: true, value: EDITED });
  });

  it('sends only the keys it is given: each one alone, and an empty patch as an empty object', async () => {
    const patches = [
      { title: 'Only the title' },
      { rationale: 'Only the reason.' },
      { removeLines: [0, 3] },
      {},
    ];
    for (const patch of patches) {
      const fake = answering(jsonResponse(EDITED));

      await createClient(fake).editProposal('P', patch);

      expect(JSON.parse(sentRequest(fake).init.body as string)).toStrictEqual(patch);
    }
  });

  it('leaves out a key that is undefined, and any key it does not know', async () => {
    const fake = answering(jsonResponse(EDITED));
    const crowded = { title: 'T', rationale: undefined, removeLines: undefined, status: 'decided' };

    await createClient(fake).editProposal('P', crowded);

    const sent = JSON.parse(sentRequest(fake).init.body as string) as Record<string, unknown>;
    expect(sent).toStrictEqual({ title: 'T' });
  });

  it('encodes the id in the path', async () => {
    const fake = answering(jsonResponse(EDITED));

    await createClient(fake).editProposal('a/b c', { title: 'T' });

    expect(sentRequest(fake).url).toBe('/api/proposals/a%2Fb%20c/edit');
  });

  it('passes a 409 NOT_OPEN, a 422 with issues and a 403 through in the server’s words', async () => {
    const notOpen = { error: { code: 'NOT_OPEN', message: 'This proposal was already decided.' } };
    const invalid = {
      error: {
        code: 'INVALID_PROPOSAL',
        message: 'Give the proposal a title.',
        issues: PROPOSAL_ISSUES,
      },
    };
    const forbidden = {
      error: {
        code: 'FORBIDDEN',
        message:
          'Decisions are made in the app. Open http://127.0.0.1:4280/ and use the Decisions panel.',
      },
    };
    const call = (body: unknown, status: number) =>
      createClient(answering(jsonResponse(body, status))).editProposal('P', { title: ' ' });

    expect(await call(notOpen, 409)).toStrictEqual({
      ok: false,
      error: { status: 409, ...notOpen.error },
    });
    expect(await call(invalid, 422)).toStrictEqual({
      ok: false,
      error: { status: 422, ...invalid.error },
    });
    expect(await call(forbidden, 403)).toStrictEqual({
      ok: false,
      error: { status: 403, ...forbidden.error },
    });
  });

  it('is BAD_RESPONSE when the body is not a proposal and the removed lines', async () => {
    const wrong: unknown[] = [
      {},
      [],
      null,
      'ok',
      PROPOSAL,
      { proposal: PROPOSAL },
      { removed: [] },
      { ...EDITED, removed: {} },
      { ...EDITED, removed: ['1'] },
      { ...EDITED, removed: [1, null] },
      ...WRONG_PROPOSALS.map((proposal) => ({ ...EDITED, proposal })),
    ];
    for (const body of wrong) {
      expect(
        await createClient(answering(jsonResponse(body))).editProposal('P', { title: 'T' }),
      ).toStrictEqual(unreadable());
    }
  });
});

describe('decideProposal', () => {
  const MERGED = {
    decision: DECISION,
    proposal: { ...PROPOSAL, status: 'decided' },
    version: VERSION,
    writes: [WRITE_RESPONSE, { ...WRITE_RESPONSE, seq: 8, journeyId: null, undo: null }],
  };
  const DECLINED = {
    decision: { ...DECISION, outcome: 'decline', versionId: undefined },
    proposal: { ...PROPOSAL, status: 'decided' },
    writes: [],
  };
  const INVESTIGATING = {
    decision: {
      ...DECISION,
      outcome: 'investigate',
      versionId: undefined,
      investigationId: '01INVESTIGATION',
    },
    proposal: PROPOSAL,
    investigation: INVESTIGATION,
    writes: [],
  };

  async function bodySentFor(input: DecideInput): Promise<unknown> {
    const fake = answering(jsonResponse(MERGED));
    await createClient(fake).decideProposal('01PROPOSAL', input);
    return JSON.parse(sentRequest(fake).init.body as string);
  }

  it('posts a merge as JSON to the proposal’s decide route and returns the decision, the version and every write', async () => {
    const fake = answering(jsonResponse(MERGED));

    const result = await createClient(fake).decideProposal('01PROPOSAL', MERGE);

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/proposals/01PROPOSAL/decide');
    expect(init.method).toBe('POST');
    expect(headersOf(init).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toStrictEqual(MERGE);
    expect(result).toStrictEqual({ ok: true, value: onTheWire(MERGED) });
  });

  it('leaves the note out of a merge that has none', async () => {
    const withoutNote = {
      outcome: 'merge',
      rationale: MERGE.rationale,
      loop: 'double',
    } satisfies DecideInput;

    const sent = (await bodySentFor(withoutNote)) as Record<string, unknown>;

    expect(sent).toStrictEqual({
      outcome: 'merge',
      rationale: MERGE.rationale,
      loop: 'double',
    });
    expect('note' in sent).toBe(false);
    expect(await bodySentFor({ ...withoutNote, note: undefined })).toStrictEqual(sent);
  });

  it('posts a decline with an outcome, a rationale and a loop, and returns no version and no writes', async () => {
    const fake = answering(jsonResponse(DECLINED));

    const result = await createClient(fake).decideProposal('01PROPOSAL', DECLINE);

    expect(JSON.parse(sentRequest(fake).init.body as string)).toStrictEqual(DECLINE);
    expect(result).toStrictEqual({ ok: true, value: onTheWire(DECLINED) });
  });

  it('posts an investigation with its hypothesis, owner role, due date and element, and returns the investigation it opened', async () => {
    const fake = answering(jsonResponse(INVESTIGATING));

    const result = await createClient(fake).decideProposal('01PROPOSAL', INVESTIGATE);

    expect(JSON.parse(sentRequest(fake).init.body as string)).toStrictEqual(INVESTIGATE);
    expect(result).toStrictEqual({ ok: true, value: onTheWire(INVESTIGATING) });
  });

  it('leaves out the due date and the element of an investigation that has none', async () => {
    const plain = {
      outcome: 'investigate',
      rationale: 'We need to see first.',
      loop: 'single',
      investigation: { hypothesis: 'It is skipped.', ownerRole: 'GP' },
    } satisfies DecideInput;
    const undefinedFields = {
      ...plain,
      investigation: { ...plain.investigation, dueAt: undefined, elementId: undefined },
    } satisfies DecideInput;
    const withElement = {
      ...plain,
      investigation: { ...plain.investigation, elementId: '01E1' },
    } satisfies DecideInput;

    expect(await bodySentFor(plain)).toStrictEqual(plain);
    expect(await bodySentFor(undefinedFields)).toStrictEqual(plain);
    expect(await bodySentFor(withElement)).toStrictEqual(withElement);
  });

  it('sends only the keys of its outcome, whatever else the input object holds', async () => {
    const crowdedMerge = {
      ...MERGE,
      investigation: { hypothesis: 'x', ownerRole: 'y' },
      client: 'c',
    };
    const crowdedDecline = {
      ...DECLINE,
      note: 'a note',
      investigation: { hypothesis: 'x', ownerRole: 'y' },
    };
    const crowdedInvestigate = {
      ...INVESTIGATE,
      note: 'a note',
      investigation: { ...INVESTIGATE.investigation, status: 'closed' },
    };

    expect(await bodySentFor(crowdedMerge)).toStrictEqual(MERGE);
    expect(await bodySentFor(crowdedDecline)).toStrictEqual(DECLINE);
    expect(await bodySentFor(crowdedInvestigate)).toStrictEqual(INVESTIGATE);
  });

  it('encodes the id in the path', async () => {
    const fake = answering(jsonResponse(MERGED));

    await createClient(fake).decideProposal('a/b c', DECLINE);

    expect(sentRequest(fake).url).toBe('/api/proposals/a%2Fb%20c/decide');
  });

  it('passes a 409 CONFLICTS, NOTHING_TO_RELEASE and NOT_OPEN, a 403 and a 422 through in the server’s words', async () => {
    const errors = [
      [
        409,
        'CONFLICTS',
        'Resolve the 2 conflicts first: remove the lines that conflict, or change the draft so they apply.',
      ],
      [
        409,
        'NOTHING_TO_RELEASE',
        'Nothing to release: with this proposal the draft is the same as version 2.',
      ],
      [409, 'NOT_OPEN', 'This proposal was already decided.'],
      [
        403,
        'FORBIDDEN',
        'Decisions are made in the app. Open http://127.0.0.1:4280/ and use the Decisions panel.',
      ],
      [422, 'INVALID_COMMAND', 'Write why you decided this.'],
      [422, 'NOT_FOUND', 'There is no proposal with the id 01PROPOSAL.'],
    ] as const;
    for (const [status, code, message] of errors) {
      const fake = answering(jsonResponse({ error: { code, message } }, status));

      expect(await createClient(fake).decideProposal('01PROPOSAL', MERGE)).toStrictEqual({
        ok: false,
        error: { status, code, message },
      });
    }
  });

  it('passes the issues of an investigation through as the server sent them', async () => {
    const error = {
      code: 'INVALID_COMMAND',
      message: 'Give the investigation a hypothesis.',
      issues: PROPOSAL_ISSUES,
    };

    const result = await createClient(answering(jsonResponse({ error }, 422))).decideProposal(
      'P',
      INVESTIGATE,
    );

    expect(result).toStrictEqual({ ok: false, error: { status: 422, ...error } });
  });

  it('is BAD_RESPONSE when the body is not a decision, its proposal, what it made and its writes', async () => {
    const wrong: unknown[] = [
      {},
      [],
      null,
      'ok',
      { decision: DECISION, proposal: PROPOSAL },
      { decision: DECISION, writes: [] },
      { proposal: PROPOSAL, writes: [] },
      { ...MERGED, writes: {} },
      { ...MERGED, writes: [{}] },
      { ...MERGED, writes: [WRITE_RESPONSE, null] },
      { ...MERGED, version: null },
      { ...MERGED, version: {} },
      { ...MERGED, investigation: null },
      { ...MERGED, investigation: {} },
      ...WRONG_DECISIONS.map((decision) => ({ ...MERGED, decision })),
      ...WRONG_PROPOSALS.map((proposal) => ({ ...MERGED, proposal })),
      ...WRONG_VERSIONS.map((version) => ({ ...MERGED, version })),
      ...WRONG_INVESTIGATIONS.map((investigation) => ({ ...MERGED, investigation })),
    ];
    for (const body of wrong) {
      expect(
        await createClient(answering(jsonResponse(body))).decideProposal('P', MERGE),
      ).toStrictEqual(unreadable());
    }
  });
});

describe('fetchDecision', () => {
  const FOUND = {
    decision: DECISION,
    proposal: { ...PROPOSAL, status: 'decided' },
    version: VERSION,
  };

  it('gets the decision with its proposal and the version it released', async () => {
    const fake = answering(jsonResponse(FOUND));

    const result = await createClient(fake).fetchDecision('01DECISION');

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/decisions/01DECISION');
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(result).toStrictEqual({ ok: true, value: FOUND });
  });

  it('returns the investigation an investigate decision opened, and no version', async () => {
    const body = {
      decision: { ...DECISION, outcome: 'investigate', versionId: undefined },
      proposal: PROPOSAL,
      investigation: INVESTIGATION,
    };

    const result = await createClient(answering(jsonResponse(body))).fetchDecision('D');

    expect(result).toStrictEqual({ ok: true, value: onTheWire(body) });
  });

  it('accepts a decision that made nothing, as a decline does', async () => {
    const body = { decision: DECISION, proposal: PROPOSAL };

    const result = await createClient(answering(jsonResponse(body))).fetchDecision('D');

    expect(result).toStrictEqual({ ok: true, value: body });
  });

  it('encodes the id in the path', async () => {
    const fake = answering(jsonResponse(FOUND));

    await createClient(fake).fetchDecision('a/b c');

    expect(sentRequest(fake).url).toBe('/api/decisions/a%2Fb%20c');
  });

  it('passes a 404 through in the server’s words', async () => {
    const error = { code: 'NOT_FOUND', message: 'There is no decision with the id D.' };

    const result = await createClient(answering(jsonResponse({ error }, 404))).fetchDecision('D');

    expect(result).toStrictEqual({ ok: false, error: { status: 404, ...error } });
  });

  it('is BAD_RESPONSE when the body is not a decision and its proposal', async () => {
    const wrong: unknown[] = [
      {},
      [],
      null,
      'ok',
      DECISION,
      { decision: DECISION },
      { proposal: PROPOSAL },
      { ...FOUND, version: null },
      { ...FOUND, investigation: 'none' },
      ...WRONG_DECISIONS.map((decision) => ({ ...FOUND, decision })),
      ...WRONG_PROPOSALS.map((proposal) => ({ ...FOUND, proposal })),
      ...WRONG_VERSIONS.map((version) => ({ ...FOUND, version })),
    ];
    for (const body of wrong) {
      expect(await createClient(answering(jsonResponse(body))).fetchDecision('D')).toStrictEqual(
        unreadable(),
      );
    }
  });
});

describe('openInvestigation', () => {
  const OPENED = { investigation: INVESTIGATION };

  it('posts the investigation as JSON to /api/investigations and returns it from the 201', async () => {
    const fake = answering(jsonResponse(OPENED, 201));

    const result = await createClient(fake).openInvestigation(OPEN_INVESTIGATION);

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/investigations');
    expect(init.method).toBe('POST');
    expect(headersOf(init).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toStrictEqual(OPEN_INVESTIGATION);
    expect(result).toStrictEqual({ ok: true, value: OPENED });
  });

  it('leaves out the gap, the element and the due date when it has none', async () => {
    const onGap: InvestigationInput = {
      journeyId: JOURNEY,
      gapId: '01GAP',
      hypothesis: 'h',
      ownerRole: 'r',
    };
    const onElement: InvestigationInput = {
      journeyId: JOURNEY,
      elementId: '01E1',
      hypothesis: 'h',
      ownerRole: 'r',
    };
    const undefinedFields: InvestigationInput = {
      ...onElement,
      gapId: undefined,
      dueAt: undefined,
    };
    for (const input of [onGap, onElement, undefinedFields]) {
      const fake = answering(jsonResponse(OPENED, 201));

      await createClient(fake).openInvestigation(input);

      const sent = JSON.parse(sentRequest(fake).init.body as string) as Record<string, unknown>;
      expect(sent).toStrictEqual(input === undefinedFields ? onElement : input);
    }
  });

  it('sends only the fields of an investigation, whatever else the input object holds', async () => {
    const fake = answering(jsonResponse(OPENED, 201));
    const crowded = { ...OPEN_INVESTIGATION, status: 'closed', id: '01X', openedAt: 'now' };

    await createClient(fake).openInvestigation(crowded);

    expect(JSON.parse(sentRequest(fake).init.body as string)).toStrictEqual(OPEN_INVESTIGATION);
  });

  it('passes a 403, a 422 and a 404 through in the server’s words', async () => {
    const errors = [
      [
        403,
        'FORBIDDEN',
        'Decisions are made in the app. Open http://127.0.0.1:4280/ and use the Decisions panel.',
      ],
      [422, 'INVALID_COMMAND', 'Say which gap or element the investigation is about.'],
      [404, 'NOT_FOUND', 'There is no gap with the id 01GAP in "Frailty pathway" now.'],
    ] as const;
    for (const [status, code, message] of errors) {
      const fake = answering(jsonResponse({ error: { code, message } }, status));

      expect(await createClient(fake).openInvestigation(OPEN_INVESTIGATION)).toStrictEqual({
        ok: false,
        error: { status, code, message },
      });
    }
  });

  it('is BAD_RESPONSE when the body is not an investigation', async () => {
    const wrong: unknown[] = [
      {},
      [],
      null,
      'ok',
      INVESTIGATION,
      { investigation: null },
      ...WRONG_INVESTIGATIONS.map((investigation) => ({ investigation })),
    ];
    for (const body of wrong) {
      expect(
        await createClient(answering(jsonResponse(body, 201))).openInvestigation(
          OPEN_INVESTIGATION,
        ),
      ).toStrictEqual(unreadable(201));
    }
  });
});

describe('setInvestigationStatus', () => {
  const CHANGED = { investigation: { ...INVESTIGATION, status: 'reporting' } };

  it('posts { status } as JSON to the investigation’s status route and returns the investigation', async () => {
    const fake = answering(jsonResponse(CHANGED));

    const result = await createClient(fake).setInvestigationStatus('01INVESTIGATION', 'reporting');

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/investigations/01INVESTIGATION/status');
    expect(init.method).toBe('POST');
    expect(headersOf(init).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toStrictEqual({ status: 'reporting' });
    expect(result).toStrictEqual({ ok: true, value: CHANGED });
  });

  it('sends the status it is given, as the server checks it', async () => {
    for (const status of ['open', 'reporting', 'closed'] as const) {
      const fake = answering(jsonResponse(CHANGED));

      await createClient(fake).setInvestigationStatus('I', status);

      expect(JSON.parse(sentRequest(fake).init.body as string)).toStrictEqual({ status });
    }
  });

  it('encodes the id in the path', async () => {
    const fake = answering(jsonResponse(CHANGED));

    await createClient(fake).setInvestigationStatus('a/b c', 'closed');

    expect(sentRequest(fake).url).toBe('/api/investigations/a%2Fb%20c/status');
  });

  it('passes a 409 WRONG_STATUS and a 403 through in the server’s words', async () => {
    const closed = { error: { code: 'WRONG_STATUS', message: 'This investigation is closed.' } };
    const forbidden = {
      error: {
        code: 'FORBIDDEN',
        message:
          'Decisions are made in the app. Open http://127.0.0.1:4280/ and use the Decisions panel.',
      },
    };

    expect(
      await createClient(answering(jsonResponse(closed, 409))).setInvestigationStatus('I', 'open'),
    ).toStrictEqual({ ok: false, error: { status: 409, ...closed.error } });
    expect(
      await createClient(answering(jsonResponse(forbidden, 403))).setInvestigationStatus(
        'I',
        'open',
      ),
    ).toStrictEqual({ ok: false, error: { status: 403, ...forbidden.error } });
  });

  it('is BAD_RESPONSE when the body is not an investigation', async () => {
    const wrong: unknown[] = [
      {},
      [],
      null,
      'ok',
      INVESTIGATION,
      { investigation: {} },
      ...WRONG_INVESTIGATIONS.map((investigation) => ({ investigation })),
    ];
    for (const body of wrong) {
      expect(
        await createClient(answering(jsonResponse(body))).setInvestigationStatus('I', 'closed'),
      ).toStrictEqual(unreadable());
    }
  });
});

describe('clearNarrative', () => {
  it('posts an empty JSON object to the journey’s narrative clear route and returns the empty object', async () => {
    const fake = answering(jsonResponse({}));

    const result = await createClient(fake).clearNarrative(JOURNEY);

    const { url, init } = sentRequest(fake);
    expect(url).toBe(`/api/journeys/${JOURNEY}/narrative/clear`);
    expect(init.method).toBe('POST');
    expect(headersOf(init).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toStrictEqual({});
    expect(result).toStrictEqual({ ok: true, value: {} });
  });

  it('encodes the journey id in the path', async () => {
    const fake = answering(jsonResponse({}));

    await createClient(fake).clearNarrative('a/b c');

    expect(sentRequest(fake).url).toBe('/api/journeys/a%2Fb%20c/narrative/clear');
  });

  it('passes a 403 and a 422 through in the server’s words', async () => {
    const forbidden = {
      error: { code: 'FORBIDDEN', message: 'The board summary is removed in the app.' },
    };
    const missing = {
      error: { code: 'NOT_FOUND', message: '"Frailty pathway" has no board summary.' },
    };

    expect(
      await createClient(answering(jsonResponse(forbidden, 403))).clearNarrative(JOURNEY),
    ).toStrictEqual({ ok: false, error: { status: 403, ...forbidden.error } });
    expect(
      await createClient(answering(jsonResponse(missing, 422))).clearNarrative(JOURNEY),
    ).toStrictEqual({ ok: false, error: { status: 422, ...missing.error } });
  });

  it('is BAD_RESPONSE when the body is not an object', async () => {
    for (const body of [[], null, 'ok', 3]) {
      expect(
        await createClient(answering(jsonResponse(body))).clearNarrative(JOURNEY),
      ).toStrictEqual(unreadable());
    }
  });
});

describe('fetchBoard', () => {
  it('gets the journey’s board and returns it whole', async () => {
    const fake = answering(jsonResponse({ board: BOARD }));

    const result = await createClient(fake).fetchBoard(JOURNEY);

    const { url, init } = sentRequest(fake);
    expect(url).toBe(`/api/journeys/${JOURNEY}/board`);
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(result).toStrictEqual({ ok: true, value: { board: BOARD } });
  });

  it('accepts a journey with no official version, no summary and nothing on it', async () => {
    const bare: BoardData = {
      journey: BOARD.journey,
      official: null,
      narrative: null,
      metrics: { person: [], business: [] },
      gaps: [],
      gapCount: 0,
      investigations: [],
      waiting: [],
      lastDecisions: [],
    };

    const result = await createClient(answering(jsonResponse({ board: bare }))).fetchBoard(JOURNEY);

    expect(result).toStrictEqual({ ok: true, value: { board: bare } });
  });

  it('accepts a metric with no data point and no target, and a decision that made no version', async () => {
    const declined = { decision: { ...DECISION, outcome: 'decline' }, proposalTitle: 'Title' };
    const board = {
      ...BOARD,
      metrics: { person: [BOARD_METRIC_PLAIN], business: [BOARD_METRIC_PLAIN] },
      lastDecisions: [declined],
    };

    const result = await createClient(answering(jsonResponse({ board }))).fetchBoard(JOURNEY);

    expect(result).toStrictEqual({ ok: true, value: { board } });
  });

  it('encodes the journey id in the path', async () => {
    const fake = answering(jsonResponse({ board: BOARD }));

    await createClient(fake).fetchBoard('a/b c');

    expect(sentRequest(fake).url).toBe('/api/journeys/a%2Fb%20c/board');
  });

  it('passes a 422 NOT_FOUND through in the server’s words', async () => {
    const error = { code: 'NOT_FOUND', message: 'There is no journey with the id J.' };

    const result = await createClient(answering(jsonResponse({ error }, 422))).fetchBoard('J');

    expect(result).toStrictEqual({ ok: false, error: { status: 422, ...error } });
  });

  it('is BAD_RESPONSE when the body is not a board', async () => {
    const wrong: unknown[] = [
      {},
      [],
      null,
      'ok',
      BOARD,
      { board: null },
      { board: {} },
      { board: { ...BOARD, journey: null } },
      { board: { ...BOARD, journey: { ...BOARD.journey, id: 7 } } },
      { board: { ...BOARD, journey: { ...BOARD.journey, name: undefined } } },
      { board: { ...BOARD, journey: { ...BOARD.journey, serviceName: undefined } } },
      { board: { ...BOARD, official: undefined } },
      { board: { ...BOARD, official: {} } },
      { board: { ...BOARD, official: { ...BOARD.official, id: 7 } } },
      { board: { ...BOARD, official: { ...BOARD.official, number: '2' } } },
      { board: { ...BOARD, official: { ...BOARD.official, releasedAt: 3 } } },
      { board: { ...BOARD, narrative: undefined } },
      { board: { ...BOARD, narrative: {} } },
      { board: { ...BOARD, metrics: null } },
      { board: { ...BOARD, metrics: { business: [] } } },
      { board: { ...BOARD, metrics: { person: [] } } },
      { board: { ...BOARD, metrics: { person: {}, business: [] } } },
      { board: { ...BOARD, metrics: { person: [], business: {} } } },
      { board: { ...BOARD, metrics: { person: [{}], business: [] } } },
      { board: { ...BOARD, metrics: { person: [], business: [null] } } },
      {
        board: { ...BOARD, metrics: { person: [{ ...BOARD_METRIC, metricId: 7 }], business: [] } },
      },
      { board: { ...BOARD, metrics: { person: [{ ...BOARD_METRIC, name: 3 }], business: [] } } },
      { board: { ...BOARD, metrics: { person: [{ ...BOARD_METRIC, unit: 3 }], business: [] } } },
      {
        board: {
          ...BOARD,
          metrics: { person: [{ ...BOARD_METRIC, synthetic: 'yes' }], business: [] },
        },
      },
      { board: { ...BOARD, metrics: { person: [{ ...BOARD_METRIC, outcome: 3 }], business: [] } } },
      {
        board: { ...BOARD, metrics: { person: [{ ...BOARD_METRIC, stageName: 3 }], business: [] } },
      },
      {
        board: {
          ...BOARD,
          metrics: { person: [{ ...BOARD_METRIC, status: 'fine' }], business: [] },
        },
      },
      { board: { ...BOARD, gaps: {} } },
      { board: { ...BOARD, gaps: [{}] } },
      { board: { ...BOARD, gaps: [GAP_VIEW.gap] } },
      { board: { ...BOARD, gapCount: '4' } },
      { board: { ...BOARD, gapCount: undefined } },
      { board: { ...BOARD, investigations: {} } },
      { board: { ...BOARD, investigations: [{}] } },
      { board: { ...BOARD, waiting: {} } },
      { board: { ...BOARD, waiting: [{}] } },
      { board: { ...BOARD, waiting: [PROPOSAL] } },
      { board: { ...BOARD, waiting: [{ proposal: PROPOSAL, state: 'done' }] } },
      { board: { ...BOARD, waiting: [{ proposal: {}, state: 'waiting' }] } },
      { board: { ...BOARD, waiting: [{ proposal: PROPOSAL }] } },
      { board: { ...BOARD, lastDecisions: {} } },
      { board: { ...BOARD, lastDecisions: [{}] } },
      { board: { ...BOARD, lastDecisions: [{ decision: DECISION }] } },
      { board: { ...BOARD, lastDecisions: [{ decision: {}, proposalTitle: 'T' }] } },
      { board: { ...BOARD, lastDecisions: [{ decision: DECISION, proposalTitle: 3 }] } },
      {
        board: {
          ...BOARD,
          lastDecisions: [{ decision: DECISION, proposalTitle: 'T', versionNumber: '2' }],
        },
      },
      ...WRONG_NARRATIVES.map((narrative) => ({ board: { ...BOARD, narrative } })),
      ...WRONG_INVESTIGATIONS.map((item) => ({ board: { ...BOARD, investigations: [item] } })),
      ...WRONG_PROPOSALS.map((proposal) => ({
        board: { ...BOARD, waiting: [{ proposal, state: 'waiting' }] },
      })),
    ];
    for (const body of wrong) {
      expect(await createClient(answering(jsonResponse(body))).fetchBoard(JOURNEY)).toStrictEqual(
        unreadable(),
      );
    }
  });
});

describe('fetchExports', () => {
  it('gets the version’s exports and returns them whole, files in the server’s order', async () => {
    const fake = answering(jsonResponse(EXPORTS));

    const result = await createClient(fake).fetchExports('01VERSION2');

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/versions/01VERSION2/exports');
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(result).toStrictEqual({ ok: true, value: EXPORTS });
  });

  it('accepts every kind of file the server writes: index, diagram, skill and manual', async () => {
    expect(EXPORT_FILES.map((file) => file.kind)).toStrictEqual([
      'index',
      'diagram',
      'skill',
      'manual',
    ]);

    const result = await createClient(answering(jsonResponse(EXPORTS))).fetchExports('V');

    expect(result).toStrictEqual({ ok: true, value: EXPORTS });
  });

  it('accepts a version with no files', async () => {
    const empty = { ...EXPORTS, files: [] };

    const result = await createClient(answering(jsonResponse(empty))).fetchExports('V');

    expect(result).toStrictEqual({ ok: true, value: empty });
  });

  it('encodes the id in the path', async () => {
    const fake = answering(jsonResponse(EXPORTS));

    await createClient(fake).fetchExports('a/b c');

    expect(sentRequest(fake).url).toBe('/api/versions/a%2Fb%20c/exports');
  });

  it('passes a 404 through in the server’s words', async () => {
    const error = { code: 'NOT_FOUND', message: 'There is no version with the id V.' };

    const result = await createClient(answering(jsonResponse({ error }, 404))).fetchExports('V');

    expect(result).toStrictEqual({ ok: false, error: { status: 404, ...error } });
  });

  it('is BAD_RESPONSE when the body is not a version’s exports', async () => {
    const [index] = EXPORT_FILES;
    const wrong: unknown[] = [
      {},
      [],
      null,
      'ok',
      { files: EXPORT_FILES },
      { ...EXPORTS, versionId: 7 },
      { ...EXPORTS, versionId: undefined },
      { ...EXPORTS, journeyId: null },
      { ...EXPORTS, number: '2' },
      { ...EXPORTS, journeySlug: undefined },
      { ...EXPORTS, files: undefined },
      { ...EXPORTS, files: null },
      { ...EXPORTS, files: 'README.md' },
      { ...EXPORTS, files: [null] },
      { ...EXPORTS, files: [...EXPORT_FILES, 'README.md'] },
      { ...EXPORTS, files: [{ ...index, path: 7 }] },
      { ...EXPORTS, files: [{ ...index, path: undefined }] },
      { ...EXPORTS, files: [{ ...index, kind: 'readme' }] },
      { ...EXPORTS, files: [{ ...index, kind: 'mermaid' }] },
      { ...EXPORTS, files: [{ ...index, kind: 'Diagram' }] },
      { ...EXPORTS, files: [{ ...index, kind: 'diagrams' }] },
      { ...EXPORTS, files: [{ ...index, kind: ['diagram'] }] },
      { ...EXPORTS, files: [{ ...index, kind: undefined }] },
      { ...EXPORTS, files: [{ ...index, title: 7 }] },
      { ...EXPORTS, files: [{ ...index, title: undefined }] },
      { ...EXPORTS, files: [{ ...index, text: 7 }] },
      { ...EXPORTS, files: [{ ...index, text: undefined }] },
    ];
    for (const body of wrong) {
      expect(await createClient(answering(jsonResponse(body))).fetchExports('V')).toStrictEqual(
        unreadable(),
      );
    }
  });
});

describe('fetchBackup', () => {
  it('gets /api/backup with no body and returns the backup whole', async () => {
    const fake = answering(jsonResponse(BACKUP));

    const result = await createClient(fake).fetchBackup();

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/backup');
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(result).toStrictEqual({ ok: true, value: BACKUP });
  });

  it('accepts a version 2 backup with its pictures, and a version 1 backup from before them', async () => {
    const current = await createClient(answering(jsonResponse(BACKUP))).fetchBackup();
    const older = await createClient(answering(jsonResponse(BACKUP_BEFORE_PICTURES))).fetchBackup();

    expect(current).toStrictEqual({ ok: true, value: BACKUP });
    expect(older).toStrictEqual({ ok: true, value: BACKUP_BEFORE_PICTURES });
    expect(BACKUP.formatVersion).toBe(2);
    expect(BACKUP_BEFORE_PICTURES.formatVersion).toBe(1);
    expect(Object.keys(BACKUP_BEFORE_PICTURES.tables)).not.toContain('pictures');
  });

  it('keeps the pictures table as the server sent it, the bytes still in base64', async () => {
    const result = await createClient(answering(jsonResponse(BACKUP))).fetchBackup();

    expect(result.ok && result.value.tables.pictures).toStrictEqual([
      {
        id: IMAGE_ID,
        mime: 'image/png',
        bytes: 'iVBORw0KGgoBAgP/',
        created_at: '2026-10-25T09:00:00.000Z',
      },
    ]);
  });

  it('keeps every table and row as the server sent them, and any other top-level field', async () => {
    const more = { ...BACKUP, note: 'kept' };

    const result = await createClient(answering(jsonResponse(more))).fetchBackup();

    expect(result).toStrictEqual({ ok: true, value: more });
  });

  it('accepts tables with no rows in them', async () => {
    const empty: Backup = {
      ...BACKUP,
      tables: { meta: [{ key: 'schema_version', value: '7' }], command_log: [], services: [] },
    };

    const result = await createClient(answering(jsonResponse(empty))).fetchBackup();

    expect(result).toStrictEqual({ ok: true, value: empty });
  });

  it('accepts a date with an offset, since the file is named from it in UTC', async () => {
    const offset = { ...BACKUP, exportedAt: '2026-10-22T01:30:00+02:00' };

    const result = await createClient(answering(jsonResponse(offset))).fetchBackup();

    expect(result).toStrictEqual({ ok: true, value: offset });
  });

  it('passes a server error through in the server’s words', async () => {
    const error = { code: 'INTERNAL', message: 'The backup could not be read.' };

    const result = await createClient(answering(jsonResponse({ error }, 500))).fetchBackup();

    expect(result).toStrictEqual({ ok: false, error: { status: 500, ...error } });
  });

  it('is BAD_RESPONSE when the body is not JSON', async () => {
    const page = new Response('<html><body>Not a backup</body></html>', { status: 200 });

    expect(await createClient(answering(page)).fetchBackup()).toStrictEqual(unreadable());
  });

  it('is BAD_RESPONSE when the body is not a backup', async () => {
    const wrong: unknown[] = [
      {},
      [],
      null,
      'ok',
      7,
      BACKUP.tables,
      { tables: BACKUP.tables },
      // Another file of ours, or an export of another kind.
      { ...BACKUP, format: 'journeymapper-export' },
      { ...BACKUP, format: 'JourneyMapper-Backup' },
      { ...BACKUP, format: ['journeymapper-backup'] },
      { ...BACKUP, format: undefined },
      // A format the app doesn't know how to name or read: newer than 2, or not a version.
      { ...BACKUP, formatVersion: 3 },
      { ...BACKUP, formatVersion: 99 },
      { ...BACKUP, formatVersion: 0 },
      { ...BACKUP, formatVersion: -1 },
      { ...BACKUP, formatVersion: '1' },
      { ...BACKUP, formatVersion: '2' },
      { ...BACKUP, formatVersion: [2] },
      { ...BACKUP, formatVersion: 1.5 },
      { ...BACKUP, formatVersion: 2.5 },
      { ...BACKUP, formatVersion: null },
      { ...BACKUP, formatVersion: undefined },
      { ...BACKUP, schemaVersion: '7' },
      { ...BACKUP, schemaVersion: null },
      { ...BACKUP, schemaVersion: undefined },
      // The date names the file, so it has to be one.
      { ...BACKUP, exportedAt: 1792591402000 },
      { ...BACKUP, exportedAt: null },
      { ...BACKUP, exportedAt: undefined },
      { ...BACKUP, exportedAt: '' },
      { ...BACKUP, exportedAt: 'yesterday' },
      { ...BACKUP, tables: undefined },
      { ...BACKUP, tables: null },
      { ...BACKUP, tables: [] },
      { ...BACKUP, tables: [[]] },
      { ...BACKUP, tables: 'meta' },
      { ...BACKUP, tables: 7 },
      { ...BACKUP, tables: { meta: {} } },
      { ...BACKUP, tables: { meta: 'rows' } },
      { ...BACKUP, tables: { meta: null } },
      { ...BACKUP, tables: { meta: [], services: {} } },
      { ...BACKUP, tables: { ...BACKUP.tables, journeys: 'none' } },
      { ...BACKUP, tables: { ...BACKUP.tables, pictures: 'none' } },
      { ...BACKUP, tables: { ...BACKUP.tables, pictures: {} } },
      { ...BACKUP, tables: { ...BACKUP.tables, pictures: null } },
    ];
    for (const body of wrong) {
      expect(await createClient(answering(jsonResponse(body))).fetchBackup()).toStrictEqual(
        unreadable(),
      );
    }
  });

  it('is BAD_RESPONSE, with the status, when a failure carries a backup rather than an error', async () => {
    const result = await createClient(answering(jsonResponse(BACKUP, 500))).fetchBackup();

    expect(result).toStrictEqual(unreadable(500));
  });
});

/** A drawing's answer: a PNG, with the type the server gives it unless told otherwise. */
function pngResponse(contentType: string | null = 'image/png', bytes = PNG_BYTES): Response {
  return new Response(bytes, {
    status: 200,
    headers: contentType === null ? {} : { 'Content-Type': contentType },
  });
}

async function bytesOf(blob: Blob): Promise<number[]> {
  return Array.from(new Uint8Array(await blob.arrayBuffer()));
}

/** What the server says to a picture or a drawing it turns down (visual contract 4.2). */
const PICTURE_REFUSALS = [
  [400, 'BAD_REQUEST', 'The request says the image is image/png, but its bytes are image/jpeg.'],
  [413, 'PAYLOAD_TOO_LARGE', 'The image is larger than 5 MiB (5242880 bytes). Add a smaller one.'],
  [415, 'UNSUPPORTED_MEDIA_TYPE', 'Send the image with the header Content-Type: image/png.'],
  [403, 'FORBIDDEN', 'The request comes from another origin.'],
] as const;

describe('pictureUrl and renderUrl', () => {
  it('are the addresses of a stored image and a stored drawing', () => {
    expect(pictureUrl(IMAGE_ID)).toBe(`/api/pictures/${IMAGE_ID}`);
    expect(renderUrl(RENDER_KEY)).toBe(`/api/renders/${RENDER_KEY}`);
  });

  it('keep to their own origin and path whatever the id holds', () => {
    for (const hostile of [
      'http://evil.example/x',
      '//evil.example',
      '../../state',
      'a/b',
      '?x=1',
    ]) {
      for (const [url, prefix] of [
        [pictureUrl(hostile), '/api/pictures/'],
        [renderUrl(hostile), '/api/renders/'],
      ] as const) {
        expect(url.startsWith(prefix)).toBe(true);
        const parsed = new URL(url, 'http://app.test');
        expect(parsed.origin).toBe('http://app.test');
        expect(parsed.search).toBe('');
        expect(parsed.pathname.slice(prefix.length)).not.toContain('/');
      }
    }
    expect(pictureUrl('../../state')).toBe('/api/pictures/..%2F..%2Fstate');
    expect(renderUrl('a b')).toBe('/api/renders/a%20b');
  });
});

describe('uploadPicture', () => {
  it.each(['image/png', 'image/jpeg', 'image/webp'] as const)(
    'posts the bytes themselves to /api/pictures as %s and returns the id',
    async (type) => {
      const fake = answering(jsonResponse({ id: IMAGE_ID }));
      const blob = new Blob([PNG_BYTES], { type });

      const result = await createClient(fake).uploadPicture(blob, type);

      const { url, init } = sentRequest(fake);
      expect(url).toBe('/api/pictures');
      expect(init.method).toBe('POST');
      expect(headersOf(init).get('Content-Type')).toBe(type);
      expect(init.body).toBe(blob);
      expect(result).toStrictEqual({ ok: true, value: { id: IMAGE_ID } });
    },
  );

  it('sends the type it is given, not the blob’s own', async () => {
    const fake = answering(jsonResponse({ id: IMAGE_ID }));

    await createClient(fake).uploadPicture(
      new Blob([PNG_BYTES], { type: 'text/plain' }),
      'image/webp',
    );

    expect(headersOf(sentRequest(fake).init).get('Content-Type')).toBe('image/webp');
  });

  it.each(PICTURE_REFUSALS)(
    'passes a %i %s through in the server’s own words',
    async (status, code, message) => {
      const fake = answering(jsonResponse({ error: { code, message } }, status));

      const result = await createClient(fake).uploadPicture(new Blob([PNG_BYTES]), 'image/png');

      expect(result).toStrictEqual({ ok: false, error: { status, code, message } });
    },
  );

  it('is BAD_RESPONSE when the answer is not an id', async () => {
    const wrong: unknown[] = [
      {},
      [],
      null,
      'ok',
      7,
      { id: 7 },
      { id: null },
      { id: '' },
      { id: 'abc' },
      // The id is the SHA-256 in lower-case hex: 64 characters, no more, no fewer.
      { id: IMAGE_ID.toUpperCase() },
      { id: IMAGE_ID.slice(1) },
      { id: `${IMAGE_ID}0` },
      { id: `${IMAGE_ID.slice(1)}g` },
      { key: IMAGE_ID },
    ];
    for (const body of wrong) {
      expect(
        await createClient(answering(jsonResponse(body))).uploadPicture(new Blob(), 'image/png'),
      ).toStrictEqual(unreadable());
    }
  });

  it('is BAD_RESPONSE when the answer is not JSON, and NETWORK when nothing answers', async () => {
    const page = new Response('<html></html>', { status: 200 });
    expect(
      await createClient(answering(page)).uploadPicture(new Blob(), 'image/png'),
    ).toStrictEqual(unreadable());
    const gateway = new Response('<html>Bad gateway</html>', { status: 502 });
    expect(
      await createClient(answering(gateway)).uploadPicture(new Blob(), 'image/png'),
    ).toStrictEqual({
      ok: false,
      error: { status: 502, code: 'NETWORK', message: NETWORK_MESSAGE },
    });
    const down = vi.fn<FetchLike>().mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await createClient(down).uploadPicture(new Blob(), 'image/png')).toStrictEqual({
      ok: false,
      error: { status: 0, code: 'NETWORK', message: NETWORK_MESSAGE },
    });
  });
});

describe('fetchRender', () => {
  it('gets /api/renders/<key> with no body and returns the PNG', async () => {
    const fake = answering(pngResponse());

    const result = await createClient(fake).fetchRender(RENDER_KEY);

    const { url, init } = sentRequest(fake);
    expect(url).toBe(`/api/renders/${RENDER_KEY}`);
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    if (!result.ok || result.value === null) {
      throw new Error('Expected the drawing.');
    }
    expect(result.value.type).toBe('image/png');
    expect(await bytesOf(result.value)).toStrictEqual(Array.from(PNG_BYTES));
  });

  it('gives null for a 204, which is a drawing nobody has made yet, not a failure (B102)', async () => {
    const none = new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });

    expect(await createClient(answering(none)).fetchRender(RENDER_KEY)).toStrictEqual({
      ok: true,
      value: null,
    });
  });

  it('gives null for a 204 whatever else it carries, such as a type that is not a PNG', async () => {
    const answers = [
      new Response(null, { status: 204, headers: { 'Content-Type': 'text/html' } }),
      new Response(null, { status: 204, headers: { 'Content-Type': 'image/png' } }),
      new Response(null, { status: 204 }),
    ];
    for (const answer of answers) {
      expect(await createClient(answering(answer)).fetchRender(RENDER_KEY)).toStrictEqual({
        ok: true,
        value: null,
      });
    }
  });

  it('is a failure for a 404, in the server’s own words, since the app’s keys are well formed', async () => {
    const error = {
      code: 'NOT_FOUND',
      message: `There is no drawing with the key ${RENDER_KEY}. Check the key and try again.`,
    };

    const result = await createClient(answering(jsonResponse({ error }, 404))).fetchRender(
      RENDER_KEY,
    );

    expect(result).toStrictEqual({ ok: false, error: { status: 404, ...error } });
  });

  it('is BAD_RESPONSE for a 404 that is not the server’s, whatever the body', async () => {
    const bodies = [
      jsonResponse({ nope: 1 }, 404),
      new Response('<html>Not found</html>', { status: 404 }),
      new Response('', { status: 404 }),
    ];
    for (const body of bodies) {
      expect(await createClient(answering(body)).fetchRender(RENDER_KEY)).toStrictEqual(
        unreadable(404),
      );
    }
  });

  it('takes a PNG whatever the case or parameters of its type', async () => {
    for (const type of ['image/png', 'IMAGE/PNG', 'image/png; charset=binary', ' image/png ']) {
      const result = await createClient(answering(pngResponse(type))).fetchRender(RENDER_KEY);

      expect(result.ok && result.value !== null && (await bytesOf(result.value))).toStrictEqual(
        Array.from(PNG_BYTES),
      );
    }
  });

  it('is BAD_RESPONSE for a 200 that does not say it is a PNG, such as a proxy’s page', async () => {
    const notPng = [
      pngResponse(null),
      pngResponse('text/html'),
      pngResponse('application/json'),
      pngResponse('image/jpeg'),
      pngResponse('image/png-ish'),
      pngResponse(''),
    ];
    for (const response of notPng) {
      expect(await createClient(answering(response)).fetchRender(RENDER_KEY)).toStrictEqual(
        unreadable(),
      );
    }
  });

  it('passes a server error through in the server’s own words', async () => {
    const error = { code: 'BAD_REQUEST', message: 'A render key is exactly 64 lower-case hex.' };

    const result = await createClient(answering(jsonResponse({ error }, 400))).fetchRender('x');

    expect(result).toStrictEqual({ ok: false, error: { status: 400, ...error } });
  });

  it('is BAD_RESPONSE for an error that is not the server’s, and NETWORK for a 5xx that is not JSON', async () => {
    expect(
      await createClient(answering(jsonResponse({ nope: 1 }, 500))).fetchRender(RENDER_KEY),
    ).toStrictEqual(unreadable(500));
    expect(
      await createClient(answering(new Response('<html>Nope</html>', { status: 403 }))).fetchRender(
        RENDER_KEY,
      ),
    ).toStrictEqual(unreadable(403));
    expect(
      await createClient(
        answering(new Response('<html>Bad gateway</html>', { status: 502 })),
      ).fetchRender(RENDER_KEY),
    ).toStrictEqual({
      ok: false,
      error: { status: 502, code: 'NETWORK', message: NETWORK_MESSAGE },
    });
  });

  it('is NETWORK when fetch rejects, and when the connection drops while the PNG is read', async () => {
    const network = { ok: false, error: { status: 0, code: 'NETWORK', message: NETWORK_MESSAGE } };
    const down = vi.fn<FetchLike>().mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await createClient(down).fetchRender(RENDER_KEY)).toStrictEqual(network);

    const dropping = new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new TypeError('network error'));
        },
      }),
      { status: 200, headers: { 'Content-Type': 'image/png' } },
    );
    expect(await createClient(answering(dropping)).fetchRender(RENDER_KEY)).toStrictEqual(network);

    const droppingError = new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new TypeError('network error'));
        },
      }),
      { status: 500 },
    );
    expect(await createClient(answering(droppingError)).fetchRender(RENDER_KEY)).toStrictEqual(
      network,
    );
  });

  it('keeps to its own origin whatever the key holds', async () => {
    const fake = answering(new Response(null, { status: 204 }));

    await createClient(fake).fetchRender('../../state');

    expect(sentRequest(fake).url).toBe('/api/renders/..%2F..%2Fstate');
  });
});

describe('putRender', () => {
  it('puts the PNG to /api/renders/<key> with its type and the kit version, and returns nothing', async () => {
    const fake = answering(jsonResponse({ key: RENDER_KEY }));
    const png = new Blob([PNG_BYTES], { type: 'image/png' });

    const result = await createClient(fake).putRender(RENDER_KEY, png, '1.2.0');

    const { url, init } = sentRequest(fake);
    expect(url).toBe(`/api/renders/${RENDER_KEY}`);
    expect(init.method).toBe('PUT');
    const headers = headersOf(init);
    expect(headers.get('Content-Type')).toBe('image/png');
    expect(headers.get('X-Kit-Version')).toBe('1.2.0');
    expect(init.body).toBe(png);
    expect(result).toStrictEqual({ ok: true, value: undefined });
  });

  it('says image/png even when the blob has no type of its own', async () => {
    const fake = answering(jsonResponse({ key: RENDER_KEY }));

    await createClient(fake).putRender(RENDER_KEY, new Blob([PNG_BYTES]), '1');

    expect(headersOf(sentRequest(fake).init).get('Content-Type')).toBe('image/png');
  });

  it.each(PICTURE_REFUSALS)(
    'passes a %i %s through in the server’s own words',
    async (status, code, message) => {
      const fake = answering(jsonResponse({ error: { code, message } }, status));

      const result = await createClient(fake).putRender(RENDER_KEY, new Blob([PNG_BYTES]), '1');

      expect(result).toStrictEqual({ ok: false, error: { status, code, message } });
    },
  );

  it('is BAD_RESPONSE when the answer is not the stored key, and NETWORK when nothing answers', async () => {
    for (const body of [{}, [], null, 'ok', 7, { key: 7 }, { key: null }, { id: RENDER_KEY }]) {
      expect(
        await createClient(answering(jsonResponse(body))).putRender(RENDER_KEY, new Blob(), '1'),
      ).toStrictEqual(unreadable());
    }
    const page = new Response('<html></html>', { status: 200 });
    expect(
      await createClient(answering(page)).putRender(RENDER_KEY, new Blob(), '1'),
    ).toStrictEqual(unreadable());
    const down = vi.fn<FetchLike>().mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await createClient(down).putRender(RENDER_KEY, new Blob(), '1')).toStrictEqual({
      ok: false,
      error: { status: 0, code: 'NETWORK', message: NETWORK_MESSAGE },
    });
  });

  it('keeps to its own origin whatever the key holds', async () => {
    const fake = answering(jsonResponse({ key: 'k' }));

    await createClient(fake).putRender('//evil.example', new Blob(), '1');

    expect(sentRequest(fake).url).toBe('/api/renders/%2F%2Fevil.example');
  });
});

describe('a server error', () => {
  it('passes its status, code, message and index through in the server’s own words', async () => {
    const fake = answering(
      jsonResponse(
        {
          error: {
            code: 'NOT_FOUND',
            message: 'There is no element 01E1 in this journey.',
            index: 1,
          },
        },
        422,
      ),
    );

    const result = await createClient(fake).postCommands(JOURNEY, COMMANDS);

    expect(result).toStrictEqual({
      ok: false,
      error: {
        status: 422,
        code: 'NOT_FOUND',
        message: 'There is no element 01E1 in this journey.',
        index: 1,
      },
    });
  });

  it('has no index when the server sent none', async () => {
    const fake = answering(
      jsonResponse(
        { error: { code: 'NO_ROUTE', message: 'There is no API route at /api/x.' } },
        404,
      ),
    );

    const result = await createClient(fake).fetchState();

    expect(result).toStrictEqual({
      ok: false,
      error: { status: 404, code: 'NO_ROUTE', message: 'There is no API route at /api/x.' },
    });
  });

  it('passes the index and the issues of a suggestion through as the server sent them', async () => {
    const fake = answering(
      jsonResponse(
        {
          error: {
            code: 'INVALID_SUGGESTION',
            message: 'The suggestion has 2 problems, so nothing was filed.',
            index: 3,
            issues: ISSUES,
          },
        },
        422,
      ),
    );

    const result = await createClient(fake).acceptSuggestion('S', [0]);

    expect(result).toStrictEqual({
      ok: false,
      error: {
        status: 422,
        code: 'INVALID_SUGGESTION',
        message: 'The suggestion has 2 problems, so nothing was filed.',
        index: 3,
        issues: ISSUES,
      },
    });
  });

  it('passes the issues of a branch through as the server sent them, from the calls that record commands', async () => {
    const error = {
      code: 'INVALID_BRANCH',
      message: 'The branch has 2 problems, so nothing was recorded. Fix them and send it again.',
      index: 1,
      issues: BRANCH_ISSUES,
    };

    expect(
      await createClient(answering(jsonResponse({ error }, 422))).appendBranchCommands(
        '01BRANCH',
        BRANCH_COMMANDS,
      ),
    ).toStrictEqual({ ok: false, error: { status: 422, ...error } });
    expect(
      await createClient(answering(jsonResponse({ error }, 422))).saveAccount({
        journeyId: JOURNEY,
        authorRole: 'GP',
        text: 'Referrals are slow.',
      }),
    ).toStrictEqual({ ok: false, error: { status: 422, ...error } });
  });

  it('keeps a branch error but leaves out issues that are not a list of issues', async () => {
    const notIssues = ['none', {}, 7, null, [null], [{}], [{ ...BRANCH_ISSUES[0], index: '1' }]];
    for (const issues of notIssues) {
      const fake = answering(
        jsonResponse({ error: { code: 'INVALID_BRANCH', message: 'm', issues } }, 422),
      );

      expect(await createClient(fake).undoBranch('B')).toStrictEqual({
        ok: false,
        error: { status: 422, code: 'INVALID_BRANCH', message: 'm' },
      });
    }
  });

  it('passes an empty issues list through too', async () => {
    const fake = answering(
      jsonResponse({ error: { code: 'INVALID_SUGGESTION', message: 'm', issues: [] } }, 422),
    );

    const result = await createClient(fake).rejectSuggestion('S');

    expect(result).toStrictEqual({
      ok: false,
      error: { status: 422, code: 'INVALID_SUGGESTION', message: 'm', issues: [] },
    });
  });

  it('keeps the error but leaves out issues that are not a list of issues', async () => {
    const notIssues = [
      'none',
      {},
      7,
      null,
      [null],
      [{}],
      [{ ...ISSUES[0], index: '3' }],
      [{ ...ISSUES[0], path: undefined }],
      [{ ...ISSUES[0], code: 4 }],
      [{ ...ISSUES[0], message: null }],
      // One bad entry spoils the list: a partial list would give the wrong count of problems.
      [ISSUES[0], { index: 1 }],
    ];
    for (const issues of notIssues) {
      const fake = answering(
        jsonResponse({ error: { code: 'INVALID_SUGGESTION', message: 'm', issues } }, 422),
      );

      expect(await createClient(fake).fetchSuggestions()).toStrictEqual({
        ok: false,
        error: { status: 422, code: 'INVALID_SUGGESTION', message: 'm' },
      });
    }
  });

  it('passes a 409 NOT_PENDING and a 403 FORBIDDEN through from the suggestion calls', async () => {
    const notPending = {
      error: { code: 'NOT_PENDING', message: 'This suggestion was already accepted.' },
    };
    const forbidden = {
      error: { code: 'FORBIDDEN', message: 'Suggestions are accepted or rejected in the app.' },
    };

    expect(
      await createClient(answering(jsonResponse(notPending, 409))).acceptSuggestion('S', [0]),
    ).toStrictEqual({
      ok: false,
      error: { status: 409, code: 'NOT_PENDING', message: 'This suggestion was already accepted.' },
    });
    expect(
      await createClient(answering(jsonResponse(forbidden, 403))).rejectSuggestion('S'),
    ).toStrictEqual({
      ok: false,
      error: {
        status: 403,
        code: 'FORBIDDEN',
        message: 'Suggestions are accepted or rejected in the app.',
      },
    });
  });

  it('is read the same way from every function', async () => {
    const error = { error: { code: 'NOT_FOUND', message: 'There is no such journey.' } };
    const expected = {
      ok: false,
      error: { status: 422, code: 'NOT_FOUND', message: 'There is no such journey.' },
    };
    const makeClient = () => createClient(answering(jsonResponse(error, 422)));

    expect(await makeClient().fetchState()).toStrictEqual(expected);
    expect(await makeClient().postCommands(JOURNEY, [])).toStrictEqual(expected);
    expect(await makeClient().postUndo(JOURNEY)).toStrictEqual(expected);
    expect(await makeClient().postRedo(JOURNEY)).toStrictEqual(expected);
    expect(await makeClient().fetchUndoState(JOURNEY)).toStrictEqual(expected);
    expect(await makeClient().fetchHistory(JOURNEY)).toStrictEqual(expected);
    expect(await makeClient().fetchSuggestions()).toStrictEqual(expected);
    expect(await makeClient().acceptSuggestion('S', [0])).toStrictEqual(expected);
    expect(await makeClient().rejectSuggestion('S')).toStrictEqual(expected);
    expect(await makeClient().fetchBranches()).toStrictEqual(expected);
    expect(await makeClient().saveAccount(ACCOUNT)).toStrictEqual(expected);
    expect(await makeClient().appendBranchCommands('B', BRANCH_COMMANDS)).toStrictEqual(expected);
    expect(await makeClient().undoBranch('B')).toStrictEqual(expected);
    expect(await makeClient().saveBranch('B')).toStrictEqual(expected);
    expect(await makeClient().shareBranch('B')).toStrictEqual(expected);
    expect(await makeClient().discardBranch('B')).toStrictEqual(expected);
    expect(await makeClient().releaseVersion(JOURNEY, 'Version 1')).toStrictEqual(expected);
    expect(await makeClient().fetchGaps(JOURNEY)).toStrictEqual(expected);
    expect(await makeClient().fetchFlow(JOURNEY)).toStrictEqual(expected);
    expect(await makeClient().fileReleaseProposal(RELEASE_PROPOSAL)).toStrictEqual(expected);
    expect(await makeClient().editProposal('P', { title: 'T' })).toStrictEqual(expected);
    expect(await makeClient().decideProposal('P', MERGE)).toStrictEqual(expected);
    expect(await makeClient().fetchDecision('D')).toStrictEqual(expected);
    expect(await makeClient().openInvestigation(OPEN_INVESTIGATION)).toStrictEqual(expected);
    expect(await makeClient().setInvestigationStatus('I', 'closed')).toStrictEqual(expected);
    expect(await makeClient().clearNarrative(JOURNEY)).toStrictEqual(expected);
    expect(await makeClient().fetchBoard(JOURNEY)).toStrictEqual(expected);
    expect(await makeClient().fetchExports('V')).toStrictEqual(expected);
    expect(await makeClient().fetchBackup()).toStrictEqual(expected);
    expect(await makeClient().uploadPicture(new Blob(), 'image/png')).toStrictEqual(expected);
    expect(await makeClient().fetchRender(RENDER_KEY)).toStrictEqual(expected);
    expect(await makeClient().putRender(RENDER_KEY, new Blob(), '1')).toStrictEqual(expected);
  });

  it('passes the issues of a proposal through as the server sent them, from the calls that file and edit one', async () => {
    const error = {
      code: 'INVALID_PROPOSAL',
      message: 'The proposal has 2 problems, so nothing was filed. Fix them and send it again.',
      index: 0,
      issues: PROPOSAL_ISSUES,
    };
    const makeClient = () => createClient(answering(jsonResponse({ error }, 422)));

    expect(await makeClient().fileReleaseProposal(RELEASE_PROPOSAL)).toStrictEqual({
      ok: false,
      error: { status: 422, ...error },
    });
    expect(await makeClient().editProposal('P', { removeLines: [0] })).toStrictEqual({
      ok: false,
      error: { status: 422, ...error },
    });
  });

  it('keeps a proposal error but leaves out issues that are not a list of issues', async () => {
    const notIssues = ['none', {}, 7, null, [null], [{}], [{ ...PROPOSAL_ISSUES[0], index: '1' }]];
    for (const issues of notIssues) {
      const fake = answering(
        jsonResponse({ error: { code: 'INVALID_PROPOSAL', message: 'm', issues } }, 422),
      );

      expect(await createClient(fake).fileReleaseProposal(RELEASE_PROPOSAL)).toStrictEqual({
        ok: false,
        error: { status: 422, code: 'INVALID_PROPOSAL', message: 'm' },
      });
    }
  });
});

describe('no response at all', () => {
  const NETWORK_FAILURE = {
    ok: false,
    error: { status: 0, code: 'NETWORK', message: NETWORK_MESSAGE },
  };

  it('is NETWORK with status 0 when fetch rejects', async () => {
    const fake = vi.fn<FetchLike>().mockRejectedValue(new TypeError('Failed to fetch'));

    const client = createClient(fake);

    expect(await client.fetchState()).toStrictEqual(NETWORK_FAILURE);
    expect(await client.postCommands(JOURNEY, COMMANDS)).toStrictEqual(NETWORK_FAILURE);
    expect(await client.postUndo(JOURNEY)).toStrictEqual(NETWORK_FAILURE);
    expect(await client.postRedo(JOURNEY)).toStrictEqual(NETWORK_FAILURE);
    expect(await client.fetchUndoState(JOURNEY)).toStrictEqual(NETWORK_FAILURE);
    expect(await client.fetchHistory(JOURNEY)).toStrictEqual(NETWORK_FAILURE);
    expect(await client.fetchSuggestions({ status: 'pending' })).toStrictEqual(NETWORK_FAILURE);
    expect(await client.acceptSuggestion('S', [0, 1])).toStrictEqual(NETWORK_FAILURE);
    expect(await client.rejectSuggestion('S')).toStrictEqual(NETWORK_FAILURE);
    expect(await client.fetchBranches({ journeyId: JOURNEY })).toStrictEqual(NETWORK_FAILURE);
    expect(await client.saveAccount(ACCOUNT)).toStrictEqual(NETWORK_FAILURE);
    expect(await client.appendBranchCommands('B', BRANCH_COMMANDS)).toStrictEqual(NETWORK_FAILURE);
    expect(await client.undoBranch('B')).toStrictEqual(NETWORK_FAILURE);
    expect(await client.saveBranch('B')).toStrictEqual(NETWORK_FAILURE);
    expect(await client.shareBranch('B')).toStrictEqual(NETWORK_FAILURE);
    expect(await client.discardBranch('B')).toStrictEqual(NETWORK_FAILURE);
    expect(await client.releaseVersion(JOURNEY)).toStrictEqual(NETWORK_FAILURE);
    expect(await client.fetchGaps(JOURNEY)).toStrictEqual(NETWORK_FAILURE);
    expect(await client.fetchFlow()).toStrictEqual(NETWORK_FAILURE);
    expect(await client.fileReleaseProposal(RELEASE_PROPOSAL)).toStrictEqual(NETWORK_FAILURE);
    expect(await client.editProposal('P', { title: 'T' })).toStrictEqual(NETWORK_FAILURE);
    expect(await client.decideProposal('P', MERGE)).toStrictEqual(NETWORK_FAILURE);
    expect(await client.fetchDecision('D')).toStrictEqual(NETWORK_FAILURE);
    expect(await client.openInvestigation(OPEN_INVESTIGATION)).toStrictEqual(NETWORK_FAILURE);
    expect(await client.setInvestigationStatus('I', 'open')).toStrictEqual(NETWORK_FAILURE);
    expect(await client.clearNarrative(JOURNEY)).toStrictEqual(NETWORK_FAILURE);
    expect(await client.fetchBoard(JOURNEY)).toStrictEqual(NETWORK_FAILURE);
    expect(await client.fetchExports('V')).toStrictEqual(NETWORK_FAILURE);
    expect(await client.fetchBackup()).toStrictEqual(NETWORK_FAILURE);
    expect(await client.uploadPicture(new Blob(), 'image/webp')).toStrictEqual(NETWORK_FAILURE);
    expect(await client.fetchRender(RENDER_KEY)).toStrictEqual(NETWORK_FAILURE);
    expect(await client.putRender(RENDER_KEY, new Blob(), '1')).toStrictEqual(NETWORK_FAILURE);
  });

  it('is NETWORK when fetch throws before it returns a promise', async () => {
    const fake = vi.fn<FetchLike>().mockImplementation(() => {
      throw new TypeError('Invalid URL');
    });

    expect(await createClient(fake).fetchState()).toStrictEqual(NETWORK_FAILURE);
  });

  it('is NETWORK, keeping the status, when a proxy answers a 5xx that is not JSON to a suggestion call', async () => {
    const page = '<html><body>Bad gateway</body></html>';
    const unreachable = {
      ok: false,
      error: { status: 502, code: 'NETWORK', message: NETWORK_MESSAGE },
    };
    const makeClient = () => createClient(answering(new Response(page, { status: 502 })));

    expect(await makeClient().fetchSuggestions()).toStrictEqual(unreachable);
    expect(await makeClient().acceptSuggestion('S', [0])).toStrictEqual(unreachable);
    expect(await makeClient().rejectSuggestion('S')).toStrictEqual(unreachable);
  });

  it('is NETWORK, keeping the status, when a proxy answers a 5xx that is not JSON to a branch call', async () => {
    const page = '<html><body>Bad gateway</body></html>';
    const unreachable = {
      ok: false,
      error: { status: 502, code: 'NETWORK', message: NETWORK_MESSAGE },
    };
    const makeClient = () => createClient(answering(new Response(page, { status: 502 })));

    expect(await makeClient().fetchBranches()).toStrictEqual(unreachable);
    expect(await makeClient().saveAccount(ACCOUNT)).toStrictEqual(unreachable);
    expect(await makeClient().appendBranchCommands('B', [])).toStrictEqual(unreachable);
    expect(await makeClient().undoBranch('B')).toStrictEqual(unreachable);
    expect(await makeClient().saveBranch('B')).toStrictEqual(unreachable);
    expect(await makeClient().shareBranch('B')).toStrictEqual(unreachable);
    expect(await makeClient().discardBranch('B')).toStrictEqual(unreachable);
    expect(await makeClient().releaseVersion(JOURNEY)).toStrictEqual(unreachable);
    expect(await makeClient().fetchGaps(JOURNEY)).toStrictEqual(unreachable);
  });

  it('is NETWORK, keeping the status, when a proxy answers a 5xx that is not JSON to a decision call', async () => {
    const page = '<html><body>Bad gateway</body></html>';
    const unreachable = {
      ok: false,
      error: { status: 502, code: 'NETWORK', message: NETWORK_MESSAGE },
    };
    const makeClient = () => createClient(answering(new Response(page, { status: 502 })));

    expect(await makeClient().fetchFlow()).toStrictEqual(unreachable);
    expect(await makeClient().fileReleaseProposal(RELEASE_PROPOSAL)).toStrictEqual(unreachable);
    expect(await makeClient().editProposal('P', { title: 'T' })).toStrictEqual(unreachable);
    expect(await makeClient().decideProposal('P', MERGE)).toStrictEqual(unreachable);
    expect(await makeClient().fetchDecision('D')).toStrictEqual(unreachable);
    expect(await makeClient().openInvestigation(OPEN_INVESTIGATION)).toStrictEqual(unreachable);
    expect(await makeClient().setInvestigationStatus('I', 'open')).toStrictEqual(unreachable);
    expect(await makeClient().clearNarrative(JOURNEY)).toStrictEqual(unreachable);
    expect(await makeClient().fetchBoard(JOURNEY)).toStrictEqual(unreachable);
    expect(await makeClient().fetchExports('V')).toStrictEqual(unreachable);
    expect(await makeClient().fetchBackup()).toStrictEqual(unreachable);
    expect(await makeClient().uploadPicture(new Blob(), 'image/jpeg')).toStrictEqual(unreachable);
    expect(await makeClient().fetchRender(RENDER_KEY)).toStrictEqual(unreachable);
    expect(await makeClient().putRender(RENDER_KEY, new Blob(), '1')).toStrictEqual(unreachable);
  });

  it('is NETWORK when the connection drops while the body is read', async () => {
    const dropping = new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new TypeError('network error'));
        },
      }),
      { status: 200 },
    );

    expect(await createClient(answering(dropping)).fetchState()).toStrictEqual(NETWORK_FAILURE);
  });
});

describe('a response the app can’t read', () => {
  function badResponse(status: number) {
    return { ok: false, error: { status, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE } };
  }

  it('is BAD_RESPONSE with the HTTP status when the body is not JSON', async () => {
    const page = '<html><body>Bad gateway</body></html>';

    expect(
      await createClient(answering(new Response(page, { status: 200 }))).fetchState(),
    ).toStrictEqual(badResponse(200));
    expect(
      await createClient(answering(new Response(page, { status: 404 }))).fetchState(),
    ).toStrictEqual(badResponse(404));
  });

  it('is NETWORK, keeping the status, when a proxy answers a 5xx that is not JSON', async () => {
    const page = '<html><body>Bad gateway</body></html>';
    const unreachable = (status: number) => ({
      ok: false,
      error: { status, code: 'NETWORK', message: NETWORK_MESSAGE },
    });

    expect(
      await createClient(answering(new Response(page, { status: 502 }))).fetchState(),
    ).toStrictEqual(unreachable(502));
    expect(
      await createClient(answering(new Response('', { status: 500 }))).postUndo(JOURNEY),
    ).toStrictEqual(unreachable(500));
  });

  it('is BAD_RESPONSE when a success has the wrong top-level shape', async () => {
    const wrongState = [
      {},
      [],
      null,
      'ok',
      { seq: 3 },
      { seq: '3', state: emptyWorkspace() },
      { seq: 3, state: { services: {} } },
      { seq: 3, state: { services: [], journeys: {} } },
      { seq: 3, state: null },
      // The server has sent versions since M3: a state without them is not the server's.
      { seq: 3, state: { services: {}, journeys: {} } },
      { seq: 3, state: { services: {}, journeys: {}, versions: [] } },
      { seq: 3, state: { services: {}, journeys: {}, versions: null } },
      { seq: 3, state: { services: {}, journeys: {}, versions: 'none' } },
      { seq: 3, state: { services: {}, versions: {} } },
      { seq: 3, state: { journeys: {}, versions: {} } },
    ];
    for (const body of wrongState) {
      expect(await createClient(answering(jsonResponse(body))).fetchState()).toStrictEqual(
        badResponse(200),
      );
    }

    const wrongWrite = [
      {},
      { ...WRITE_RESPONSE, seq: '7' },
      { ...WRITE_RESPONSE, journeyId: 12 },
      { ...WRITE_RESPONSE, kind: 'redone' },
      { ...WRITE_RESPONSE, events: {} },
      { ...WRITE_RESPONSE, undo: { canUndo: true } },
      { ...WRITE_RESPONSE, undo: undefined },
    ];
    for (const body of wrongWrite) {
      expect(
        await createClient(answering(jsonResponse(body))).postCommands(JOURNEY, []),
      ).toStrictEqual(badResponse(200));
      expect(await createClient(answering(jsonResponse(body))).postUndo(JOURNEY)).toStrictEqual(
        badResponse(200),
      );
      expect(await createClient(answering(jsonResponse(body))).postRedo(JOURNEY)).toStrictEqual(
        badResponse(200),
      );
    }

    const wrongUndoState = [{}, { canUndo: true }, { canUndo: 'yes', canRedo: false }, []];
    for (const body of wrongUndoState) {
      expect(
        await createClient(answering(jsonResponse(body))).fetchUndoState(JOURNEY),
      ).toStrictEqual(badResponse(200));
    }

    const wrongHistory = [{}, { entries: {} }, { entries: 'none' }, [LOG_ENTRY]];
    for (const body of wrongHistory) {
      expect(await createClient(answering(jsonResponse(body))).fetchHistory(JOURNEY)).toStrictEqual(
        badResponse(200),
      );
    }
  });

  it('is BAD_RESPONSE when an error status has no server error body', async () => {
    const bodies = [
      {},
      { message: 'nope' },
      { error: 'nope' },
      { error: { code: 'X' } },
      { error: { code: 4, message: 'm' } },
    ];
    for (const body of bodies) {
      expect(await createClient(answering(jsonResponse(body, 503))).fetchState()).toStrictEqual(
        badResponse(503),
      );
    }
  });

  it('is BAD_RESPONSE when an error body arrives with a success status', async () => {
    const body = { error: { code: 'NOT_FOUND', message: 'There is no such journey.' } };

    expect(await createClient(answering(jsonResponse(body))).fetchState()).toStrictEqual(
      badResponse(200),
    );
  });
});

describe('the default client', () => {
  it('sends its requests with the global fetch, looked up at the time of the call', async () => {
    const fake = answering(jsonResponse({ seq: 1, state: emptyWorkspace() }));
    vi.stubGlobal('fetch', fake);

    const result = await fetchState();

    expect(result.ok).toBe(true);
    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/state');
    expect(init.method).toBe('GET');
  });

  it('exports the six calls of the contract', async () => {
    const calls: { url: string; method: string | undefined }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<FetchLike>().mockImplementation((url, init) => {
        calls.push({ url, method: init?.method });
        return Promise.resolve(jsonResponse(null, 418));
      }),
    );

    await fetchState();
    await postCommands(JOURNEY, COMMANDS);
    await postUndo(JOURNEY);
    await postRedo(JOURNEY);
    await fetchUndoState(JOURNEY);
    await fetchHistory(JOURNEY, 'E1', 5);

    expect(calls).toEqual([
      { url: '/api/state', method: 'GET' },
      { url: '/api/commands', method: 'POST' },
      { url: `/api/journeys/${JOURNEY}/undo`, method: 'POST' },
      { url: `/api/journeys/${JOURNEY}/redo`, method: 'POST' },
      { url: `/api/journeys/${JOURNEY}/undo-state`, method: 'GET' },
      { url: `/api/journeys/${JOURNEY}/history?elementId=E1&limit=5`, method: 'GET' },
    ]);
  });

  it('exports the three suggestion calls', async () => {
    const calls: { url: string; method: string | undefined; body: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<FetchLike>().mockImplementation((url, init) => {
        calls.push({
          url,
          method: init?.method,
          body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
        });
        return Promise.resolve(jsonResponse(null, 418));
      }),
    );

    await fetchSuggestions({ status: 'pending' });
    await acceptSuggestion('S1', [0, 1]);
    await rejectSuggestion('S1');

    expect(calls).toEqual([
      { url: '/api/suggestions?status=pending', method: 'GET', body: undefined },
      { url: '/api/suggestions/S1/accept', method: 'POST', body: { lines: [0, 1] } },
      { url: '/api/suggestions/S1/reject', method: 'POST', body: {} },
    ]);
  });

  it('exports the nine branch, version and gap calls', async () => {
    const calls: { url: string; method: string | undefined; body: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<FetchLike>().mockImplementation((url, init) => {
        calls.push({
          url,
          method: init?.method,
          body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
        });
        return Promise.resolve(jsonResponse(null, 418));
      }),
    );

    await fetchBranches({ journeyId: JOURNEY });
    await saveAccount(ACCOUNT);
    await appendBranchCommands('B1', BRANCH_COMMANDS);
    await undoBranch('B1');
    await saveBranch('B1');
    await shareBranch('B1');
    await discardBranch('B1');
    await releaseVersion(JOURNEY, 'Version 1');
    await fetchGaps(JOURNEY);

    expect(calls).toStrictEqual([
      { url: `/api/branches?journeyId=${JOURNEY}`, method: 'GET', body: undefined },
      { url: '/api/branches', method: 'POST', body: ACCOUNT },
      { url: '/api/branches/B1/commands', method: 'POST', body: { commands: BRANCH_COMMANDS } },
      { url: '/api/branches/B1/undo', method: 'POST', body: undefined },
      { url: '/api/branches/B1/save', method: 'POST', body: undefined },
      { url: '/api/branches/B1/share', method: 'POST', body: undefined },
      { url: '/api/branches/B1/discard', method: 'POST', body: undefined },
      { url: `/api/journeys/${JOURNEY}/versions`, method: 'POST', body: { note: 'Version 1' } },
      { url: `/api/journeys/${JOURNEY}/gaps`, method: 'GET', body: undefined },
    ]);
  });

  it('exports the nine decision calls', async () => {
    const calls: { url: string; method: string | undefined; body: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<FetchLike>().mockImplementation((url, init) => {
        calls.push({
          url,
          method: init?.method,
          body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
        });
        return Promise.resolve(jsonResponse(null, 418));
      }),
    );

    await fetchFlow(JOURNEY);
    await fileReleaseProposal(RELEASE_PROPOSAL);
    await editProposal('P1', { title: 'T', removeLines: [1] });
    await decideProposal('P1', DECLINE);
    await fetchDecision('D1');
    await openInvestigation(OPEN_INVESTIGATION);
    await setInvestigationStatus('I1', 'reporting');
    await clearNarrative(JOURNEY);
    await fetchBoard(JOURNEY);

    expect(calls).toStrictEqual([
      { url: `/api/flow?journeyId=${JOURNEY}`, method: 'GET', body: undefined },
      { url: '/api/proposals', method: 'POST', body: RELEASE_PROPOSAL },
      {
        url: '/api/proposals/P1/edit',
        method: 'POST',
        body: { title: 'T', removeLines: [1] },
      },
      { url: '/api/proposals/P1/decide', method: 'POST', body: DECLINE },
      { url: '/api/decisions/D1', method: 'GET', body: undefined },
      { url: '/api/investigations', method: 'POST', body: OPEN_INVESTIGATION },
      { url: '/api/investigations/I1/status', method: 'POST', body: { status: 'reporting' } },
      { url: `/api/journeys/${JOURNEY}/narrative/clear`, method: 'POST', body: {} },
      { url: `/api/journeys/${JOURNEY}/board`, method: 'GET', body: undefined },
    ]);
  });

  it('exports fetchExports, which asks for the version’s exports', async () => {
    const fake = answering(jsonResponse(EXPORTS));
    vi.stubGlobal('fetch', fake);

    const result = await fetchExports('01VERSION2');

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/versions/01VERSION2/exports');
    expect(init.method).toBe('GET');
    expect(result).toStrictEqual({ ok: true, value: EXPORTS });
  });

  it('exports fetchBackup, which asks for the backup', async () => {
    const fake = answering(jsonResponse(BACKUP));
    vi.stubGlobal('fetch', fake);

    const result = await fetchBackup();

    const { url, init } = sentRequest(fake);
    expect(url).toBe('/api/backup');
    expect(init.method).toBe('GET');
    expect(result).toStrictEqual({ ok: true, value: BACKUP });
  });

  it('exports the three picture calls', async () => {
    const calls: { url: string; method: string | undefined; type: string | null; body: unknown }[] =
      [];
    vi.stubGlobal(
      'fetch',
      vi.fn<FetchLike>().mockImplementation((url, init) => {
        calls.push({
          url,
          method: init?.method,
          type: new Headers(init?.headers).get('Content-Type'),
          body: init?.body,
        });
        return Promise.resolve(jsonResponse(null, 418));
      }),
    );
    const image = new Blob([PNG_BYTES]);
    const drawing = new Blob([PNG_BYTES]);

    await uploadPicture(image, 'image/jpeg');
    await fetchRender(RENDER_KEY);
    await putRender(RENDER_KEY, drawing, '1.2.0');

    expect(calls).toStrictEqual([
      { url: '/api/pictures', method: 'POST', type: 'image/jpeg', body: image },
      { url: `/api/renders/${RENDER_KEY}`, method: 'GET', type: null, body: undefined },
      { url: `/api/renders/${RENDER_KEY}`, method: 'PUT', type: 'image/png', body: drawing },
    ]);
  });

  it('keeps fetchExports on its own origin whatever the id holds', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<FetchLike>().mockImplementation((url) => {
        urls.push(url);
        return Promise.resolve(jsonResponse(null, 500));
      }),
    );

    await fetchExports('http://evil.example/x');
    await fetchExports('//evil.example');
    await fetchExports('../../state');

    expect(urls).toHaveLength(3);
    for (const url of urls) {
      expect(url.startsWith('/api/versions/')).toBe(true);
      expect(new URL(url, 'http://app.test').origin).toBe('http://app.test');
    }
    expect(new URL(urls[2] ?? '', 'http://app.test').pathname).toBe(
      '/api/versions/..%2F..%2Fstate/exports',
    );
  });

  it('keeps the decision calls on its own origin whatever the id or query holds', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<FetchLike>().mockImplementation((url) => {
        urls.push(url);
        return Promise.resolve(jsonResponse(null, 500));
      }),
    );

    await fetchFlow('http://evil.example/x');
    await editProposal('//evil.example', { title: 'T' });
    await decideProposal('../../state', DECLINE);
    await fetchDecision('http://evil.example/x');
    await setInvestigationStatus('..', 'closed');
    await clearNarrative('//evil.example');
    await fetchBoard('../../state');

    expect(urls).toHaveLength(7);
    for (const url of urls) {
      expect(url.startsWith('/api/')).toBe(true);
      expect(new URL(url, 'http://app.test').origin).toBe('http://app.test');
    }
    expect(new URL(urls[2] ?? '', 'http://app.test').pathname).toBe(
      '/api/proposals/..%2F..%2Fstate/decide',
    );
    expect(new URL(urls[6] ?? '', 'http://app.test').pathname).toBe(
      '/api/journeys/..%2F..%2Fstate/board',
    );
  });

  it('keeps the branch, version and gap calls on its own origin whatever the id or query holds', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<FetchLike>().mockImplementation((url) => {
        urls.push(url);
        return Promise.resolve(jsonResponse(null, 500));
      }),
    );

    await fetchBranches({ journeyId: 'http://evil.example/x' });
    await appendBranchCommands('//evil.example', []);
    await undoBranch('../../state');
    await saveBranch('..');
    await shareBranch('http://evil.example/x');
    await discardBranch('//evil.example');
    await releaseVersion('//evil.example');
    await fetchGaps('../../state');

    expect(urls).toHaveLength(8);
    for (const url of urls) {
      expect(url.startsWith('/api/')).toBe(true);
      expect(new URL(url, 'http://app.test').origin).toBe('http://app.test');
    }
    expect(new URL(urls[2] ?? '', 'http://app.test').pathname).toBe(
      '/api/branches/..%2F..%2Fstate/undo',
    );
    expect(new URL(urls[7] ?? '', 'http://app.test').pathname).toBe(
      '/api/journeys/..%2F..%2Fstate/gaps',
    );
  });

  it('only ever asks for paths on its own origin', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<FetchLike>().mockImplementation((url) => {
        urls.push(url);
        return Promise.resolve(jsonResponse(null, 500));
      }),
    );

    await fetchState();
    await postCommands('http://evil.example/x', []);
    await postUndo('//evil.example');
    await fetchHistory('..', '../x', 1);

    expect(urls).toHaveLength(4);
    for (const url of urls) {
      expect(url.startsWith('/api/')).toBe(true);
      expect(new URL(url, 'http://app.test').origin).toBe('http://app.test');
    }
  });

  it('keeps the suggestion calls on its own origin whatever the id or query holds', async () => {
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<FetchLike>().mockImplementation((url) => {
        urls.push(url);
        return Promise.resolve(jsonResponse(null, 500));
      }),
    );

    await fetchSuggestions({ journeyId: 'http://evil.example/x' });
    await acceptSuggestion('//evil.example', [0]);
    await rejectSuggestion('../../state');

    expect(urls).toHaveLength(3);
    for (const url of urls) {
      expect(url.startsWith('/api/suggestions')).toBe(true);
      expect(new URL(url, 'http://app.test').origin).toBe('http://app.test');
    }
    expect(new URL(urls[2] ?? '', 'http://app.test').pathname).toBe(
      '/api/suggestions/..%2F..%2Fstate/reject',
    );
  });
});

describe('never throwing', () => {
  const STATUSES = [200, 201, 400, 404, 415, 422, 500, 502];

  it('gives a result for any status and any body, every one an ok value or a typed error', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...STATUSES),
        fc.oneof(
          fc.string(),
          fc.json(),
          // Bodies shaped like the server's real ones, so the success and error paths run too.
          fc
            .record({
              seq: fc.nat(),
              state: fc.record({
                services: fc.object(),
                journeys: fc.object(),
                versions: fc.object(),
              }),
            })
            .map((body) => JSON.stringify(body)),
          fc
            .record({
              error: fc.record({
                code: fc.string(),
                message: fc.string(),
                index: fc.option(fc.nat(), { nil: undefined }),
              }),
            })
            .map((body) => JSON.stringify(body)),
        ),
        async (status, text) => {
          const results: ApiResult<unknown>[] = [];
          const makeClient = () =>
            createClient(() => Promise.resolve(new Response(text, { status })));
          results.push(await makeClient().fetchState());
          results.push(await makeClient().postCommands(JOURNEY, COMMANDS));
          results.push(await makeClient().postUndo(JOURNEY));
          results.push(await makeClient().postRedo(JOURNEY));
          results.push(await makeClient().fetchUndoState(JOURNEY));
          results.push(await makeClient().fetchHistory(JOURNEY, 'E1', 3));

          for (const result of results) {
            if (result.ok) {
              expect(status).toBeLessThan(300);
            } else {
              expect(result.error.status).toBe(status);
              expect(result.error.code).toBeTypeOf('string');
              expect(result.error.message).toBeTypeOf('string');
            }
          }
        },
      ),
      { numRuns: 60 },
    );
  });

  it('gives a result from the suggestion calls for any status and any body', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...STATUSES),
        fc.oneof(
          fc.string(),
          fc.json(),
          fc
            .record({ rev: fc.nat(), suggestions: fc.array(fc.jsonValue(), { maxLength: 3 }) })
            .map((body) => JSON.stringify(body)),
          fc
            .record({
              error: fc.record({
                code: fc.string(),
                message: fc.string(),
                index: fc.option(fc.nat(), { nil: undefined }),
                issues: fc.option(fc.array(fc.jsonValue(), { maxLength: 3 }), { nil: undefined }),
              }),
            })
            .map((body) => JSON.stringify(body)),
        ),
        async (status, text) => {
          const makeClient = () =>
            createClient(() => Promise.resolve(new Response(text, { status })));
          const results: ApiResult<unknown>[] = [
            await makeClient().fetchSuggestions({ status: 'pending' }),
            await makeClient().acceptSuggestion('S', [0, 2]),
            await makeClient().rejectSuggestion('S'),
          ];

          for (const result of results) {
            if (result.ok) {
              expect(status).toBeLessThan(300);
            } else {
              expect(result.error.status).toBe(status);
              expect(result.error.code).toBeTypeOf('string');
              expect(result.error.message).toBeTypeOf('string');
              for (const issue of result.error.issues ?? []) {
                expect(issue.message).toBeTypeOf('string');
                expect(issue.path).toBeTypeOf('string');
                expect(issue.code).toBeTypeOf('string');
              }
            }
          }
        },
      ),
      { numRuns: 60 },
    );
  });

  it('gives a result from the branch, version and gap calls for any status and any body', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...STATUSES),
        fc.oneof(
          fc.string(),
          fc.json(),
          fc
            .record({ rev: fc.nat(), branches: fc.array(fc.jsonValue(), { maxLength: 3 }) })
            .map((body) => JSON.stringify(body)),
          fc.record({ branch: fc.jsonValue() }).map((body) => JSON.stringify(body)),
          fc
            .record({
              versionId: fc.oneof(fc.string(), fc.constant(null)),
              gaps: fc.array(fc.jsonValue(), { maxLength: 3 }),
            })
            .map((body) => JSON.stringify(body)),
          fc
            .record({
              error: fc.record({
                code: fc.string(),
                message: fc.string(),
                index: fc.option(fc.nat(), { nil: undefined }),
                issues: fc.option(fc.array(fc.jsonValue(), { maxLength: 3 }), { nil: undefined }),
              }),
            })
            .map((body) => JSON.stringify(body)),
        ),
        async (status, text) => {
          const makeClient = () =>
            createClient(() => Promise.resolve(new Response(text, { status })));
          const results: ApiResult<unknown>[] = [
            await makeClient().fetchBranches({ status: 'shared' }),
            await makeClient().saveAccount(ACCOUNT),
            await makeClient().appendBranchCommands('B', BRANCH_COMMANDS),
            await makeClient().undoBranch('B'),
            await makeClient().saveBranch('B'),
            await makeClient().shareBranch('B'),
            await makeClient().discardBranch('B'),
            await makeClient().releaseVersion(JOURNEY, 'Version 1'),
            await makeClient().fetchGaps(JOURNEY),
          ];

          for (const result of results) {
            if (result.ok) {
              expect(status).toBeLessThan(300);
            } else {
              expect(result.error.status).toBe(status);
              expect(result.error.code).toBeTypeOf('string');
              expect(result.error.message).toBeTypeOf('string');
              for (const issue of result.error.issues ?? []) {
                expect(issue.message).toBeTypeOf('string');
                expect(issue.path).toBeTypeOf('string');
                expect(issue.code).toBeTypeOf('string');
              }
            }
          }
        },
      ),
      { numRuns: 60 },
    );
  });

  it('gives a result from the decision calls for any status and any body', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...STATUSES),
        fc.oneof(
          fc.string(),
          fc.json(),
          fc
            .record({
              rev: fc.nat(),
              proposals: fc.array(fc.jsonValue(), { maxLength: 3 }),
              decisions: fc.array(fc.jsonValue(), { maxLength: 3 }),
              investigations: fc.array(fc.jsonValue(), { maxLength: 3 }),
              narratives: fc.array(fc.jsonValue(), { maxLength: 3 }),
              gapLabels: fc.array(fc.jsonValue(), { maxLength: 3 }),
            })
            .map((body) => JSON.stringify(body)),
          fc
            .record({
              decision: fc.jsonValue(),
              proposal: fc.jsonValue(),
              version: fc.jsonValue(),
              investigation: fc.jsonValue(),
              writes: fc.array(fc.jsonValue(), { maxLength: 3 }),
            })
            .map((body) => JSON.stringify(body)),
          fc.record({ board: fc.jsonValue() }).map((body) => JSON.stringify(body)),
          fc
            .record({
              versionId: fc.jsonValue(),
              journeyId: fc.jsonValue(),
              number: fc.jsonValue(),
              journeySlug: fc.jsonValue(),
              files: fc.array(fc.jsonValue(), { maxLength: 3 }),
            })
            .map((body) => JSON.stringify(body)),
          fc
            .record({
              error: fc.record({
                code: fc.string(),
                message: fc.string(),
                index: fc.option(fc.nat(), { nil: undefined }),
                issues: fc.option(fc.array(fc.jsonValue(), { maxLength: 3 }), { nil: undefined }),
              }),
            })
            .map((body) => JSON.stringify(body)),
        ),
        async (status, text) => {
          const makeClient = () =>
            createClient(() => Promise.resolve(new Response(text, { status })));
          const results: ApiResult<unknown>[] = [
            await makeClient().fetchFlow(JOURNEY),
            await makeClient().fileReleaseProposal(RELEASE_PROPOSAL),
            await makeClient().editProposal('P', { title: 'T' }),
            await makeClient().decideProposal('P', INVESTIGATE),
            await makeClient().fetchDecision('D'),
            await makeClient().openInvestigation(OPEN_INVESTIGATION),
            await makeClient().setInvestigationStatus('I', 'closed'),
            await makeClient().clearNarrative(JOURNEY),
            await makeClient().fetchBoard(JOURNEY),
            await makeClient().fetchExports('V'),
          ];

          for (const result of results) {
            if (result.ok) {
              expect(status).toBeLessThan(300);
            } else {
              expect(result.error.status).toBe(status);
              expect(result.error.code).toBeTypeOf('string');
              expect(result.error.message).toBeTypeOf('string');
              for (const issue of result.error.issues ?? []) {
                expect(issue.message).toBeTypeOf('string');
                expect(issue.path).toBeTypeOf('string');
                expect(issue.code).toBeTypeOf('string');
              }
            }
          }
        },
      ),
      { numRuns: 60 },
    );
  });
});
