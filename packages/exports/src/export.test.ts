import type { JourneySnapshot, Version, WorkspaceState } from '@journeymapper/model';
import { deepFreeze } from '@journeymapper/model/testing';
import { describe, expect, it } from 'vitest';

import { exportVersion } from './export.js';
import type { ExportFile } from './types.js';
import { deliveryManual, manualRoles } from './manual.js';
import { stageSkill } from './skill.js';
import { journeyOf, NO_RECORDS, seedState, stateOf, versionOf } from './test-kit.js';

// The files of a released version (DEPTH-CONTRACT 3): the index, the skills and the manuals, in
// order, at their paths, the same every time.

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

  it('starts with the index, then the skills by stage, then the manuals by role', () => {
    expect(files.map((file) => `${file.kind} ${file.path}`)).toStrictEqual([
      'index README.md',
      'skill skills/arrive/SKILL.md',
      'skill skills/leave/SKILL.md',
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
    expect(paths).toStrictEqual(['skills/zebra/SKILL.md', 'skills/apple/SKILL.md']);
  });

  it('lists the manuals as manualRoles gives the roles', () => {
    expect(files.filter((file) => file.kind === 'manual').map((file) => file.title)).toStrictEqual(
      manualRoles(version.snapshot).map((role) => `Delivery manual: ${role}`),
    );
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

  it('gives each file its title', () => {
    expect(files.map((file) => file.title)).toStrictEqual([
      'Index (README.md)',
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
      'skills/care/SKILL.md',
      'skills/other/SKILL.md',
      'skills/care-2/SKILL.md',
      'skills/care-3/SKILL.md',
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
    expect(index?.text).toContain('- [Care (SKILL.md)](skills/care/SKILL.md)\n');
    expect(index?.text).toContain('- [care (SKILL.md)](skills/care-2/SKILL.md)\n');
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
        '## Skills',
        '- [Arrive (SKILL.md)](skills/arrive/SKILL.md)',
        '- [Leave (SKILL.md)](skills/leave/SKILL.md)',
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
    expect(rest.map((file) => file.kind)).toStrictEqual(['skill']);
    expect(index?.text).toContain('## Skills\n');
    expect(index?.text).not.toContain('## Delivery manuals');
    const empty = journeyOf({ stages: [], steps: [] });
    const emptyVersion = small(empty);
    const files = filesOf(stateOf(emptyVersion), emptyVersion.id);
    expect(files.map((file) => file.path)).toStrictEqual(['README.md']);
    expect(files[0]?.text).toBe(
      '# Hospital discharge\n\nVersion 4, released 21 Oct 2026.\n\nNote: The first release\n',
    );
  });

  it('writes a title with brackets so the link still reads as one', () => {
    const snapshot = journeyOf({
      stages: [{ name: 'Step [1] \\ start' }],
      steps: [{ n: 1, stage: 0, title: 'A' }],
    });
    const version = small(snapshot);
    expect(filesOf(stateOf(version), version.id)[0]?.text).toContain(
      '- [Step \\[1\\] \\\\ start (SKILL.md)](skills/step-1-start/SKILL.md)\n',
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

  it('exports the frailty journey as an index, five skills and nineteen manuals', () => {
    const files = filesOf(state, frailty.id);
    expect(files.filter((file) => file.kind === 'index')).toHaveLength(1);
    expect(files.filter((file) => file.kind === 'skill').map((file) => file.path)).toStrictEqual([
      'skills/stay-well/SKILL.md',
      'skills/access-care/SKILL.md',
      'skills/cared-for/SKILL.md',
      'skills/manage-change/SKILL.md',
      'skills/return-home/SKILL.md',
    ]);
    expect(files.filter((file) => file.kind === 'manual').map((file) => file.path)).toHaveLength(
      19,
    );
  });

  it('exports the medicines journey, with its own roles', () => {
    expect(filesOf(state, medicines.id).map((file) => file.path)).toStrictEqual([
      'README.md',
      'skills/gather/SKILL.md',
      'skills/compare/SKILL.md',
      'skills/agree/SKILL.md',
      'manuals/community-pharmacist.md',
      'manuals/digital-lead.md',
      'manuals/gp.md',
      'manuals/older-person.md',
      'manuals/records-team.md',
    ]);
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
