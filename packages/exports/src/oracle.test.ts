import { sourcedJourneySnapshot } from '@journeymapper/model/testing';
import { describe, expect, it } from 'vitest';

import { exportVersion } from './export.js';
import { deliveryManual, manualRoles } from './manual.js';
import { stageSkill } from './skill.js';
import { NO_RECORDS, seedState, stateOf, versionOf } from './test-kit.js';

// The oracles: delivery manuals written out by hand from reading the frailty seed
// (seed/src/frailty.ts), the version released at 17 Oct 2026, then compared with what
// `deliveryManual` writes. Nothing here was copied from the code's output.

const { state, frailty } = seedState();
const records = state.journeys[frailty.journeyId]?.records ?? { evidence: {}, metrics: {} };

const manual = (role: string): string => deliveryManual(frailty, records, role).text;

describe('the Digital lead manual (the oracle of DEPTH-CONTRACT 8)', () => {
  // How the seed gives this manual its content:
  //  - Digital lead owns one step of this journey, "Open the shared care record" (Access care, Data
  //    lane, a System). No agent names the role as accountable or as its escalation (those are
  //    Clinical lead, Duty nurse and Frailty nurse). The step has a flow link out, to "Take the first
  //    call", and no handoff or escalation link, so no other step is touched and there is no link
  //    sentence. It has no agent, so its escalation is "none recorded".
  //  - The technical page "How the shared care record connects" is on that step and is addressed
  //    to Digital lead and Integration engineer, so the step also says "There is detail here for
  //    you", and the page is written under it, body as written, with its two references (each
  //    has a label and a system).
  //  - Hard limits come in the purpose's order. "An agent never makes a clinical decision" applies
  //    to four other steps, so not here. "A person can always ask to speak to a person" applies to
  //    "Take the first call" and to the Access care stage, which this step is in. "Information is
  //    shared only with the people involved in the person’s care" applies to this step itself.
  //  - The seed gives this step no source (its sources are on other steps), so it ends in
  //    "Sources: none recorded".
  //  - Access care's intended outcome ends in a full stop, so it gets no second one.
  const expected = [
    '# Delivery manual: Digital lead',
    '',
    'Frailty pathway, end to end (demo), version 1, released 17 Oct 2026. ' +
      'Every step this role owns or touches, stage by stage.',
    '',
    '## Access care',
    'What good looks like: A person with a worry reaches the right help quickly and only has to tell their story once.',
    '',
    '### Open the shared care record',
    'System. You own this step. There is detail here for you.',
    'Whoever takes the call sees notes from every service in one place.',
    '',
    '- Escalation: none recorded',
    '- Hard limits: A person can always ask to speak to a person; ' +
      'Information is shared only with the people involved in the person’s care',
    '- Sources: none recorded',
    '',
    '#### How the shared care record connects (Technical)',
    'The shared care record gives whoever answers the call one view of notes from the surgery, ' +
      'the community nurses and the hospital.',
    '',
    '- Call handlers can read the record but not change it.',
    '- Each service sends its updates every night.',
    '- Every time someone opens a record, it is logged against their name.',
    '',
    'References: Shared care record (Shared care record (demo)); ' +
      'Frailty register export (Frailty register (demo))',
    '',
  ].join('\n');

  it('is exactly the manual written by hand', () => {
    expect(manual('Digital lead')).toBe(expected);
  });

  it('is the file at manuals/digital-lead.md', () => {
    const file = deliveryManual(frailty, records, 'Digital lead');
    expect(file.path).toBe('manuals/digital-lead.md');
    expect(file.kind).toBe('manual');
    expect(file.title).toBe('Delivery manual: Digital lead');
  });

  it('is what the export of the version holds', () => {
    const result = exportVersion(state, frailty.id);
    if (!result.ok) {
      throw new Error(result.error.message);
    }
    expect(result.files.find((file) => file.path === 'manuals/digital-lead.md')?.text).toBe(
      expected,
    );
  });
});

describe('the Duty nurse manual', () => {
  // A second oracle, for a role whose manual has a link sentence and an agent that escalates to it,
  // which the Digital lead's has not.
  //  - Duty nurse owns "Decide how urgent it is" (Access care, Backstage, a Decision) and "Hand over
  //    to the rapid response team" (Manage change, Backstage, a Handoff).
  //  - The Intake assistant, on "Draft the call summary" (Access care, AI agents), escalates to
  //    Duty nurse, and an escalation link leads from that step to "Decide how urgent it is". So the
  //    owned step says that step escalates to the role. The agent step is touched, and says only
  //    the agent sentence, since the role doesn't own it; Clinical lead is accountable for the
  //    agent. Its escalation line has the link first, then the role its agent escalates to.
  //  - A handoff link leads from "Hand over to the rapid response team" to "Visit the same day"
  //    (Manage change, Frontstage, an Action owned by the Rapid response nurse), which is touched
  //    as a neighbour. Frontstage comes before Backstage, so it is listed first.
  //  - Hard limits: "An agent never makes a clinical decision" names "Decide how urgent it is" and
  //    "Draft the call summary", and "A person can always ask to speak to a person" names the
  //    Access care stage, so both Access care steps have both, in the purpose's order. Nothing
  //    applies in Manage change.
  //  - No detail page is addressed to Duty nurse. "Decide how urgent it is" has one source in the
  //    seed, "Duty nurses’ own triage rules of thumb", with neither a system nor an address, so its
  //    line is the label alone. The other three steps have none, so each says none recorded.
  const expected = [
    '# Delivery manual: Duty nurse',
    '',
    'Frailty pathway, end to end (demo), version 1, released 17 Oct 2026. ' +
      'Every step this role owns or touches, stage by stage.',
    '',
    '## Access care',
    'What good looks like: A person with a worry reaches the right help quickly and only has to tell their story once.',
    '',
    '### Decide how urgent it is',
    'Decision. You own this step. "Draft the call summary" escalates to you.',
    'The duty nurse decides how quickly the person needs to be seen and by whom.',
    '',
    '- Escalation: none recorded',
    '- Hard limits: An agent never makes a clinical decision; A person can always ask to speak to a person',
    '- Sources: Duty nurses’ own triage rules of thumb',
    '',
    '### Draft the call summary',
    'Agent task. Its agent, Intake assistant, escalates to you.',
    'The assistant drafts a short summary of the call for the duty nurse to read and correct.',
    '',
    '- Escalation: "Decide how urgent it is"; Duty nurse',
    '- Hard limits: An agent never makes a clinical decision; A person can always ask to speak to a person',
    '- Sources: none recorded',
    '',
    '## Manage change',
    'What good looks like: When health or circumstances change, the response is quick and agreed with the person and their family.',
    '',
    '### Visit the same day',
    'Action.',
    'A nurse comes to the person’s home and checks what has changed.',
    '',
    '- Escalation: none recorded',
    '- Hard limits: none',
    '- Sources: none recorded',
    '',
    '### Hand over to the rapid response team',
    'Handoff. You own this step. You hand over to "Visit the same day".',
    'The duty nurse passes a worrying change to the team that can visit the same day.',
    '',
    '- Escalation: none recorded',
    '- Hard limits: none',
    '- Sources: none recorded',
    '',
  ].join('\n');

  it('is exactly the manual written by hand', () => {
    expect(manual('Duty nurse')).toBe(expected);
  });
});

describe('the Practice nurse manual', () => {
  // The seed's first source, by hand. Practice nurse owns one step, "Review who is at risk" (Stay
  // well, Backstage, an Action). No agent names the role, no handoff or escalation link touches
  // the step (its links are flow links), no detail page is addressed to it and no hard limit
  // applies to it or to Stay well. It has one source, "Frailty register guidance for practices",
  // with both a system and an address, which the line gives in brackets.
  const expected = [
    '# Delivery manual: Practice nurse',
    '',
    'Frailty pathway, end to end (demo), version 1, released 17 Oct 2026. ' +
      'Every step this role owns or touches, stage by stage.',
    '',
    '## Stay well',
    'What good looks like: People stay active and independent at home for as long as they can, ' +
      'and someone notices early when that starts to change.',
    '',
    '### Review who is at risk',
    'Action. You own this step.',
    'The practice nurse looks through the frailty list and picks who needs a conversation.',
    '',
    '- Escalation: none recorded',
    '- Hard limits: none',
    '- Sources: Frailty register guidance for practices ' +
      '(Frailty register, https://example.org/frailty-register/guidance)',
    '',
  ].join('\n');

  it('is exactly the manual written by hand', () => {
    expect(manual('Practice nurse')).toBe(expected);
  });
});

describe('the Consultant geriatrician manual', () => {
  // The seed's one stale source, by hand. Consultant geriatrician owns one step, "Decide if they
  // are ready to go home" (Return home, Backstage, a Decision). Its links out are flow links, no
  // agent escalates to the role and no page is addressed to it. "An agent never makes a clinical
  // decision" applies to the step, and no other limit applies to it or to Return home. Its one
  // source, "Local hospital discharge policy", was last checked 150 days before the release, but
  // the manual doesn't say so: only a stage's brief counts days, so the line reads as for any
  // other source.
  const expected = [
    '# Delivery manual: Consultant geriatrician',
    '',
    'Frailty pathway, end to end (demo), version 1, released 17 Oct 2026. ' +
      'Every step this role owns or touches, stage by stage.',
    '',
    '## Return home',
    'What good looks like: The person gets home safely, with help in place before they arrive ' +
      'and a family who knows what happens next.',
    '',
    '### Decide if they are ready to go home',
    'Decision. You own this step.',
    'The geriatrician weighs how the person is doing against what is ready for them at home.',
    '',
    '- Escalation: none recorded',
    '- Hard limits: An agent never makes a clinical decision',
    '- Sources: Local hospital discharge policy ' +
      '(SharePoint, https://example.org/sharepoint/discharge/discharge-policy)',
    '',
  ].join('\n');

  it('is exactly the manual written by hand', () => {
    expect(manual('Consultant geriatrician')).toBe(expected);
  });
});

describe('the Integration engineer manual', () => {
  it('has the one step the role only has a page on, with the page and without "You own"', () => {
    const text = manual('Integration engineer');
    expect(text).toContain(
      '### Open the shared care record\nSystem. There is detail here for you.\n' +
        'Whoever takes the call sees notes from every service in one place.\n',
    );
    expect(text).toContain('#### How the shared care record connects (Technical)\n');
    expect(text.match(/^### /gmu)).toHaveLength(1);
  });
});

// The manuals of the sourced fixture (`sourcedJourneySnapshot` in the model's testing fixtures),
// whose sources are its own, written by hand from the fixture's definitions: the
// small journey "Hospital discharge" plus the rich one's purpose and pages, and four sources.
//  - "Ready to go home?" (Assess, Ward staff lane, a Decision, owned by the Geriatrician) has two:
//    "Frailty register guidance" (system "Intranet") then "Discharge policy" (system "SharePoint"
//    and a web address). "Admission check" (Arrive, owned by the Ward nurse) has "Medicines
//    reconciliation procedure", with neither a system nor an address.
//  - The page "How to assess frailty" is on "Ready to go home?" and addressed to the Geriatrician
//    and the Ward nurse. The note "Welcome script" is on "Arrive on the ward" for the Ward nurse.
//  - "Draft the discharge letter" (an agent task owned by the Consultant, Assess, Agents lane)
//    escalates to "Ready to go home?" by a link, and its agent escalates to the Ward doctor, so it
//    is touched by the Geriatrician as a neighbour. The hard limit "The agent drafts the letter; a
//    clinician signs it." applies to it. It has no source.
describe('the manuals of the sourced fixture', () => {
  const version = versionOf(sourcedJourneySnapshot, {
    number: 3,
    releasedAt: '2026-10-21T09:00:00.000Z',
  });
  const manual = (role: string): string => deliveryManual(version, NO_RECORDS, role).text;

  const geriatrician = [
    '# Delivery manual: Geriatrician',
    '',
    'Hospital discharge, version 3, released 21 Oct 2026. ' +
      'Every step this role owns or touches, stage by stage.',
    '',
    '## Assess',
    'What good looks like: Needs understood.',
    '',
    '### Ready to go home?',
    'Decision. You own this step. "Draft the discharge letter" escalates to you. ' +
      'There is detail here for you.',
    '',
    '- Escalation: none recorded',
    '- Hard limits: none',
    '- Sources: Frailty register guidance (Intranet); ' +
      'Discharge policy (SharePoint, https://example.org/sharepoint/discharge-policy)',
    '',
    '#### How to assess frailty (Manual)',
    'Use the clinical frailty scale.',
    '',
    'References: Clinical frailty scale (https://example.org/cfs)',
    '',
    '### Draft the discharge letter',
    'Agent task.',
    '',
    '- Escalation: "Ready to go home?"; Ward doctor',
    '- Hard limits: The agent drafts the letter; a clinician signs it.',
    '- Sources: none recorded',
    '',
  ].join('\n');

  const wardNurse = [
    '# Delivery manual: Ward nurse',
    '',
    'Hospital discharge, version 3, released 21 Oct 2026. ' +
      'Every step this role owns or touches, stage by stage.',
    '',
    '## Arrive',
    'What good looks like: Settled on the ward.',
    '',
    '### Arrive on the ward',
    'Touchpoint. There is detail here for you.',
    '',
    '- Escalation: none recorded',
    '- Hard limits: none',
    '- Sources: none recorded',
    '',
    '#### Welcome script (Note)',
    'Greet the person by name and ask who is at home.',
    '',
    'References: Ward welcome leaflet',
    '',
    '### Admission check',
    'Action. You own this step.',
    'Check medicines, mobility and who is at home.',
    '',
    '- Escalation: none recorded',
    '- Hard limits: none',
    '- Sources: Medicines reconciliation procedure',
    '',
    '## Assess',
    'What good looks like: Needs understood.',
    '',
    '### Ready to go home?',
    'Decision. There is detail here for you.',
    '',
    '- Escalation: none recorded',
    '- Hard limits: none',
    '- Sources: Frailty register guidance (Intranet); ' +
      'Discharge policy (SharePoint, https://example.org/sharepoint/discharge-policy)',
    '',
    '#### How to assess frailty (Manual)',
    'Use the clinical frailty scale.',
    '',
    'References: Clinical frailty scale (https://example.org/cfs)',
    '',
  ].join('\n');

  it('gives the Geriatrician the two sources of the step it owns, and none for the letter', () => {
    expect(manual('Geriatrician')).toBe(geriatrician);
  });

  it('gives the Ward nurse one source on a step it owns, none on one it only has a note on, and two on the one it has a page on', () => {
    expect(manual('Ward nurse')).toBe(wardNurse);
  });

  it('is what the export of the version holds', () => {
    const result = exportVersion(stateOf(version), version.id);
    if (!result.ok) {
      throw new Error(result.error.message);
    }
    const text = (path: string): string | undefined =>
      result.files.find((file) => file.path === path)?.text;
    expect(text('manuals/geriatrician.md')).toBe(geriatrician);
    expect(text('manuals/ward-nurse.md')).toBe(wardNurse);
  });
});

describe('the roles and skills of the frailty seed', () => {
  it('gives a manual to the 19 roles of the journey, with the engineer only a page names', () => {
    expect(manualRoles(frailty.snapshot)).toStrictEqual([
      'Care navigator',
      'Carer support worker',
      'Clinical lead',
      'Community link worker',
      'Community nurse',
      'Community pharmacist',
      'Consultant geriatrician',
      'Data analyst',
      'Digital lead',
      'Discharge coordinator',
      'Duty nurse',
      'Frailty nurse',
      'Home care worker',
      'Integration engineer',
      'Occupational therapist',
      'Older person',
      'Practice nurse',
      'Rapid response nurse',
      'Transport coordinator',
    ]);
  });

  it('names each stage skill for the journey and the stage, and puts it in the folder of that name', () => {
    const skills = frailty.snapshot.journey.stageIds.map((id) =>
      stageSkill(frailty, frailty.snapshot.journey.name, id),
    );
    expect(skills.map((skill) => skill.text.split('\n')[1])).toStrictEqual([
      'name: frailty-pathway-end-to-end-demo-stay-well',
      'name: frailty-pathway-end-to-end-demo-access-care',
      'name: frailty-pathway-end-to-end-demo-cared-for',
      'name: frailty-pathway-end-to-end-demo-manage-change',
      'name: frailty-pathway-end-to-end-demo-return-home',
    ]);
    expect(skills.map((skill) => skill.path)).toStrictEqual([
      'skills/frailty-pathway-end-to-end-demo-stay-well/SKILL.md',
      'skills/frailty-pathway-end-to-end-demo-access-care/SKILL.md',
      'skills/frailty-pathway-end-to-end-demo-cared-for/SKILL.md',
      'skills/frailty-pathway-end-to-end-demo-manage-change/SKILL.md',
      'skills/frailty-pathway-end-to-end-demo-return-home/SKILL.md',
    ]);
  });
});
