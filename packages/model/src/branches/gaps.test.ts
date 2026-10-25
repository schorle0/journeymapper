import { describe, expect, it } from 'vitest';

import { diffSnapshots } from '../diff.js';
import { derivedId } from '../ids-derived.js';
import {
  deepFreeze,
  FIXED_AT,
  fixedActor,
  fixedFreshness,
  fixtureId,
  IDS,
  mustApplyAll,
  smallJourneySnapshot,
  fixtureFeelings,
  fixturePictures,
  VISUAL_IDS,
  visualJourneySnapshot,
} from '../testing/index.js';
import type {
  Branch,
  Command,
  Gap,
  GapLabel,
  Id,
  JourneySnapshot,
  Proposal,
  Version,
} from '../types.js';
import { computeGaps, describeGaps, normaliseTitle, similarTitles } from './gaps.js';
import type { GapInput, GapView } from './gaps.js';

// The small journey has 3 stages (Arrive, Assess, Go home), 3 lanes (patient, ward, agent), 6
// elements and 3 links. Its "Arrive on the ward" (30) has no links, so removing it makes one gap
// and nothing else.

const S = IDS.stages;
const L = IDS.lanes;
const E = IDS.elements;

function versionOf(snapshot: JourneySnapshot, n: number): Version {
  return deepFreeze({
    id: fixtureId(500 + n),
    journeyId: IDS.journey,
    number: 1,
    snapshot,
    note: 'First release',
    releasedAt: FIXED_AT,
  });
}

const OFFICIAL = versionOf(smallJourneySnapshot, 0);

/** A shared branch on `official` that applies `commands` to the version's snapshot. */
function inputFor(
  official: Version,
  n: number,
  commands: readonly Command[],
  overrides: Partial<Branch> = {},
): GapInput {
  const branch: Branch = {
    id: fixtureId(600 + n),
    journeyId: official.journeyId,
    baseVersionId: official.id,
    author: fixedActor,
    authorRole: `Role ${n}`,
    showName: false,
    account: { text: `Account ${n}` },
    commands: [...commands],
    status: 'shared',
    createdAt: `2026-10-18T09:00:${String(n).padStart(2, '0')}.000Z`,
    ...overrides,
  };
  return deepFreeze({
    branch,
    base: official.snapshot,
    after: mustApplyAll(official.snapshot, commands),
  });
}

function input(n: number, commands: readonly Command[], overrides: Partial<Branch> = {}): GapInput {
  return inputFor(OFFICIAL, n, commands, overrides);
}

/** The id of the branch made by `input(n, …)`. */
const branchId = (n: number): Id => fixtureId(600 + n);

/** The gap id for a key on the small journey. */
const gapId = (key: string): Id => derivedId(`gap:${IDS.journey}:${key}`);

// --- Commands ----------------------------------------------------------------------------------

const remove = (elementId: Id): Command => ({ type: 'removeElement', elementId });
const retitle = (elementId: Id, title: string): Command => ({
  type: 'updateElement',
  elementId,
  patch: { title },
});
const unlink = (linkId: Id): Command => ({ type: 'unlinkElements', linkId });
const link = (id: Id, from: Id, to: Id, kind: 'flow' | 'handoff' | 'escalation'): Command => ({
  type: 'linkElements',
  link: { id, from, to, kind },
});

/** How many elements the small journey already has in a cell, which is the next free slot. */
function nextSlot(stageId: Id, laneId: Id): number {
  return Object.values(smallJourneySnapshot.elements).filter(
    (element) => element.stageId === stageId && element.laneId === laneId,
  ).length;
}

/**
 * Adds an action. Elements added by branch `n` get ids `1000 + 10n + k`, so no two branches in a
 * test share an element id.
 */
function add(
  n: number,
  k: number,
  title: string,
  stageId: Id = S.assess,
  laneId: Id = L.patient,
  slot: number = nextSlot(stageId, laneId),
): Command {
  return {
    type: 'addElement',
    element: {
      id: fixtureId(1000 + 10 * n + k),
      stageId,
      laneId,
      slot,
      type: 'action',
      title,
      freshness: fixedFreshness,
    },
  };
}

/** The id `add(n, k, …)` gives its element. */
const addedId = (n: number, k: number): Id => fixtureId(1000 + 10 * n + k);

/** A new stage at the end of the journey. */
function addStage(id: Id, name: string): Command {
  return {
    type: 'addStage',
    stage: { id, name, intendedOutcome: 'Followed up', order: 3 },
  };
}

// --- Reading gaps in tests ---------------------------------------------------------------------

const ELEMENT_NAMES = new Map<Id, string>(
  Object.entries(E).map(([name, id]): [Id, string] => [id, name]),
);
const STAGE_NAMES = new Map<Id, string>(
  Object.entries(S).map(([name, id]): [Id, string] => [id, name]),
);

/** `kind:target:branches`, where the target is an element's name or `@stage` for an extra step. */
function labels(gaps: readonly Gap[]): string[] {
  return gaps.map((gap) => {
    const target =
      gap.elementId === undefined
        ? `@${STAGE_NAMES.get(gap.stageId) ?? 'new'}`
        : (ELEMENT_NAMES.get(gap.elementId) ?? gap.elementId);
    return `${gap.kind}:${target}:${gap.branchIds.length}`;
  });
}

function only<T>(items: readonly T[]): T {
  expect(items).toHaveLength(1);
  const [item] = items;
  if (item === undefined) {
    throw new Error('Expected one item.');
  }
  return item;
}

// --- normaliseTitle ----------------------------------------------------------------------------

describe('normaliseTitle', () => {
  it.each([
    ['Book the taxi', ['book', 'taxi']],
    ['BOOK THE TAXI', ['book', 'taxi']],
    ['Book taxi!', ['book', 'taxi']],
    ['Check-in at reception', ['check', 'reception']],
    ['Call (GP) / pharmacy', ['call', 'gp', 'pharmacy']],
    ['Step 2b: pack bags', ['step', '2b', 'pack', 'bag']],
    ['Café visit', ['caf', 'visit']],
    ['  spaced   out  ', ['spaced', 'out']],
  ])('turns %j into %j', (title, words) => {
    expect(normaliseTitle(title)).toStrictEqual(words);
  });

  it('drops every stopword', () => {
    const stopwords =
      'a an the to of and or for with at in on by from about their them they it is'.split(' ');

    expect(normaliseTitle(stopwords.join(' '))).toStrictEqual([]);
    expect(normaliseTitle('To do it')).toStrictEqual(['do']);
  });

  it('strips a trailing s from words longer than three letters only', () => {
    expect(normaliseTitle('visits')).toStrictEqual(['visit']);
    expect(normaliseTitle('bus')).toStrictEqual(['bus']);
    expect(normaliseTitle('gas has yes')).toStrictEqual(['gas', 'has', 'yes']);
    expect(normaliseTitle('news')).toStrictEqual(['new']);
    expect(normaliseTitle('class')).toStrictEqual(['clas']);
    expect(normaliseTitle('sister')).toStrictEqual(['sister']);
  });

  it('checks the stopwords before it strips the s', () => {
    // "its" is not a stopword, and at three letters it keeps its s.
    expect(normaliseTitle('its')).toStrictEqual(['its']);
  });

  it('gives no words for a blank title or one with no letters or digits', () => {
    expect(normaliseTitle('')).toStrictEqual([]);
    expect(normaliseTitle('   ')).toStrictEqual([]);
    expect(normaliseTitle('?! ... --')).toStrictEqual([]);
    expect(normaliseTitle('The')).toStrictEqual([]);
  });

  it('keeps the order and any repeats', () => {
    expect(normaliseTitle('Tea tea cake')).toStrictEqual(['tea', 'tea', 'cake']);
  });
});

// --- similarTitles -----------------------------------------------------------------------------

describe('similarTitles', () => {
  it('counts titles with the same words as similar, whatever the case, order and punctuation', () => {
    expect(similarTitles('Book the taxi', 'taxi: BOOK')).toBe(true);
    expect(similarTitles('Visits', 'visit')).toBe(true);
  });

  it('joins at a Jaccard index of exactly 0.5', () => {
    // 2 shared of 4 words.
    expect(similarTitles('alpha beta gamma delta', 'alpha beta')).toBe(true);
    expect(similarTitles('alpha beta', 'alpha beta gamma delta')).toBe(true);
    expect(similarTitles('alpha beta gamma', 'alpha beta delta')).toBe(true);
    // 1 shared of 2 words.
    expect(similarTitles('book taxi', 'book')).toBe(true);
  });

  it('does not join just below 0.5', () => {
    // 3 shared of 7 words is 0.43.
    expect(similarTitles('alpha beta gamma delta epsilon zeta eta', 'alpha beta gamma')).toBe(
      false,
    );
    // 2 shared of 5 words is 0.4.
    expect(similarTitles('alpha beta gamma', 'alpha beta delta epsilon')).toBe(false);
    // 1 shared of 3 words.
    expect(similarTitles('book taxi home', 'book')).toBe(false);
  });

  it('works on word sets, so a repeated word counts once', () => {
    expect(similarTitles('tea tea tea cake', 'tea cake')).toBe(true);
    expect(similarTitles('tea tea tea', 'tea')).toBe(true);
  });

  it('counts two titles with no words as similar, but not one with and one without', () => {
    expect(similarTitles('The', 'of the')).toBe(true);
    expect(similarTitles('', '?!')).toBe(true);
    expect(similarTitles('The', 'Taxi')).toBe(false);
    expect(similarTitles('Taxi', '')).toBe(false);
  });

  it('gives no overlap for different words', () => {
    expect(similarTitles('Phone the family', 'Book a taxi')).toBe(false);
  });
});

// --- computeGaps: each row of the table --------------------------------------------------------

describe('computeGaps', () => {
  it('finds nothing when no branches are shared', () => {
    expect(computeGaps(OFFICIAL, [])).toStrictEqual([]);
  });

  it('finds nothing in a branch that changes nothing', () => {
    expect(computeGaps(OFFICIAL, [input(1, [])])).toStrictEqual([]);
  });

  describe('the table', () => {
    it('removing an element makes a missing gap on its base stage', () => {
      const gaps = computeGaps(OFFICIAL, [input(1, [remove(E.arriveOnWard)])]);

      expect(gaps).toStrictEqual([
        {
          id: gapId(`missing:${E.arriveOnWard}`),
          journeyId: IDS.journey,
          stageId: S.arrive,
          elementId: E.arriveOnWard,
          kind: 'missing',
          branchIds: [branchId(1)],
        },
      ]);
    });

    it('moving an element makes a moved gap on its base stage, not its new one', () => {
      const move: Command = {
        type: 'moveElement',
        elementId: E.arriveOnWard,
        stageId: S.assess,
        laneId: L.patient,
        slot: 0,
      };
      const gaps = computeGaps(OFFICIAL, [input(1, [move])]);

      expect(gaps).toStrictEqual([
        {
          id: gapId(`moved:${E.arriveOnWard}`),
          journeyId: IDS.journey,
          stageId: S.arrive,
          elementId: E.arriveOnWard,
          kind: 'moved',
          branchIds: [branchId(1)],
        },
      ]);
    });

    it('reordering within a cell is a move of both elements', () => {
      const swap: Command = {
        type: 'moveElement',
        elementId: E.bookTransport,
        stageId: S.assess,
        laneId: L.ward,
        slot: 0,
      };

      expect(labels(computeGaps(OFFICIAL, [input(1, [swap])]))).toStrictEqual([
        'moved:assessFrailty:1',
        'moved:bookTransport:1',
      ]);
    });

    const differing: [string, Command, Id, Id][] = [
      [
        'type',
        { type: 'updateElement', elementId: E.admissionCheck, patch: { type: 'system' } },
        E.admissionCheck,
        S.arrive,
      ],
      ['title', retitle(E.assessFrailty, 'Fit to go home?'), E.assessFrailty, S.assess],
      [
        'description',
        {
          type: 'updateElement',
          elementId: E.admissionCheck,
          patch: { description: 'Check meds.' },
        },
        E.admissionCheck,
        S.arrive,
      ],
      [
        'ownerRole',
        {
          type: 'updateElement',
          elementId: E.admissionCheck,
          patch: { ownerRole: 'Charge nurse' },
        },
        E.admissionCheck,
        S.arrive,
      ],
      [
        'agent',
        {
          type: 'bindAgent',
          elementId: E.bookTransport,
          binding: {
            agentName: 'Transport booker',
            authority: 'assistive',
            escalatesTo: 'Porter',
            accountableRole: 'Discharge coordinator',
          },
        },
        E.bookTransport,
        S.assess,
      ],
      [
        'childJourneyId',
        { type: 'attachChildJourney', elementId: E.admissionCheck, childJourneyId: fixtureId(90) },
        E.admissionCheck,
        S.arrive,
      ],
      // B98: a step retired in practice differs from the design.
      [
        'status',
        { type: 'updateElement', elementId: E.admissionCheck, patch: { status: 'retired' } },
        E.admissionCheck,
        S.arrive,
      ],
    ];

    it.each(differing)(
      'changing an element’s %s makes a differs gap',
      (_field, command, elementId, stageId) => {
        const gaps = computeGaps(OFFICIAL, [input(1, [command])]);

        expect(gaps).toStrictEqual([
          {
            id: gapId(`differs:${elementId}`),
            journeyId: IDS.journey,
            stageId,
            elementId,
            kind: 'differs',
            branchIds: [branchId(1)],
          },
        ]);
      },
    );

    it('placing a step on another touchpoint makes a differs gap (B98)', () => {
      // A step run through another channel: the touchpoint is new, and the step places it.
      const touchpoint = { id: fixtureId(953), name: 'GP phone line', kind: 'channel' } as const;
      const gaps = computeGaps(OFFICIAL, [
        input(1, [
          { type: 'addTouchpoint', touchpoint },
          {
            type: 'updateElement',
            elementId: E.admissionCheck,
            patch: { touchpointIds: [touchpoint.id] },
          },
        ]),
      ]);
      expect(gaps).toStrictEqual([
        {
          id: gapId(`differs:${E.admissionCheck}`),
          journeyId: IDS.journey,
          stageId: S.arrive,
          elementId: E.admissionCheck,
          kind: 'differs',
          branchIds: [branchId(1)],
        },
      ]);
      // Taking a step off its touchpoints differs too.
      const visual = versionOf(visualJourneySnapshot, 1);
      expect(
        labels(
          computeGaps(visual, [
            inputFor(visual, 1, [
              { type: 'updateElement', elementId: E.bookTransport, patch: { touchpointIds: null } },
            ]),
          ]),
        ),
      ).toStrictEqual(['differs:bookTransport:1']);
    });

    it('adding an element makes an extra gap with no element, on its stage in the branch', () => {
      const gaps = computeGaps(OFFICIAL, [input(1, [add(1, 0, 'Phone the family')])]);

      expect(gaps).toStrictEqual([
        {
          id: gapId(`extra:${S.assess}:${addedId(1, 0)}`),
          journeyId: IDS.journey,
          stageId: S.assess,
          kind: 'extra',
          branchIds: [branchId(1)],
        },
      ]);
      expect('elementId' in only(gaps)).toBe(false);
    });
  });

  describe('changes that make no gap', () => {
    it('a freshness-only change to an element', () => {
      const command: Command = {
        type: 'verifyElement',
        elementId: E.admissionCheck,
        freshness: { verifiedAt: '2026-11-01T10:00:00.000Z', verifiedBy: fixedActor },
      };
      const branch = input(1, [command]);
      const changed = diffSnapshots(branch.base, branch.after).elements.changed;

      expect(changed.map((change) => change.fields.map(({ field }) => field))).toStrictEqual([
        ['freshness'],
      ]);
      expect(computeGaps(OFFICIAL, [branch])).toStrictEqual([]);
    });

    it('a detail-page-only change to an element', () => {
      const command: Command = {
        type: 'addDetailPage',
        page: {
          id: fixtureId(950),
          elementId: E.admissionCheck,
          kind: 'note',
          title: 'Checklist',
          body: 'Meds, mobility, home.',
          audienceRoles: [],
          refs: [],
          freshness: fixedFreshness,
        },
      };
      const branch = input(1, [command]);
      const changed = diffSnapshots(branch.base, branch.after).elements.changed;

      expect(changed.map((change) => change.fields.map(({ field }) => field))).toStrictEqual([
        ['detailIds'],
      ]);
      expect(computeGaps(OFFICIAL, [branch])).toStrictEqual([]);
    });

    describe('M8 changes that only describe the service (B98)', () => {
      const visual = versionOf(visualJourneySnapshot, 1);
      const T = VISUAL_IDS.touchpoints;

      it.each<[string, Command[]]>([
        [
          'a picture',
          [
            {
              type: 'updateElement',
              elementId: E.bookTransport,
              patch: { picture: fixturePictures.leaving },
            },
            { type: 'updateElement', elementId: E.arriveOnWard, patch: { picture: null } },
          ],
        ],
        [
          'a feeling',
          [
            {
              type: 'updateElement',
              elementId: E.leaveWard,
              patch: { feeling: fixtureFeelings.welcomed },
            },
            { type: 'updateElement', elementId: E.admissionCheck, patch: { feeling: null } },
          ],
        ],
        [
          'the date a planned step is planned for',
          [{ type: 'updateElement', elementId: E.leaveWard, patch: { plannedFor: 'Q3 2027' } }],
        ],
        [
          'the touchpoint registry and the cast',
          [
            { type: 'updateTouchpoint', touchpointId: T.wardPhone, patch: { name: 'Ward line' } },
            { type: 'removeTouchpoint', touchpointId: T.home },
            { type: 'removeCastMember', memberId: VISUAL_IDS.cast.amara },
            {
              type: 'addCastMember',
              member: { id: fixtureId(954), name: 'Sam', role: 'Link worker', look: {} },
            },
          ],
        ],
      ])('%s, changed alone, makes no gap', (_what, commands) => {
        const branch = inputFor(visual, 1, commands);
        expect(diffSnapshots(branch.base, branch.after).elements.moved).toStrictEqual([]);
        expect(computeGaps(visual, [branch])).toStrictEqual([]);
      });
    });

    it('a source-only change to an element (D38)', () => {
      const command: Command = {
        type: 'addSource',
        elementId: E.admissionCheck,
        source: { id: fixtureId(952), label: 'Admission checklist', freshness: fixedFreshness },
      };
      const branch = input(1, [command]);
      const changed = diffSnapshots(branch.base, branch.after).elements.changed;

      expect(changed.map((change) => change.fields.map(({ field }) => field))).toStrictEqual([
        ['sources'],
      ]);
      expect(computeGaps(OFFICIAL, [branch])).toStrictEqual([]);
    });

    it.each<[string, Command]>([
      ['renaming a stage', { type: 'renameStage', stageId: S.assess, name: 'Review' }],
      ['moving a stage', { type: 'moveStage', stageId: S.goHome, toIndex: 0 }],
      [
        'changing a stage’s intended outcome',
        { type: 'setIntendedOutcome', stageId: S.arrive, intendedOutcome: 'Calm and welcome' },
      ],
      [
        'adding a lane',
        {
          type: 'addLane',
          lane: { id: fixtureId(951), kind: 'support', name: 'Pharmacy', order: 3 },
        },
      ],
      ['moving a lane', { type: 'moveLane', laneId: L.agent, toIndex: 0 }],
      [
        'adding an outcome',
        {
          type: 'addOutcome',
          outcome: {
            id: fixtureId(952),
            stageId: S.arrive,
            level: 'person',
            statement: 'Feels welcome.',
            metricIds: [],
          },
        },
      ],
      [
        'setting the purpose',
        {
          type: 'setPurpose',
          purpose: {
            id: fixtureId(953),
            identity: 'We help people home.',
            intent: 'A plan everyone understands.',
            operations: 'Ward teams.',
          },
        },
      ],
    ])('%s', (_what, command) => {
      const branch = input(1, [command]);

      expect(diffSnapshots(branch.base, branch.after)).not.toStrictEqual(
        diffSnapshots(branch.base, branch.base),
      );
      expect(computeGaps(OFFICIAL, [branch])).toStrictEqual([]);
    });
  });

  describe('links', () => {
    it('adding a link between two existing elements counts on the element it starts from', () => {
      const added = link(fixtureId(960), E.arriveOnWard, E.admissionCheck, 'flow');

      expect(computeGaps(OFFICIAL, [input(1, [added])])).toStrictEqual([
        {
          id: gapId(`differs:${E.arriveOnWard}`),
          journeyId: IDS.journey,
          stageId: S.arrive,
          elementId: E.arriveOnWard,
          kind: 'differs',
          branchIds: [branchId(1)],
        },
      ]);
    });

    it('unlinking two existing elements counts on the element the link started from, in its stage', () => {
      const gaps = computeGaps(OFFICIAL, [input(1, [unlink(IDS.links.transportToLeave)])]);

      expect(gaps).toStrictEqual([
        {
          id: gapId(`differs:${E.bookTransport}`),
          journeyId: IDS.journey,
          stageId: S.assess,
          elementId: E.bookTransport,
          kind: 'differs',
          branchIds: [branchId(1)],
        },
      ]);
    });

    it('changing a link counts on the element it starts from', () => {
      // Unlink and link again under the same id with another kind: the link is "changed".
      const commands = [
        unlink(IDS.links.transportToLeave),
        link(IDS.links.transportToLeave, E.bookTransport, E.leaveWard, 'flow'),
      ];
      const branch = input(1, commands);
      const diff = diffSnapshots(branch.base, branch.after);

      expect(diff.links.changed).toHaveLength(1);
      expect(diff.links.added).toStrictEqual([]);
      expect(diff.links.removed).toStrictEqual([]);
      expect(labels(computeGaps(OFFICIAL, [branch]))).toStrictEqual(['differs:bookTransport:1']);
    });

    it('a link that changes where it starts counts on both elements', () => {
      const commands = [
        unlink(IDS.links.checkToAssess),
        link(IDS.links.checkToAssess, E.arriveOnWard, E.assessFrailty, 'flow'),
      ];
      const branch = input(1, commands);

      expect(diffSnapshots(branch.base, branch.after).links.changed).toHaveLength(1);
      expect(labels(computeGaps(OFFICIAL, [branch]))).toStrictEqual([
        'differs:arriveOnWard:1',
        'differs:admissionCheck:1',
      ]);
    });

    it('a link from an element the branch adds makes no differs gap, only the extra step', () => {
      const commands = [
        add(1, 0, 'Phone the family'),
        link(fixtureId(961), addedId(1, 0), E.assessFrailty, 'flow'),
      ];

      expect(labels(computeGaps(OFFICIAL, [input(1, commands)]))).toStrictEqual([
        'extra:@assess:1',
      ]);
    });

    it('adding an element that an existing one links to gives only the extra gap', () => {
      const commands = [
        add(1, 0, 'Phone the family'),
        link(fixtureId(961), E.assessFrailty, addedId(1, 0), 'flow'),
      ];

      expect(labels(computeGaps(OFFICIAL, [input(1, commands)]))).toStrictEqual([
        'extra:@assess:1',
      ]);
    });

    it.each([
      ['Leave the ward, which one link ends at', E.leaveWard, 'missing:leaveWard:1'],
      ['Book transport, which a link starts from', E.bookTransport, 'missing:bookTransport:1'],
      ['Ready to go home?, which two links end at', E.assessFrailty, 'missing:assessFrailty:1'],
      ['Draft the discharge letter, a link’s start', E.draftLetter, 'missing:draftLetter:1'],
    ])(
      'removing an element gives only its missing gap, none on its neighbours or itself: %s',
      (_what, elementId, expected) => {
        const branch = input(1, [remove(elementId)]);
        const diff = diffSnapshots(branch.base, branch.after);

        // The links that touched the element went with it.
        expect(diff.links.removed.length).toBeGreaterThan(0);
        expect(labels(computeGaps(OFFICIAL, [branch]))).toStrictEqual([expected]);
      },
    );

    it('a changed link is tested as it was and as it is, separately', () => {
      // Same link id before and after. As it was (Admission check to Ready to go home?) both ends
      // stay; as it is, it ends at an element the branch adds, so only the first counts.
      const toNewElement = [
        add(1, 0, 'Phone the family'),
        unlink(IDS.links.checkToAssess),
        link(IDS.links.checkToAssess, E.admissionCheck, addedId(1, 0), 'flow'),
      ];
      const first = input(1, toNewElement);

      expect(diffSnapshots(first.base, first.after).links.changed).toHaveLength(1);
      expect(labels(computeGaps(OFFICIAL, [first]))).toStrictEqual([
        'differs:admissionCheck:1',
        'extra:@assess:1',
      ]);

      // And the other way round: as it was, the link ended at an element the branch removes, so
      // only the version it has now (Book transport to Ready to go home?) counts.
      const fromRemoved = [
        remove(E.leaveWard),
        link(IDS.links.transportToLeave, E.bookTransport, E.assessFrailty, 'handoff'),
      ];
      const second = input(2, fromRemoved);

      expect(diffSnapshots(second.base, second.after).links.changed).toHaveLength(1);
      expect(labels(computeGaps(OFFICIAL, [second]))).toStrictEqual([
        'differs:bookTransport:1',
        'missing:leaveWard:1',
      ]);
    });
  });

  describe('extra clusters', () => {
    it('three branches adding similar titles in one stage make one gap with three branches', () => {
      const gaps = computeGaps(OFFICIAL, [
        input(1, [add(1, 0, 'Phone the family')]),
        input(2, [add(2, 0, 'Phone family members')]),
        input(3, [add(3, 0, 'Family phone call')]),
      ]);

      expect(gaps).toStrictEqual([
        {
          id: gapId(`extra:${S.assess}:${addedId(1, 0)}`),
          journeyId: IDS.journey,
          stageId: S.assess,
          kind: 'extra',
          branchIds: [branchId(1), branchId(2), branchId(3)],
        },
      ]);
    });

    it('dissimilar titles in the same stage make two gaps', () => {
      const gaps = computeGaps(OFFICIAL, [
        input(1, [add(1, 0, 'Phone the family')]),
        input(2, [add(2, 0, 'Book a taxi')]),
      ]);

      expect(gaps.map((gap) => gap.id)).toStrictEqual(
        [
          gapId(`extra:${S.assess}:${addedId(1, 0)}`),
          gapId(`extra:${S.assess}:${addedId(2, 0)}`),
        ].sort(),
      );
      expect(labels(gaps)).toStrictEqual(['extra:@assess:1', 'extra:@assess:1']);
    });

    it('the same title in two different stages makes two gaps', () => {
      const gaps = computeGaps(OFFICIAL, [
        input(1, [add(1, 0, 'Phone the family', S.assess, L.patient)]),
        input(2, [add(2, 0, 'Phone the family', S.goHome, L.ward)]),
      ]);

      expect(gaps.map((gap) => gap.stageId)).toStrictEqual([S.assess, S.goHome]);
      expect(gaps.map((gap) => gap.branchIds)).toStrictEqual([[branchId(1)], [branchId(2)]]);
      expect(gaps.map((gap) => gap.id)).toStrictEqual([
        gapId(`extra:${S.assess}:${addedId(1, 0)}`),
        gapId(`extra:${S.goHome}:${addedId(2, 0)}`),
      ]);
    });

    it('an element added in a new stage gets the new: key, with the stage name normalised', () => {
      const newStage = fixtureId(800);
      const commands = [
        addStage(newStage, 'Follow-up call'),
        add(1, 0, 'Phone the family', newStage, L.patient, 0),
      ];
      const gaps = computeGaps(OFFICIAL, [input(1, commands)]);

      expect(gaps).toStrictEqual([
        {
          id: gapId(`extra:new:follow up call:${addedId(1, 0)}`),
          journeyId: IDS.journey,
          stageId: newStage,
          kind: 'extra',
          branchIds: [branchId(1)],
        },
      ]);
    });

    it('two branches that add a stage with the same normalised name share a cluster', () => {
      const first = fixtureId(800);
      const second = fixtureId(801);
      const gaps = computeGaps(OFFICIAL, [
        input(1, [
          addStage(first, 'Follow up'),
          add(1, 0, 'Phone the family', first, L.patient, 0),
        ]),
        input(2, [
          addStage(second, 'Follow-up!'),
          add(2, 0, 'Phone family members', second, L.patient, 0),
        ]),
      ]);

      expect(gaps).toStrictEqual([
        {
          id: gapId(`extra:new:follow up:${addedId(1, 0)}`),
          journeyId: IDS.journey,
          stageId: first,
          kind: 'extra',
          branchIds: [branchId(1), branchId(2)],
        },
      ]);
    });

    it('two new stages with different names make separate gaps', () => {
      const first = fixtureId(800);
      const second = fixtureId(801);
      const gaps = computeGaps(OFFICIAL, [
        input(1, [
          addStage(first, 'Follow up'),
          add(1, 0, 'Phone the family', first, L.patient, 0),
        ]),
        input(2, [
          addStage(second, 'Aftercare'),
          add(2, 0, 'Phone the family', second, L.patient, 0),
        ]),
      ]);

      expect(gaps).toHaveLength(2);
      expect(new Set(gaps.map((gap) => gap.stageId))).toStrictEqual(new Set([first, second]));
    });

    it('an element joins the first cluster that matches, in creation order', () => {
      // The third title is similar to both earlier first titles (2 shared of 4 words each).
      const gaps = computeGaps(OFFICIAL, [
        input(1, [add(1, 0, 'Phone the family')]),
        input(2, [add(2, 0, 'Book a taxi')]),
        input(3, [add(3, 0, 'Phone family taxi book')]),
      ]);

      expect(gaps.map((gap) => gap.branchIds)).toStrictEqual([
        [branchId(1), branchId(3)],
        [branchId(2)],
      ]);
      expect(gaps.map((gap) => gap.id)).toStrictEqual([
        gapId(`extra:${S.assess}:${addedId(1, 0)}`),
        gapId(`extra:${S.assess}:${addedId(2, 0)}`),
      ]);
    });

    it('compares with a cluster’s first title only, not with the titles that joined it', () => {
      const gaps = computeGaps(OFFICIAL, [
        input(1, [add(1, 0, 'Phone the family')]),
        input(2, [add(2, 0, 'Phone family members')]),
        // Similar to the second title (2 of 3), not to the first (1 of 3): a cluster of its own.
        input(3, [add(3, 0, 'Family members')]),
      ]);

      expect(gaps.map((gap) => gap.branchIds)).toStrictEqual([
        [branchId(1), branchId(2)],
        [branchId(3)],
      ]);
      expect(gaps.map((gap) => gap.id)).toStrictEqual([
        gapId(`extra:${S.assess}:${addedId(1, 0)}`),
        gapId(`extra:${S.assess}:${addedId(3, 0)}`),
      ]);
    });

    it('joins at exactly 0.5 and starts a cluster just below it', () => {
      const gaps = computeGaps(OFFICIAL, [
        input(1, [add(1, 0, 'alpha beta gamma delta')]),
        // 2 shared of 4: joins.
        input(2, [add(2, 0, 'alpha beta')]),
        // 1 shared of 4: a cluster of its own.
        input(3, [add(3, 0, 'alpha')]),
      ]);

      expect(gaps.map((gap) => gap.branchIds)).toStrictEqual([
        [branchId(1), branchId(2)],
        [branchId(3)],
      ]);
    });

    it('a branch that adds two similar elements counts once in their gap', () => {
      const gaps = computeGaps(OFFICIAL, [
        input(1, [add(1, 0, 'Phone the family'), add(1, 1, 'Phone family members')]),
        input(2, [add(2, 0, 'Family phone call')]),
      ]);

      expect(gaps).toStrictEqual([
        {
          id: gapId(`extra:${S.assess}:${addedId(1, 0)}`),
          journeyId: IDS.journey,
          stageId: S.assess,
          kind: 'extra',
          branchIds: [branchId(1), branchId(2)],
        },
      ]);
    });

    it('a branch that adds two dissimilar elements is in two gaps', () => {
      const gaps = computeGaps(OFFICIAL, [
        input(1, [add(1, 0, 'Phone the family'), add(1, 1, 'Book a taxi')]),
      ]);

      expect(labels(gaps)).toStrictEqual(['extra:@assess:1', 'extra:@assess:1']);
      expect(gaps.map((gap) => gap.branchIds)).toStrictEqual([[branchId(1)], [branchId(1)]]);
    });

    it('titles with no words are similar to each other, so they cluster', () => {
      const gaps = computeGaps(OFFICIAL, [
        input(1, [add(1, 0, '???')]),
        input(2, [add(2, 0, 'The')]),
        input(3, [add(3, 0, 'Taxi')]),
      ]);

      expect(gaps.map((gap) => gap.branchIds)).toStrictEqual([
        [branchId(1), branchId(2)],
        [branchId(3)],
      ]);
    });
  });

  describe('one branch, several things', () => {
    it('a branch that moves and retitles one element counts once in each gap', () => {
      const commands: Command[] = [
        {
          type: 'moveElement',
          elementId: E.arriveOnWard,
          stageId: S.assess,
          laneId: L.patient,
          slot: 0,
        },
        retitle(E.arriveOnWard, 'Reach the ward'),
        { type: 'updateElement', elementId: E.arriveOnWard, patch: { ownerRole: 'Visitor' } },
      ];
      const gaps = computeGaps(OFFICIAL, [input(1, commands)]);

      expect(labels(gaps)).toStrictEqual(['moved:arriveOnWard:1', 'differs:arriveOnWard:1']);
      expect(gaps.map((gap) => gap.branchIds)).toStrictEqual([[branchId(1)], [branchId(1)]]);
    });

    it('a branch that changes an element and one of its links counts once in the differs gap', () => {
      const commands = [
        retitle(E.admissionCheck, 'Check in'),
        unlink(IDS.links.checkToAssess),
        link(fixtureId(962), E.admissionCheck, E.bookTransport, 'handoff'),
      ];

      expect(computeGaps(OFFICIAL, [input(1, commands)])).toStrictEqual([
        {
          id: gapId(`differs:${E.admissionCheck}`),
          journeyId: IDS.journey,
          stageId: S.arrive,
          elementId: E.admissionCheck,
          kind: 'differs',
          branchIds: [branchId(1)],
        },
      ]);
    });

    it('several branches doing the same thing count once each', () => {
      const gaps = computeGaps(OFFICIAL, [
        input(1, [remove(E.arriveOnWard)]),
        input(2, [remove(E.arriveOnWard)]),
        input(3, [remove(E.arriveOnWard)]),
      ]);

      expect(only(gaps).branchIds).toStrictEqual([branchId(1), branchId(2), branchId(3)]);
    });
  });

  describe('which branches count', () => {
    it.each<Branch['status']>(['shared', 'proposed'])('counts a %s branch', (status) => {
      const gaps = computeGaps(OFFICIAL, [input(1, [remove(E.arriveOnWard)], { status })]);

      expect(labels(gaps)).toStrictEqual(['missing:arriveOnWard:1']);
      expect(only(gaps).branchIds).toStrictEqual([branchId(1)]);
    });

    it.each<Branch['status']>(['pending', 'draft', 'private', 'merged', 'declined'])(
      'ignores a %s branch',
      (status) => {
        expect(
          computeGaps(OFFICIAL, [input(1, [remove(E.arriveOnWard)], { status })]),
        ).toStrictEqual([]);
      },
    );

    it('ignores a shared branch on another version', () => {
      const other = input(1, [remove(E.arriveOnWard)], { baseVersionId: fixtureId(599) });

      expect(computeGaps(OFFICIAL, [other])).toStrictEqual([]);
    });

    it('ignores a proposed branch on another version', () => {
      const other = input(1, [remove(E.arriveOnWard)], {
        status: 'proposed',
        baseVersionId: fixtureId(599),
      });

      expect(computeGaps(OFFICIAL, [other])).toStrictEqual([]);
    });

    it('counts shared and proposed branches together in one gap, in branch order', () => {
      const gaps = computeGaps(OFFICIAL, [
        input(1, [remove(E.arriveOnWard)], { status: 'proposed' }),
        input(2, [remove(E.arriveOnWard)], { status: 'shared' }),
        input(3, [remove(E.arriveOnWard)], { status: 'proposed' }),
      ]);

      expect(only(gaps).branchIds).toStrictEqual([branchId(1), branchId(2), branchId(3)]);
    });

    it('stops counting a branch when it is merged or declined', () => {
      const inProposal = [
        input(1, [remove(E.arriveOnWard)], { status: 'proposed' }),
        input(2, [remove(E.arriveOnWard)], { status: 'proposed' }),
        input(3, [remove(E.arriveOnWard)], { status: 'proposed' }),
      ];
      const decided = inProposal.map(({ branch, base, after }, index) => ({
        branch: { ...branch, status: index === 0 ? 'merged' : 'declined' } satisfies Branch,
        base,
        after,
      }));

      expect(computeGaps(OFFICIAL, inProposal)).toHaveLength(1);
      expect(computeGaps(OFFICIAL, decided)).toStrictEqual([]);
    });

    it('gives a gap the same id whether its branches are shared or proposed', () => {
      const shared = computeGaps(OFFICIAL, [input(1, [remove(E.arriveOnWard)])]);
      const proposed = computeGaps(OFFICIAL, [
        input(1, [remove(E.arriveOnWard)], { status: 'proposed' }),
      ]);

      expect(proposed).toStrictEqual(shared);
    });

    it('counts only the branches that qualify when they come mixed', () => {
      const gaps = computeGaps(OFFICIAL, [
        input(1, [remove(E.arriveOnWard)], { status: 'private' }),
        input(2, [remove(E.arriveOnWard)]),
        input(3, [remove(E.arriveOnWard)], { status: 'draft' }),
        input(4, [remove(E.arriveOnWard)], { baseVersionId: fixtureId(599) }),
        input(5, [remove(E.arriveOnWard)]),
        input(6, [remove(E.arriveOnWard)], { status: 'proposed' }),
        input(7, [remove(E.arriveOnWard)], { status: 'merged' }),
        input(8, [remove(E.arriveOnWard)], { status: 'declined' }),
        input(9, [remove(E.arriveOnWard)], { status: 'pending' }),
      ]);

      expect(only(gaps).branchIds).toStrictEqual([branchId(2), branchId(5), branchId(6)]);
    });
  });

  describe('order', () => {
    it('lists branchIds in createdAt order, then id, whatever order the branches arrive in', () => {
      const early = input(1, [remove(E.arriveOnWard)], { createdAt: '2026-10-18T08:00:00.000Z' });
      const sameA = input(2, [remove(E.arriveOnWard)], { createdAt: '2026-10-18T09:00:00.000Z' });
      const sameB = input(3, [remove(E.arriveOnWard)], { createdAt: '2026-10-18T09:00:00.000Z' });
      const late = input(4, [remove(E.arriveOnWard)], { createdAt: '2026-10-19T08:00:00.000Z' });
      const expected = [branchId(1), branchId(2), branchId(3), branchId(4)];

      for (const arrival of [
        [early, sameA, sameB, late],
        [late, sameB, sameA, early],
        [sameB, late, early, sameA],
      ]) {
        expect(only(computeGaps(OFFICIAL, arrival)).branchIds).toStrictEqual(expected);
      }
    });

    it('puts the gap with the most branches first, even in a later stage', () => {
      const gaps = computeGaps(OFFICIAL, [
        input(1, [retitle(E.admissionCheck, 'Check in')]),
        input(2, [retitle(E.leaveWard, 'Go')]),
        input(3, [retitle(E.leaveWard, 'Depart')]),
        input(4, [retitle(E.admissionCheck, 'Check in again'), retitle(E.leaveWard, 'Exit')]),
      ]);

      expect(labels(gaps)).toStrictEqual(['differs:leaveWard:3', 'differs:admissionCheck:2']);
    });

    it('breaks ties by official stage order, then lane order, then slot, extras last', () => {
      const newStage = fixtureId(800);
      // One branch does it all, so every gap has one branch. The commands are in no useful order.
      const commands = [
        addStage(newStage, 'Follow up'),
        add(1, 0, 'Call back', newStage, L.patient, 0),
        retitle(E.leaveWard, 'Depart'),
        retitle(E.draftLetter, 'Write the letter'),
        add(1, 1, 'Phone the family', S.assess, L.patient),
        retitle(E.bookTransport, 'Order transport'),
        retitle(E.admissionCheck, 'Check in'),
        retitle(E.assessFrailty, 'Fit to go home?'),
        retitle(E.arriveOnWard, 'Reach the ward'),
      ];

      expect(labels(computeGaps(OFFICIAL, [input(1, commands)]))).toStrictEqual([
        'differs:arriveOnWard:1', // Arrive, patient lane
        'differs:admissionCheck:1', // Arrive, ward lane
        'differs:assessFrailty:1', // Assess, ward lane, slot 0
        'differs:bookTransport:1', // Assess, ward lane, slot 1
        'differs:draftLetter:1', // Assess, agent lane
        'extra:@assess:1', // Assess, after the elements
        'differs:leaveWard:1', // Go home
        'extra:@new:1', // a new stage, last
      ]);
    });

    it('sorts the elements of one stage by the official lane order, not the branch’s', () => {
      // The branch moves the agent lane first; the official order still puts it last.
      const commands: Command[] = [
        { type: 'moveLane', laneId: L.agent, toIndex: 0 },
        retitle(E.draftLetter, 'Write the letter'),
        retitle(E.bookTransport, 'Order transport'),
      ];

      expect(labels(computeGaps(OFFICIAL, [input(1, commands)]))).toStrictEqual([
        'differs:bookTransport:1',
        'differs:draftLetter:1',
      ]);
    });

    it('breaks the last tie by gap id', () => {
      const commands = [
        add(1, 0, 'Phone the family'),
        add(1, 1, 'Book a taxi'),
        add(1, 2, 'Pack bags'),
      ];
      const ids = computeGaps(OFFICIAL, [input(1, commands)]).map((gap) => gap.id);

      expect(ids).toHaveLength(3);
      expect(ids).toStrictEqual([...ids].sort());
    });

    it('gives the same gaps whatever order the inputs come in', () => {
      const inputs = [
        input(1, [remove(E.arriveOnWard), add(1, 0, 'Phone the family')]),
        input(2, [retitle(E.assessFrailty, 'Fit?'), add(2, 0, 'Book a taxi')]),
        input(3, [retitle(E.assessFrailty, 'Ready?'), add(3, 0, 'Phone family members')]),
        input(4, [remove(E.arriveOnWard)]),
      ];

      expect(computeGaps(OFFICIAL, [...inputs].reverse())).toStrictEqual(
        computeGaps(OFFICIAL, inputs),
      );
    });
  });

  describe('ids', () => {
    it('are stable: the same key gives the same id', () => {
      const gaps = computeGaps(OFFICIAL, [input(1, [remove(E.arriveOnWard)])]);

      expect(only(gaps).id).toBe('0000000000FZRY8VDD109DTPVF');
      expect(only(gaps).id).toBe(gapId(`missing:${E.arriveOnWard}`));
      expect(computeGaps(OFFICIAL, [input(2, [remove(E.arriveOnWard)])])[0]?.id).toBe(
        only(gaps).id,
      );
    });

    it('differ between kinds and elements', () => {
      const gaps = computeGaps(OFFICIAL, [
        input(1, [
          remove(E.arriveOnWard),
          retitle(E.admissionCheck, 'Check in'),
          {
            type: 'moveElement',
            elementId: E.leaveWard,
            stageId: S.assess,
            laneId: L.patient,
            slot: 0,
          },
          add(1, 0, 'Phone the family'),
        ]),
      ]);

      expect(new Set(gaps.map((gap) => gap.id)).size).toBe(gaps.length);
      expect(gaps).toHaveLength(4);
    });
  });

  it('does not change what it is given', () => {
    const inputs = [input(1, [remove(E.arriveOnWard), add(1, 0, 'Phone the family')])];
    const frozen = deepFreeze(inputs);

    expect(computeGaps(OFFICIAL, frozen)).toStrictEqual(computeGaps(OFFICIAL, inputs));
  });
});

// --- describeGaps ------------------------------------------------------------------------------

describe('describeGaps', () => {
  it('gives each gap its stage name, element title, roles and threshold', () => {
    const inputs = [
      input(1, [retitle(E.admissionCheck, 'Check in')], { authorRole: 'Ward nurse' }),
      input(2, [retitle(E.admissionCheck, 'Sign in')], { authorRole: 'Porter' }),
      input(3, [retitle(E.admissionCheck, 'Register')], { authorRole: 'Patient' }),
      input(4, [remove(E.arriveOnWard)], { authorRole: 'Porter' }),
      input(5, [retitle(E.leaveWard, 'Go')], { authorRole: 'Patient' }),
    ];
    const gaps = computeGaps(OFFICIAL, inputs);
    const views = describeGaps(
      OFFICIAL,
      gaps,
      inputs.map(({ branch }) => branch),
      inputs,
    );

    expect(gaps.map((gap) => gap.kind)).toStrictEqual(['differs', 'missing', 'differs']);
    expect(views).toStrictEqual([
      {
        gap: gaps[0],
        stageName: 'Arrive',
        title: 'Admission check',
        roles: ['Ward nurse', 'Porter', 'Patient'],
        reachedThreshold: true,
      },
      {
        gap: gaps[1],
        stageName: 'Arrive',
        title: 'Arrive on the ward',
        roles: ['Porter'],
        reachedThreshold: false,
      },
      {
        gap: gaps[2],
        stageName: 'Go home',
        title: 'Leave the ward',
        roles: ['Patient'],
        reachedThreshold: false,
      },
    ]);
  });

  it('keeps the official title even when the branch retitles the element', () => {
    const inputs = [input(1, [retitle(E.assessFrailty, 'Fit to go home?')])];
    const [view] = describeGaps(OFFICIAL, computeGaps(OFFICIAL, inputs), [], inputs);

    expect(view?.title).toBe('Ready to go home?');
  });

  it('lists roles in branchIds order, which is branch order', () => {
    const inputs = [
      input(1, [remove(E.arriveOnWard)], {
        authorRole: 'Late',
        createdAt: '2026-10-20T09:00:00.000Z',
      }),
      input(2, [remove(E.arriveOnWard)], {
        authorRole: 'Early',
        createdAt: '2026-10-18T09:00:00.000Z',
      }),
      input(3, [remove(E.arriveOnWard)], {
        authorRole: 'Middle',
        createdAt: '2026-10-19T09:00:00.000Z',
      }),
    ];
    const gaps = computeGaps(OFFICIAL, inputs);
    const views = describeGaps(
      OFFICIAL,
      gaps,
      inputs.map(({ branch }) => branch),
      inputs,
    );

    expect(gaps[0]?.branchIds).toStrictEqual([branchId(2), branchId(3), branchId(1)]);
    expect(only(views).roles).toStrictEqual(['Early', 'Middle', 'Late']);
  });

  it('reaches the threshold at exactly the journey’s gapThreshold', () => {
    const lowered: JourneySnapshot = deepFreeze({
      ...smallJourneySnapshot,
      journey: { ...smallJourneySnapshot.journey, gapThreshold: 2 },
    });
    const official = versionOf(lowered, 1);
    const inputs = [
      inputFor(official, 1, [remove(E.arriveOnWard), retitle(E.leaveWard, 'Go')]),
      inputFor(official, 2, [remove(E.arriveOnWard)]),
    ];
    const gaps = computeGaps(official, inputs);
    const views = describeGaps(official, gaps, [], inputs);

    expect(
      views.map(({ gap, reachedThreshold }) => [gap.branchIds.length, reachedThreshold]),
    ).toStrictEqual([
      [2, true],
      [1, false],
    ]);
  });

  it('is not reached one branch short', () => {
    const inputs = [input(1, [remove(E.arriveOnWard)]), input(2, [remove(E.arriveOnWard)])];
    const [view] = describeGaps(OFFICIAL, computeGaps(OFFICIAL, inputs), [], inputs);

    expect(OFFICIAL.snapshot.journey.gapThreshold).toBe(3);
    expect(view?.reachedThreshold).toBe(false);
  });

  it('gives an extra gap the first branch’s element title and the official stage name', () => {
    const inputs = [
      input(1, [add(1, 0, 'Phone the family')], { createdAt: '2026-10-19T09:00:00.000Z' }),
      input(2, [add(2, 0, 'Phone family members')], { createdAt: '2026-10-18T09:00:00.000Z' }),
    ];
    const gaps = computeGaps(OFFICIAL, inputs);
    const views = describeGaps(OFFICIAL, gaps, [], inputs);

    expect(gaps).toHaveLength(1);
    expect(only(views)).toStrictEqual({
      gap: only(gaps),
      stageName: 'Assess',
      title: 'Phone family members',
      roles: ['Role 2', 'Role 1'],
      reachedThreshold: false,
    });
  });

  it('gives the right title to each of two extra gaps in one stage', () => {
    const inputs = [input(1, [add(1, 0, 'Phone the family'), add(1, 1, 'Book a taxi')])];
    const gaps = computeGaps(OFFICIAL, inputs);
    const views = describeGaps(OFFICIAL, gaps, [], inputs);

    expect(views.map((view) => view.title).sort()).toStrictEqual([
      'Book a taxi',
      'Phone the family',
    ]);
    for (const view of views) {
      expect(view.gap.id).toBe(
        gapId(
          `extra:${S.assess}:${view.title === 'Phone the family' ? addedId(1, 0) : addedId(1, 1)}`,
        ),
      );
    }
  });

  it('takes a new stage’s name from the first branch’s state', () => {
    const first = fixtureId(800);
    const second = fixtureId(801);
    const inputs = [
      input(1, [addStage(first, 'Follow up'), add(1, 0, 'Phone the family', first, L.patient, 0)], {
        createdAt: '2026-10-19T09:00:00.000Z',
      }),
      input(2, [addStage(second, 'Follow-up!'), add(2, 0, 'Phone family', second, L.patient, 0)], {
        createdAt: '2026-10-18T09:00:00.000Z',
      }),
    ];
    const gaps = computeGaps(OFFICIAL, inputs);
    const views = describeGaps(OFFICIAL, gaps, [], inputs);

    // Branch 2 is first by date, so its stage is the gap's stage and its name is the one shown.
    expect(only(gaps).stageId).toBe(second);
    expect(only(views).stageName).toBe('Follow-up!');
    expect(only(views).title).toBe('Phone family');
  });

  it('takes roles from the branches given, falling back to the shared inputs', () => {
    const inputs = [input(1, [remove(E.arriveOnWard)], { authorRole: 'Ward nurse' })];
    const gaps = computeGaps(OFFICIAL, inputs);
    const renamed: Branch = { ...only(inputs).branch, authorRole: 'Charge nurse' };

    expect(only(describeGaps(OFFICIAL, gaps, [renamed], inputs)).roles).toStrictEqual([
      'Charge nurse',
    ]);
    expect(only(describeGaps(OFFICIAL, gaps, [], inputs)).roles).toStrictEqual(['Ward nurse']);
  });

  it('describes nothing for no gaps, and keeps the order of the gaps it is given', () => {
    const inputs = [
      input(1, [remove(E.arriveOnWard)]),
      input(2, [remove(E.arriveOnWard)]),
      input(3, [retitle(E.leaveWard, 'Go')]),
    ];
    const gaps = computeGaps(OFFICIAL, inputs);

    expect(describeGaps(OFFICIAL, [], [], inputs)).toStrictEqual([]);
    expect(
      describeGaps(OFFICIAL, [...gaps].reverse(), [], inputs).map((view) => view.gap),
    ).toStrictEqual([...gaps].reverse());
  });
});

// --- describeGaps: proposals, labels and proposed branches (DECISION-CONTRACT 2.6) --------------

const NO_IMPACT: Proposal['impact'] = {
  stagesTouched: [],
  elementsTouched: [],
  rolesTouched: [],
  agentsTouched: [],
  outcomesTouched: [],
  lintAfter: [],
  conflicts: [],
};

/** A proposal with id `700 + n` that answers branches `input(k, …)` for each `k` in `branchNumbers`. */
function proposalFor(
  n: number,
  branchNumbers: readonly number[],
  overrides: Partial<Proposal> = {},
): Proposal {
  return {
    id: fixtureId(700 + n),
    journeyId: OFFICIAL.journeyId,
    baseVersionId: OFFICIAL.id,
    title: `Proposal ${n}`,
    source: { kind: 'branches', branchIds: branchNumbers.map(branchId) },
    commands: [],
    rationale: 'The branches agree.',
    evidenceIds: [],
    impact: NO_IMPACT,
    status: 'open',
    createdAt: `2026-10-19T09:00:${String(n).padStart(2, '0')}.000Z`,
    ...overrides,
  };
}

const proposalId = (n: number): Id => fixtureId(700 + n);

/** A label for the gap with this key, written at `labelledAt`. */
function labelFor(key: string, label: string, overrides: Partial<GapLabel> = {}): GapLabel {
  return {
    gapId: gapId(key),
    journeyId: OFFICIAL.journeyId,
    label,
    author: { kind: 'assistant', client: 'claude-code' },
    labelledAt: '2026-10-20T09:00:00.000Z',
    ...overrides,
  };
}

/** A view as M3 had it: without `proposalIds` and `label`. */
function withoutExtras(view: GapView): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(view).filter(([key]) => key !== 'proposalIds' && key !== 'label'),
  );
}

const MISSING_ARRIVE = `missing:${E.arriveOnWard}`;
const DIFFERS_LEAVE = `differs:${E.leaveWard}`;

/** Three branches behind one gap (arrive), two behind another (leave), described. */
function twoGaps(statuses: readonly Branch['status'][] = []): {
  inputs: GapInput[];
  gaps: Gap[];
  describe: (extras?: Parameters<typeof describeGaps>[4]) => ReturnType<typeof describeGaps>;
} {
  const status = (n: number): Branch['status'] => statuses[n - 1] ?? 'shared';
  const inputs = [
    input(1, [remove(E.arriveOnWard)], { status: status(1) }),
    input(2, [remove(E.arriveOnWard)], { status: status(2) }),
    input(3, [remove(E.arriveOnWard), retitle(E.leaveWard, 'Go')], { status: status(3) }),
    input(4, [retitle(E.leaveWard, 'Depart')], { status: status(4) }),
  ];
  const gaps = computeGaps(OFFICIAL, inputs);
  return {
    inputs,
    gaps,
    describe: (extras) =>
      describeGaps(
        OFFICIAL,
        gaps,
        inputs.map(({ branch }) => branch),
        inputs,
        extras,
      ),
  };
}

describe('describeGaps with proposed branches', () => {
  it('describes a gap that proposed branches make: roles, title and stage', () => {
    const inputs = [
      input(1, [remove(E.arriveOnWard)], { status: 'proposed', authorRole: 'Porter' }),
      input(2, [remove(E.arriveOnWard)], { authorRole: 'Ward nurse' }),
      input(3, [add(3, 0, 'Phone the family')], { status: 'proposed' }),
    ];
    const gaps = computeGaps(OFFICIAL, inputs);
    const views = describeGaps(OFFICIAL, gaps, [], inputs);

    expect(
      views.map((view) => [view.gap.kind, view.stageName, view.title, view.roles]),
    ).toStrictEqual([
      ['missing', 'Arrive', 'Arrive on the ward', ['Porter', 'Ward nurse']],
      ['extra', 'Assess', 'Phone the family', ['Role 3']],
    ]);
  });

  it('takes a new stage’s name from a proposed branch', () => {
    const stage = fixtureId(800);
    const inputs = [
      input(1, [addStage(stage, 'Follow up'), add(1, 0, 'Phone the family', stage, L.patient, 0)], {
        status: 'proposed',
      }),
    ];
    const [view] = describeGaps(OFFICIAL, computeGaps(OFFICIAL, inputs), [], inputs);

    expect(view?.stageName).toBe('Follow up');
  });
});

describe('describeGaps proposalIds', () => {
  it('lists the open proposals that name a branch behind the gap, by createdAt then id', () => {
    const { describe: describeAll } = twoGaps(['proposed', 'proposed', 'proposed', 'shared']);
    const late = proposalFor(1, [1, 2], { createdAt: '2026-10-19T12:00:00.000Z' });
    const early = proposalFor(2, [3], { createdAt: '2026-10-18T12:00:00.000Z' });
    const tieLow = proposalFor(3, [2], { createdAt: '2026-10-19T08:00:00.000Z' });
    const tieHigh = proposalFor(4, [2], { createdAt: '2026-10-19T08:00:00.000Z' });
    const [arrive] = describeAll({ proposals: [tieHigh, late, tieLow, early] });

    expect(arrive?.gap.branchIds).toStrictEqual([branchId(1), branchId(2), branchId(3)]);
    expect(arrive?.proposalIds).toStrictEqual([
      proposalId(2),
      proposalId(3),
      proposalId(4),
      proposalId(1),
    ]);
  });

  it('lists a proposal once, however many of the gap’s branches it names', () => {
    const { describe: describeAll } = twoGaps(['proposed', 'proposed', 'proposed', 'shared']);
    const [arrive] = describeAll({ proposals: [proposalFor(1, [1, 2, 3])] });

    expect(arrive?.proposalIds).toStrictEqual([proposalId(1)]);
  });

  it('puts a proposal on every gap that one of its branches is behind', () => {
    const { describe: describeAll } = twoGaps(['proposed', 'shared', 'proposed', 'shared']);
    // Branch 3 is behind both gaps; branch 1 only behind the first.
    const views = describeAll({ proposals: [proposalFor(1, [3]), proposalFor(2, [1])] });

    expect(views.map(({ gap }) => labels([gap]))).toStrictEqual([
      ['missing:arriveOnWard:3'],
      ['differs:leaveWard:2'],
    ]);
    expect(views.map((view) => view.proposalIds)).toStrictEqual([
      [proposalId(1), proposalId(2)],
      [proposalId(1)],
    ]);
  });

  it('leaves the key out when no open proposal names a branch behind the gap', () => {
    const { describe: describeAll } = twoGaps();
    const [arrive, leave] = describeAll({ proposals: [proposalFor(1, [4])] });

    expect(arrive).toBeDefined();
    expect(arrive && 'proposalIds' in arrive).toBe(false);
    expect(leave?.proposalIds).toStrictEqual([proposalId(1)]);
  });

  it('ignores a decided proposal', () => {
    const { describe: describeAll } = twoGaps();
    const views = describeAll({
      proposals: [proposalFor(1, [1, 2, 3, 4], { status: 'decided' })],
    });

    for (const view of views) {
      expect('proposalIds' in view).toBe(false);
    }
  });

  it('shows an open proposal next to a decided one only for the open one', () => {
    const { describe: describeAll } = twoGaps();
    const [arrive] = describeAll({
      proposals: [proposalFor(1, [1, 2], { status: 'decided' }), proposalFor(2, [2, 3])],
    });

    expect(arrive?.proposalIds).toStrictEqual([proposalId(2)]);
  });

  it('ignores proposals that name no branches', () => {
    const { describe: describeAll } = twoGaps();
    const views = describeAll({
      proposals: [
        proposalFor(1, [], { source: { kind: 'assistant' } }),
        proposalFor(2, [], { source: { kind: 'person', userId: fixtureId(1) } }),
        proposalFor(3, [], { source: { kind: 'branches', branchIds: [] } }),
      ],
    });

    for (const view of views) {
      expect('proposalIds' in view).toBe(false);
    }
  });

  it('ignores a proposal that names only branches no gap has', () => {
    const { describe: describeAll } = twoGaps();
    const views = describeAll({
      proposals: [proposalFor(1, [], { source: { kind: 'branches', branchIds: [branchId(99)] } })],
    });

    for (const view of views) {
      expect('proposalIds' in view).toBe(false);
    }
  });

  it('gives the same ids whatever order the proposals come in', () => {
    const { describe: describeAll } = twoGaps();
    const list = [proposalFor(1, [1]), proposalFor(2, [2]), proposalFor(3, [3, 4])];

    expect(describeAll({ proposals: [...list].reverse() })).toStrictEqual(
      describeAll({ proposals: list }),
    );
  });
});

describe('describeGaps label', () => {
  it('attaches the label of each gap by its id', () => {
    const { describe: describeAll } = twoGaps();
    const views = describeAll({
      labels: [labelFor(DIFFERS_LEAVE, 'Going home'), labelFor(MISSING_ARRIVE, 'Welcome')],
    });

    expect(views.map((view) => view.label)).toStrictEqual(['Welcome', 'Going home']);
  });

  it('leaves the key out for a gap with no label', () => {
    const { describe: describeAll } = twoGaps();
    const [arrive, leave] = describeAll({ labels: [labelFor(DIFFERS_LEAVE, 'Going home')] });

    expect(arrive && 'label' in arrive).toBe(false);
    expect(leave?.label).toBe('Going home');
  });

  it('lets two gaps share a label', () => {
    const { describe: describeAll } = twoGaps();
    const views = describeAll({
      labels: [labelFor(MISSING_ARRIVE, 'Handover'), labelFor(DIFFERS_LEAVE, 'Handover')],
    });

    expect(views.map((view) => view.label)).toStrictEqual(['Handover', 'Handover']);
  });

  it('ignores a label for a gap that is not described', () => {
    const { describe: describeAll } = twoGaps();
    const views = describeAll({ labels: [labelFor('missing:nothing', 'Gone')] });

    for (const view of views) {
      expect('label' in view).toBe(false);
    }
  });

  it('takes the latest label when a gap has several, whatever order they come in', () => {
    const { describe: describeAll } = twoGaps();
    const older = labelFor(MISSING_ARRIVE, 'Old name', { labelledAt: '2026-10-19T09:00:00.000Z' });
    const newer = labelFor(MISSING_ARRIVE, 'New name', { labelledAt: '2026-10-20T09:00:00.000Z' });
    const sameTimeA = labelFor(MISSING_ARRIVE, 'A name', {
      labelledAt: '2026-10-21T09:00:00.000Z',
    });
    const sameTimeB = labelFor(MISSING_ARRIVE, 'B name', {
      labelledAt: '2026-10-21T09:00:00.000Z',
    });

    expect(describeAll({ labels: [older, newer] })[0]?.label).toBe('New name');
    expect(describeAll({ labels: [newer, older] })[0]?.label).toBe('New name');
    expect(describeAll({ labels: [sameTimeA, sameTimeB] })[0]?.label).toBe('B name');
    expect(describeAll({ labels: [sameTimeB, sameTimeA] })[0]?.label).toBe('B name');
  });
});

describe('describeGaps without extras', () => {
  it('gives M3’s views: no proposalIds and no label key', () => {
    const { describe: describeAll } = twoGaps();

    for (const view of describeAll()) {
      expect(Object.keys(view).sort()).toStrictEqual([
        'gap',
        'reachedThreshold',
        'roles',
        'stageName',
        'title',
      ]);
    }
  });

  it('gives the same views for no extras, empty extras and extras with nothing in them', () => {
    const { describe: describeAll } = twoGaps(['proposed', 'proposed', 'shared', 'shared']);
    const bare = describeAll();

    expect(describeAll({})).toStrictEqual(bare);
    expect(describeAll({ proposals: [] })).toStrictEqual(bare);
    expect(describeAll({ labels: [] })).toStrictEqual(bare);
    expect(describeAll({ proposals: [], labels: [] })).toStrictEqual(bare);
  });

  it('adds only proposalIds and label when extras fit: every other field is unchanged', () => {
    const { describe: describeAll } = twoGaps(['proposed', 'proposed', 'shared', 'shared']);
    const bare = describeAll();
    const rich = describeAll({
      proposals: [proposalFor(1, [1, 2]), proposalFor(2, [4])],
      labels: [labelFor(MISSING_ARRIVE, 'Welcome'), labelFor(DIFFERS_LEAVE, 'Going home')],
    });

    expect(rich.map(withoutExtras)).toStrictEqual(bare);
    expect(rich.map((view) => view.proposalIds)).toStrictEqual([[proposalId(1)], [proposalId(2)]]);
    expect(rich.map((view) => view.label)).toStrictEqual(['Welcome', 'Going home']);
  });

  it('does not change the extras it is given', () => {
    const { describe: describeAll } = twoGaps();
    const extras = deepFreeze({
      proposals: [proposalFor(2, [2]), proposalFor(1, [1, 3])],
      labels: [labelFor(MISSING_ARRIVE, 'Welcome')],
    });
    const before = JSON.stringify(extras);

    expect(describeAll(extras)).toStrictEqual(describeAll(extras));
    expect(JSON.stringify(extras)).toBe(before);
  });
});
