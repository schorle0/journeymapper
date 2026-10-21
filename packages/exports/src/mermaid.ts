import type { Element, ElementType, Id, JourneySnapshot, Lane, Link } from '@journeymapper/model';

import { compareIds, orderedStages } from './order.js';
import { oneLine } from './text.js';

// The journey as a Mermaid flowchart (PACKAGING-CONTRACT 4.1, B79). Mermaid has no grid, so each
// stage is a group, its lanes are groups inside it, and an element's shape says its type. Pure:
// the same snapshot always gives the same text, whatever the order of the keys in its records, and
// no id from the model is written, only the names the diagram numbers itself with.

/** How each element type is drawn: the text before and after its quoted label. */
const SHAPES: Record<ElementType, readonly [open: string, close: string]> = {
  action: ['[', ']'],
  touchpoint: ['([', '])'],
  handoff: ['[/', '/]'],
  decision: ['{', '}'],
  system: ['[(', ')]'],
  agentTask: ['[[', ']]'],
};

/** How each kind of link is drawn, with its meaning in words on the arrow where it isn't a flow. */
const ARROWS: Record<Link['kind'], string> = {
  flow: '-->',
  handoff: '-->|hand-off|',
  escalation: '-.->|escalation|',
};

// The characters Mermaid reads in a label, as the numeric codes it understands. `#` is first, so
// the `#` of a code written by an earlier step is never written out again.
const ESCAPES: readonly (readonly [character: string, code: string])[] = [
  ['#', '#35;'],
  ['"', '#34;'],
  ['<', '#60;'],
  ['>', '#62;'],
  ['`', '#96;'],
  ['|', '#124;'],
];

/** A stored text as a label holds it: on one line, with Mermaid's own characters written as codes. */
function label(text: string): string {
  return ESCAPES.reduce(
    (escaped, [character, code]) => escaped.replaceAll(character, code),
    oneLine(text),
  );
}

/**
 * The text of the first line's comment. A `%%` can open a directive in Mermaid, so none is left:
 * each `%` that is followed by another one is followed by a space instead, which turns `%%` into
 * `% %`.
 */
function comment(text: string): string {
  return label(text).replace(/%(?=%)/gu, '% ');
}

/** The lanes in journey order (follows `journey.laneIds`). */
function orderedLanes(snapshot: JourneySnapshot): Lane[] {
  return snapshot.journey.laneIds.flatMap((id) => {
    const lane = snapshot.lanes[id];
    return lane === undefined ? [] : [lane];
  });
}

/**
 * A Mermaid flowchart of the whole journey:
 *
 * - The first line is a comment with the journey's name, then `flowchart LR`.
 * - Each stage, in order, is a subgraph `s<i>` labelled with its name. Inside it, each lane that
 *   has elements in that stage, in the order of the journey's lanes, is a subgraph `s<i>l<j>`
 *   labelled with the lane's name, where `j` is the lane's place in the whole journey. Inside the
 *   lane, its elements by slot. A stage with no elements is still drawn; a lane with none in a
 *   stage is left out of it.
 * - The elements are numbered `e1`, `e2`, … in that same order, and drawn in the shape of their
 *   type.
 * - After all the subgraphs come the links, in the order of their ids. A link with an end that
 *   isn't drawn is left out.
 *
 * Labels and the comment are written on one line with Mermaid's characters as numeric codes. A
 * journey with no stages is the comment, `flowchart LR` and a comment saying so.
 */
export function journeyMermaid(snapshot: JourneySnapshot): string {
  const stages = orderedStages(snapshot);
  const lanes = orderedLanes(snapshot);
  const lines = [`%% ${comment(snapshot.journey.name)}, from journeymapper`, 'flowchart LR'];
  if (stages.length === 0) {
    lines.push('  %% No stages are recorded.');
    return `${lines.join('\n')}\n`;
  }

  // Each cell of the grid, in slot order: the key is the stage's id, then the lane's.
  const cells = new Map<Id, Map<Id, Element[]>>();
  for (const element of Object.values(snapshot.elements)) {
    const stageCells = cells.get(element.stageId) ?? new Map<Id, Element[]>();
    cells.set(element.stageId, stageCells);
    const cell = stageCells.get(element.laneId) ?? [];
    stageCells.set(element.laneId, cell);
    cell.push(element);
  }

  const numbers = new Map<Id, string>();
  let count = 0;
  stages.forEach((stage, stageIndex) => {
    lines.push(`  subgraph s${stageIndex + 1} ["${label(stage.name)}"]`, '    direction TB');
    lanes.forEach((lane, laneIndex) => {
      const elements = cells
        .get(stage.id)
        ?.get(lane.id)
        ?.toSorted((a, b) => a.slot - b.slot || compareIds(a.id, b.id));
      if (elements === undefined) {
        return;
      }
      lines.push(`    subgraph s${stageIndex + 1}l${laneIndex + 1} ["${label(lane.name)}"]`);
      for (const element of elements) {
        count += 1;
        const number = `e${count}`;
        numbers.set(element.id, number);
        const [open, close] = SHAPES[element.type];
        lines.push(`      ${number}${open}"${label(element.title)}"${close}`);
      }
      lines.push('    end');
    });
    lines.push('  end');
  });

  const links = Object.values(snapshot.links).toSorted((a, b) => compareIds(a.id, b.id));
  for (const link of links) {
    const from = numbers.get(link.from);
    const to = numbers.get(link.to);
    if (from !== undefined && to !== undefined) {
      lines.push(`  ${from} ${ARROWS[link.kind]} ${to}`);
    }
  }
  return `${lines.join('\n')}\n`;
}
