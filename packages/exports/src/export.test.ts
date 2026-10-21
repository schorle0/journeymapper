import type { JourneySnapshot, Version, WorkspaceState } from '@journeymapper/model';
import { deepFreeze } from '@journeymapper/model/testing';
import { describe, expect, it } from 'vitest';

import { exportVersion } from './export.js';
import type { ExportFile } from './types.js';
import { deliveryManual, manualRoles } from './manual.js';
import { journeyMermaid } from './mermaid.js';
import { stageSkill } from './skill.js';
import {
  journeyOf,
  NO_RECORDS,
  seedState,
  stateOf,
  strictFrontMatter,
  versionOf,
} from './test-kit.js';

// The files of a released version (DEPTH-CONTRACT 3, PACKAGING-CONTRACT 4.2): the index, the
// diagram, the skills and the manuals, in order, at their paths, the same every time.

/** The files of a version, or a thrown error. */
function filesOf(state: WorkspaceState, versionId: string): ExportFile[] {
  const result = exportVersion(state, versionId);
  if (!result.ok) {
    throw new Error(`${result.error.code}. ${result.error.message}`);
  }
  return result.files;
}

/** A version of a small journey, released on the 21st of October 2026 with a note. */
function small(snapshot: JourneySnapshot, note = 'The first release'): Version {
  return versionOf(snapshot, { number: 4, note, releasedAt: '2026-10-21T09:00:00.000Z' });
}

/**
 * Reads every skill of an export strictly, and checks what the format asks of the set: each
 * skill's folder is its `name`, no two skills share a name, and every name is 64 characters at
 * most. Returns the name and the description (unescaped) of each, in order.
 */
function skillsOf(files: readonly ExportFile[]): { name: string; description: string }[] {
  const skills = files
    .filter((file) => file.kind === 'skill')
    .map((file) => {
      const { name, description } = strictFrontMatter(file.text);
      expect(file.path).toBe(`skills/${name}/SKILL.md`);
      return { name, description };
    });
  expect(new Set(skills.map((skill) => skill.name)).size).toBe(skills.length);
  return skills;
}

/** The sentence a skill's description holds, written out here for names as the file shows them. */
const sentence = (stage: string, journeyName: string, version: number): string =>
  `How to act in the stage "${stage}" of "${journeyName}" (version ${version}): ` +
  'what good looks like, who does what, agent authority, when to escalate and the hard limits.';

const journey: JourneySnapshot = journeyOf({
  stages: [{ name: 'Arrive' }, { name: 'Leave' }],
  steps: [
    { n: 1, stage: 0, title: 'Check', owner: 'Ward nurse' },
    { n: 2, stage: 1, title: 'Go', owner: 'Porter' },
  ],
});

describe('exportVersion: the version', () => {
  it('fails with NOT_FOUND for a version the state does not have', () => {
    const result = exportVersion(stateOf(small(journey)), 'missing');
    expect(result).toStrictEqual({
      ok: false,
      error: {
        code: 'NOT_FOUND',
        message: 'There is no version with the id missing. Check the id and try again.',
      },
    });
  });

  it('does not take a key of the record that is not a version for one', () => {
    for (const id of ['constructor', 'toString', '__proto__']) {
      const result = exportVersion(stateOf(small(journey)), id);
      expect(result.ok).toBe(false);
    }
  });

  it('exports a version of any journey in the state, whether or not the state holds the journey', () => {
    const version = small(journey);
    expect(exportVersion(stateOf(version), version.id).ok).toBe(true);
  });
});

describe('exportVersion: the files', () => {
  const version = small(journey);
  const files = filesOf(stateOf(version), version.id);

  it('starts with the index, then the diagram, then the skills by stage, then the manuals by role', () => {
    expect(files.map((file) => `${file.kind} ${file.path}`)).toStrictEqual([
      'index README.md',
      'diagram journey.mmd',
      'skill skills/hospital-discharge-arrive/SKILL.md',
      'skill skills/hospital-discharge-leave/SKILL.md',
      'manual manuals/porter.md',
      'manual manuals/ward-nurse.md',
    ]);
  });

  it('lists the stages in journey order, not in alphabetical order', () => {
    const reordered = journeyOf({
      stages: [{ name: 'Zebra' }, { name: 'Apple' }],
      steps: [{ n: 1, stage: 0, title: 'Check', owner: 'Ward nurse' }],
    });
    const paths = filesOf(stateOf(small(reordered)), small(reordered).id)
      .filter((file) => file.kind === 'skill')
      .map((file) => file.path);
    expect(paths).toStrictEqual([
      'skills/hospital-discharge-zebra/SKILL.md',
      'skills/hospital-discharge-apple/SKILL.md',
    ]);
  });

  it('lists the manuals as manualRoles gives the roles', () => {
    expect(files.filter((file) => file.kind === 'manual').map((file) => file.title)).toStrictEqual(
      manualRoles(version.snapshot).map((role) => `Delivery manual: ${role}`),
    );
  });

  it('gives the diagram the text journeyMermaid writes for the version’s snapshot', () => {
    const diagram = files.filter((file) => file.kind === 'diagram');
    expect(diagram).toStrictEqual([
      {
        path: 'journey.mmd',
        kind: 'diagram',
        title: 'Journey diagram (Mermaid)',
        text: journeyMermaid(version.snapshot),
      },
    ]);
  });

  it('gives each skill and manual the text its own function writes', () => {
    const skills = files.filter((file) => file.kind === 'skill');
    const manuals = files.filter((file) => file.kind === 'manual');
    const stages = version.snapshot.journey.stageIds;
    expect(skills.map((file) => file.text)).toStrictEqual(
      stages.map((id) => stageSkill(version, version.snapshot.journey.name, id).text),
    );
    expect(manuals.map((file) => file.text)).toStrictEqual(
      manualRoles(version.snapshot).map((role) => deliveryManual(version, NO_RECORDS, role).text),
    );
  });

  it('puts each skill in the folder its name gives', () => {
    expect(skillsOf(files).map((skill) => skill.name)).toStrictEqual([
      'hospital-discharge-arrive',
      'hospital-discharge-leave',
    ]);
  });

  it('gives each file its title', () => {
    expect(files.map((file) => file.title)).toStrictEqual([
      'Index (README.md)',
      'Journey diagram (Mermaid)',
      'Arrive (SKILL.md)',
      'Leave (SKILL.md)',
      'Delivery manual: Porter',
      'Delivery manual: Ward nurse',
    ]);
  });
});

describe('exportVersion: slugs that collide', () => {
  it('gives a later stage with the same slug -2, then -3, in stage order', () => {
    const snapshot = journeyOf({
      stages: [{ name: 'Care' }, { name: 'Other' }, { name: 'care!' }, { name: 'CARE?' }],
      steps: [{ n: 1, stage: 0, title: 'Check', owner: 'Ward nurse' }],
    });
    const version = small(snapshot);
    const skills = filesOf(stateOf(version), version.id).filter((file) => file.kind === 'skill');
    expect(skills.map((file) => file.path)).toStrictEqual([
      'skills/hospital-discharge-care/SKILL.md',
      'skills/hospital-discharge-other/SKILL.md',
      'skills/hospital-discharge-care-2/SKILL.md',
      'skills/hospital-discharge-care-3/SKILL.md',
    ]);
    // The files are still each their own stage's.
    expect(skills.map((file) => file.title)).toStrictEqual([
      'Care (SKILL.md)',
      'Other (SKILL.md)',
      'care! (SKILL.md)',
      'CARE? (SKILL.md)',
    ]);
    expect(skills[2]?.text).toContain('# care!\n');
  });

  it('gives a later role with the same slug -2, then -3, in manualRoles order', () => {
    const snapshot = journeyOf({
      stages: [{ name: 'Only' }],
      steps: [
        { n: 1, stage: 0, title: 'One', owner: 'Lead?' },
        { n: 2, stage: 0, title: 'Two', owner: 'Lead' },
        { n: 3, stage: 0, title: 'Three', owner: 'Lead!' },
      ],
    });
    const version = small(snapshot);
    const manuals = filesOf(stateOf(version), version.id).filter((file) => file.kind === 'manual');
    const roles = manualRoles(snapshot);
    expect(roles).toHaveLength(3);
    expect(manuals.map((file) => file.path)).toStrictEqual([
      'manuals/lead.md',
      'manuals/lead-2.md',
      'manuals/lead-3.md',
    ]);
    // Each file is still its own role's.
    expect(manuals.map((file) => file.title)).toStrictEqual(
      roles.map((role) => `Delivery manual: ${role}`),
    );
  });

  it('links the index to the paths it gave', () => {
    const snapshot = journeyOf({
      stages: [{ name: 'Care' }, { name: 'care' }],
      steps: [{ n: 1, stage: 0, title: 'Check', owner: 'Ward nurse' }],
    });
    const version = small(snapshot);
    const [index] = filesOf(stateOf(version), version.id);
    expect(index?.text).toContain('- [Care (SKILL.md)](skills/hospital-discharge-care/SKILL.md)\n');
    expect(index?.text).toContain(
      '- [care (SKILL.md)](skills/hospital-discharge-care-2/SKILL.md)\n',
    );
  });
});

describe('exportVersion: skill names that collide', () => {
  /** The version of a journey with these stage names, named `journeyName` as the snapshot has it. */
  function versionWith(journeyName: string, stages: string[]): Version {
    const snapshot = journeyOf({
      stages: stages.map((name) => ({ name })),
      steps: [{ n: 1, stage: 0, title: 'Check', owner: 'Ward nurse' }],
    });
    return small({ ...snapshot, journey: { ...snapshot.journey, name: journeyName } });
  }

  const namesOf = (version: Version): string[] =>
    skillsOf(filesOf(stateOf(version), version.id)).map((skill) => skill.name);

  it('gives the later of two stages with the same name -2, then -3, in stage order', () => {
    const version = versionWith('Hospital discharge', ['Care', 'Other', 'care!', 'CARE?']);
    expect(namesOf(version)).toStrictEqual([
      'hospital-discharge-care',
      'hospital-discharge-other',
      'hospital-discharge-care-2',
      'hospital-discharge-care-3',
    ]);
  });

  it('writes the suffixed name on the name line, in the folder and nowhere else', () => {
    const version = versionWith('Hospital discharge', ['Care', 'care']);
    const [, second] = filesOf(stateOf(version), version.id).filter(
      (file) => file.kind === 'skill',
    );
    expect(second?.path).toBe('skills/hospital-discharge-care-2/SKILL.md');
    expect(second?.text.split('\n')[1]).toBe('name: hospital-discharge-care-2');
    expect(second?.text).toContain('# care\n');
    expect(second?.text.match(/care-2/gu)).toHaveLength(1);
  });

  it('keeps the whole name within 64 characters when two cut names collide', () => {
    // The journey slug is 50 characters, so each stage keeps 13 of its own and the three stages
    // have the same name once cut. The second and third give up two characters for the suffix.
    const version = versionWith('j'.repeat(50), [
      'abcdefghijklm one',
      'abcdefghijklm two',
      'abcdefghijklm three',
    ]);
    const names = namesOf(version);
    expect(names).toStrictEqual([
      `${'j'.repeat(50)}-abcdefghijklm`,
      `${'j'.repeat(50)}-abcdefghijk-2`,
      `${'j'.repeat(50)}-abcdefghijk-3`,
    ]);
    expect(names.map((name) => name.length)).toStrictEqual([64, 64, 64]);
  });

  it('never leaves a hyphen before the suffix', () => {
    // The 64-character name has its hyphen at position 62, which is where the suffix needs room.
    const version = versionWith('a'.repeat(61), ['bb', 'bb']);
    expect(namesOf(version)).toStrictEqual([`${'a'.repeat(61)}-bb`, `${'a'.repeat(61)}-2`]);
  });

  it('gives a name that is another stage name with a suffix the next free one', () => {
    const version = versionWith('Hospital discharge', ['Care', 'Care', 'Care 2']);
    expect(namesOf(version)).toStrictEqual([
      'hospital-discharge-care',
      'hospital-discharge-care-2',
      'hospital-discharge-care-2-2',
    ]);
  });

  it('gives every stage of a journey whose slug fills the name its own', () => {
    const version = versionWith('j'.repeat(70), ['One', 'Two', 'Three']);
    expect(namesOf(version)).toStrictEqual([
      'j'.repeat(64),
      `${'j'.repeat(62)}-2`,
      `${'j'.repeat(62)}-3`,
    ]);
  });

  it('links the index to the suffixed folders', () => {
    const version = versionWith('j'.repeat(50), ['abcdefghijklm one', 'abcdefghijklm two']);
    const [index] = filesOf(stateOf(version), version.id);
    expect(index?.text).toContain(
      `- [abcdefghijklm one (SKILL.md)](skills/${'j'.repeat(50)}-abcdefghijklm/SKILL.md)\n`,
    );
    expect(index?.text).toContain(
      `- [abcdefghijklm two (SKILL.md)](skills/${'j'.repeat(50)}-abcdefghijk-2/SKILL.md)\n`,
    );
  });
});

describe('exportVersion: stage names that are hard on YAML', () => {
  const stages = [
    'Triage: urgent # now',
    'It\'s a "quoted" stage',
    'Two\nlines',
    'x'.repeat(300),
    'Care',
    'care!',
  ];
  const version = small(
    journeyOf({
      stages: stages.map((name) => ({ name })),
      steps: [{ n: 1, stage: 0, title: 'Check', owner: 'Ward nurse' }],
    }),
  );
  const files = filesOf(stateOf(version), version.id);
  const skills = skillsOf(files);

  it('reads every front matter strictly, each skill in the folder of its name', () => {
    expect(skills).toHaveLength(6);
    expect(skills.map((skill) => skill.name)).toStrictEqual([
      'hospital-discharge-triage-urgent-now',
      'hospital-discharge-it-s-a-quoted-stage',
      'hospital-discharge-two-lines',
      `hospital-discharge-${'x'.repeat(45)}`,
      'hospital-discharge-care',
      'hospital-discharge-care-2',
    ]);
  });

  it('keeps the colon and the hash of a name in the description', () => {
    expect(skills[0]?.description).toBe(sentence('Triage: urgent # now', 'Hospital discharge', 4));
  });

  it('writes quotes in a name as apostrophes, doubled in the file', () => {
    expect(skills[1]?.description).toBe(sentence("It's a 'quoted' stage", 'Hospital discharge', 4));
    const line = files
      .find((file) => file.title === 'It\'s a "quoted" stage (SKILL.md)')
      ?.text.split('\n')[2];
    expect(line).toContain("\"It''s a ''quoted'' stage\"");
  });

  it('puts a line break in a name on one line', () => {
    expect(skills[2]?.description).toBe(sentence('Two lines', 'Hospital discharge', 4));
  });

  it('holds a name of 300 characters whole, with its name cut to 64', () => {
    expect(skills[3]?.description).toBe(sentence('x'.repeat(300), 'Hospital discharge', 4));
    expect(skills[3]?.name).toHaveLength(64);
  });

  it('gives the two stages whose slugs collide different names', () => {
    expect(skills.at(-2)?.description).toBe(sentence('Care', 'Hospital discharge', 4));
    expect(skills.at(-1)?.description).toBe(sentence('care!', 'Hospital discharge', 4));
  });

  it('leaves each brief as the stage brief writes it', () => {
    const second = files.find((file) => file.title === 'It\'s a "quoted" stage (SKILL.md)');
    expect(second?.text).toContain('\n# It\'s a "quoted" stage\n');
    const third = files.find((file) => file.title === 'Two lines (SKILL.md)');
    expect(third?.text).toContain('\n# Two lines\n');
  });
});

describe('exportVersion: the index', () => {
  it('writes the journey, number, date, note and a link to each file', () => {
    const version = small(journey);
    const [index] = filesOf(stateOf(version), version.id);
    expect(index).toStrictEqual({
      path: 'README.md',
      kind: 'index',
      title: 'Index (README.md)',
      text: [
        '# Hospital discharge',
        '',
        'Version 4, released 21 Oct 2026.',
        '',
        'Note: The first release',
        '',
        '## Diagram',
        '- [Journey diagram (Mermaid)](journey.mmd)',
        '',
        '## Skills',
        '- [Arrive (SKILL.md)](skills/hospital-discharge-arrive/SKILL.md)',
        '- [Leave (SKILL.md)](skills/hospital-discharge-leave/SKILL.md)',
        '',
        '## Delivery manuals',
        '- [Delivery manual: Porter](manuals/porter.md)',
        '- [Delivery manual: Ward nurse](manuals/ward-nurse.md)',
        '',
      ].join('\n'),
    });
  });

  it('leaves out the note when there is none, and puts a long one on a line', () => {
    const blank = small(journey, '  ');
    expect(filesOf(stateOf(blank), blank.id)[0]?.text).not.toContain('Note:');
    const long = small(journey, 'Two\n# Fake\nlines');
    expect(filesOf(stateOf(long), long.id)[0]?.text).toContain('\n\nNote: Two # Fake lines\n\n');
  });

  it('writes the journey name on one line', () => {
    const renamed: JourneySnapshot = {
      ...journey,
      journey: { ...journey.journey, name: 'Hospital\n## discharge' },
    };
    const version = small(renamed);
    expect(
      filesOf(stateOf(version), version.id)[0]?.text.startsWith('# Hospital ## discharge\n\n'),
    ).toBe(true);
  });

  it('leaves out a group with no files', () => {
    const snapshot = journeyOf({
      stages: [{ name: 'Only' }],
      steps: [{ n: 1, stage: 0, title: 'A' }],
    });
    const version = small(snapshot);
    const [index, ...rest] = filesOf(stateOf(version), version.id);
    expect(rest.map((file) => file.kind)).toStrictEqual(['diagram', 'skill']);
    expect(index?.text).toContain('## Skills\n');
    expect(index?.text).not.toContain('## Delivery manuals');
    const empty = journeyOf({ stages: [], steps: [] });
    const emptyVersion = small(empty);
    const files = filesOf(stateOf(emptyVersion), emptyVersion.id);
    expect(files.map((file) => file.path)).toStrictEqual(['README.md', 'journey.mmd']);
    expect(files[0]?.text).toBe(
      '# Hospital discharge\n\nVersion 4, released 21 Oct 2026.\n\nNote: The first release\n\n' +
        '## Diagram\n- [Journey diagram (Mermaid)](journey.mmd)\n',
    );
    // A journey with no stages still has its diagram, which says so.
    expect(files[1]?.text).toBe(
      '%% Hospital discharge, from journeymapper\nflowchart LR\n  %% No stages are recorded.\n',
    );
  });

  it('writes a title with brackets so the link still reads as one', () => {
    const snapshot = journeyOf({
      stages: [{ name: 'Step [1] \\ start' }],
      steps: [{ n: 1, stage: 0, title: 'A' }],
    });
    const version = small(snapshot);
    expect(filesOf(stateOf(version), version.id)[0]?.text).toContain(
      '- [Step \\[1\\] \\\\ start (SKILL.md)](skills/hospital-discharge-step-1-start/SKILL.md)\n',
    );
  });

  it('links every other file once, and every link leads to a file of the export', () => {
    const { state, frailty } = seedState();
    const files = filesOf(state, frailty.id);
    const [index, ...others] = files;
    const links = [...(index?.text.matchAll(/^- \[(.+)\]\((.+)\)$/gmu) ?? [])].map((match) => ({
      title: match[1],
      path: match[2],
    }));
    expect(links).toStrictEqual(others.map((file) => ({ title: file.title, path: file.path })));
    expect(new Set(files.map((file) => file.path)).size).toBe(files.length);
  });
});

describe('exportVersion: the seed', () => {
  const { state, frailty, medicines } = seedState();

  it('exports the frailty journey as an index, a diagram, five skills and nineteen manuals', () => {
    const files = filesOf(state, frailty.id);
    expect(files.filter((file) => file.kind === 'index')).toHaveLength(1);
    expect(files.filter((file) => file.kind === 'diagram')).toHaveLength(1);
    expect(files.filter((file) => file.kind === 'skill').map((file) => file.path)).toStrictEqual([
      'skills/frailty-pathway-end-to-end-demo-stay-well/SKILL.md',
      'skills/frailty-pathway-end-to-end-demo-access-care/SKILL.md',
      'skills/frailty-pathway-end-to-end-demo-cared-for/SKILL.md',
      'skills/frailty-pathway-end-to-end-demo-manage-change/SKILL.md',
      'skills/frailty-pathway-end-to-end-demo-return-home/SKILL.md',
    ]);
    expect(files.filter((file) => file.kind === 'manual').map((file) => file.path)).toHaveLength(
      19,
    );
  });

  it('writes a skill for each stage that a strict reading of the front matter accepts', () => {
    for (const version of [frailty, medicines]) {
      const skills = skillsOf(filesOf(state, version.id));
      const journeyName = version.snapshot.journey.name;
      const stages = version.snapshot.journey.stageIds.map(
        (id) => version.snapshot.stages[id]?.name ?? '',
      );
      expect(stages.length).toBeGreaterThan(0);
      expect(skills.map((skill) => skill.description)).toStrictEqual(
        stages.map((stage) => sentence(stage, journeyName, 1)),
      );
    }
  });

  it('exports the medicines journey, with its own roles', () => {
    expect(filesOf(state, medicines.id).map((file) => file.path)).toStrictEqual([
      'README.md',
      'journey.mmd',
      'skills/medication-reconciliation-demo-gather/SKILL.md',
      'skills/medication-reconciliation-demo-compare/SKILL.md',
      'skills/medication-reconciliation-demo-agree/SKILL.md',
      'manuals/community-pharmacist.md',
      'manuals/digital-lead.md',
      'manuals/gp.md',
      'manuals/older-person.md',
      'manuals/records-team.md',
    ]);
  });
});

describe('exportVersion: the diagram', () => {
  const { state, frailty, medicines } = seedState();

  it('comes right after the index, for both seed journeys', () => {
    for (const version of [frailty, medicines]) {
      const files = filesOf(state, version.id);
      expect(files[0]?.path).toBe('README.md');
      expect(files[1]).toStrictEqual({
        path: 'journey.mmd',
        kind: 'diagram',
        title: 'Journey diagram (Mermaid)',
        text: journeyMermaid(version.snapshot),
      });
      expect(files.slice(2).every((file) => file.kind === 'skill' || file.kind === 'manual')).toBe(
        true,
      );
      expect(files.filter((file) => file.path === 'journey.mmd')).toHaveLength(1);
    }
  });

  it('is the diagram of the version, not of the draft the journey has become', () => {
    const journeyState = state.journeys[frailty.journeyId];
    const [firstId] = Object.keys(frailty.snapshot.elements);
    const first = firstId === undefined ? undefined : frailty.snapshot.elements[firstId];
    if (journeyState === undefined || first === undefined) {
      throw new Error('Expected the journey and a step.');
    }
    const changed: WorkspaceState = {
      ...state,
      journeys: {
        ...state.journeys,
        [frailty.journeyId]: {
          ...journeyState,
          draft: {
            ...journeyState.draft,
            journey: { ...journeyState.draft.journey, name: 'A new name' },
            elements: {
              ...journeyState.draft.elements,
              [first.id]: { ...first, title: 'A new title' },
            },
          },
        },
      },
    };
    const text = filesOf(changed, frailty.id)[1]?.text ?? '';
    expect(text).toBe(journeyMermaid(frailty.snapshot));
    expect(text.startsWith('%% Frailty pathway, end to end (demo), from journeymapper\n')).toBe(
      true,
    );
    expect(text).not.toContain('A new title');
  });

  it('is linked by the index between the header and the skills, and by nothing else', () => {
    for (const version of [frailty, medicines]) {
      const [index] = filesOf(state, version.id);
      const sections = (index?.text ?? '').split('\n\n');
      const at = sections.indexOf('## Diagram\n- [Journey diagram (Mermaid)](journey.mmd)');
      expect(at).toBeGreaterThan(0);
      expect(sections[at - 1]).toMatch(/^Version 1, released 17 Oct 2026\.|^Note: /u);
      expect(sections[at + 1]?.startsWith('## Skills\n')).toBe(true);
      expect(index?.text.match(/journey\.mmd/gu)).toHaveLength(1);
    }
  });
});

describe('exportVersion: the same every time', () => {
  const { state, frailty } = seedState();

  it('gives the same files for the same state', () => {
    expect(filesOf(state, frailty.id)).toStrictEqual(filesOf(state, frailty.id));
  });

  it('changes nothing in the state it is given', () => {
    const frozen = deepFreeze(structuredClone(state));
    expect(filesOf(frozen, frailty.id)).toStrictEqual(filesOf(state, frailty.id));
  });

  it('gives the same files whatever the order of the keys in the version', () => {
    const { snapshot } = frailty;
    const reversed = <T>(record: Record<string, T>): Record<string, T> =>
      Object.fromEntries(Object.entries(record).reverse());
    const shuffled: Version = {
      ...frailty,
      snapshot: {
        ...snapshot,
        stages: reversed(snapshot.stages),
        lanes: reversed(snapshot.lanes),
        elements: reversed(snapshot.elements),
        links: reversed(snapshot.links),
        outcomes: reversed(snapshot.outcomes),
        detailPages: reversed(snapshot.detailPages),
      },
    };
    expect(filesOf(stateOf(shuffled), shuffled.id)).toStrictEqual(filesOf(state, frailty.id));
  });

  it('does not change when the journey is renamed after the release', () => {
    const journeyState = state.journeys[frailty.journeyId];
    if (journeyState === undefined) {
      throw new Error('Expected the journey.');
    }
    const renamed: WorkspaceState = {
      ...state,
      journeys: {
        ...state.journeys,
        [frailty.journeyId]: {
          ...journeyState,
          draft: {
            ...journeyState.draft,
            journey: { ...journeyState.draft.journey, name: 'A new name' },
          },
        },
      },
    };
    expect(filesOf(renamed, frailty.id)).toStrictEqual(filesOf(state, frailty.id));
    expect(filesOf(renamed, frailty.id)[0]?.text).toContain(
      '# Frailty pathway, end to end (demo)\n',
    );
  });

  it('is not changed by the other versions in the state', () => {
    const other = { ...frailty, id: 'other-version', number: 2, note: 'Later' };
    const both: WorkspaceState = { ...state, versions: { ...state.versions, [other.id]: other } };
    expect(filesOf(both, frailty.id)).toStrictEqual(filesOf(state, frailty.id));
    expect(filesOf(both, other.id)[0]?.text).toContain('Version 2, released 17 Oct 2026.');
  });
});
