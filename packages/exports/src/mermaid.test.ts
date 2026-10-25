import type { Element, Id, JourneySnapshot, Link } from '@journeymapper/model';
import { deepFreeze, fixtureId } from '@journeymapper/model/testing';
import { describe, expect, it } from 'vitest';

import { journeyMermaid } from './mermaid.js';
import { journeyOf, seedState, stageId, stepId } from './test-kit.js';

// The diagram of a journey (PACKAGING-CONTRACT 4.1): two oracles written out by hand, then the
// escaping, the order and the empty journey.

/** The diagram's lines, so a failure shows the line that is wrong. */
const linesOf = (text: string): string[] => text.split('\n');

describe('the frailty journey (the oracle of PACKAGING-CONTRACT 7)', () => {
  // Written by hand from reading the frailty seed (seed/src/frailty.ts), version 1, before the
  // output was looked at. How the seed gives the diagram its content:
  //  - Five stages, in order, and six lanes: Person 1, Frontstage 2, Backstage 3, Support 4, Data 5,
  //    AI agents 6. A lane is drawn in a stage only when it holds a step there, and keeps its place
  //    in the whole journey in its name: Stay well has no Support lane, so its Data lane is s1l5.
  //  - The 28 steps are numbered in stage, lane and slot order. In Access care the Frontstage lane
  //    holds "Take the first call" (slot 0) and the planned step "One number to ring, day and
  //    night" (slot 1), which takes e7 and moves every step after it up by one. In Cared for the
  //    Frontstage lane holds "Check medicines at home" (slot 0) and "Visit at home each week"
  //    (slot 1), and the Backstage lane "Reconcile the medicines list" and "Pass the plan to the
  //    community team". The diagram draws no status, so the planned step looks like any touchpoint.
  //  - Shapes: actions `[ ]`, touchpoints `([ ])`, handoffs `[/ /]`, the two decisions `{ }`, the
  //    systems `[( )]` and the two agent tasks `[[ ]]`.
  //  - The seed has 30 links: 26 flows, 2 handoffs and 2 escalations. Their ids are not in the
  //    order the seed lists them: a seed id is the SHA-256 of a key such as
  //    `link.flow.ask-for-help.take-the-first-call`, so the links come in the order of those
  //    hashes. That order was worked out with a throwaway script that hashes the 30 keys and sorts
  //    them as the id text sorts (the first ten bytes of each hash, as hex), from the steps'
  //    numbers above. It never ran `journeyMermaid`.
  //  - No step or link carries an id, a description, an owner or a detail page into the diagram.
  const expected = [
    '%% Frailty pathway, end to end (demo), from journeymapper',
    'flowchart LR',
    '  subgraph s1 ["Stay well"]',
    '    direction TB',
    '    subgraph s1l1 ["Person"]',
    '      e1["Keep up daily routines"]',
    '    end',
    '    subgraph s1l2 ["Frontstage"]',
    '      e2(["Make a friendly check-in call"])',
    '    end',
    '    subgraph s1l3 ["Backstage"]',
    '      e3["Review who is at risk"]',
    '    end',
    '    subgraph s1l5 ["Data"]',
    '      e4[("Update the frailty score")]',
    '    end',
    '  end',
    '  subgraph s2 ["Access care"]',
    '    direction TB',
    '    subgraph s2l1 ["Person"]',
    '      e5["Ask for help"]',
    '    end',
    '    subgraph s2l2 ["Frontstage"]',
    '      e6(["Take the first call"])',
    '      e7(["One number to ring, day and night"])',
    '    end',
    '    subgraph s2l3 ["Backstage"]',
    '      e8{"Decide how urgent it is"}',
    '    end',
    '    subgraph s2l4 ["Support"]',
    '      e9["Book transport to the clinic"]',
    '    end',
    '    subgraph s2l5 ["Data"]',
    '      e10[("Open the shared care record")]',
    '    end',
    '    subgraph s2l6 ["AI agents"]',
    '      e11[["Draft the call summary"]]',
    '    end',
    '  end',
    '  subgraph s3 ["Cared for"]',
    '    direction TB',
    '    subgraph s3l1 ["Person"]',
    '      e12["Tell the team what matters"]',
    '    end',
    '    subgraph s3l2 ["Frontstage"]',
    '      e13["Check medicines at home"]',
    '      e14(["Visit at home each week"])',
    '    end',
    '    subgraph s3l3 ["Backstage"]',
    '      e15["Reconcile the medicines list"]',
    '      e16[/"Pass the plan to the community team"/]',
    '    end',
    '  end',
    '  subgraph s4 ["Manage change"]',
    '    direction TB',
    '    subgraph s4l1 ["Person"]',
    '      e17["Say when things get harder"]',
    '    end',
    '    subgraph s4l2 ["Frontstage"]',
    '      e18(["Review the plan together"])',
    '      e19["Visit the same day"]',
    '    end',
    '    subgraph s4l3 ["Backstage"]',
    '      e20[/"Hand over to the rapid response team"/]',
    '    end',
    '    subgraph s4l4 ["Support"]',
    '      e21["Offer support to the carer"]',
    '    end',
    '    subgraph s4l6 ["AI agents"]',
    '      e22[["Rank the review list"]]',
    '    end',
    '  end',
    '  subgraph s5 ["Return home"]',
    '    direction TB',
    '    subgraph s5l1 ["Person"]',
    '      e23["Settle back at home"]',
    '    end',
    '    subgraph s5l2 ["Frontstage"]',
    '      e24(["Call the family"])',
    '      e25["Start the home care visits"]',
    '    end',
    '    subgraph s5l3 ["Backstage"]',
    '      e26{"Decide if they are ready to go home"}',
    '      e27[/"Hand over to home care"/]',
    '    end',
    '    subgraph s5l4 ["Support"]',
    '      e28["Fit equipment at home"]',
    '    end',
    '  end',
    '  e3 --> e2',
    '  e16 -->|hand-off| e14',
    '  e12 --> e17',
    '  e28 --> e25',
    '  e22 -.->|escalation| e18',
    '  e15 --> e16',
    '  e26 --> e27',
    '  e2 --> e1',
    '  e17 --> e18',
    '  e8 --> e13',
    '  e10 --> e6',
    '  e26 --> e24',
    '  e1 --> e5',
    '  e19 --> e26',
    '  e13 --> e15',
    '  e8 --> e9',
    '  e6 --> e8',
    '  e14 --> e18',
    '  e5 --> e12',
    '  e25 --> e23',
    '  e18 --> e21',
    '  e20 -->|hand-off| e19',
    '  e24 --> e23',
    '  e6 --> e11',
    '  e11 -.->|escalation| e8',
    '  e18 --> e20',
    '  e5 --> e6',
    '  e4 --> e22',
    '  e17 --> e23',
    '  e4 --> e3',
    '',
  ].join('\n');

  const { frailty } = seedState();

  it('is exactly the diagram written by hand', () => {
    expect(linesOf(journeyMermaid(frailty.snapshot))).toStrictEqual(linesOf(expected));
    expect(journeyMermaid(frailty.snapshot)).toBe(expected);
  });

  it('draws every step and every link of the seed once', () => {
    const text = journeyMermaid(frailty.snapshot);
    expect(Object.keys(frailty.snapshot.elements)).toHaveLength(28);
    expect(Object.keys(frailty.snapshot.links)).toHaveLength(30);
    expect(text.match(/^ {6}e\d+/gmu)).toHaveLength(28);
    expect(text.match(/^ {2}e\d+ /gmu)).toHaveLength(30);
  });
});

describe('a small journey with every shape, every kind of link and the gaps in the grid', () => {
  // Hospital discharge has three lanes: Person (1), Ward (2) and Agents (3). Written by hand:
  //  - Arrive: Person holds "Walk in" and Ward holds "Greet" (slot 0), "Pass on" (slot 1); the
  //    Agents lane is empty there, so it is left out of this stage.
  //  - Wait: no steps at all. The stage is still drawn, as an empty subgraph.
  //  - Leave: no Person lane. Ward holds "Ready to go?" and "Update the record", Agents holds
  //    "Write the letter", so their names say s3l2 and s3l3: the lane's place in the whole journey,
  //    not in this stage. Walk in is e1, which is no lane-1 step of Leave.
  //  - One of each type: action, touchpoint, handoff, decision, system and agentTask.
  //  - Links, by id: a flow (e1 to e2), a handoff (e3 to e4), a flow to a step that isn't in the
  //    journey (left out), an escalation (e6 to e4), a link from a step that isn't there (left out)
  //    and a flow (e4 to e5).
  const agent = {
    agentName: 'Letter writer',
    authority: 'assistive',
    escalatesTo: 'Ward nurse',
    accountableRole: 'Ward nurse',
  } as const;
  // The steps are listed out of order on purpose: the diagram follows stage, lane and slot, so
  // "Write the letter" is made first and drawn last. Within a lane `journeyOf` gives slots in the
  // order listed, so "Greet" has slot 0 and "Pass on" slot 1.
  const snapshot: JourneySnapshot = journeyOf({
    stages: [{ name: 'Arrive' }, { name: 'Wait' }, { name: 'Leave' }],
    steps: [
      { n: 6, stage: 2, lane: 2, title: 'Write the letter', type: 'agentTask', agent },
      { n: 4, stage: 2, lane: 1, title: 'Ready to go?', type: 'decision' },
      { n: 2, stage: 0, lane: 1, title: 'Greet', type: 'touchpoint' },
      { n: 1, stage: 0, lane: 0, title: 'Walk in', type: 'action' },
      { n: 3, stage: 0, lane: 1, title: 'Pass on', type: 'handoff' },
      { n: 5, stage: 2, lane: 1, title: 'Update the record', type: 'system' },
    ],
  });

  /** The step `n` of the snapshot. */
  function step(n: number): Element {
    const element = snapshot.elements[stepId(n)];
    if (element === undefined) {
      throw new Error(`Expected the step ${n}.`);
    }
    return element;
  }

  /** A link with the id number `n`, as an entry of the snapshot's `links`. */
  const link = (n: number, kind: Link['kind'], from: Id, to: Id): [Id, Link] => [
    fixtureId(200 + n),
    { id: fixtureId(200 + n), from, to, kind },
  ];

  // Inserted from the last id to the first, so the order of the keys is not the order of the ids.
  const withLinks: JourneySnapshot = {
    ...snapshot,
    links: Object.fromEntries([
      link(6, 'flow', stepId(4), stepId(5)),
      link(5, 'flow', 'a step that is not here', stepId(2)),
      link(4, 'escalation', stepId(6), stepId(4)),
      link(3, 'flow', stepId(1), 'a step that is not here'),
      link(2, 'handoff', stepId(3), stepId(4)),
      link(1, 'flow', stepId(1), stepId(2)),
    ]),
  };

  const expected = [
    '%% Hospital discharge, from journeymapper',
    'flowchart LR',
    '  subgraph s1 ["Arrive"]',
    '    direction TB',
    '    subgraph s1l1 ["Person"]',
    '      e1["Walk in"]',
    '    end',
    '    subgraph s1l2 ["Ward"]',
    '      e2(["Greet"])',
    '      e3[/"Pass on"/]',
    '    end',
    '  end',
    '  subgraph s2 ["Wait"]',
    '    direction TB',
    '  end',
    '  subgraph s3 ["Leave"]',
    '    direction TB',
    '    subgraph s3l2 ["Ward"]',
    '      e4{"Ready to go?"}',
    '      e5[("Update the record")]',
    '    end',
    '    subgraph s3l3 ["Agents"]',
    '      e6[["Write the letter"]]',
    '    end',
    '  end',
    '  e1 --> e2',
    '  e3 -->|hand-off| e4',
    '  e6 -.->|escalation| e4',
    '  e4 --> e5',
    '',
  ].join('\n');

  it('is exactly the diagram written by hand', () => {
    expect(linesOf(journeyMermaid(withLinks))).toStrictEqual(linesOf(expected));
    expect(journeyMermaid(withLinks)).toBe(expected);
  });

  it('numbers the steps by stage, lane and slot, not by the order they were made', () => {
    expect(snapshot.journey.stageIds).toStrictEqual([stageId(0), stageId(1), stageId(2)]);
    expect(journeyMermaid(snapshot)).toContain('e1["Walk in"]');
    expect(journeyMermaid(snapshot)).toContain('e6[["Write the letter"]]');
  });

  it('leaves a link out when either end is not drawn, and keeps the others', () => {
    const text = journeyMermaid(withLinks);
    expect(text.match(/^ {2}e\d+ /gmu)).toHaveLength(4);
    expect(text).not.toContain('undefined');
    expect(text).not.toContain('a step that is not here');
  });

  it('leaves out the link of a step whose stage or lane is not in the journey', () => {
    // A step in a stage that isn't listed in the journey is not drawn, so its link has no end.
    const stray = { ...step(1), id: fixtureId(900), stageId: fixtureId(901) };
    const stranded: JourneySnapshot = {
      ...snapshot,
      elements: { ...snapshot.elements, [stray.id]: stray },
      links: Object.fromEntries([link(7, 'flow', stepId(1), stray.id)]),
    };
    const text = journeyMermaid(stranded);
    expect(text).not.toContain('e7');
    expect(text.match(/^ {6}e\d+/gmu)).toHaveLength(6);
    expect(text.match(/^ {2}e\d+ /gmu)).toBeNull();
  });

  it('draws one lane subgraph per lane that has steps in a stage, and no id of the model', () => {
    const text = journeyMermaid(withLinks);
    expect(text.match(/subgraph s\dl\d /gu)).toHaveLength(4);
    const ids = [
      withLinks.journey.id,
      ...Object.keys(withLinks.stages),
      ...Object.keys(withLinks.lanes),
      ...Object.keys(withLinks.elements),
      ...Object.keys(withLinks.links),
    ];
    for (const id of ids) {
      expect(text).not.toContain(id);
    }
  });
});

describe('escaping', () => {
  // Names and titles are on one line and written with Mermaid's own characters as codes, `#`
  // first so the `#` of a code is never escaped again (PACKAGING-CONTRACT 4.1).
  /** A diagram whose stage, lane (the second), step and journey names are all `text`. */
  function named(text: string): string {
    const built = journeyOf({
      stages: [{ name: 'Stage' }],
      steps: [{ n: 1, stage: 0, lane: 1, title: 'Step' }],
    });
    const laneId = built.journey.laneIds[1];
    const lane = laneId === undefined ? undefined : built.lanes[laneId];
    const stage = built.stages[stageId(0)];
    const element = built.elements[stepId(1)];
    if (
      laneId === undefined ||
      lane === undefined ||
      stage === undefined ||
      element === undefined
    ) {
      throw new Error('Expected a stage, a lane and a step.');
    }
    // Renamed here rather than made so, since the model's commands refuse some of these names.
    return journeyMermaid({
      ...built,
      journey: { ...built.journey, name: text },
      stages: { ...built.stages, [stage.id]: { ...stage, name: text } },
      lanes: { ...built.lanes, [laneId]: { ...lane, name: text } },
      elements: { ...built.elements, [element.id]: { ...element, title: text } },
    });
  }

  /** The four places a name is written, from the diagram `named` draws. */
  function places(text: string): { comment: string; stage: string; lane: string; step: string } {
    const lines = linesOf(named(text));
    const [comment, , stage, , lane, step] = lines;
    if (comment === undefined || stage === undefined || lane === undefined || step === undefined) {
      throw new Error('Expected the diagram to have a stage, a lane and a step.');
    }
    return { comment, stage, lane, step };
  }

  const cases: [name: string, text: string, written: string][] = [
    ['a double quote', 'say "hi"', 'say #34;hi#34;'],
    ['a hash', 'Step #1', 'Step #35;1'],
    ['angle brackets', 'a <b> c', 'a #60;b#62; c'],
    ['a backtick', 'the `code`', 'the #96;code#96;'],
    ['a vertical bar', 'a | b', 'a #124; b'],
    ['a code already in the text', 'a#35;b', 'a#35;35;b'],
    ['a hash before a quote', '#"', '#35;#34;'],
    ['a quote before a hash', '"#', '#34;#35;'],
    ['every character at once', '#"<>`|', '#35;#34;#60;#62;#96;#124;'],
    ['a line feed', 'one\ntwo', 'one two'],
    ['a carriage return and a line feed', 'one\r\ntwo', 'one two'],
    ['a run of line breaks', 'one\n\n\ntwo', 'one two'],
    ['a Unicode line separator', 'one two', 'one two'],
    ['brackets and braces', 'a [b] {c} (d)', 'a [b] {c} (d)'],
    ['a plain apostrophe and an accent', 'It’s "på Ærø"', 'It’s #34;på Ærø#34;'],
    ['a name that is empty', '', ''],
  ];

  it.each(cases)('writes %s as a code in a stage, a lane and a step', (_name, text, written) => {
    const { stage, lane, step } = places(text);
    expect(stage).toBe(`  subgraph s1 ["${written}"]`);
    expect(lane).toBe(`    subgraph s1l2 ["${written}"]`);
    expect(step).toBe(`      e1["${written}"]`);
  });

  it.each(cases)('writes %s as a code in the first line too', (_name, text, written) => {
    expect(places(text).comment).toBe(`%% ${written}, from journeymapper`);
  });

  it('turns %% into % % in the comment, and leaves it as it is in a label', () => {
    const { comment, stage, step } = places('50%% off');
    expect(comment).toBe('%% 50% % off, from journeymapper');
    expect(stage).toBe('  subgraph s1 ["50%% off"]');
    expect(step).toBe('      e1["50%% off"]');
    // No `%%` is left in the name's part of the comment, however many percent signs run together.
    expect(places('%%%{init: {}}%%').comment).toBe('%% % % %{init: {}}% %, from journeymapper');
    expect(places('a%b').comment).toBe('%% a%b, from journeymapper');
  });

  it('never leaves a double quote or a vertical bar inside a label, or anything else Mermaid reads', () => {
    const hostile = [
      '"',
      '""',
      '|',
      '"|"',
      '#"|<>`',
      'x"]; e1 --> e1; y["',
      'a|b|c',
      '<script>alert("x")</script>',
      '`"`',
      '"\n"',
      '#34;"',
      '#35;|#124;',
    ];
    for (const text of hostile) {
      const { comment, stage, lane, step } = places(text);
      for (const line of [stage, lane, step]) {
        // Two quotes: the label's own, and nothing in between.
        expect(line.match(/"/gu)).toHaveLength(2);
        const inside = line.slice(line.indexOf('"') + 1, line.lastIndexOf('"'));
        expect(inside).not.toMatch(/["|<>`]/u);
        // A `#` only ever starts a code of digits and a semicolon.
        expect(inside.replace(/#\d+;/gu, '')).not.toContain('#');
      }
      expect(comment).not.toMatch(/["|<>`]/u);
      expect(comment.replace(/#\d+;/gu, '')).not.toContain('#');
    }
  });

  it('keeps a name with a quote and a line break from starting a line of its own', () => {
    const lines = linesOf(named('x"]\nflowchart LR\n|'));
    expect(lines.filter((line) => line.startsWith('flowchart'))).toStrictEqual(['flowchart LR']);
    expect(lines.filter((line) => line.includes('"'))).toHaveLength(3);
  });
});

describe('the empty journey', () => {
  it('is the comment, the flowchart line and a comment that says nothing is recorded', () => {
    const empty = journeyOf({ stages: [], steps: [] });
    expect(journeyMermaid(empty)).toBe(
      [
        '%% Hospital discharge, from journeymapper',
        'flowchart LR',
        '  %% No stages are recorded.',
        '',
      ].join('\n'),
    );
  });

  it('writes the name of the journey in the same way, even with no stages', () => {
    const empty = journeyOf({ stages: [], steps: [] });
    const renamed = { ...empty, journey: { ...empty.journey, name: '50%% "off"\nnow' } };
    expect(linesOf(journeyMermaid(renamed))[0]).toBe(
      '%% 50% % #34;off#34; now, from journeymapper',
    );
  });

  it('draws a stage with no steps, but not a lane', () => {
    const lonely = journeyOf({ stages: [{ name: 'Only' }], steps: [] });
    expect(journeyMermaid(lonely)).toBe(
      [
        '%% Hospital discharge, from journeymapper',
        'flowchart LR',
        '  subgraph s1 ["Only"]',
        '    direction TB',
        '  end',
        '',
      ].join('\n'),
    );
  });
});

describe('the same every time', () => {
  const { frailty, medicines } = seedState();
  const reversed = <T>(record: Record<string, T>): Record<string, T> =>
    Object.fromEntries(Object.entries(record).reverse());
  const shuffled = (snapshot: JourneySnapshot): JourneySnapshot => ({
    ...snapshot,
    stages: reversed(snapshot.stages),
    lanes: reversed(snapshot.lanes),
    elements: reversed(snapshot.elements),
    links: reversed(snapshot.links),
    outcomes: reversed(snapshot.outcomes),
    detailPages: reversed(snapshot.detailPages),
  });

  it('gives the same text for the same snapshot twice', () => {
    expect(journeyMermaid(frailty.snapshot)).toBe(journeyMermaid(frailty.snapshot));
    expect(journeyMermaid(medicines.snapshot)).toBe(journeyMermaid(medicines.snapshot));
  });

  it('gives the same text whatever the order the records were inserted in', () => {
    for (const { snapshot } of [frailty, medicines]) {
      expect(journeyMermaid(shuffled(snapshot))).toBe(journeyMermaid(snapshot));
    }
  });

  it('puts the links in the order of their ids, not the order they were inserted in', () => {
    // The seed's links are hashes, so the order of their keys as inserted is not the order of
    // their ids. The step numbers are read back from the diagram by title.
    const { snapshot } = frailty;
    const keys = Object.keys(snapshot.links);
    expect(keys).not.toStrictEqual(keys.toSorted());
    const text = journeyMermaid(snapshot);
    const numberOf = (id: Id): string => {
      const title = snapshot.elements[id]?.title ?? '';
      const line = linesOf(text).find((candidate) => candidate.includes(`"${title}"`));
      return /^ {6}(e\d+)/u.exec(line ?? '')?.[1] ?? '';
    };
    const arrows = { flow: '-->', handoff: '-->|hand-off|', escalation: '-.->|escalation|' };
    const inIdOrder = Object.values(snapshot.links)
      .toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((link) => `  ${numberOf(link.from)} ${arrows[link.kind]} ${numberOf(link.to)}`);
    expect(text.match(/^ {2}e\d+ .*$/gmu)).toStrictEqual(inIdOrder);
  });

  it('changes nothing in the snapshot it is given', () => {
    const frozen = deepFreeze(structuredClone(frailty.snapshot));
    expect(journeyMermaid(frozen)).toBe(journeyMermaid(frailty.snapshot));
  });

  it('writes no id of the model, for either seed journey', () => {
    const ulid = /[0-9A-HJKMNP-TV-Z]{26}/u;
    for (const { snapshot } of [frailty, medicines]) {
      const text = journeyMermaid(snapshot);
      expect(text).not.toMatch(ulid);
      const ids = [
        snapshot.journey.id,
        snapshot.journey.serviceId,
        ...Object.keys(snapshot.stages),
        ...Object.keys(snapshot.lanes),
        ...Object.keys(snapshot.elements),
        ...Object.keys(snapshot.links),
        ...Object.keys(snapshot.detailPages),
      ];
      for (const id of ids) {
        expect(text).not.toContain(id);
      }
    }
  });

  it('ends in one line break and uses two spaces for each level, and never a tab', () => {
    for (const { snapshot } of [frailty, medicines]) {
      const text = journeyMermaid(snapshot);
      expect(text.endsWith('\n')).toBe(true);
      expect(text.endsWith('\n\n')).toBe(false);
      expect(text).not.toContain('\t');
      for (const line of text.split('\n').slice(0, -1)) {
        expect(line.length - line.trimStart().length).toBeLessThanOrEqual(6);
        expect((line.length - line.trimStart().length) % 2).toBe(0);
        expect(line).toBe(line.trimEnd());
      }
    }
  });

  it('balances every subgraph with an end', () => {
    for (const { snapshot } of [frailty, medicines]) {
      const lines = journeyMermaid(snapshot).split('\n');
      const opens = lines.filter((line) => line.trimStart().startsWith('subgraph ')).length;
      const closes = lines.filter((line) => line.trim() === 'end').length;
      expect(opens).toBeGreaterThan(0);
      expect(closes).toBe(opens);
    }
  });
});
