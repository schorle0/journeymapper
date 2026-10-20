import { describe, expect, it } from 'vitest';

import { deepFreeze, fixedActor, fixtureId, IDS } from '../testing/index.js';
import type { Decision, Id, Investigation, Proposal } from '../types.js';
import { branchCount, proposalState, sortProposals } from './inbox.js';

// Unit tests for the decision inbox (DECISION-CONTRACT 2.5): the order of proposals and the state
// each one is in.

const IMPACT: Proposal['impact'] = {
  stagesTouched: [],
  elementsTouched: [],
  rolesTouched: [],
  agentsTouched: [],
  outcomesTouched: [],
  lintAfter: [],
  conflicts: [],
};

/** Branch ids for a source: `branches(3)` names three. */
function branches(count: number, from = 0): Proposal['source'] {
  return {
    kind: 'branches',
    branchIds: Array.from({ length: count }, (_, index) => fixtureId(600 + from + index)),
  };
}

/** A proposal with id `700 + n`, filed on the 18th of October at `n` minutes past nine. */
function proposalOf(n: number, overrides: Partial<Proposal> = {}): Proposal {
  return {
    id: fixtureId(700 + n),
    journeyId: IDS.journey,
    baseVersionId: fixtureId(500),
    title: `Proposal ${n}`,
    source: { kind: 'assistant' },
    commands: [],
    rationale: 'Because the branches agree.',
    evidenceIds: [],
    impact: IMPACT,
    status: 'open',
    createdAt: `2026-10-18T09:${String(n).padStart(2, '0')}:00.000Z`,
    ...overrides,
  };
}

/** A decision with id `800 + n` on a proposal, made on the 19th at `n` minutes past nine. */
function decisionOn(
  proposal: Proposal,
  n: number,
  outcome: Decision['outcome'],
  overrides: Partial<Decision> = {},
): Decision {
  return {
    id: fixtureId(800 + n),
    proposalId: proposal.id,
    outcome,
    rationale: 'Because.',
    decidedBy: [fixedActor.kind === 'person' ? fixedActor.userId : ''],
    loop: 'single',
    decidedAt: `2026-10-19T09:${String(n).padStart(2, '0')}:00.000Z`,
    ...overrides,
  };
}

/** An investigation with id `900 + n`. */
function investigationOf(n: number, overrides: Partial<Investigation> = {}): Investigation {
  return {
    id: fixtureId(900 + n),
    journeyId: IDS.journey,
    hypothesis: 'The pharmacy is not told.',
    ownerRole: 'Pharmacist',
    status: 'open',
    openedAt: '2026-10-19T10:00:00.000Z',
    ...overrides,
  };
}

const ids = (proposals: readonly Proposal[]): Id[] => proposals.map(({ id }) => id);

// --- branchCount -------------------------------------------------------------------------------

describe('branchCount', () => {
  it('is the number of branches a branches source names', () => {
    expect(branchCount(proposalOf(1, { source: branches(3) }))).toBe(3);
    expect(branchCount(proposalOf(1, { source: branches(1) }))).toBe(1);
  });

  it('is 0 for a source that names no branches', () => {
    expect(branchCount(proposalOf(1, { source: { kind: 'assistant' } }))).toBe(0);
    expect(branchCount(proposalOf(1, { source: { kind: 'person', userId: fixtureId(1) } }))).toBe(
      0,
    );
  });
});

// --- sortProposals -----------------------------------------------------------------------------

describe('sortProposals', () => {
  it('puts the proposals with the most branches first', () => {
    const one = proposalOf(1, { source: branches(1) });
    const three = proposalOf(2, { source: branches(3) });
    const two = proposalOf(3, { source: branches(2) });

    expect(ids(sortProposals([one, three, two]))).toStrictEqual(ids([three, two, one]));
  });

  it('counts a proposal that no branch stands behind as having none', () => {
    const assistant = proposalOf(1);
    const person = proposalOf(2, { source: { kind: 'person', userId: fixtureId(1) } });
    const branched = proposalOf(3, { source: branches(1) });

    expect(ids(sortProposals([assistant, person, branched]))).toStrictEqual(
      ids([branched, assistant, person]),
    );
  });

  it('puts the older proposal first when the branch counts tie', () => {
    const late = proposalOf(1, { source: branches(2), createdAt: '2026-10-19T09:00:00.000Z' });
    const early = proposalOf(2, { source: branches(2), createdAt: '2026-10-17T09:00:00.000Z' });
    const middle = proposalOf(3, { source: branches(2), createdAt: '2026-10-18T09:00:00.000Z' });

    expect(ids(sortProposals([late, early, middle]))).toStrictEqual(ids([early, middle, late]));
  });

  it('puts the lower id first when branch count and creation time both tie', () => {
    const same = '2026-10-18T09:00:00.000Z';
    const low = proposalOf(1, { createdAt: same });
    const high = proposalOf(2, { createdAt: same });

    expect(ids(sortProposals([high, low]))).toStrictEqual(ids([low, high]));
    expect(low.id < high.id).toBe(true);
  });

  it('ranks the branch count above age: three branches filed late beat one filed early', () => {
    const old = proposalOf(1, { source: branches(1), createdAt: '2026-01-01T00:00:00.000Z' });
    const recent = proposalOf(2, { source: branches(3), createdAt: '2026-10-19T00:00:00.000Z' });

    expect(ids(sortProposals([old, recent]))).toStrictEqual(ids([recent, old]));
  });

  it('gives the same order whatever order the proposals arrive in', () => {
    const sameDay = '2026-10-18T09:00:00.000Z';
    const a = proposalOf(1, { source: branches(3), createdAt: sameDay });
    const b = proposalOf(2, { source: branches(3), createdAt: sameDay });
    const c = proposalOf(3, { source: branches(3), createdAt: '2026-10-17T09:00:00.000Z' });
    const d = proposalOf(4, { source: branches(1) });
    const e = proposalOf(5);
    const f = proposalOf(6, { createdAt: '2026-10-16T09:00:00.000Z' });
    // Three branches (oldest, then the tie by id), then one branch, then none (oldest first).
    const expected = ids([c, a, b, d, f, e]);

    for (const arrival of [
      [a, b, c, d, e, f],
      [f, e, d, c, b, a],
      [d, a, f, c, e, b],
      [e, f, d, c, b, a],
    ]) {
      expect(ids(sortProposals(arrival))).toStrictEqual(expected);
    }
  });

  it('returns a new array and leaves its input alone', () => {
    const list = deepFreeze([
      proposalOf(2, { source: branches(1) }),
      proposalOf(1, { source: branches(3) }),
    ]);
    const before = JSON.stringify(list);
    const sorted = sortProposals(list);

    expect(sorted).not.toBe(list);
    expect(JSON.stringify(list)).toBe(before);
    expect(sorted[0]).toBe(list[1]);
    expect(sorted[1]).toBe(list[0]);
  });

  it('sorts nothing into nothing', () => {
    expect(sortProposals([])).toStrictEqual([]);
  });

  it('does not filter: decided proposals stay in the list', () => {
    const decided = proposalOf(1, { status: 'decided' });
    const open = proposalOf(2);

    expect(ids(sortProposals([open, decided]))).toStrictEqual(ids([decided, open]));
  });
});

// --- proposalState -----------------------------------------------------------------------------

describe('proposalState', () => {
  describe('an open proposal', () => {
    it('is waiting when nothing was decided on it', () => {
      expect(proposalState(proposalOf(1), [], [])).toBe('waiting');
    });

    it('is investigating when its last decision opened an investigation that is open', () => {
      const proposal = proposalOf(1);
      const investigation = investigationOf(1);
      const decision = decisionOn(proposal, 1, 'investigate', {
        investigationId: investigation.id,
      });

      expect(proposalState(proposal, [decision], [investigation])).toBe('investigating');
    });

    it('is investigating while the investigation is reporting', () => {
      const proposal = proposalOf(1);
      const investigation = investigationOf(1, { status: 'reporting' });
      const decision = decisionOn(proposal, 1, 'investigate', {
        investigationId: investigation.id,
      });

      expect(proposalState(proposal, [decision], [investigation])).toBe('investigating');
    });

    it('is waiting again once the investigation is closed', () => {
      const proposal = proposalOf(1);
      const investigation = investigationOf(1, { status: 'closed' });
      const decision = decisionOn(proposal, 1, 'investigate', {
        investigationId: investigation.id,
      });

      expect(proposalState(proposal, [decision], [investigation])).toBe('waiting');
    });

    it('is waiting when the investigation the decision names is not in the list', () => {
      const proposal = proposalOf(1);
      const decision = decisionOn(proposal, 1, 'investigate', {
        investigationId: fixtureId(999),
      });

      expect(proposalState(proposal, [decision], [investigationOf(2)])).toBe('waiting');
      expect(proposalState(proposal, [decision], [])).toBe('waiting');
    });

    it('is waiting when its last decision opened no investigation', () => {
      const proposal = proposalOf(1);
      const decision = decisionOn(proposal, 1, 'investigate');

      expect(proposalState(proposal, [decision], [investigationOf(1)])).toBe('waiting');
    });

    it('is investigating by the last decision only: an earlier open investigation does not count', () => {
      const proposal = proposalOf(1);
      const first = investigationOf(1, { status: 'open' });
      const second = investigationOf(2, { status: 'closed' });
      const decisions = [
        decisionOn(proposal, 1, 'investigate', { investigationId: first.id }),
        decisionOn(proposal, 2, 'investigate', { investigationId: second.id }),
      ];

      expect(proposalState(proposal, decisions, [first, second])).toBe('waiting');
    });

    it('is investigating when the later investigation is the open one', () => {
      const proposal = proposalOf(1);
      const first = investigationOf(1, { status: 'closed' });
      const second = investigationOf(2, { status: 'open' });
      const decisions = [
        decisionOn(proposal, 1, 'investigate', { investigationId: first.id }),
        decisionOn(proposal, 2, 'investigate', { investigationId: second.id }),
      ];

      expect(proposalState(proposal, decisions, [first, second])).toBe('investigating');
    });

    it('ignores the decisions and investigations of other proposals', () => {
      const proposal = proposalOf(1);
      const other = proposalOf(2);
      const investigation = investigationOf(1);
      const decision = decisionOn(other, 1, 'investigate', { investigationId: investigation.id });

      expect(proposalState(proposal, [decision], [investigation])).toBe('waiting');
      expect(proposalState(other, [decision], [investigation])).toBe('investigating');
    });

    it('takes the last decision by decidedAt, whatever order they come in', () => {
      const proposal = proposalOf(1);
      const open = investigationOf(1, { status: 'open' });
      const closed = investigationOf(2, { status: 'closed' });
      const early = decisionOn(proposal, 1, 'investigate', { investigationId: open.id });
      const late = decisionOn(proposal, 2, 'investigate', { investigationId: closed.id });

      expect(proposalState(proposal, [early, late], [open, closed])).toBe('waiting');
      expect(proposalState(proposal, [late, early], [open, closed])).toBe('waiting');
    });

    it('breaks a decidedAt tie by id: the greater id is the last decision', () => {
      const proposal = proposalOf(1);
      const open = investigationOf(1, { status: 'open' });
      const closed = investigationOf(2, { status: 'closed' });
      const at = '2026-10-19T09:00:00.000Z';
      const low = decisionOn(proposal, 1, 'investigate', {
        investigationId: open.id,
        decidedAt: at,
      });
      const high = decisionOn(proposal, 2, 'investigate', {
        investigationId: closed.id,
        decidedAt: at,
      });

      expect(low.id < high.id).toBe(true);
      expect(proposalState(proposal, [low, high], [open, closed])).toBe('waiting');
      expect(proposalState(proposal, [high, low], [open, closed])).toBe('waiting');

      // And the other way round: the open one has the greater id.
      const swappedLow = { ...low, investigationId: closed.id };
      const swappedHigh = { ...high, investigationId: open.id };

      expect(proposalState(proposal, [swappedLow, swappedHigh], [open, closed])).toBe(
        'investigating',
      );
      expect(proposalState(proposal, [swappedHigh, swappedLow], [open, closed])).toBe(
        'investigating',
      );
    });

    it('is waiting when its last decision is not an investigation, which the store never writes', () => {
      const proposal = proposalOf(1);
      const investigation = investigationOf(1);
      const decisions = [
        decisionOn(proposal, 1, 'investigate', { investigationId: investigation.id }),
        decisionOn(proposal, 2, 'decline'),
      ];

      expect(proposalState(proposal, decisions, [investigation])).toBe('waiting');
    });
  });

  describe('a decided proposal', () => {
    it('is merged when its decision merged it', () => {
      const proposal = proposalOf(1, { status: 'decided' });

      expect(proposalState(proposal, [decisionOn(proposal, 1, 'merge')], [])).toBe('merged');
    });

    it('is declined when its decision declined it', () => {
      const proposal = proposalOf(1, { status: 'decided' });

      expect(proposalState(proposal, [decisionOn(proposal, 1, 'decline')], [])).toBe('declined');
    });

    it('goes by the last decision: an investigation first, then a merge', () => {
      const proposal = proposalOf(1, { status: 'decided' });
      const investigation = investigationOf(1, { status: 'closed' });
      const decisions = [
        decisionOn(proposal, 1, 'investigate', { investigationId: investigation.id }),
        decisionOn(proposal, 2, 'merge'),
      ];

      expect(proposalState(proposal, decisions, [investigation])).toBe('merged');
      expect(proposalState(proposal, [...decisions].reverse(), [investigation])).toBe('merged');
    });

    it('goes by the last decision: an investigation first, then a decline', () => {
      const proposal = proposalOf(1, { status: 'decided' });
      const decisions = [
        decisionOn(proposal, 1, 'investigate'),
        decisionOn(proposal, 2, 'decline'),
      ];

      expect(proposalState(proposal, decisions, [])).toBe('declined');
    });

    it('breaks a decidedAt tie by id', () => {
      const proposal = proposalOf(1, { status: 'decided' });
      const at = '2026-10-19T09:00:00.000Z';
      const merge = decisionOn(proposal, 1, 'merge', { decidedAt: at });
      const decline = decisionOn(proposal, 2, 'decline', { decidedAt: at });

      expect(merge.id < decline.id).toBe(true);
      expect(proposalState(proposal, [merge, decline], [])).toBe('declined');
      expect(proposalState(proposal, [decline, merge], [])).toBe('declined');

      const mergeLast = decisionOn(proposal, 3, 'merge', { decidedAt: at });

      expect(proposalState(proposal, [mergeLast, decline], [])).toBe('merged');
      expect(proposalState(proposal, [decline, mergeLast], [])).toBe('merged');
    });

    it('ignores the decisions of other proposals', () => {
      const proposal = proposalOf(1, { status: 'decided' });
      const other = proposalOf(2, { status: 'decided' });
      const decisions = [decisionOn(proposal, 1, 'merge'), decisionOn(other, 2, 'decline')];

      expect(proposalState(proposal, decisions, [])).toBe('merged');
      expect(proposalState(other, decisions, [])).toBe('declined');
    });

    it('reads as declined when no decision is found or the last one only investigated, which the store never writes', () => {
      const proposal = proposalOf(1, { status: 'decided' });

      expect(proposalState(proposal, [], [])).toBe('declined');
      expect(proposalState(proposal, [decisionOn(proposal, 1, 'investigate')], [])).toBe(
        'declined',
      );
    });
  });

  it('does not change what it is given', () => {
    const proposal = proposalOf(1);
    const investigation = investigationOf(1);
    const decisions = deepFreeze([
      decisionOn(proposal, 1, 'investigate', { investigationId: investigation.id }),
    ]);

    expect(proposalState(deepFreeze(proposal), decisions, deepFreeze([investigation]))).toBe(
      'investigating',
    );
  });
});
