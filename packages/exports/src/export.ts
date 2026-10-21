import { emptyRecords } from '@journeymapper/model';
import type { CommandError, Id, WorkspaceState } from '@journeymapper/model';

import { deliveryManual, manualRoles } from './manual.js';
import { journeyMermaid } from './mermaid.js';
import { orderedStages } from './order.js';
import { MAX_NAME_LENGTH, skillName, stageSkill } from './skill.js';
import { uniqueSlugs } from './slug.js';
import { formatReleased, oneLine } from './text.js';
import type { ExportFile } from './types.js';

// The files of one released version (DEPTH-CONTRACT 3, PACKAGING-CONTRACT 4.2): an index, the
// journey's Mermaid diagram, one SKILL.md per stage and one delivery manual per role. A version
// never changes once it is released (B47), so neither do its files: they come from the version's
// own snapshot, and the same state always gives the same files.

/** A link's text, with the characters that would end it written out. */
function linkText(text: string): string {
  return text.replace(/[\\[\]]/gu, (character) => `\\${character}`);
}

/** The index: the version, then a link to each of its other files. */
function indexFile(
  version: { number: number; note: string; releasedAt: string },
  journeyName: string,
  files: readonly ExportFile[],
): ExportFile {
  const note = oneLine(version.note);
  const linksTo = (kind: ExportFile['kind'], heading: string): string[] => {
    const held = files.filter((file) => file.kind === kind);
    return held.length === 0
      ? []
      : [
          `## ${heading}\n` +
            held.map((file) => `- [${linkText(file.title)}](${file.path})`).join('\n'),
        ];
  };
  const text = [
    `# ${oneLine(journeyName)}`,
    `Version ${version.number}, released ${formatReleased(version.releasedAt)}.`,
    ...(note === '' ? [] : [`Note: ${note}`]),
    ...linksTo('diagram', 'Diagram'),
    ...linksTo('skill', 'Skills'),
    ...linksTo('manual', 'Delivery manuals'),
  ].join('\n\n');
  return {
    path: 'README.md',
    kind: 'index',
    title: 'Index (README.md)',
    text: `${text}\n`,
  };
}

/**
 * The files of one released version, in this order: `README.md`, then `journey.mmd` (the journey
 * as a Mermaid diagram, from the version's snapshot), then `skills/<name>/SKILL.md` for each stage
 * in journey order (the name is the journey's slug and the stage's), then `manuals/<role slug>.md`
 * for each of `manualRoles`. Two stages with the same name, or two roles with the same slug, get
 * `-2`, `-3` and so on, in that order. A skill's name stays within 64 characters, suffix included,
 * and is the folder as well as the `name:` line.
 *
 * The files are the version's own: the journey's name is the one in the version's snapshot, not the
 * journey's name now, so a rename later doesn't change a version's export.
 *
 * Fails with `NOT_FOUND` for a version the state doesn't have.
 */
export function exportVersion(
  state: WorkspaceState,
  versionId: Id,
): { ok: true; files: ExportFile[] } | { ok: false; error: CommandError } {
  const version = Object.hasOwn(state.versions, versionId) ? state.versions[versionId] : undefined;
  if (version === undefined) {
    return {
      ok: false,
      error: {
        code: 'NOT_FOUND',
        message: `There is no version with the id ${versionId}. Check the id and try again.`,
      },
    };
  }
  const { snapshot } = version;
  const journeyName = snapshot.journey.name;
  const records = Object.hasOwn(state.journeys, version.journeyId)
    ? (state.journeys[version.journeyId]?.records ?? emptyRecords())
    : emptyRecords();

  const skills = uniqueSlugs(
    orderedStages(snapshot),
    (stage) => skillName(journeyName, stage.name),
    MAX_NAME_LENGTH,
  ).map(({ item, slug }): ExportFile => stageSkill(version, journeyName, item.id, slug));
  const manuals = uniqueSlugs(manualRoles(snapshot), (role) => role).map(
    ({ item, slug }): ExportFile => ({
      ...deliveryManual(version, records, item),
      path: `manuals/${slug}.md`,
    }),
  );
  const diagram: ExportFile = {
    path: 'journey.mmd',
    kind: 'diagram',
    title: 'Journey diagram (Mermaid)',
    text: journeyMermaid(snapshot),
  };
  return {
    ok: true,
    files: [
      indexFile(version, journeyName, [diagram, ...skills, ...manuals]),
      diagram,
      ...skills,
      ...manuals,
    ],
  };
}
