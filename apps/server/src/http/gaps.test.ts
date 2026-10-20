import {
  branchSnapshot,
  computeGaps,
  derivedId,
  describeGaps,
  LOCAL_USER,
  newId,
} from '@journeymapper/model';
import type { Branch, Command, GapInput, Id } from '@journeymapper/model';
import { fixtureId, IDS } from '@journeymapper/model/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { BlueprintStore } from '../store/index.js';
import type { GapsResponse } from './gaps.js';
import type { ErrorBody } from './respond.js';
import { startServer } from './server.js';
import type { RunningServer } from './server.js';
import {
  addAction,
  getJson,
  insertedBranch,
  postJson,
  storedProposal,
  WORLD,
  worldStore,
} from './testing.js';

// The gaps route against a real server on a free port (BRANCH-CONTRACT 4 and 2.6, DECISION-CONTRACT
// 2.6): the gaps of a journey are worked out on every request from the shared and proposed
// branches on its official version, with the names a person reads, the open proposals behind each
// gap and its label. The branches here are built through the store, so the expected gaps are
// written by hand from what each branch does to version 1.

const CLOCK = '2026-10-20T09:30:00.000Z';
const { arrive, assess, goHome } = IDS.stages;
const { ward, patient } = IDS.lanes;
const { admissionCheck, bookTransport } = IDS.elements;

const NURSE = fixtureId(601);
const CARER = fixtureId(602);
const GP = fixtureId(603);
const PHONE_1 = fixtureId(701);
const PHONE_2 = fixtureId(702);
const PHONE_3 = fixtureId(703);

let store: BlueprintStore;
let server: RunningServer;
let origin: string;
let clock = CLOCK;

beforeEach(async () => {
  clock = CLOCK;
  store = worldStore({ release: true });
  server = await startServer({ store, port: 0, now: () => clock, pollMs: 60_000 });
  origin = `http://127.0.0.1:${server.port}`;
});

afterEach(async () => {
  await server.close();
  store.close();
});

function errorOf(body: unknown): ErrorBody['error'] {
  return (body as ErrorBody).error;
}

async function gapsOf(journeyId: string): Promise<GapsResponse> {
  const response = await getJson(`${server.url}/api/journeys/${journeyId}/gaps`);
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body as GapsResponse;
}

const removeCheck: Command = { type: 'removeElement', elementId: admissionCheck };

/**
 * Three shared branches by three people, with commands against version 1:
 * - the nurse removes the admission check and adds "Phone the family" in Arrive;
 * - the carer renames the admission check and adds "Phone family" in Arrive;
 * - the GP removes the admission check, adds "Phone the family first" in Arrive, and moves "Book
 *   transport" from Assess to Go home.
 */
function shareThree(): { nurse: Branch; carer: Branch; gp: Branch } {
  const nurse = insertedBranch(store, {
    id: NURSE,
    role: 'Community nurse',
    status: 'shared',
    createdAt: '2026-10-18T09:00:00.000Z',
    commands: [removeCheck, addAction(PHONE_1, 'Phone the family', arrive, ward, 0)],
  });
  const carer = insertedBranch(store, {
    id: CARER,
    author: { kind: 'person', userId: fixtureId(901) },
    role: 'Home care worker',
    status: 'shared',
    createdAt: '2026-10-18T10:00:00.000Z',
    commands: [
      {
        type: 'updateElement',
        elementId: admissionCheck,
        patch: { title: 'Check on the doorstep' },
      },
      addAction(PHONE_2, 'Phone family', arrive, patient, 1),
    ],
  });
  const gp = insertedBranch(store, {
    id: GP,
    author: { kind: 'person', userId: fixtureId(902) },
    role: 'GP',
    status: 'shared',
    createdAt: '2026-10-18T11:00:00.000Z',
    commands: [
      removeCheck,
      addAction(PHONE_3, 'Phone the family first', arrive, ward, 0),
      { type: 'moveElement', elementId: bookTransport, stageId: goHome, laneId: ward, slot: 0 },
    ],
  });
  return { nurse, carer, gp };
}

/** The gaps as the model works them out from the store, for the route to agree with. */
function expectedViews(): ReturnType<typeof describeGaps> {
  const state = store.state();
  const official = state.versions[WORLD.version];
  if (official === undefined) {
    throw new Error('Expected version 1.');
  }
  const counted = store
    .listBranches()
    .filter((branch) => branch.status === 'shared' || branch.status === 'proposed');
  const inputs = counted.flatMap((branch): GapInput[] => {
    const built = branchSnapshot(state, branch);
    return built.ok ? [{ branch, base: built.base, after: built.snapshot }] : [];
  });
  return describeGaps(official, computeGaps(official, inputs), counted, inputs, {
    proposals: store.listProposals({ status: 'open' }),
    labels: store.listGapLabels(),
  });
}

describe('GET /api/journeys/:journeyId/gaps without gaps', () => {
  it('has no gaps and no version id for a journey with no official version', async () => {
    expect(await gapsOf(WORLD.medication)).toStrictEqual({ versionId: null, gaps: [] });
  });

  it('has the version id and no gaps when no branch is shared', async () => {
    expect(await gapsOf(WORLD.discharge)).toStrictEqual({ versionId: WORLD.version, gaps: [] });
  });

  it('counts only shared and proposed branches: not pending, draft, private, merged or declined ones, from anyone', async () => {
    const changes = [removeCheck, addAction(PHONE_1, 'Phone the family', arrive, ward, 0)];
    let n = 0;
    for (const status of ['pending', 'draft', 'private', 'merged', 'declined'] as const) {
      for (const author of [WORLD.other, LOCAL_USER]) {
        n += 1;
        insertedBranch(store, {
          id: fixtureId(800 + n),
          author,
          role: `Role ${n}`,
          status,
          commands: status === 'pending' ? [] : changes,
        });
      }
    }
    expect(await gapsOf(WORLD.discharge)).toStrictEqual({ versionId: WORLD.version, gaps: [] });
  });

  it('counts shared and proposed branches alike, from anyone', async () => {
    const changes = [removeCheck, addAction(PHONE_1, 'Phone the family', arrive, ward, 0)];
    let n = 0;
    for (const status of ['shared', 'proposed'] as const) {
      for (const author of [WORLD.other, LOCAL_USER]) {
        n += 1;
        insertedBranch(store, {
          id: fixtureId(800 + n),
          author,
          role: `Role ${n}`,
          status,
          commands: changes,
          createdAt: `2026-10-18T0${n}:00:00.000Z`,
        });
      }
    }
    const body = await gapsOf(WORLD.discharge);
    // At a tie the model puts a gap about an element before one about no element.
    expect(body.gaps.map((view) => [view.gap.kind, view.gap.branchIds.length])).toStrictEqual([
      ['missing', 4],
      ['extra', 4],
    ]);
    expect(body.gaps.map((view) => view.roles)).toStrictEqual([
      ['Role 1', 'Role 2', 'Role 3', 'Role 4'],
      ['Role 1', 'Role 2', 'Role 3', 'Role 4'],
    ]);
    expect(body.gaps.every((view) => view.reachedThreshold)).toBe(true);
  });

  it('404 NOT_FOUND for a journey that does not exist, 404 NO_ROUTE without an id', async () => {
    for (const id of [fixtureId(99), 'nope', '__proto__', 'constructor']) {
      const response = await getJson(`${server.url}/api/journeys/${id}/gaps`);
      expect(response.status, id).toBe(404);
      expect(errorOf(response.body), id).toStrictEqual({
        code: 'NOT_FOUND',
        message: `There is no journey with the id ${id}. Check the id and try again.`,
      });
    }
    const bare = await getJson(`${server.url}/api/journeys//gaps`);
    expect(bare.status).toBe(404);
    expect(errorOf(bare.body).code).toBe('NO_ROUTE');
  });
});

describe('GET /api/journeys/:journeyId/gaps with shared branches', () => {
  it('returns the model’s views: most branches first, then the official stage order', async () => {
    const { nurse, carer, gp } = shareThree();
    const body = await gapsOf(WORLD.discharge);
    expect(body.versionId).toBe(WORLD.version);

    expect(
      body.gaps.map((view) => [view.gap.kind, view.stageName, view.title, view.roles]),
    ).toStrictEqual([
      ['extra', 'Arrive', 'Phone the family', ['Community nurse', 'Home care worker', 'GP']],
      ['missing', 'Arrive', 'Admission check', ['Community nurse', 'GP']],
      ['differs', 'Arrive', 'Admission check', ['Home care worker']],
      ['moved', 'Assess', 'Book transport', ['GP']],
    ]);
    expect(body.gaps.map((view) => view.gap.branchIds)).toStrictEqual([
      [nurse.id, carer.id, gp.id],
      [nurse.id, gp.id],
      [carer.id],
      [gp.id],
    ]);
    // The journey's threshold is 3: only the extra step, said by all three, has reached it.
    expect(body.gaps.map((view) => view.reachedThreshold)).toStrictEqual([
      true,
      false,
      false,
      false,
    ]);
    expect(body.gaps.map((view) => view.gap.stageId)).toStrictEqual([
      arrive,
      arrive,
      arrive,
      assess,
    ]);
    expect(body.gaps.map((view) => view.gap.elementId)).toStrictEqual([
      undefined,
      admissionCheck,
      admissionCheck,
      bookTransport,
    ]);
    for (const view of body.gaps) {
      expect(view.gap.journeyId).toBe(WORLD.discharge);
    }
    // A gap's id comes from its key, so it is the same on every request.
    expect(body.gaps.map((view) => view.gap.id)).toStrictEqual([
      derivedId(`gap:${WORLD.discharge}:extra:${arrive}:${PHONE_1}`),
      derivedId(`gap:${WORLD.discharge}:missing:${admissionCheck}`),
      derivedId(`gap:${WORLD.discharge}:differs:${admissionCheck}`),
      derivedId(`gap:${WORLD.discharge}:moved:${bookTransport}`),
    ]);
    expect(await gapsOf(WORLD.discharge)).toStrictEqual(body);
  });

  it('agrees with describeGaps over the same branches, and writes nothing', async () => {
    shareThree();
    const before = { log: store.readLog(), state: store.state(), rev: store.branchesRev() };
    const body = await gapsOf(WORLD.discharge);
    expect(body.gaps).toStrictEqual(JSON.parse(JSON.stringify(expectedViews())));
    expect(body.gaps).toHaveLength(4);
    expect({ log: store.readLog(), state: store.state(), rev: store.branchesRev() }).toStrictEqual(
      before,
    );
  });

  it('does not depend on the draft: it moved on after the release', async () => {
    shareThree();
    // The draft no longer has "Book transport", yet the official version does, so its gap shows.
    expect(store.getJourney(WORLD.discharge)?.draft.elements[bookTransport]).toBeUndefined();
    const body = await gapsOf(WORLD.discharge);
    expect(body.gaps.find((view) => view.gap.kind === 'moved')?.title).toBe('Book transport');
  });

  it('adds the local user’s branch the moment they share it', async () => {
    shareThree();
    clock = '2026-10-20T12:00:00.000Z';
    const recorded = await postJson(`${server.url}/api/branches/record`, {
      client: 'claude-code',
      journeyId: WORLD.discharge,
      authorRole: 'Ward nurse',
      account: { text: 'Nobody checks the admission on the doorstep.' },
      commands: [removeCheck],
    });
    expect(recorded.status).toBe(200);
    const { branch } = recorded.body as { branch: Branch };

    // A draft isn't shared, so it isn't counted yet.
    const before = await gapsOf(WORLD.discharge);
    expect(before.gaps[1]?.gap.branchIds).toHaveLength(2);

    const shared = await fetch(`${server.url}/api/branches/${branch.id}/share`, {
      method: 'POST',
      headers: { Origin: origin },
    });
    expect(shared.status).toBe(200);

    const after = await gapsOf(WORLD.discharge);
    const missing = after.gaps.find((view) => view.gap.kind === 'missing');
    // Branches are listed oldest first, so the new one comes last.
    expect(missing?.gap.branchIds).toStrictEqual([NURSE, GP, branch.id]);
    expect(missing?.roles).toStrictEqual(['Community nurse', 'GP', 'Ward nurse']);
    expect(missing?.reachedThreshold).toBe(true);
    expect(missing?.gap.id).toBe(before.gaps[1]?.gap.id);
    // Three branches each now. At a tie the model puts a gap about an element before one about
    // no element, in the same stage.
    expect(after.gaps.map((view) => view.gap.kind)).toStrictEqual([
      'missing',
      'extra',
      'differs',
      'moved',
    ]);
  });

  it('drops a branch the author discards before sharing, and one never counted', async () => {
    shareThree();
    const recorded = await postJson(`${server.url}/api/branches/record`, {
      client: 'claude-code',
      journeyId: WORLD.discharge,
      authorRole: 'Ward nurse',
      account: { text: 'x' },
      commands: [removeCheck],
    });
    const { branch } = recorded.body as { branch: Branch };
    await fetch(`${server.url}/api/branches/${branch.id}/discard`, {
      method: 'POST',
      headers: { Origin: origin },
    });
    const body = await gapsOf(WORLD.discharge);
    expect(body.gaps[1]?.gap.branchIds).toStrictEqual([NURSE, GP]);
  });

  it('names a stage the branches add, since the official version lacks it', async () => {
    insertedBranch(store, {
      id: NURSE,
      role: 'Community nurse',
      status: 'shared',
      commands: [
        {
          type: 'addStage',
          stage: { id: fixtureId(750), name: 'Settle in', intendedOutcome: '', order: 3 },
        },
        addAction(fixtureId(751), 'Unpack the bags', fixtureId(750), patient, 0),
      ],
    });
    const body = await gapsOf(WORLD.discharge);
    expect(body.gaps).toHaveLength(1);
    expect(body.gaps[0]).toMatchObject({
      gap: { kind: 'extra', stageId: fixtureId(750), branchIds: [NURSE] },
      stageName: 'Settle in',
      title: 'Unpack the bags',
      roles: ['Community nurse'],
      reachedThreshold: false,
    });
  });
});

describe('GET /api/journeys/:journeyId/gaps with proposals and labels', () => {
  /** A proposal from the nurse's and the carer's branches, filed through the store. */
  function proposeFromTwo(at = '2026-10-19T09:00:00.000Z'): Id {
    return storedProposal(store, {
      source: { kind: 'branches', branchIds: [NURSE, CARER] },
      at,
    }).id;
  }

  it('keeps a gap while its branches are in a proposal, and names the proposal on each gap they are behind', async () => {
    shareThree();
    const proposalId = proposeFromTwo();
    expect(store.getBranch(NURSE)?.status).toBe('proposed');
    expect(store.getBranch(GP)?.status).toBe('shared');

    const body = await gapsOf(WORLD.discharge);
    // The same four gaps as before the proposal, with the same branches and roles behind them.
    expect(body.gaps.map((view) => [view.gap.kind, view.gap.branchIds.length])).toStrictEqual([
      ['extra', 3],
      ['missing', 2],
      ['differs', 1],
      ['moved', 1],
    ]);
    expect(body.gaps.map((view) => view.roles)).toStrictEqual([
      ['Community nurse', 'Home care worker', 'GP'],
      ['Community nurse', 'GP'],
      ['Home care worker'],
      ['GP'],
    ]);
    // The nurse and the carer are behind the first three gaps; only the GP is behind the fourth.
    expect(body.gaps.map((view) => view.proposalIds)).toStrictEqual([
      [proposalId],
      [proposalId],
      [proposalId],
      undefined,
    ]);
    // A gap without a proposal has no such key at all, and none has a label yet.
    expect('proposalIds' in (body.gaps[3] ?? {})).toBe(false);
    expect(body.gaps.every((view) => !('label' in view))).toBe(true);
    expect(body.gaps).toStrictEqual(JSON.parse(JSON.stringify(expectedViews())));
  });

  it('lists each open proposal behind a gap once, by when it was filed', async () => {
    shareThree();
    const later = storedProposal(store, {
      title: 'Move the transport',
      source: { kind: 'branches', branchIds: [GP] },
      at: '2026-10-19T10:00:00.000Z',
    }).id;
    const earlier = proposeFromTwo('2026-10-19T09:00:00.000Z');
    const body = await gapsOf(WORLD.discharge);
    // The first gap has all three branches behind it, so both proposals; the GP's alone has one.
    expect(body.gaps.map((view) => view.proposalIds)).toStrictEqual([
      [earlier, later],
      [earlier, later],
      [earlier],
      [later],
    ]);
  });

  it('drops the gaps of a declined proposal’s branches, and names no proposal that was decided', async () => {
    shareThree();
    const first = proposeFromTwo();
    const second = storedProposal(store, {
      title: 'Move the transport',
      source: { kind: 'branches', branchIds: [GP] },
      at: '2026-10-19T10:00:00.000Z',
    }).id;
    const declined = store.decideProposal(
      first,
      { outcome: 'decline', rationale: 'Not now.', loop: 'single' },
      LOCAL_USER,
      CLOCK,
      newId,
    );
    expect(declined.ok, JSON.stringify(declined)).toBe(true);

    // The nurse's and the carer's branches are declined, so only the GP's still count.
    const body = await gapsOf(WORLD.discharge);
    expect(body.gaps.map((view) => [view.gap.kind, view.gap.branchIds])).toStrictEqual([
      ['missing', [GP]],
      ['extra', [GP]],
      ['moved', [GP]],
    ]);
    expect(body.gaps.map((view) => view.proposalIds)).toStrictEqual([[second], [second], [second]]);
  });

  it('keeps naming a proposal that was only investigated, since it stays open', async () => {
    shareThree();
    const proposalId = proposeFromTwo();
    const investigated = store.decideProposal(
      proposalId,
      {
        outcome: 'investigate',
        rationale: 'Look first.',
        loop: 'single',
        investigation: { hypothesis: 'h', ownerRole: 'r' },
      },
      LOCAL_USER,
      CLOCK,
      newId,
    );
    expect(investigated.ok, JSON.stringify(investigated)).toBe(true);
    const body = await gapsOf(WORLD.discharge);
    expect(body.gaps[0]?.proposalIds).toStrictEqual([proposalId]);
    expect(body.gaps[0]?.gap.branchIds).toHaveLength(3);
  });

  it('stops counting branches on version 1 once a merge makes version 2 official', async () => {
    shareThree();
    const proposalId = proposeFromTwo();
    const merged = store.decideProposal(
      proposalId,
      { outcome: 'merge', rationale: 'Yes.', loop: 'single' },
      LOCAL_USER,
      CLOCK,
      newId,
    );
    expect(merged.ok, JSON.stringify(merged)).toBe(true);
    const version = merged.ok ? merged.value.version : undefined;
    // The merged branches are merged, and the GP's shared one is on the old version (B61).
    expect(await gapsOf(WORLD.discharge)).toStrictEqual({ versionId: version?.id, gaps: [] });
  });

  it('shows a gap’s label, from the journey’s own labels only', async () => {
    shareThree();
    const body = await gapsOf(WORLD.discharge);
    const [first, second] = body.gaps;
    const labelled = store.labelGaps(
      WORLD.discharge,
      [
        { gapId: first?.gap.id ?? '', label: 'Phoning the family' },
        { gapId: second?.gap.id ?? '', label: 'Admission' },
      ],
      { kind: 'assistant', client: 'claude-code' },
      CLOCK,
    );
    expect(labelled.ok, JSON.stringify(labelled)).toBe(true);
    const after = await gapsOf(WORLD.discharge);
    expect(after.gaps.map((view) => view.label)).toStrictEqual([
      'Phoning the family',
      'Admission',
      undefined,
      undefined,
    ]);
    expect(after.gaps.map((view) => view.gap.id)).toStrictEqual(
      body.gaps.map((view) => view.gap.id),
    );
    expect(after.gaps).toStrictEqual(JSON.parse(JSON.stringify(expectedViews())));

    // Relabelling replaces the label.
    store.labelGaps(
      WORLD.discharge,
      [{ gapId: first?.gap.id ?? '', label: 'Calling home' }],
      { kind: 'assistant', client: 'claude-code' },
      CLOCK,
    );
    expect((await gapsOf(WORLD.discharge)).gaps[0]?.label).toBe('Calling home');
  });

  it('shows the label and the proposal together on one gap, and writes nothing', async () => {
    shareThree();
    const proposalId = proposeFromTwo();
    const [first] = (await gapsOf(WORLD.discharge)).gaps;
    store.labelGaps(
      WORLD.discharge,
      [{ gapId: first?.gap.id ?? '', label: 'Phoning the family' }],
      { kind: 'assistant', client: 'claude-code' },
      CLOCK,
    );
    const before = {
      log: store.readLog(),
      state: store.state(),
      branches: store.branchesRev(),
      flow: store.flowRev(),
    };
    const body = await gapsOf(WORLD.discharge);
    expect(body.gaps[0]).toMatchObject({ label: 'Phoning the family', proposalIds: [proposalId] });
    expect({
      log: store.readLog(),
      state: store.state(),
      branches: store.branchesRev(),
      flow: store.flowRev(),
    }).toStrictEqual(before);
  });
});

describe('the gaps route is open to any client', () => {
  it('answers a GET and a HEAD without an Origin header', async () => {
    shareThree();
    const get = await fetch(`${server.url}/api/journeys/${WORLD.discharge}/gaps`);
    expect(get.status).toBe(200);
    expect(get.headers.get('cache-control')).toBe('no-store');
    const head = await fetch(`${server.url}/api/journeys/${WORLD.discharge}/gaps`, {
      method: 'HEAD',
    });
    expect(head.status).toBe(200);
  });
});
