import { applyToWorkspace, derivedId, LOCAL_USER, officialVersion } from '@journeymapper/model';
import type {
  Branch,
  Command,
  Id,
  JourneySnapshot,
  LaneKind,
  Version,
  WorkspaceState,
} from '@journeymapper/model';

import type {
  ApiError,
  ApiResult,
  BranchResponse,
  DiscardResponse,
  SaveAccountInput,
  WriteResponse,
} from '../api/types.js';
import type { WorkspaceStore, WorkspaceView } from '../state/workspace.js';

// A workspace store for My step's tests: no server and no timers, with the branch actions done
// as the server does them (BRANCH-CONTRACT 3.2), each resolving once the view is fresh, as the
// real store's do. It holds no test framework code and imports no seed, so the app's own
// type-check (which leaves out *.test files) compiles it; the tests pass the seed's state in.

/** The branch actions My step calls. */
export type BranchActionName =
  'saveAccount' | 'saveBranch' | 'shareBranch' | 'discardBranch' | 'releaseVersion';

export interface MyStepFakeStore extends WorkspaceStore {
  /** Replaces parts of the view and tells the subscribers, as a fetch or the live stream would. */
  set(patch: Partial<WorkspaceView>): void;
  /** Every branch action the page called, in order. */
  calls: {
    saveAccount: SaveAccountInput[];
    saveBranch: Id[];
    shareBranch: Id[];
    discardBranch: Id[];
    releaseVersion: { journeyId: Id; note?: string }[];
    send: number;
  };
  /** Makes the next call of an action fail with this error, once. */
  failNext: Partial<Record<BranchActionName, ApiError>>;
}

/** When the fake saves things: one minute later each time, so newest first is well defined. */
const SAVED_FROM = Date.parse('2026-10-18T09:00:00.000Z');

function refusal<T>(status: number, code: string, message: string): ApiResult<T> {
  return { ok: false, error: { status, code, message } };
}

/**
 * A fake store on a workspace and a list of branches, ready unless `initial` says otherwise. The
 * branch list is kept newest first, as the server sends it.
 */
export function createMyStepStore(
  state: WorkspaceState | null,
  branches: readonly Branch[] = [],
  initial: Partial<WorkspaceView> = {},
): MyStepFakeStore {
  let view: WorkspaceView = {
    status: 'ready',
    live: 'open',
    seq: 1,
    state,
    undo: {},
    lastError: null,
    pending: 0,
    suggestions: { status: 'ready', rev: 0, pending: [] },
    branches: { status: 'ready', rev: 1, list: sortNewest([...branches]) },
    flow: {
      status: 'ready',
      rev: 0,
      proposals: [],
      decisions: [],
      investigations: [],
      narratives: [],
      gapLabels: [],
    },
    ...initial,
  };
  const listeners = new Set<() => void>();
  let saved = 0;

  const set = (patch: Partial<WorkspaceView>): void => {
    view = { ...view, ...patch };
    for (const listener of [...listeners]) {
      listener();
    }
  };

  /** The branches after a change, newest first, with the rev moved on. */
  const withBranches = (list: Branch[]): void => {
    set({ branches: { status: 'ready', rev: view.branches.rev + 1, list: sortNewest(list) } });
  };

  /** The failure the test asked for, once. */
  const failure = <T>(name: BranchActionName): ApiResult<T> | null => {
    const error = fake.failNext[name];
    if (error === undefined) {
      return null;
    }
    fake.failNext[name] = undefined;
    set({ lastError: error });
    return { ok: false, error };
  };

  /** The person's own branch with this id, or why it can't change. */
  const own = (id: Id): { ok: true; branch: Branch } | { ok: false; result: ApiResult<never> } => {
    const branch = view.branches.list.find((item) => item.id === id);
    if (branch === undefined) {
      return { ok: false, result: refusal(404, 'NOT_FOUND', 'There is no branch with that id.') };
    }
    if (branch.author.kind !== 'person' || branch.author.userId !== LOCAL_USER.userId) {
      return {
        ok: false,
        result: refusal(409, 'WRONG_STATUS', 'Only the author can change a branch.'),
      };
    }
    return { ok: true, branch };
  };

  /** Sets a branch's status, as `setBranchStatus` does. */
  const setStatus = (
    id: Id,
    status: 'private' | 'shared',
    from: readonly Branch['status'][],
  ): ApiResult<BranchResponse> => {
    const found = own(id);
    if (!found.ok) {
      return found.result;
    }
    if (!from.includes(found.branch.status)) {
      return refusal(
        409,
        'WRONG_STATUS',
        `A ${found.branch.status} branch can't become ${status}.`,
      );
    }
    const branch: Branch = { ...found.branch, status };
    withBranches(view.branches.list.map((item) => (item.id === id ? branch : item)));
    set({ lastError: null });
    return { ok: true, value: { branch } };
  };

  const fake: MyStepFakeStore = {
    calls: {
      saveAccount: [],
      saveBranch: [],
      shareBranch: [],
      discardBranch: [],
      releaseVersion: [],
      send: 0,
    },
    failNext: {},
    get: () => view,
    subscribe(listener) {
      const entry = (): void => {
        listener();
      };
      listeners.add(entry);
      return () => {
        listeners.delete(entry);
      };
    },
    set,
    start: () => undefined,
    stop: () => undefined,
    refresh: () => Promise.resolve(),
    refreshSuggestions: () => Promise.resolve(),
    refreshBranches: () => Promise.resolve(),
    send() {
      fake.calls.send += 1;
      return Promise.resolve(
        refusal<WriteResponse>(422, 'INVALID_COMMAND', 'My step sends nothing.'),
      );
    },
    undo: () => Promise.resolve(refusal<WriteResponse>(422, 'INVALID_COMMAND', 'Not here.')),
    redo: () => Promise.resolve(refusal<WriteResponse>(422, 'INVALID_COMMAND', 'Not here.')),
    loadUndoState: () => Promise.resolve(),
    acceptSuggestion: () => Promise.resolve(refusal(422, 'INVALID_COMMAND', 'Not here.')),
    rejectSuggestion: () => Promise.resolve(refusal(422, 'INVALID_COMMAND', 'Not here.')),
    appendBranchCommands: () => Promise.resolve(refusal(422, 'INVALID_COMMAND', 'Not here.')),
    undoBranch: () => Promise.resolve(refusal(422, 'INVALID_COMMAND', 'Not here.')),
    refreshFlow: () => Promise.resolve(),
    fileReleaseProposal: () => Promise.resolve(refusal(422, 'INVALID_COMMAND', 'Not here.')),
    editProposal: () => Promise.resolve(refusal(422, 'INVALID_COMMAND', 'Not here.')),
    decideProposal: () => Promise.resolve(refusal(422, 'INVALID_COMMAND', 'Not here.')),
    openInvestigation: () => Promise.resolve(refusal(422, 'INVALID_COMMAND', 'Not here.')),
    setInvestigationStatus: () => Promise.resolve(refusal(422, 'INVALID_COMMAND', 'Not here.')),
    clearNarrative: () => Promise.resolve(refusal(422, 'INVALID_COMMAND', 'Not here.')),

    saveAccount(input) {
      fake.calls.saveAccount.push(input);
      const failed = failure<BranchResponse>('saveAccount');
      if (failed !== null) {
        return Promise.resolve(failed);
      }
      const current = view.state;
      const journey = current?.journeys[input.journeyId];
      if (current === null || journey === undefined) {
        return Promise.resolve(refusal(422, 'NOT_FOUND', 'There is no journey with that id.'));
      }
      const version = officialVersion(current, input.journeyId);
      if (version === undefined) {
        return Promise.resolve(
          refusal(
            409,
            'NO_VERSION',
            `"${journey.draft.journey.name}" has no official version yet. Release version 1 first.`,
          ),
        );
      }
      saved += 1;
      const branch: Branch = {
        id: derivedId(`mystep-test:branch:${saved}`),
        journeyId: input.journeyId,
        baseVersionId: version.id,
        author: { ...LOCAL_USER },
        authorRole: input.authorRole,
        showName: false,
        account: {
          text: input.text,
          ...(input.stageId === undefined ? {} : { stageId: input.stageId }),
        },
        commands: [],
        status: 'pending',
        createdAt: new Date(SAVED_FROM + saved * 60_000).toISOString(),
      };
      withBranches([branch, ...view.branches.list]);
      set({ lastError: null });
      return Promise.resolve({ ok: true, value: { branch } });
    },

    saveBranch(id) {
      fake.calls.saveBranch.push(id);
      return Promise.resolve(
        failure<BranchResponse>('saveBranch') ?? setStatus(id, 'private', ['draft']),
      );
    },

    shareBranch(id) {
      fake.calls.shareBranch.push(id);
      return Promise.resolve(
        failure<BranchResponse>('shareBranch') ?? setStatus(id, 'shared', ['draft', 'private']),
      );
    },

    discardBranch(id) {
      fake.calls.discardBranch.push(id);
      const failed = failure<DiscardResponse>('discardBranch');
      if (failed !== null) {
        return Promise.resolve(failed);
      }
      const found = own(id);
      if (!found.ok) {
        return Promise.resolve(found.result);
      }
      withBranches(view.branches.list.filter((item) => item.id !== id));
      set({ lastError: null });
      return Promise.resolve({ ok: true, value: {} });
    },

    releaseVersion(journeyId, note) {
      fake.calls.releaseVersion.push(note === undefined ? { journeyId } : { journeyId, note });
      const failed = failure<WriteResponse>('releaseVersion');
      if (failed !== null) {
        return Promise.resolve(failed);
      }
      const current = view.state;
      if (current === null) {
        return Promise.resolve(refusal(422, 'NOT_FOUND', 'There is no workspace.'));
      }
      const version = {
        id: derivedId(`mystep-test:version:${journeyId}`),
        journeyId,
        number: 1,
        note: note ?? 'Version 1',
        releasedAt: new Date(SAVED_FROM).toISOString(),
      };
      const result = applyToWorkspace(
        current,
        null,
        [{ type: 'releaseVersion', version }],
        LOCAL_USER,
      );
      if (!result.ok) {
        return Promise.resolve(refusal(422, result.error.code, result.error.message));
      }
      const seq = view.seq + 1;
      set({ seq, state: result.state, lastError: null });
      return Promise.resolve({
        ok: true,
        value: { seq, journeyId: null, kind: 'do', events: result.events, undo: null },
      });
    },

    clearError() {
      set({ lastError: null });
    },
  };
  return fake;
}

/** Newest first, then by id, as the server lists branches. */
function sortNewest(list: Branch[]): Branch[] {
  return list.sort((a, b) =>
    a.createdAt === b.createdAt
      ? a.id < b.id
        ? 1
        : a.id > b.id
          ? -1
          : 0
      : a.createdAt < b.createdAt
        ? 1
        : -1,
  );
}

// --- Finding things in a snapshot by name ----------------------------------------------------------

/** The id of the stage with this name; throws when there is none, so a test fails clearly. */
export function stageNamed(snapshot: JourneySnapshot, name: string): Id {
  const stage = Object.values(snapshot.stages).find((item) => item.name === name);
  if (stage === undefined) {
    throw new Error(`Expected a stage named "${name}".`);
  }
  return stage.id;
}

/** The id of the element with this title. */
export function elementTitled(snapshot: JourneySnapshot, title: string): Id {
  const element = Object.values(snapshot.elements).find((item) => item.title === title);
  if (element === undefined) {
    throw new Error(`Expected an element titled "${title}".`);
  }
  return element.id;
}

/** The id of the first lane of this kind. */
export function laneOfKind(snapshot: JourneySnapshot, kind: LaneKind): Id {
  const lane = Object.values(snapshot.lanes).find((item) => item.kind === kind);
  if (lane === undefined) {
    throw new Error(`Expected a lane of the kind "${kind}".`);
  }
  return lane.id;
}

/** A branch for a test: the local user's pending account on `version` unless `fields` say otherwise. */
export function testBranch(
  version: Version,
  key: string,
  fields: Partial<Omit<Branch, 'id' | 'journeyId' | 'baseVersionId'>> = {},
): Branch {
  return {
    id: derivedId(`mystep-test:${key}`),
    journeyId: version.journeyId,
    baseVersionId: version.id,
    author: { ...LOCAL_USER },
    authorRole: 'Community nurse',
    showName: false,
    account: { text: `What the ${key} account says.` },
    commands: [],
    status: 'pending',
    createdAt: '2026-10-17T10:00:00.000Z',
    ...fields,
  };
}

/**
 * A branch's commands in the frailty seed's "Cared for", each a different change: the weekly
 * visit is renamed (changed), the plan's handover goes (removed), and the medicines check moves
 * to the back of the backstage lane (moved, with a ghost where it was).
 */
export function caredForCommands(snapshot: JourneySnapshot): Command[] {
  return [
    {
      type: 'updateElement',
      elementId: elementTitled(snapshot, 'Visit at home each week'),
      patch: { title: 'Visit at home every two weeks' },
    },
    {
      type: 'removeElement',
      elementId: elementTitled(snapshot, 'Pass the plan to the community team'),
    },
    {
      type: 'moveElement',
      elementId: elementTitled(snapshot, 'Check medicines at home'),
      stageId: stageNamed(snapshot, 'Cared for'),
      laneId: laneOfKind(snapshot, 'backstage'),
      slot: 1,
    },
  ];
}
