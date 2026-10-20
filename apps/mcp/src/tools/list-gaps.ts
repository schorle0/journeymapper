import { IdSchema } from '@journeymapper/model';
import type { GapView, Id } from '@journeymapper/model';
import { z } from 'zod';

import { apiErrorResult, toolResult } from '../format.js';
import type { ToolDefinition } from './index.js';

// `list_gaps` (BRANCH-CONTRACT 5): the gaps in a journey's official version, where the shared
// branches say the work really goes differently, with the stage names, the titles and the roles
// behind each. The server works them out on every request, so they are never stale. It only
// reads.

const inputSchema = z.strictObject({
  journeyId: IdSchema.describe(
    'The id of the journey to read the gaps of, as list_journeys gives it.',
  ),
});

/** What `list_gaps` returns: the gaps route's answer. */
export interface ListGapsResult {
  /** The official version the gaps are measured against; null when the journey has none yet. */
  versionId: Id | null;
  /** Most branches first. */
  gaps: GapView[];
}

/** The journey in a sentence: `'Frailty pathway'`, or `The journey` when its name is unknown. */
function journeyIn(name: string | undefined, start: boolean): string {
  return name === undefined ? (start ? 'The journey' : 'the journey') : `'${name}'`;
}

/** What the sentence calls the version: `version 1`, or `the official version`. */
function versionIn(number: number | undefined): string {
  return number === undefined ? 'the official version' : `version ${number}`;
}

/**
 * The sentence before the result. With gaps: `7 gaps in 'Frailty pathway' on version 1; 1 is
 * ready for a proposal.` Without any: `No gaps in 'Frailty pathway' on version 1 yet.` Without an
 * official version: `'Frailty pathway' has no official version yet, so it has no gaps. Ask the
 * person to release version 1 in My step.` A name or number that couldn't be read is left plain.
 */
export function gapsSentence(
  result: ListGapsResult,
  journeyName: string | undefined,
  versionNumber: number | undefined,
): string {
  if (result.versionId === null) {
    return (
      `${journeyIn(journeyName, true)} has no official version yet, so it has no gaps. ` +
      'Ask the person to release version 1 in My step.'
    );
  }
  const where = `${journeyIn(journeyName, false)} on ${versionIn(versionNumber)}`;
  const count = result.gaps.length;
  if (count === 0) {
    return `No gaps in ${where} yet.`;
  }
  const ready = result.gaps.filter((view) => view.reachedThreshold).length;
  const readiness =
    ready === 0
      ? 'none is ready for a proposal yet'
      : `${ready} ${ready === 1 ? 'is' : 'are'} ready for a proposal`;
  return `${count} gap${count === 1 ? '' : 's'} in ${where}; ${readiness}.`;
}

export const listGapsTool: ToolDefinition<typeof inputSchema> = {
  name: 'list_gaps',
  title: 'List gaps',
  description:
    "Lists the gaps in a journey's official version: the places where the branches that people " +
    'have shared say the work really goes differently. A gap is a step that is missing, moved, ' +
    'done differently, or an extra step the official version lacks, and it counts how many ' +
    'shared branches say so. Each gap has its kind, the stage name and the step title, the ' +
    'roles of the people behind it, the ids of the branches, and whether enough branches agree ' +
    'for a proposal (reachedThreshold). The most agreed gaps come first. ' +
    'Use it to see where reality and the plan differ before you suggest changes or record a ' +
    'branch. A journey with no official version has no gaps yet. It only reads: nothing ' +
    'changes.',
  inputSchema,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async handler({ journeyId }, ctx) {
    const answer = await ctx.api.gaps(journeyId);
    if (!answer.ok) {
      return apiErrorResult(answer.error);
    }
    const result: ListGapsResult = { versionId: answer.value.versionId, gaps: answer.value.gaps };

    // The route doesn't name the journey or number the version; the state does. The gaps matter
    // more than the words around them, so a state that can't be read only shortens the sentence.
    const state = await ctx.api.state();
    const journeyName = state.ok
      ? state.value.state.journeys[journeyId]?.draft.journey.name
      : undefined;
    const versionNumber =
      state.ok && result.versionId !== null
        ? state.value.state.versions[result.versionId]?.number
        : undefined;
    return toolResult(gapsSentence(result, journeyName, versionNumber), result);
  },
};
