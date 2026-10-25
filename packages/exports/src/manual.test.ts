import type {
  AgentBinding,
  DetailPage,
  Feeling,
  JourneySnapshot,
  Picture,
  Source,
} from '@journeymapper/model';
import {
  FIXTURE_IMAGE_ID,
  fixedFreshness,
  fixtureId,
  fixtureSources,
} from '@journeymapper/model/testing';
import { describe, expect, it } from 'vitest';

import { deliveryManual, manualRoles } from './manual.js';
import { journeyOf, NO_RECORDS, stageId, stepId, touchpointId, versionOf } from './test-kit.js';
import type { JourneySpec, StepSpec } from './test-kit.js';

// The delivery manual of a role (DEPTH-CONTRACT 3.2) and the roles that get one. The seed's own
// manuals are in oracle.test.ts; these tests take each rule on a small journey.

const ROLE = 'Ward nurse';

/** The manual's text for a role, on a version released on the 21st of October 2026. */
function manualOf(snapshot: JourneySnapshot, role: string = ROLE): string {
  return deliveryManual(
    versionOf(snapshot, { number: 2, releasedAt: '2026-10-21T09:00:00.000Z' }),
    NO_RECORDS,
    role,
  ).text;
}

/** The line under a step's heading: its type word and the sentences about the role. */
function typeLine(text: string, title: string): string {
  const lines = text.split('\n');
  const at = lines.indexOf(`### ${title}`);
  expect(at, `a step block for "${title}"`).toBeGreaterThanOrEqual(0);
  return lines[at + 1] ?? '';
}

/** The headings of a manual, in order. */
function headings(text: string): string[] {
  return text.split('\n').filter((line) => /^#{1,4} /u.test(line));
}

const binding = (patch: Partial<AgentBinding> = {}): AgentBinding => ({
  agentName: 'Letter drafter',
  authority: 'assistive',
  escalatesTo: '',
  accountableRole: 'Clinical lead',
  ...patch,
});

/** A journey with one stage and these steps, which a test then reads one manual of. */
function oneStage(steps: StepSpec[], rest: Partial<JourneySpec> = {}): JourneySnapshot {
  return journeyOf({ stages: [{ name: 'Only stage', intended: 'Done.' }], steps, ...rest });
}

// --- The file ----------------------------------------------------------------------------------

describe('deliveryManual: the file', () => {
  const snapshot = oneStage([{ n: 1, stage: 0, title: 'Check', owner: 'Ward nurse' }]);
  const file = deliveryManual(
    versionOf(snapshot, { number: 2, releasedAt: '2026-10-21T09:00:00.000Z' }),
    NO_RECORDS,
    ROLE,
  );

  it('is a manual at manuals/<role slug>.md, titled with the role', () => {
    expect(file.kind).toBe('manual');
    expect(file.path).toBe('manuals/ward-nurse.md');
    expect(file.title).toBe('Delivery manual: Ward nurse');
  });

  it('opens with the heading and what the file holds', () => {
    expect(
      file.text.startsWith('# Delivery manual: Ward nurse\n\nHospital discharge, version 2, '),
    ).toBe(true);
    expect(file.text).toContain(
      '\n\nHospital discharge, version 2, released 21 Oct 2026. ' +
        'Every step this role owns or touches, stage by stage.\n\n',
    );
  });

  it('writes the whole file, ending in a single newline', () => {
    expect(file.text).toBe(
      [
        '# Delivery manual: Ward nurse',
        '',
        'Hospital discharge, version 2, released 21 Oct 2026. ' +
          'Every step this role owns or touches, stage by stage.',
        '',
        '## Only stage',
        'What good looks like: Done.',
        '',
        '### Check',
        'Action. You own this step.',
        '',
        '- Escalation: none recorded',
        '- Hard limits: none',
        '- Sources: none recorded',
        '- Touchpoints: none',
        '',
      ].join('\n'),
    );
  });

  it('writes the journey name on one line', () => {
    const renamed: JourneySnapshot = {
      ...snapshot,
      journey: { ...snapshot.journey, name: 'Ward\n# journey' },
    };
    expect(deliveryManual(versionOf(renamed), NO_RECORDS, ROLE).text).toContain(
      '\n\nWard # journey, version 1, released ',
    );
  });

  it('names the role on one line, trimmed, but slugs it whole', () => {
    const spaced = deliveryManual(versionOf(snapshot), NO_RECORDS, '  Ward\nnurse ');
    expect(spaced.title).toBe('Delivery manual: Ward nurse');
    expect(spaced.path).toBe('manuals/ward-nurse.md');
    expect(spaced.text.startsWith('# Delivery manual: Ward nurse\n')).toBe(true);
  });

  it('gives a role with accents a plain path', () => {
    expect(deliveryManual(versionOf(snapshot), NO_RECORDS, 'Sygeplejerske på Ærø').path).toBe(
      'manuals/sygeplejerske-pa-aero.md',
    );
  });

  it('is the same on every call, and takes the journey name from the version', () => {
    const again = deliveryManual(
      versionOf(snapshot, { number: 2, releasedAt: '2026-10-21T09:00:00.000Z' }),
      NO_RECORDS,
      ROLE,
    );
    expect(again).toStrictEqual(file);
  });

  it('says the day in UTC and the version number it was released as', () => {
    const late = deliveryManual(
      versionOf(snapshot, { number: 14, releasedAt: '2026-12-31T23:59:59.999Z' }),
      NO_RECORDS,
      ROLE,
    );
    expect(late.text).toContain('Hospital discharge, version 14, released 31 Dec 2026. ');
  });
});

// --- A whole manual ----------------------------------------------------------------------------

describe('deliveryManual: a whole manual', () => {
  // Written out in full from the spec below, not from what the code prints.
  const snapshot = journeyOf({
    stages: [
      { name: 'Arrive', intended: 'Settled on the ward' },
      { name: 'Assess', intended: '' },
      { name: 'Go home', intended: 'Home safely!' },
    ],
    steps: [
      { n: 1, stage: 0, lane: 0, title: 'Bring the medicines', owner: 'Patient' },
      {
        n: 2,
        stage: 0,
        lane: 1,
        title: 'Admission check',
        description: 'Check medicines, mobility\nand who is at home.',
        owner: ' ward NURSE ',
      },
      {
        n: 3,
        stage: 0,
        lane: 2,
        type: 'agentTask',
        title: 'Draft the letter',
        owner: 'Consultant',
        agent: binding({ escalatesTo: 'ward nurse', accountableRole: 'Ward Nurse' }),
      },
      {
        n: 4,
        stage: 1,
        lane: 1,
        type: 'decision',
        title: 'Ready to go home?',
        owner: 'Geriatrician',
      },
      { n: 5, stage: 1, lane: 1, title: 'Call the ward doctor', owner: 'Ward doctor' },
      { n: 6, stage: 1, lane: 0, title: 'Unrelated step', owner: 'Patient' },
      {
        n: 7,
        stage: 2,
        lane: 1,
        type: 'handoff',
        title: 'Plan the transport',
        owner: 'Coordinator',
      },
    ],
    links: [
      ['handoff', 1, 2],
      ['handoff', 2, 4],
      ['escalation', 3, 2],
      ['escalation', 2, 5],
      ['flow', 2, 6],
    ],
    pages: [
      {
        n: 1,
        step: 2,
        kind: 'technical',
        title: 'How to check',
        body: 'Use the checklist.\n\n- one\n  - two',
        audience: ['Ward nurse', 'Porter'],
        refs: [{ label: 'Checklist', system: 'EPR' }],
      },
    ],
    limits: [
      { text: 'Never leave anyone alone', appliesTo: [stepId(2)] },
      { text: 'Every discharge needs a named carer', appliesTo: [stageId(1)] },
      { text: 'Letters are signed', appliesTo: [stepId(3), stepId(7)] },
      { text: 'Stage zero rule', appliesTo: [stageId(0)] },
    ],
  });

  it('writes every section, step and page in the contract order', () => {
    expect(manualOf(snapshot)).toBe(
      [
        '# Delivery manual: Ward nurse',
        '',
        'Hospital discharge, version 2, released 21 Oct 2026. ' +
          'Every step this role owns or touches, stage by stage.',
        '',
        '## Arrive',
        'What good looks like: Settled on the ward.',
        '',
        '### Bring the medicines',
        'Action.',
        '',
        '- Escalation: none recorded',
        '- Hard limits: Stage zero rule',
        '- Sources: none recorded',
        '- Touchpoints: none',
        '',
        '### Admission check',
        'Action. You own this step. "Bring the medicines" hands over to you here. ' +
          'You hand over to "Ready to go home?". "Draft the letter" escalates to you. ' +
          'You escalate to "Call the ward doctor". There is detail here for you.',
        'Check medicines, mobility and who is at home.',
        '',
        '- Escalation: "Call the ward doctor"',
        '- Hard limits: Never leave anyone alone; Stage zero rule',
        '- Sources: none recorded',
        '- Touchpoints: none',
        '',
        '#### How to check (Technical)',
        'Use the checklist.',
        '',
        '- one',
        '  - two',
        '',
        'References: Checklist (EPR)',
        '',
        '### Draft the letter',
        'Agent task. You are accountable for its agent, Letter drafter. ' +
          'Its agent, Letter drafter, escalates to you.',
        '',
        '- Escalation: "Admission check"; ward nurse',
        '- Hard limits: Letters are signed; Stage zero rule',
        '- Sources: none recorded',
        '- Touchpoints: none',
        '',
        '## Assess',
        'What good looks like: not recorded.',
        '',
        '### Ready to go home?',
        'Decision.',
        '',
        '- Escalation: none recorded',
        '- Hard limits: Every discharge needs a named carer',
        '- Sources: none recorded',
        '- Touchpoints: none',
        '',
        '### Call the ward doctor',
        'Action.',
        '',
        '- Escalation: none recorded',
        '- Hard limits: Every discharge needs a named carer',
        '- Sources: none recorded',
        '- Touchpoints: none',
        '',
      ].join('\n'),
    );
  });

  it('writes a manual for the porter, who has only a page', () => {
    expect(manualOf(snapshot, 'Porter')).toBe(
      [
        '# Delivery manual: Porter',
        '',
        'Hospital discharge, version 2, released 21 Oct 2026. ' +
          'Every step this role owns or touches, stage by stage.',
        '',
        '## Arrive',
        'What good looks like: Settled on the ward.',
        '',
        '### Admission check',
        'Action. There is detail here for you.',
        'Check medicines, mobility and who is at home.',
        '',
        '- Escalation: "Call the ward doctor"',
        '- Hard limits: Never leave anyone alone; Stage zero rule',
        '- Sources: none recorded',
        '- Touchpoints: none',
        '',
        '#### How to check (Technical)',
        'Use the checklist.',
        '',
        '- one',
        '  - two',
        '',
        'References: Checklist (EPR)',
        '',
      ].join('\n'),
    );
  });
});

// --- What a role touches -----------------------------------------------------------------------

describe('deliveryManual: what the role touches', () => {
  it('lists the steps the role owns, in position order, under their stages in order', () => {
    const snapshot = journeyOf({
      stages: [{ name: 'First' }, { name: 'Second' }, { name: 'Third' }],
      steps: [
        { n: 1, stage: 1, lane: 1, title: 'Second stage', owner: ROLE },
        { n: 2, stage: 0, lane: 1, title: 'First stage, ward', owner: ROLE },
        { n: 3, stage: 0, lane: 0, title: 'First stage, person', owner: ROLE },
        { n: 4, stage: 0, lane: 1, title: 'Somebody else', owner: 'Porter' },
      ],
    });
    expect(headings(manualOf(snapshot))).toStrictEqual([
      '# Delivery manual: Ward nurse',
      '## First',
      '### First stage, person',
      '### First stage, ward',
      '## Second',
      '### Second stage',
    ]);
  });

  it('compares roles trimmed and ignoring case', () => {
    const snapshot = oneStage([
      { n: 1, stage: 0, title: 'Mine', owner: '  WARD Nurse  ' },
      { n: 2, stage: 0, title: 'Not mine', owner: 'Ward nurse practitioner' },
    ]);
    expect(headings(manualOf(snapshot, ' ward nurse'))).toStrictEqual([
      '# Delivery manual: ward nurse',
      '## Only stage',
      '### Mine',
    ]);
  });

  it('touches a step whose agent it is accountable for', () => {
    const snapshot = oneStage([
      {
        n: 1,
        stage: 0,
        lane: 2,
        type: 'agentTask',
        title: 'Draft',
        owner: 'Consultant',
        agent: binding({ accountableRole: ' ward NURSE ' }),
      },
    ]);
    expect(typeLine(manualOf(snapshot), 'Draft')).toBe(
      'Agent task. You are accountable for its agent, Letter drafter.',
    );
  });

  it('touches a step whose agent escalates to it', () => {
    const snapshot = oneStage([
      {
        n: 1,
        stage: 0,
        lane: 2,
        type: 'agentTask',
        title: 'Draft',
        owner: 'Consultant',
        agent: binding({ escalatesTo: ' ward NURSE ' }),
      },
    ]);
    expect(typeLine(manualOf(snapshot), 'Draft')).toBe(
      'Agent task. Its agent, Letter drafter, escalates to you.',
    );
  });

  it('touches a step with a detail page addressed to it, whoever owns the step', () => {
    const snapshot = oneStage([{ n: 1, stage: 0, title: 'Check', owner: 'Porter' }], {
      pages: [{ n: 1, step: 1, title: 'Notes', audience: [' ward NURSE ', 'Cleaner'] }],
    });
    const text = manualOf(snapshot);
    expect(typeLine(text, 'Check')).toBe('Action. There is detail here for you.');
    expect(headings(text)).toContain('#### Notes (Note)');
  });

  it('does not touch a step through a page for another role, or for everyone', () => {
    const snapshot = oneStage([{ n: 1, stage: 0, title: 'Check', owner: 'Porter' }], {
      pages: [
        { n: 1, step: 1, title: 'Other role', audience: ['Ward nurse practitioner'] },
        { n: 2, step: 1, title: 'Everyone' },
      ],
    });
    expect(manualOf(snapshot)).toContain('No steps are recorded for this role.');
  });

  it('touches the steps linked by a handoff or an escalation to or from a step it owns', () => {
    const snapshot = oneStage(
      [
        { n: 1, stage: 0, title: 'Mine', owner: ROLE },
        { n: 2, stage: 0, title: 'Hands over to mine', owner: 'Porter' },
        { n: 3, stage: 0, title: 'Mine hands over to it', owner: 'Porter' },
        { n: 4, stage: 0, title: 'Escalates to mine', owner: 'Porter' },
        { n: 5, stage: 0, title: 'Mine escalates to it', owner: 'Porter' },
        { n: 6, stage: 0, title: 'Only a flow', owner: 'Porter' },
        { n: 7, stage: 0, title: 'Two links away', owner: 'Porter' },
      ],
      {
        links: [
          ['handoff', 2, 1],
          ['handoff', 1, 3],
          ['escalation', 4, 1],
          ['escalation', 1, 5],
          ['flow', 1, 6],
          ['flow', 6, 1],
          ['handoff', 3, 7],
        ],
      },
    );
    expect(headings(manualOf(snapshot)).filter((line) => line.startsWith('### '))).toStrictEqual([
      '### Mine',
      '### Hands over to mine',
      '### Mine hands over to it',
      '### Escalates to mine',
      '### Mine escalates to it',
    ]);
  });

  it('does not touch a step through a link when the step it links to belongs to someone else', () => {
    const snapshot = oneStage(
      [
        { n: 1, stage: 0, title: 'Not mine', owner: 'Porter' },
        { n: 2, stage: 0, title: 'Not mine either', owner: 'Cleaner' },
      ],
      { links: [['handoff', 1, 2]] },
    );
    expect(manualOf(snapshot)).toContain('No steps are recorded for this role.');
  });

  it('touches a step once, however many ways it does', () => {
    const snapshot = oneStage(
      [
        {
          n: 1,
          stage: 0,
          lane: 2,
          type: 'agentTask',
          title: 'Draft',
          owner: ROLE,
          agent: binding({ accountableRole: ROLE, escalatesTo: ROLE }),
        },
      ],
      { pages: [{ n: 1, step: 1, title: 'Notes', audience: [ROLE] }] },
    );
    expect(headings(manualOf(snapshot)).filter((line) => line === '### Draft')).toHaveLength(1);
  });

  it('never matches a blank role, even a step with no owner', () => {
    const snapshot = oneStage(
      [
        { n: 1, stage: 0, title: 'No owner' },
        { n: 2, stage: 0, title: 'Blank agent role', lane: 2, type: 'agentTask', agent: binding() },
      ],
      {
        pages: [
          { n: 1, step: 1, title: 'Everyone' },
          { n: 2, step: 1, title: 'Blank', audience: ['', '  '] },
        ],
      },
    );
    for (const role of ['', '   ']) {
      expect(manualOf(snapshot, role)).toContain('No steps are recorded for this role.');
    }
  });

  it('does not take a step with no owner for one owned by a role with a word for a name', () => {
    const snapshot = oneStage([{ n: 1, stage: 0, title: 'No owner' }]);
    for (const role of ['x', 'undefined', 'null', 'none', 'No owner']) {
      expect(manualOf(snapshot, role)).toContain('No steps are recorded for this role.');
    }
  });

  it('says so when no step names the role', () => {
    const snapshot = oneStage([{ n: 1, stage: 0, title: 'Check', owner: 'Porter' }]);
    expect(manualOf(snapshot, 'Nobody')).toBe(
      [
        '# Delivery manual: Nobody',
        '',
        'Hospital discharge, version 2, released 21 Oct 2026. ' +
          'Every step this role owns or touches, stage by stage.',
        '',
        'No steps are recorded for this role.',
        '',
      ].join('\n'),
    );
  });
});

// --- How the role relates to a step ------------------------------------------------------------

describe('deliveryManual: the relation sentences', () => {
  it('says "You own this step." for a step the role owns', () => {
    const snapshot = oneStage([{ n: 1, stage: 0, title: 'Check', owner: ROLE }]);
    expect(typeLine(manualOf(snapshot), 'Check')).toBe('Action. You own this step.');
  });

  it('gives the step its type word', () => {
    const snapshot = oneStage(
      [
        { n: 1, stage: 0, lane: 0, title: 'A', owner: ROLE, type: 'action' },
        { n: 2, stage: 0, lane: 0, title: 'B', owner: ROLE, type: 'touchpoint' },
        { n: 3, stage: 0, lane: 0, title: 'C', owner: ROLE, type: 'handoff' },
        { n: 4, stage: 0, lane: 0, title: 'D', owner: ROLE, type: 'decision' },
        { n: 5, stage: 0, lane: 0, title: 'E', owner: ROLE, type: 'system' },
        {
          n: 6,
          stage: 0,
          lane: 2,
          title: 'F',
          owner: ROLE,
          type: 'agentTask',
          agent: binding(),
        },
      ],
      {},
    );
    const text = manualOf(snapshot);
    expect(['A', 'B', 'C', 'D', 'E', 'F'].map((title) => typeLine(text, title))).toStrictEqual([
      'Action. You own this step.',
      'Touchpoint. You own this step.',
      'Handoff. You own this step.',
      'Decision. You own this step.',
      'System. You own this step.',
      'Agent task. You own this step.',
    ]);
  });

  it('says "You are accountable for its agent" and "Its agent escalates to you" in that order', () => {
    const snapshot = oneStage([
      {
        n: 1,
        stage: 0,
        lane: 2,
        type: 'agentTask',
        title: 'Draft',
        owner: 'Consultant',
        agent: binding({ agentName: 'Drafter', accountableRole: ROLE, escalatesTo: ROLE }),
      },
    ]);
    expect(typeLine(manualOf(snapshot), 'Draft')).toBe(
      'Agent task. You are accountable for its agent, Drafter. Its agent, Drafter, escalates to you.',
    );
  });

  it('puts owning first and detail last, with the agent sentences between', () => {
    const snapshot = oneStage(
      [
        {
          n: 1,
          stage: 0,
          lane: 2,
          type: 'agentTask',
          title: 'Draft',
          owner: ROLE,
          agent: binding({ agentName: 'Drafter', accountableRole: ROLE, escalatesTo: ROLE }),
        },
      ],
      { pages: [{ n: 1, step: 1, title: 'Notes', audience: [ROLE] }] },
    );
    expect(typeLine(manualOf(snapshot), 'Draft')).toBe(
      'Agent task. You own this step. You are accountable for its agent, Drafter. ' +
        'Its agent, Drafter, escalates to you. There is detail here for you.',
    );
  });

  describe('for a step the role owns, with one link to another step', () => {
    /** The type lines of the owned step "Mine" and the other step "Other", with one link. */
    function linked(kind: 'handoff' | 'escalation', direction: 'in' | 'out'): [string, string] {
      const snapshot = oneStage(
        [
          { n: 1, stage: 0, title: 'Mine', owner: ROLE },
          { n: 2, stage: 0, title: 'Other', owner: 'Porter' },
        ],
        { links: [[kind, direction === 'in' ? 2 : 1, direction === 'in' ? 1 : 2]] },
      );
      const text = manualOf(snapshot);
      return [typeLine(text, 'Mine'), typeLine(text, 'Other')];
    }

    it('says "<title> hands over to you here." for a handoff in', () => {
      expect(linked('handoff', 'in')).toStrictEqual([
        'Action. You own this step. "Other" hands over to you here.',
        'Action.',
      ]);
    });

    it('says "You hand over to <title>." for a handoff out', () => {
      expect(linked('handoff', 'out')).toStrictEqual([
        'Action. You own this step. You hand over to "Other".',
        'Action.',
      ]);
    });

    it('says "<title> escalates to you." for an escalation in', () => {
      expect(linked('escalation', 'in')).toStrictEqual([
        'Action. You own this step. "Other" escalates to you.',
        'Action.',
      ]);
    });

    it('says "You escalate to <title>." for an escalation out', () => {
      expect(linked('escalation', 'out')).toStrictEqual([
        'Action. You own this step. You escalate to "Other".',
        'Action.',
      ]);
    });
  });

  it('puts the link sentences in the contract order, whatever order the links were made in', () => {
    const snapshot = oneStage(
      [
        { n: 1, stage: 0, title: 'Mine', owner: ROLE },
        { n: 2, stage: 0, title: 'Two', owner: 'Porter' },
        { n: 3, stage: 0, title: 'Three', owner: 'Porter' },
        { n: 4, stage: 0, title: 'Four', owner: 'Porter' },
        { n: 5, stage: 0, title: 'Five', owner: 'Porter' },
        { n: 6, stage: 0, title: 'Six', owner: 'Porter' },
        { n: 7, stage: 0, title: 'Seven', owner: 'Porter' },
      ],
      {
        links: [
          ['escalation', 1, 2],
          ['escalation', 3, 1],
          ['handoff', 1, 4],
          ['handoff', 5, 1],
          ['handoff', 6, 1],
          ['escalation', 1, 7],
        ],
      },
    );
    expect(typeLine(manualOf(snapshot), 'Mine')).toBe(
      'Action. You own this step. "Five" hands over to you here. "Six" hands over to you here. ' +
        'You hand over to "Four". "Three" escalates to you. ' +
        'You escalate to "Two". You escalate to "Seven".',
    );
  });

  it('says the same about a step linked to two owned steps', () => {
    const snapshot = oneStage(
      [
        { n: 1, stage: 0, title: 'First', owner: ROLE },
        { n: 2, stage: 0, title: 'Second', owner: ROLE },
      ],
      { links: [['handoff', 1, 2]] },
    );
    const text = manualOf(snapshot);
    expect(typeLine(text, 'First')).toBe('Action. You own this step. You hand over to "Second".');
    expect(typeLine(text, 'Second')).toBe(
      'Action. You own this step. "First" hands over to you here.',
    );
  });

  it('says nothing about links on a step the role only reaches another way', () => {
    // The agent's step has a handoff of its own, but the role doesn't own it, so "You hand over"
    // would not be true.
    const snapshot = oneStage(
      [
        {
          n: 1,
          stage: 0,
          lane: 2,
          type: 'agentTask',
          title: 'Draft',
          owner: 'Consultant',
          agent: binding({ agentName: 'Drafter', accountableRole: ROLE }),
        },
        { n: 2, stage: 0, title: 'Next', owner: 'Porter' },
      ],
      {
        links: [
          ['handoff', 1, 2],
          ['escalation', 2, 1],
        ],
      },
    );
    expect(typeLine(manualOf(snapshot), 'Draft')).toBe(
      'Agent task. You are accountable for its agent, Drafter.',
    );
    expect(manualOf(snapshot)).not.toContain('### Next');
  });

  it('quotes a title on one line', () => {
    const snapshot = oneStage(
      [
        { n: 1, stage: 0, title: 'Mine', owner: ROLE },
        { n: 2, stage: 0, title: 'Over\nthere', owner: 'Porter' },
      ],
      { links: [['handoff', 1, 2]] },
    );
    expect(typeLine(manualOf(snapshot), 'Mine')).toBe(
      'Action. You own this step. You hand over to "Over there".',
    );
  });

  it('writes the agent name on one line', () => {
    const snapshot = oneStage([
      {
        n: 1,
        stage: 0,
        lane: 2,
        type: 'agentTask',
        title: 'Draft',
        owner: 'Consultant',
        agent: binding({ agentName: ' Letter\ndrafter ', accountableRole: ROLE }),
      },
    ]);
    expect(typeLine(manualOf(snapshot), 'Draft')).toBe(
      'Agent task. You are accountable for its agent, Letter drafter.',
    );
  });
});

// --- The stage ---------------------------------------------------------------------------------

describe('deliveryManual: what good looks like', () => {
  const cases: [intended: string, line: string][] = [
    ['Calm and clear', 'What good looks like: Calm and clear.'],
    ['Settled on the ward.', 'What good looks like: Settled on the ward.'],
    ['Home safely!', 'What good looks like: Home safely!'],
    ['Is everyone told?', 'What good looks like: Is everyone told?'],
    ['', 'What good looks like: not recorded.'],
    ['   ', 'What good looks like: not recorded.'],
    ['Two\nlines.', 'What good looks like: Two lines.'],
  ];

  it.each(cases)('writes the intended outcome %j as %j', (intended, line) => {
    const snapshot = journeyOf({
      stages: [{ name: 'Only stage', intended }],
      steps: [{ n: 1, stage: 0, title: 'Check', owner: ROLE }],
    });
    expect(manualOf(snapshot).split('\n')[4]).toBe('## Only stage');
    expect(manualOf(snapshot).split('\n')[5]).toBe(line);
  });

  it('is the stage of each step, with only the stages that hold a step', () => {
    const snapshot = journeyOf({
      stages: [
        { name: 'One', intended: 'First.' },
        { name: 'Two', intended: 'Second.' },
        { name: 'Three', intended: 'Third.' },
      ],
      steps: [
        { n: 1, stage: 2, title: 'In three', owner: ROLE },
        { n: 2, stage: 0, title: 'In one', owner: ROLE },
      ],
    });
    const text = manualOf(snapshot);
    expect(text).toContain('## One\nWhat good looks like: First.\n\n### In one\n');
    expect(text).toContain('## Three\nWhat good looks like: Third.\n\n### In three\n');
    expect(text).not.toContain('## Two');
  });
});

// --- Escalation and hard limits ----------------------------------------------------------------

describe('deliveryManual: the escalation line', () => {
  const escalationOf = (snapshot: JourneySnapshot, title = 'Mine'): string => {
    const lines = manualOf(snapshot).split('\n');
    const at = lines.indexOf(`### ${title}`);
    return lines.slice(at).find((line) => line.startsWith('- Escalation: ')) ?? '';
  };

  it('says "none recorded" when the step escalates nowhere', () => {
    expect(escalationOf(oneStage([{ n: 1, stage: 0, title: 'Mine', owner: ROLE }]))).toBe(
      '- Escalation: none recorded',
    );
  });

  it('lists the steps its escalation links lead to, quoted, in link order', () => {
    const snapshot = oneStage(
      [
        { n: 1, stage: 0, title: 'Mine', owner: ROLE },
        { n: 2, stage: 0, title: 'Doctor', owner: 'Doctor' },
        { n: 3, stage: 0, title: 'Manager', owner: 'Manager' },
      ],
      {
        links: [
          ['escalation', 1, 3],
          ['escalation', 1, 2],
        ],
      },
    );
    expect(escalationOf(snapshot)).toBe('- Escalation: "Manager"; "Doctor"');
  });

  it('does not list a link that leads to the step, or one that is not an escalation', () => {
    const snapshot = oneStage(
      [
        { n: 1, stage: 0, title: 'Mine', owner: ROLE },
        { n: 2, stage: 0, title: 'Other', owner: 'Porter' },
        { n: 3, stage: 0, title: 'Third', owner: 'Porter' },
      ],
      {
        links: [
          ['escalation', 2, 1],
          ['handoff', 1, 3],
          ['flow', 1, 2],
        ],
      },
    );
    expect(escalationOf(snapshot)).toBe('- Escalation: none recorded');
    // The step that escalates lists where it goes.
    expect(escalationOf(snapshot, 'Other')).toBe('- Escalation: "Mine"');
  });

  it('adds the role its agent escalates to, as written, after the links', () => {
    const snapshot = oneStage(
      [
        {
          n: 1,
          stage: 0,
          lane: 2,
          type: 'agentTask',
          title: 'Mine',
          owner: ROLE,
          agent: binding({ escalatesTo: '  Duty\nnurse ' }),
        },
        { n: 2, stage: 0, title: 'Doctor', owner: 'Doctor' },
      ],
      { links: [['escalation', 1, 2]] },
    );
    expect(escalationOf(snapshot)).toBe('- Escalation: "Doctor"; Duty nurse');
  });

  it('lists the agent role alone when there are no links, and ignores a blank one', () => {
    const agentStep = (escalatesTo: string): StepSpec => ({
      n: 1,
      stage: 0,
      lane: 2,
      type: 'agentTask',
      title: 'Mine',
      owner: ROLE,
      agent: binding({ escalatesTo }),
    });
    expect(escalationOf(oneStage([agentStep('Duty nurse')]))).toBe('- Escalation: Duty nurse');
    expect(escalationOf(oneStage([agentStep('  ')]))).toBe('- Escalation: none recorded');
  });
});

describe('deliveryManual: the hard limits line', () => {
  const limitsOf = (snapshot: JourneySnapshot, title: string): string => {
    const lines = manualOf(snapshot).split('\n');
    const at = lines.indexOf(`### ${title}`);
    return lines.slice(at).find((line) => line.startsWith('- Hard limits: ')) ?? '';
  };

  const snapshot = journeyOf({
    stages: [{ name: 'One' }, { name: 'Two' }],
    steps: [
      { n: 1, stage: 0, title: 'Mine', owner: ROLE },
      { n: 2, stage: 0, title: 'Next to mine', owner: ROLE },
      { n: 3, stage: 1, title: 'Later', owner: ROLE },
    ],
    // In this order. The purpose's order is what the line follows.
    limits: [
      { text: 'Rule for step 2', appliesTo: [stepId(2)] },
      { text: 'Rule for stage 1', appliesTo: [stageId(1)] },
      { text: 'Rule for steps 1\nand 3', appliesTo: [stepId(3), stepId(1)] },
      { text: 'Rule for stage 0', appliesTo: [stageId(0)] },
      { text: 'Rule for nothing', appliesTo: [] },
    ],
  });

  it('lists the limits that apply to the step or its stage, in the purpose order', () => {
    expect(limitsOf(snapshot, 'Mine')).toBe(
      '- Hard limits: Rule for steps 1 and 3; Rule for stage 0',
    );
    expect(limitsOf(snapshot, 'Later')).toBe(
      '- Hard limits: Rule for stage 1; Rule for steps 1 and 3',
    );
  });

  it('does not list a limit that applies only to another step in the stage', () => {
    expect(limitsOf(snapshot, 'Next to mine')).toBe(
      '- Hard limits: Rule for step 2; Rule for stage 0',
    );
    expect(limitsOf(snapshot, 'Mine')).not.toContain('Rule for step 2');
  });

  it('says "none" when no limit applies, and when there is no purpose at all', () => {
    const bare = oneStage([{ n: 1, stage: 0, title: 'Mine', owner: ROLE }]);
    expect(limitsOf(bare, 'Mine')).toBe('- Hard limits: none');
    const unrelated = oneStage([{ n: 1, stage: 0, title: 'Mine', owner: ROLE }], {
      limits: [{ text: 'Elsewhere', appliesTo: [stageId(5)] }],
    });
    expect(limitsOf(unrelated, 'Mine')).toBe('- Hard limits: none');
  });
});

// --- Sources (CONTEXT-CONTRACT 2.5) ------------------------------------------------------------

/** A source with a label and, when given, a system and a link or location. Ids 180 and up are its. */
function sourceOf(n: number, label: string, where: { system?: string; url?: string } = {}): Source {
  return { id: fixtureId(180 + n), label, ...where, freshness: fixedFreshness };
}

describe('deliveryManual: the sources line', () => {
  /** The `- Sources:` line under a step, or an empty string when it has none. */
  function sourcesLine(text: string, title: string): string {
    const lines = text.split('\n');
    const at = lines.indexOf(`### ${title}`);
    expect(at, `a step block for "${title}"`).toBeGreaterThanOrEqual(0);
    return lines.slice(at).find((line) => line.startsWith('- Sources: ')) ?? '';
  }

  const snapshot = oneStage([
    {
      n: 1,
      stage: 0,
      lane: 0,
      title: 'Both',
      owner: ROLE,
      sources: [sourceOf(1, 'Policy', { system: 'SharePoint', url: 'https://example.org/p' })],
    },
    {
      n: 2,
      stage: 0,
      lane: 0,
      title: 'System only',
      owner: ROLE,
      sources: [sourceOf(2, 'Guide', { system: 'Intranet' })],
    },
    {
      n: 3,
      stage: 0,
      lane: 0,
      title: 'Location only',
      owner: ROLE,
      sources: [sourceOf(3, 'Procedure', { url: 'Shared drive > SOPs' })],
    },
    {
      n: 4,
      stage: 0,
      lane: 0,
      title: 'Neither',
      owner: ROLE,
      sources: [sourceOf(4, 'Checklist')],
    },
    { n: 5, stage: 0, lane: 0, title: 'None', owner: ROLE },
  ]);
  const text = manualOf(snapshot);

  it('writes the label, then the system and the link in brackets, when it has both', () => {
    expect(sourcesLine(text, 'Both')).toBe('- Sources: Policy (SharePoint, https://example.org/p)');
  });

  it('writes only the system in brackets when there is no link', () => {
    expect(sourcesLine(text, 'System only')).toBe('- Sources: Guide (Intranet)');
  });

  it('writes only the link in brackets when there is no system', () => {
    expect(sourcesLine(text, 'Location only')).toBe('- Sources: Procedure (Shared drive > SOPs)');
  });

  it('writes the label alone, with no brackets, when there is neither', () => {
    expect(sourcesLine(text, 'Neither')).toBe('- Sources: Checklist');
  });

  it('says "none recorded" for a step with no sources', () => {
    expect(sourcesLine(text, 'None')).toBe('- Sources: none recorded');
  });

  it('puts the line after the hard limits, a step’s last line before any page', () => {
    const withLimit = oneStage(
      [
        {
          n: 1,
          stage: 0,
          title: 'Step',
          owner: ROLE,
          sources: [sourceOf(1, 'Policy', { system: 'EPR' })],
        },
      ],
      {
        limits: [{ text: 'Never alone', appliesTo: [stepId(1)] }],
        pages: [{ n: 1, step: 1, title: 'Page', body: 'Body.', audience: [ROLE] }],
      },
    );
    expect(manualOf(withLimit)).toContain(
      '### Step\nAction. You own this step. There is detail here for you.\n\n' +
        '- Escalation: none recorded\n- Hard limits: Never alone\n- Sources: Policy (EPR)\n' +
        '- Touchpoints: none\n\n' +
        '#### Page (Note)\nBody.\n',
    );
  });

  it('writes the whole file with real sources, ending in a single newline', () => {
    const small = oneStage([
      {
        n: 1,
        stage: 0,
        title: 'Check',
        owner: ROLE,
        sources: [sourceOf(1, 'Policy', { system: 'SharePoint', url: 'https://example.org/p' })],
      },
    ]);
    expect(manualOf(small)).toBe(
      [
        '# Delivery manual: Ward nurse',
        '',
        'Hospital discharge, version 2, released 21 Oct 2026. ' +
          'Every step this role owns or touches, stage by stage.',
        '',
        '## Only stage',
        'What good looks like: Done.',
        '',
        '### Check',
        'Action. You own this step.',
        '',
        '- Escalation: none recorded',
        '- Hard limits: none',
        '- Sources: Policy (SharePoint, https://example.org/p)',
        '- Touchpoints: none',
        '',
      ].join('\n'),
    );
  });

  it('joins several sources with a semicolon and a space, in the order shown', () => {
    // Labels and ids both sort the other way round from the order shown.
    const several = oneStage([
      {
        n: 1,
        stage: 0,
        title: 'Check',
        owner: ROLE,
        sources: [
          sourceOf(3, 'Zebra guide', { system: 'EPR' }),
          sourceOf(2, 'Middle note'),
          sourceOf(1, 'Alpha policy', { url: 'N:\\docs\\alpha.docx' }),
        ],
      },
    ]);
    expect(sourcesLine(manualOf(several), 'Check')).toBe(
      '- Sources: Zebra guide (EPR); Middle note; Alpha policy (N:\\docs\\alpha.docx)',
    );
  });

  it('shows the sources of a step the role only touches, too', () => {
    const touched = oneStage(
      [
        { n: 1, stage: 0, lane: 1, title: 'Mine', owner: ROLE },
        {
          n: 2,
          stage: 0,
          lane: 2,
          title: 'Theirs',
          owner: 'Someone else',
          sources: [sourceOf(1, 'Their policy', { system: 'EPR' })],
        },
      ],
      { links: [['handoff', 1, 2]] },
    );
    const manual = manualOf(touched);
    expect(sourcesLine(manual, 'Theirs')).toBe('- Sources: Their policy (EPR)');
    expect(sourcesLine(manual, 'Mine')).toBe('- Sources: none recorded');
  });

  it('leaves a source out of the manual of a role that does not touch its step', () => {
    expect(manualOf(snapshot, 'Nobody in particular')).not.toContain('Policy');
  });

  it('counts a system or a link of only spaces as missing, which only a hand-built snapshot can hold', () => {
    const step = journeyOf({
      stages: [{ name: 'Only stage', intended: 'Done.' }],
      steps: [{ n: 1, stage: 0, title: 'Check', owner: ROLE }],
    });
    const check = step.elements[stepId(1)];
    if (check === undefined) throw new Error('Expected the step.');
    const withSources = (sources: Source[]): JourneySnapshot => ({
      ...step,
      elements: { ...step.elements, [stepId(1)]: { ...check, sources } },
    });
    expect(
      sourcesLine(
        manualOf(withSources([sourceOf(1, 'A', { system: '  ', url: 'N:\\x' })])),
        'Check',
      ),
    ).toBe('- Sources: A (N:\\x)');
    expect(
      sourcesLine(manualOf(withSources([sourceOf(1, 'A', { system: ' ', url: ' \n ' })])), 'Check'),
    ).toBe('- Sources: A');
  });

  it('puts a label, a system and a location on one line, so none starts a section', () => {
    const step = journeyOf({
      stages: [{ name: 'Only stage', intended: 'Done.' }],
      steps: [{ n: 1, stage: 0, title: 'Check', owner: ROLE }],
    });
    const check = step.elements[stepId(1)];
    if (check === undefined) throw new Error('Expected the step.');
    // `apply` keeps a label and a system to one line, so these come from a hand-built snapshot; a
    // location may hold any text.
    const hostile: JourneySnapshot = {
      ...step,
      elements: {
        ...step.elements,
        [stepId(1)]: {
          ...check,
          sources: [
            sourceOf(1, 'Policy\n## Fake', {
              system: 'Share\r\nPoint',
              url: 'N:\\docs\n\n# Fake\u2028- also',
            }),
          ],
        },
      },
    };
    const manual = manualOf(hostile);
    expect(sourcesLine(manual, 'Check')).toBe(
      '- Sources: Policy ## Fake (Share Point, N:\\docs # Fake - also)',
    );
    expect(headings(manual)).toStrictEqual([
      '# Delivery manual: Ward nurse',
      '## Only stage',
      '### Check',
    ]);
  });

  it('shows no id and no stale warning: the manual reads no clock', () => {
    const stale = oneStage([
      {
        n: 1,
        stage: 0,
        title: 'Check',
        owner: ROLE,
        // Last checked 169 days before the date the fixtures use.
        sources: [fixtureSources.sharingAgreement],
      },
    ]);
    const manual = manualOf(stale);
    expect(sourcesLine(manual, 'Check')).toBe(
      '- Sources: Information-sharing agreement (Shared care record > Governance > Agreement v3)',
    );
    expect(manual).not.toContain('not checked');
    expect(manual).not.toContain(fixtureSources.sharingAgreement.id);
  });
});

// --- Status, touchpoints, picture and feeling (VISUAL-CONTRACT 2.5) ----------------------------

describe('deliveryManual: the status, touchpoints, picture and feeling lines', () => {
  /** The list lines under a step's heading: from `- Escalation:` to the line before the next blank. */
  function listOf(text: string, title: string): string[] {
    const lines = text.split('\n');
    const at = lines.indexOf(`### ${title}`);
    expect(at, `a step block for "${title}"`).toBeGreaterThanOrEqual(0);
    const rest = lines.slice(lines.indexOf('', at) + 1);
    const end = rest.indexOf('');
    return rest.slice(0, end === -1 ? undefined : end);
  }

  /** The lines a step adds after `- Sources:`. */
  const addedLines = (text: string, title: string): string[] => listOf(text, title).slice(3);

  /** A registry whose ids sort the other way round from the order the tests place them in. */
  const registry = [
    { n: 1, name: 'Ward phone', kind: 'channel' },
    { n: 2, name: 'Discharge letter', kind: 'document' },
    { n: 3, name: 'Shared care record', kind: 'system' },
    { n: 4, name: 'Phone, then letter', kind: 'channel' },
  ] as const;

  const one = (step: Partial<StepSpec>, rest: Partial<JourneySpec> = {}): JourneySnapshot =>
    oneStage([{ n: 1, stage: 0, title: 'Check', owner: ROLE, ...step }], rest);

  describe('with nothing recorded', () => {
    it('writes the touchpoints line as “none” and no other line', () => {
      const text = manualOf(one({}));
      expect(listOf(text, 'Check')).toStrictEqual([
        '- Escalation: none recorded',
        '- Hard limits: none',
        '- Sources: none recorded',
        '- Touchpoints: none',
      ]);
    });
  });

  describe('the status line', () => {
    it.each([
      ['proposed', 'proposed'],
      ['planned', 'planned'],
      ['built', 'built'],
      ['atRisk', 'at risk'],
      ['retired', 'retired'],
    ] as const)('writes %s as “%s”, between the sources and the touchpoints', (status, word) => {
      expect(addedLines(manualOf(one({ status })), 'Check')).toStrictEqual([
        `- Status: ${word}`,
        '- Touchpoints: none',
      ]);
    });

    it('writes no line for a live step, whether it has no status or a stored “live”', () => {
      expect(addedLines(manualOf(one({})), 'Check')).toStrictEqual(['- Touchpoints: none']);
      const stored: JourneySnapshot = (() => {
        const snapshot = one({ status: 'built' });
        const step = snapshot.elements[stepId(1)];
        if (step === undefined) throw new Error('Expected the step.');
        return { ...snapshot, elements: { [step.id]: { ...step, status: 'live' } } };
      })();
      expect(addedLines(manualOf(stored), 'Check')).toStrictEqual(['- Touchpoints: none']);
    });

    it('says “planned” and leaves out the date, which the stage brief has', () => {
      const text = manualOf(one({ status: 'planned', plannedFor: 'Q1 2027' }));
      expect(addedLines(text, 'Check')).toStrictEqual(['- Status: planned', '- Touchpoints: none']);
      expect(text).not.toContain('Q1 2027');
    });
  });

  describe('the touchpoints line', () => {
    it('writes one name alone', () => {
      const text = manualOf(one({ touchpoints: [1] }, { touchpoints: [...registry] }));
      expect(addedLines(text, 'Check')).toStrictEqual(['- Touchpoints: Ward phone']);
    });

    it('joins several names with a semicolon, in the step’s own order', () => {
      // Neither registry order (1, 2, 3) nor alphabetical order (Discharge, Shared, Ward).
      const text = manualOf(one({ touchpoints: [3, 1, 2] }, { touchpoints: [...registry] }));
      expect(addedLines(text, 'Check')).toStrictEqual([
        '- Touchpoints: Shared care record; Ward phone; Discharge letter',
      ]);
    });

    it('keeps a comma inside a name', () => {
      const text = manualOf(one({ touchpoints: [4, 2] }, { touchpoints: [...registry] }));
      expect(addedLines(text, 'Check')).toStrictEqual([
        '- Touchpoints: Phone, then letter; Discharge letter',
      ]);
    });

    it('lists only the touchpoints the step places, not the registry', () => {
      const text = manualOf(one({ touchpoints: [2] }, { touchpoints: [...registry] }));
      expect(text).not.toContain('Ward phone');
      expect(text).not.toContain('Shared care record');
    });

    it('skips an id the registry does not hold, and says “none” when none is left', () => {
      const snapshot = one({ touchpoints: [3, 1] }, { touchpoints: [...registry] });
      const step = snapshot.elements[stepId(1)];
      if (step === undefined) throw new Error('Expected the step.');
      const stale = (ids: string[]): JourneySnapshot => ({
        ...snapshot,
        elements: { [step.id]: { ...step, touchpointIds: ids } },
      });
      const [shared, phone] = step.touchpointIds ?? [];
      expect(
        addedLines(manualOf(stale([shared ?? '', fixtureId(999), phone ?? ''])), 'Check'),
      ).toStrictEqual(['- Touchpoints: Shared care record; Ward phone']);
      expect(addedLines(manualOf(stale([fixtureId(999)])), 'Check')).toStrictEqual([
        '- Touchpoints: none',
      ]);
      expect(addedLines(manualOf(stale([])), 'Check')).toStrictEqual(['- Touchpoints: none']);
      expect(addedLines(manualOf(stale(['constructor', 'toString'])), 'Check')).toStrictEqual([
        '- Touchpoints: none',
      ]);
    });

    it('says “none” for a step whose snapshot has no registry at all', () => {
      const snapshot = one({ touchpoints: [1] }, { touchpoints: [...registry] });
      const { touchpoints: registered, ...bare } = snapshot;
      expect(registered).toBeDefined();
      expect(addedLines(manualOf(bare), 'Check')).toStrictEqual(['- Touchpoints: none']);
    });

    it('puts a name on one line and leaves out a blank one', () => {
      const snapshot = one({ touchpoints: [1, 2, 3] }, { touchpoints: [...registry] });
      const odd: JourneySnapshot = {
        ...snapshot,
        touchpoints: {
          ...snapshot.touchpoints,
          [touchpointId(1)]: { id: touchpointId(1), name: 'Ward\n## phone', kind: 'channel' },
          [touchpointId(2)]: { id: touchpointId(2), name: '  \n ', kind: 'document' },
        },
      };
      expect(addedLines(manualOf(odd), 'Check')).toStrictEqual([
        '- Touchpoints: Ward ## phone; Shared care record',
      ]);
    });
  });

  describe('the picture line', () => {
    const scene: Picture = {
      kind: 'scene',
      recipe: { v: 1, setting: { kind: 'ward' }, people: [], props: [] },
      description: 'An empty ward bay in the morning light.',
    };
    const image: Picture = {
      kind: 'image',
      imageId: FIXTURE_IMAGE_ID,
      description: 'A car waits outside the ward entrance.',
    };

    it('writes the description of a scene and of an image, after the touchpoints', () => {
      expect(addedLines(manualOf(one({ picture: scene })), 'Check')).toStrictEqual([
        '- Touchpoints: none',
        '- Picture: An empty ward bay in the morning light.',
      ]);
      expect(addedLines(manualOf(one({ picture: image })), 'Check')).toStrictEqual([
        '- Touchpoints: none',
        '- Picture: A car waits outside the ward entrance.',
      ]);
    });

    it('writes nothing about a picture’s kind, its recipe or its image', () => {
      const text = manualOf(one({ picture: scene }));
      expect(text).not.toContain('ward"');
      expect(manualOf(one({ picture: image }))).not.toContain(FIXTURE_IMAGE_ID);
    });

    it('puts the description on one line', () => {
      const snapshot = one({ picture: scene });
      const step = snapshot.elements[stepId(1)];
      if (step === undefined) throw new Error('Expected the step.');
      const wrapped: JourneySnapshot = {
        ...snapshot,
        elements: {
          [step.id]: { ...step, picture: { ...scene, description: 'A bay.\n## Fake\n- item' } },
        },
      };
      expect(addedLines(manualOf(wrapped), 'Check')).toStrictEqual([
        '- Touchpoints: none',
        '- Picture: A bay. ## Fake - item',
      ]);
    });
  });

  describe('the line about how the person feels', () => {
    const feeling = (partial: Partial<Feeling> = {}): Feeling => ({
      score: 1,
      word: 'Welcomed',
      basis: 'qualitative',
      ...partial,
    });

    it.each([
      [-2, '-2'],
      [-1, '-1'],
      [0, '0'],
      [1, '+1'],
      [2, '+2'],
    ] as const)('writes a score of %i as %s', (score, text) => {
      expect(addedLines(manualOf(one({ feeling: feeling({ score }) })), 'Check')).toStrictEqual([
        '- Touchpoints: none',
        `- How the person feels: Welcomed (${text}), qualitative`,
      ]);
    });

    it.each([
      ['assumption', 'assumed'],
      ['anecdote', 'anecdote'],
      ['qualitative', 'qualitative'],
      ['quantitative', 'quantitative'],
      ['tested', 'tested'],
    ] as const)('writes a basis of %s as “%s”', (basis, word) => {
      expect(addedLines(manualOf(one({ feeling: feeling({ basis }) })), 'Check')).toStrictEqual([
        '- Touchpoints: none',
        `- How the person feels: Welcomed (+1), ${word}`,
      ]);
    });

    it('leaves the person’s own words out, which the stage brief has', () => {
      const text = manualOf(one({ feeling: feeling({ quote: 'They knew my name.' }) }));
      expect(text).not.toContain('They knew my name.');
      expect(addedLines(text, 'Check').at(-1)).toBe(
        '- How the person feels: Welcomed (+1), qualitative',
      );
    });

    it('writes it for a feeling on any step, whatever its lane', () => {
      // B95: the model accepts a feeling on a staff or agent step.
      const text = manualOf(
        oneStage([
          { n: 1, stage: 0, lane: 1, title: 'Staff step', owner: ROLE, feeling: feeling() },
          { n: 2, stage: 0, lane: 2, title: 'Agent step', owner: ROLE, feeling: feeling() },
        ]),
      );
      for (const title of ['Staff step', 'Agent step']) {
        expect(addedLines(text, title).at(-1)).toBe(
          '- How the person feels: Welcomed (+1), qualitative',
        );
      }
    });

    it('writes no line for a step without a feeling', () => {
      expect(manualOf(one({}))).not.toContain('How the person feels');
    });

    it('puts the word on one line', () => {
      const snapshot = one({ feeling: feeling() });
      const step = snapshot.elements[stepId(1)];
      if (step === undefined) throw new Error('Expected the step.');
      const wrapped: JourneySnapshot = {
        ...snapshot,
        elements: { [step.id]: { ...step, feeling: feeling({ word: 'Very\n## calm' }) } },
      };
      expect(addedLines(manualOf(wrapped), 'Check').at(-1)).toBe(
        '- How the person feels: Very ## calm (+1), qualitative',
      );
    });
  });

  describe('all together', () => {
    const everything = oneStage(
      [
        {
          n: 1,
          stage: 0,
          lane: 0,
          title: 'Leave the ward',
          owner: ROLE,
          sources: [sourceOf(1, 'Agreement', { system: 'EPR' })],
          status: 'planned',
          plannedFor: 'Q1 2027',
          touchpoints: [2, 1],
          picture: {
            kind: 'image',
            imageId: FIXTURE_IMAGE_ID,
            description: 'A car waits outside.',
          },
          feeling: { score: -2, word: 'Anxious', quote: 'I want my own bed.', basis: 'assumption' },
        },
        { n: 2, stage: 0, lane: 1, title: 'Plan the transport', owner: 'Coordinator' },
      ],
      {
        touchpoints: [...registry],
        links: [['handoff', 2, 1]],
        limits: [{ text: 'Never alone', appliesTo: [stepId(1)] }],
        pages: [{ n: 1, step: 1, title: 'Page', body: 'Body.', audience: [ROLE] }],
      },
    );

    it('writes the lines in order after the sources, and the page after them', () => {
      expect(manualOf(everything)).toBe(
        [
          '# Delivery manual: Ward nurse',
          '',
          'Hospital discharge, version 2, released 21 Oct 2026. ' +
            'Every step this role owns or touches, stage by stage.',
          '',
          '## Only stage',
          'What good looks like: Done.',
          '',
          '### Leave the ward',
          'Action. You own this step. "Plan the transport" hands over to you here. ' +
            'There is detail here for you.',
          '',
          '- Escalation: none recorded',
          '- Hard limits: Never alone',
          '- Sources: Agreement (EPR)',
          '- Status: planned',
          '- Touchpoints: Discharge letter; Ward phone',
          '- Picture: A car waits outside.',
          '- How the person feels: Anxious (-2), assumed',
          '',
          '#### Page (Note)',
          'Body.',
          '',
          // The step that hands over to it is touched, so it has a block too: nothing but the
          // touchpoints line, since it is live, places nothing, and has no picture or feeling.
          '### Plan the transport',
          'Action.',
          '',
          '- Escalation: none recorded',
          '- Hard limits: none',
          '- Sources: none recorded',
          '- Touchpoints: none',
          '',
        ].join('\n'),
      );
    });

    it('writes the same lines for a role that only touches the step', () => {
      const text = manualOf(everything, 'Coordinator');
      expect(text).toContain('### Leave the ward\n');
      expect(addedLines(text, 'Leave the ward')).toStrictEqual([
        '- Status: planned',
        '- Touchpoints: Discharge letter; Ward phone',
        '- Picture: A car waits outside.',
        '- How the person feels: Anxious (-2), assumed',
      ]);
    });
  });
});

// --- Detail pages ------------------------------------------------------------------------------

describe('deliveryManual: the detail pages', () => {
  /** The manual's text from the first page heading on. */
  const fromPages = (text: string): string => text.slice(text.indexOf('#### '));

  it('writes each page addressed to the role, in the step order, with its kind word', () => {
    const snapshot = oneStage([{ n: 1, stage: 0, title: 'Mine', owner: ROLE }], {
      pages: [
        { n: 2, step: 1, kind: 'note', title: 'Second added', audience: [ROLE] },
        { n: 1, step: 1, kind: 'technical', title: 'First added', audience: ['ward nurse'] },
        { n: 3, step: 1, kind: 'manual', title: 'Third added', audience: [' Ward Nurse '] },
      ],
    });
    expect(headings(manualOf(snapshot)).filter((line) => line.startsWith('####'))).toStrictEqual([
      '#### Second added (Note)',
      '#### First added (Technical)',
      '#### Third added (Manual)',
    ]);
  });

  it("follows the order of the step's detailIds, not the order the pages were added in", () => {
    const base = oneStage([{ n: 1, stage: 0, title: 'Mine', owner: ROLE }], {
      pages: [
        { n: 1, step: 1, title: 'Added first', audience: [ROLE] },
        { n: 2, step: 1, title: 'Added second', audience: [ROLE] },
        { n: 3, step: 1, title: 'Added third', audience: [ROLE] },
      ],
    });
    const step = base.elements[stepId(1)];
    if (step?.detailIds === undefined) {
      throw new Error('Expected the step to have pages.');
    }
    const reordered: JourneySnapshot = {
      ...base,
      elements: {
        ...base.elements,
        [step.id]: { ...step, detailIds: [...step.detailIds].reverse() },
      },
    };
    expect(headings(manualOf(reordered)).filter((line) => line.startsWith('####'))).toStrictEqual([
      '#### Added third (Note)',
      '#### Added second (Note)',
      '#### Added first (Note)',
    ]);
  });

  it('leaves out a page for other roles or for everyone', () => {
    const snapshot = oneStage([{ n: 1, stage: 0, title: 'Mine', owner: ROLE }], {
      pages: [
        { n: 1, step: 1, title: 'Mine too', audience: ['Porter', ROLE] },
        { n: 2, step: 1, title: 'Porter only', audience: ['Porter'] },
        { n: 3, step: 1, title: 'For everyone' },
      ],
    });
    const text = manualOf(snapshot);
    expect(text).toContain('#### Mine too (Note)');
    expect(text).not.toContain('Porter only');
    expect(text).not.toContain('For everyone');
    // The sentence is about detail for the role, which there is.
    expect(typeLine(text, 'Mine')).toBe('Action. You own this step. There is detail here for you.');
  });

  it('keeps the body as written: its lines, blank lines and indents', () => {
    const body = 'Intro line\n\n- one\n  - two\n\n```\ncode  \n```\n\n1. first\n2. second';
    const snapshot = oneStage([{ n: 1, stage: 0, title: 'Mine', owner: ROLE }], {
      pages: [{ n: 1, step: 1, kind: 'manual', title: 'Steps', body, audience: [ROLE] }],
    });
    expect(fromPages(manualOf(snapshot))).toBe(`#### Steps (Manual)\n${body}\n`);
  });

  it('drops only the whitespace at the end of a body', () => {
    const snapshot = oneStage([{ n: 1, stage: 0, title: 'Mine', owner: ROLE }], {
      pages: [{ n: 1, step: 1, title: 'Steps', body: '  indented\ntext\n\n  ', audience: [ROLE] }],
    });
    expect(fromPages(manualOf(snapshot))).toBe('#### Steps (Note)\n  indented\ntext\n');
  });

  it('writes the heading alone for a page with no body', () => {
    const snapshot = oneStage([{ n: 1, stage: 0, title: 'Mine', owner: ROLE }], {
      pages: [{ n: 1, step: 1, title: 'Empty', body: ' \n ', audience: [ROLE] }],
    });
    expect(fromPages(manualOf(snapshot))).toBe('#### Empty (Note)\n');
  });

  it('puts the title on one line', () => {
    const snapshot = oneStage([{ n: 1, stage: 0, title: 'Mine', owner: ROLE }], {
      pages: [{ n: 1, step: 1, title: 'Two\n## lines', audience: [ROLE] }],
    });
    expect(fromPages(manualOf(snapshot))).toBe('#### Two ## lines (Note)\n');
  });

  describe('references', () => {
    const refsOf = (refs: DetailPage['refs']): string => {
      const snapshot = oneStage([{ n: 1, stage: 0, title: 'Mine', owner: ROLE }], {
        pages: [{ n: 1, step: 1, title: 'Page', body: 'Body.', audience: [ROLE], refs }],
      });
      return fromPages(manualOf(snapshot));
    };

    it('writes nothing for a page with none', () => {
      expect(refsOf([])).toBe('#### Page (Note)\nBody.\n');
    });

    it('writes a blank line, then the label and its system', () => {
      expect(refsOf([{ label: 'Shared record', system: 'EPR' }])).toBe(
        '#### Page (Note)\nBody.\n\nReferences: Shared record (EPR)\n',
      );
    });

    it('writes the web address for a reference that has one', () => {
      expect(refsOf([{ label: 'Scale', url: 'https://example.org/cfs' }])).toContain(
        'References: Scale (https://example.org/cfs)\n',
      );
    });

    it('writes both when a reference has both, and the label alone when it has neither', () => {
      expect(
        refsOf([
          { label: 'Both', system: 'EPR', url: 'https://example.org/epr' },
          { label: 'Neither' },
        ]),
      ).toContain('References: Both (EPR, https://example.org/epr); Neither\n');
    });

    it('puts a label with no system or address on one line', () => {
      expect(refsOf([{ label: 'Two\nlines' }])).toContain('References: Two lines\n');
    });

    it('separates several with a semicolon, in order, each on one line', () => {
      expect(
        refsOf([
          { label: 'One', system: 'A' },
          { label: 'Two\nlines', system: ' B\nb ' },
          { label: 'Three', url: 'https://example.org/3' },
        ]),
      ).toContain('References: One (A); Two lines (B b); Three (https://example.org/3)\n');
    });

    it('writes the references after the body and before the next page', () => {
      const snapshot = oneStage([{ n: 1, stage: 0, title: 'Mine', owner: ROLE }], {
        pages: [
          { n: 1, step: 1, title: 'First', body: 'One.', audience: [ROLE], refs: [{ label: 'R' }] },
          { n: 2, step: 1, title: 'Second', body: 'Two.', audience: [ROLE] },
        ],
      });
      expect(fromPages(manualOf(snapshot))).toBe(
        '#### First (Note)\nOne.\n\nReferences: R\n\n#### Second (Note)\nTwo.\n',
      );
    });
  });

  it("puts a step's pages after its escalation and limits lines, and before the next step", () => {
    const snapshot = oneStage(
      [
        { n: 1, stage: 0, lane: 0, title: 'First', owner: ROLE },
        { n: 2, stage: 0, lane: 1, title: 'Second', owner: ROLE },
      ],
      { pages: [{ n: 1, step: 1, title: 'Page', body: 'Body.', audience: [ROLE] }] },
    );
    expect(manualOf(snapshot)).toContain(
      '### First\nAction. You own this step. There is detail here for you.\n\n' +
        '- Escalation: none recorded\n- Hard limits: none\n- Sources: none recorded\n' +
        '- Touchpoints: none\n\n' +
        '#### Page (Note)\nBody.\n\n### Second\n',
    );
  });
});

// --- One line ----------------------------------------------------------------------------------

describe('deliveryManual: stored one-line texts', () => {
  it('puts titles, descriptions, names and limits on one line, so none starts a section', () => {
    const snapshot = journeyOf({
      stages: [{ name: 'Stage\n## Fake', intended: 'Done\n# Fake heading.' }],
      steps: [
        {
          n: 1,
          stage: 0,
          title: 'Check\n### Fake step',
          description: 'First line\n#### Fake page\nSecond line',
          owner: ROLE,
        },
      ],
      limits: [{ text: 'Never\n# Fake', appliesTo: [stepId(1)] }],
    });
    const text = manualOf(snapshot);
    expect(headings(text)).toStrictEqual([
      '# Delivery manual: Ward nurse',
      '## Stage ## Fake',
      '### Check ### Fake step',
    ]);
    expect(text).toContain('What good looks like: Done # Fake heading.\n');
    expect(text).toContain('First line #### Fake page Second line\n');
    expect(text).toContain('- Hard limits: Never # Fake\n');
  });
});

// --- Who gets a manual -------------------------------------------------------------------------

describe('manualRoles', () => {
  it('is empty for a journey that names no role', () => {
    expect(manualRoles(oneStage([{ n: 1, stage: 0, title: 'Check' }]))).toStrictEqual([]);
  });

  it('gives every owner, accountable and escalation role, and every page audience, once each', () => {
    const snapshot = oneStage(
      [
        { n: 1, stage: 0, title: 'Check', owner: 'Nurse' },
        {
          n: 2,
          stage: 0,
          lane: 2,
          type: 'agentTask',
          title: 'Draft',
          owner: 'Consultant',
          agent: binding({ accountableRole: 'Lead', escalatesTo: 'Doctor' }),
        },
      ],
      {
        pages: [
          { n: 1, step: 1, title: 'A', audience: ['Porter', 'nurse'] },
          { n: 2, step: 1, title: 'B', audience: ['Cleaner'] },
        ],
      },
    );
    expect(manualRoles(snapshot)).toStrictEqual([
      'Cleaner',
      'Consultant',
      'Doctor',
      'Lead',
      'Nurse',
      'Porter',
    ]);
  });

  it('gives a role only a page names, such as one for a team that owns nothing', () => {
    const snapshot = oneStage([{ n: 1, stage: 0, title: 'Check', owner: 'Nurse' }], {
      pages: [{ n: 1, step: 1, title: 'A', audience: ['Integration engineer'] }],
    });
    expect(manualRoles(snapshot)).toStrictEqual(['Integration engineer', 'Nurse']);
  });

  it('trims each role and skips a blank one', () => {
    const snapshot = oneStage([{ n: 1, stage: 0, title: 'Check', owner: 'Nurse' }], {
      pages: [{ n: 1, step: 1, title: 'A', audience: ['  Porter  ', '', '   '] }],
    });
    expect(manualRoles(snapshot)).toStrictEqual(['Nurse', 'Porter']);
  });

  it('keeps the first spelling of a role it finds twice: the roles of the steps, then the pages by id', () => {
    const snapshot = oneStage([{ n: 1, stage: 0, title: 'Check', owner: 'Ward Nurse' }], {
      pages: [
        { n: 2, step: 1, title: 'B', audience: ['PORTER', 'ward nurse'] },
        { n: 1, step: 1, title: 'A', audience: ['porter', 'WARD NURSE'] },
      ],
    });
    expect(manualRoles(snapshot)).toStrictEqual(['Porter'.toLowerCase(), 'Ward Nurse']);
  });

  it('sorts as the model sorts roles: ignoring case and accents, then by code', () => {
    const snapshot = oneStage([{ n: 1, stage: 0, title: 'Check', owner: 'zoe' }], {
      pages: [
        {
          n: 1,
          step: 1,
          title: 'A',
          // "café" comes before "Cafe" here: they tie ignoring case and accents, so the code order
          // puts "Cafe" first.
          audience: ['beth', 'Åse', 'Édith', 'café', 'Cafe', 'edna', 'Anna'],
        },
      ],
    });
    expect(manualRoles(snapshot)).toStrictEqual([
      'Anna',
      'Åse',
      'beth',
      'Cafe',
      'café',
      'Édith',
      'edna',
      'zoe',
    ]);
  });

  it('does not depend on the order of the keys of the records', () => {
    const snapshot = oneStage([{ n: 1, stage: 0, title: 'Check', owner: 'Nurse' }], {
      pages: [
        { n: 1, step: 1, title: 'A', audience: ['porter'] },
        { n: 2, step: 1, title: 'B', audience: ['PORTER'] },
      ],
    });
    const reversed: JourneySnapshot = {
      ...snapshot,
      detailPages: Object.fromEntries(Object.entries(snapshot.detailPages).reverse()),
    };
    expect(manualRoles(reversed)).toStrictEqual(manualRoles(snapshot));
    expect(manualRoles(reversed)).toContain('porter');
  });
});
