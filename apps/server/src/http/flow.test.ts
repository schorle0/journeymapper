import { LOCAL_USER, newId } from '@journeymapper/model';
import type { Actor, Id } from '@journeymapper/model';
import { fixtureId, IDS } from '@journeymapper/model/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadSeed } from '../seed/load.js';
import { BlueprintStore } from '../store/index.js';
import type { FlowResponse } from './flow.js';
import type { ErrorBody } from './respond.js';
import { startServer } from './server.js';
import type { RunningServer } from './server.js';
import type { GapsResponse } from './gaps.js';
import {
  everythingIn,
  getJson,
  insertedBranch,
  MEDICATION,
  releasedMedication,
  storedProposal,
  WORLD,
  worldStore,
} from './testing.js';

// `GET /api/flow` against a real server on a free port (DECISION-CONTRACT 4.1): the decision
// flow, or one journey's, in one request, with the flow's rev. Any client may read it.

const CLOCK = '2026-10-20T09:30:00.000Z';
const CLAUDE: Actor = { kind: 'assistant', client: 'claude-code' };
const { admissionCheck } = IDS.elements;

let store: BlueprintStore;
let server: RunningServer;

beforeEach(async () => {
  store = worldStore({ release: true });
  server = await startServer({ store, port: 0, now: () => CLOCK, pollMs: 60_000 });
});

afterEach(async () => {
  await server.close();
  store.close();
});

async function flow(query = ''): Promise<FlowResponse> {
  const response = await getJson(`${server.url}/api/flow${query}`);
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body as FlowResponse;
}

/** One of everything on "Discharge", and one proposal on "Medication", through the store. */
function populate(): { decided: Id; undecided: Id; elsewhere: Id } {
  releasedMedication(store);
  const first = storedProposal(store, { title: 'First', at: '2026-10-20T08:00:00.000Z' });
  const second = storedProposal(store, { title: 'Second', at: '2026-10-20T09:00:00.000Z' });
  const declined = store.decideProposal(
    first.id,
    { outcome: 'decline', rationale: 'No.', loop: 'single' },
    LOCAL_USER,
    '2026-10-20T09:10:00.000Z',
    newId,
  );
  const opened = store.openInvestigation(
    { journeyId: WORLD.discharge, elementId: admissionCheck, hypothesis: 'h', ownerRole: 'r' },
    '2026-10-20T09:20:00.000Z',
    newId(),
  );
  const elsewhere = store.fileProposal(
    {
      journeyId: WORLD.medication,
      title: 'Rename the check',
      rationale: 'It is a list.',
      source: { kind: 'assistant' },
      commands: [
        {
          type: 'updateElement',
          elementId: MEDICATION.element,
          patch: { title: 'Check the medicines list' },
        },
      ],
      evidenceIds: [],
    },
    CLAUDE,
    '2026-10-20T09:30:00.000Z',
    newId,
  );
  if (!declined.ok || !opened.ok || !elsewhere.ok) {
    throw new Error('The flow failed to build.');
  }
  expect(
    store.openInvestigation(
      {
        journeyId: WORLD.medication,
        elementId: MEDICATION.element,
        hypothesis: 'm',
        ownerRole: 'p',
      },
      '2026-10-20T09:40:00.000Z',
      newId(),
    ).ok,
  ).toBe(true);
  expect(store.setNarrative(WORLD.discharge, 'Discharge.', CLAUDE, CLOCK).ok).toBe(true);
  expect(store.setNarrative(WORLD.medication, 'Medicines.', CLAUDE, CLOCK).ok).toBe(true);
  return { decided: first.id, undecided: second.id, elsewhere: elsewhere.value.proposal.id };
}

describe('GET /api/flow', () => {
  it('has rev 0 and empty lists before anything is written', async () => {
    expect(await flow()).toStrictEqual({
      rev: 0,
      proposals: [],
      decisions: [],
      investigations: [],
      narratives: [],
      gapLabels: [],
    });
  });

  it('lists the whole flow, newest first, with the rev the store is at', async () => {
    const { decided, undecided, elsewhere } = populate();
    const body = await flow();
    expect(Object.keys(body).sort()).toStrictEqual([
      'decisions',
      'gapLabels',
      'investigations',
      'narratives',
      'proposals',
      'rev',
    ]);
    expect(body.rev).toBe(store.flowRev());
    expect(body.rev).toBeGreaterThan(0);
    expect(body.proposals.map((proposal) => proposal.id)).toStrictEqual([
      elsewhere,
      undecided,
      decided,
    ]);
    expect(body.proposals).toStrictEqual(JSON.parse(JSON.stringify(store.listProposals())));
    expect(body.decisions).toHaveLength(1);
    expect(body.investigations.map((item) => item.hypothesis)).toStrictEqual(['m', 'h']);
    expect(body.narratives.map((narrative) => narrative.text).sort()).toStrictEqual([
      'Discharge.',
      'Medicines.',
    ]);
    expect(body.gapLabels).toStrictEqual([]);
  });

  it('narrows to one journey with journeyId, and the rev stays the whole flow’s', async () => {
    const { decided, undecided, elsewhere } = populate();
    const discharge = await flow(`?journeyId=${WORLD.discharge}`);
    expect(discharge.rev).toBe(store.flowRev());
    expect(discharge.proposals.map((proposal) => proposal.id)).toStrictEqual([undecided, decided]);
    expect(discharge.decisions.map((decision) => decision.proposalId)).toStrictEqual([decided]);
    expect(discharge.investigations.map((item) => item.hypothesis)).toStrictEqual(['h']);
    expect(discharge.narratives.map((narrative) => narrative.journeyId)).toStrictEqual([
      WORLD.discharge,
    ]);

    const medication = await flow(`?journeyId=${WORLD.medication}`);
    expect(medication.rev).toBe(store.flowRev());
    expect(medication.proposals.map((proposal) => proposal.id)).toStrictEqual([elsewhere]);
    expect(medication.decisions).toStrictEqual([]);
    expect(medication.investigations.map((item) => item.hypothesis)).toStrictEqual(['m']);
    expect(medication.narratives.map((narrative) => narrative.journeyId)).toStrictEqual([
      WORLD.medication,
    ]);
  });

  it('filters gap labels by journey too', async () => {
    releasedMedication(store);
    insertedBranch(store, {
      id: fixtureId(500),
      role: 'GP',
      status: 'shared',
      commands: [{ type: 'removeElement', elementId: admissionCheck }],
    });
    const inserted = store.insertBranch({
      id: fixtureId(501),
      journeyId: WORLD.medication,
      baseVersionId: MEDICATION.version,
      author: WORLD.other,
      authorRole: 'Pharmacist',
      showName: false,
      account: { text: 'Nobody checks the list.' },
      commands: [{ type: 'removeElement', elementId: MEDICATION.element }],
      status: 'shared',
      createdAt: CLOCK,
    });
    expect(inserted.ok, JSON.stringify(inserted)).toBe(true);
    const gapOf = async (journeyId: Id): Promise<Id> => {
      const response = await getJson(`${server.url}/api/journeys/${journeyId}/gaps`);
      return (response.body as GapsResponse).gaps[0]?.gap.id ?? '';
    };
    const [discharge, medication] = [await gapOf(WORLD.discharge), await gapOf(WORLD.medication)];
    expect(discharge).not.toBe('');
    expect(medication).not.toBe('');
    expect(
      store.labelGaps(WORLD.discharge, [{ gapId: discharge, label: 'Admission' }], CLAUDE, CLOCK)
        .ok,
    ).toBe(true);
    expect(
      store.labelGaps(WORLD.medication, [{ gapId: medication, label: 'List' }], CLAUDE, CLOCK).ok,
    ).toBe(true);

    expect((await flow()).gapLabels.map((label) => label.label).sort()).toStrictEqual([
      'Admission',
      'List',
    ]);
    expect((await flow(`?journeyId=${WORLD.discharge}`)).gapLabels).toStrictEqual([
      JSON.parse(JSON.stringify(store.listGapLabels(WORLD.discharge)[0])),
    ]);
    expect(
      (await flow(`?journeyId=${WORLD.medication}`)).gapLabels.map((label) => label.label),
    ).toStrictEqual(['List']);
  });

  it('gives empty lists, and the whole flow’s rev, for a journey that does not exist', async () => {
    populate();
    for (const id of [fixtureId(99), 'nope', '__proto__', 'constructor']) {
      expect(await flow(`?journeyId=${id}`), id).toStrictEqual({
        rev: store.flowRev(),
        proposals: [],
        decisions: [],
        investigations: [],
        narratives: [],
        gapLabels: [],
      });
    }
  });

  it('takes an empty journeyId as every journey', async () => {
    populate();
    expect(await flow('?journeyId=')).toStrictEqual(await flow());
  });

  it('moves its rev on with every write, a removal included, and never back', async () => {
    const revs = [(await flow()).rev];
    expect(store.setNarrative(WORLD.discharge, 'x', CLAUDE, CLOCK).ok).toBe(true);
    revs.push((await flow()).rev);
    expect(store.clearNarrative(WORLD.discharge).ok).toBe(true);
    const cleared = await flow();
    revs.push(cleared.rev);
    expect(cleared.narratives).toStrictEqual([]);
    storedProposal(store);
    revs.push((await flow()).rev);
    expect(revs).toStrictEqual([0, 1, 2, 3]);
  });

  it('answers any client without an Origin header, a HEAD request too, and writes nothing', async () => {
    populate();
    const before = everythingIn(store);
    const get = await fetch(`${server.url}/api/flow`);
    expect(get.status).toBe(200);
    expect(get.headers.get('cache-control')).toBe('no-store');
    const head = await fetch(`${server.url}/api/flow?journeyId=${WORLD.discharge}`, {
      method: 'HEAD',
    });
    expect(head.status).toBe(200);
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('405 for a method it does not take, with Allow', async () => {
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const response = await fetch(`${server.url}/api/flow`, {
        method,
        headers: { Origin: `http://127.0.0.1:${server.port}`, 'Content-Type': 'application/json' },
        body: '{}',
      });
      expect(response.status, method).toBe(405);
      expect(response.headers.get('allow'), method).toBe('GET, HEAD');
      expect(((await response.json()) as ErrorBody).error.code).toBe('METHOD_NOT_ALLOWED');
    }
  });
});

describe('GET /api/flow on the seeded store', () => {
  let seeded: BlueprintStore;
  let seededServer: RunningServer;

  beforeEach(async () => {
    seeded = BlueprintStore.open(':memory:');
    const loaded = loadSeed(seeded, { now: '2026-10-17T12:00:00.000Z' });
    if (!loaded.ok) {
      throw new Error(loaded.error.message);
    }
    seededServer = await startServer({ store: seeded, port: 0, pollMs: 60_000 });
  });

  afterEach(async () => {
    await seededServer.close();
    seeded.close();
  });

  it('says what the store holds, whatever the seed puts in the flow', async () => {
    const response = await getJson(`${seededServer.url}/api/flow`);
    expect(response.status).toBe(200);
    expect(response.body).toStrictEqual(
      JSON.parse(
        JSON.stringify({
          rev: seeded.flowRev(),
          proposals: seeded.listProposals(),
          decisions: seeded.listDecisions(),
          investigations: seeded.listInvestigations(),
          narratives: seeded.listNarratives(),
          gapLabels: seeded.listGapLabels(),
        }),
      ),
    );
  });
});
