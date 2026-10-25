import { IdSchema, lint } from '@journeymapper/model';
import type { Id, LintIssue } from '@journeymapper/model';
import { z } from 'zod';

import { apiErrorResult, toolError, toolResult } from '../format.js';
import type { ToolDefinition } from './index.js';

// `lint_blueprint` (MCP-CONTRACT 7.5): the lint warnings of a journey's draft, from the model's
// `lint` with the journey's evidence and the MCP process's clock. It only reads.

/** What `lint_blueprint` returns. */
export interface LintBlueprintResult {
  journeyId: Id;
  journeyName: string;
  issues: LintIssue[];
}

const inputSchema = z.strictObject({
  journeyId: IdSchema.describe(
    'The id of the journey to check: 26 letters and digits, as list_journeys and ' +
      'get_blueprint_context give them.',
  ),
});

/** The sentence before the result: `'Hospital discharge' has 3 lint warnings.` */
export function lintSentence(journeyName: string, count: number): string {
  const warnings =
    count === 0 ? 'no lint warnings' : count === 1 ? '1 lint warning' : `${count} lint warnings`;
  return `'${journeyName}' has ${warnings}.`;
}

/** The message for a journey id that names no journey. */
export function unknownJourneyMessage(journeyId: string): string {
  return `There is no journey with the id ${journeyId}. Call list_journeys to see the journeys and their ids.`;
}

export const lintBlueprintTool: ToolDefinition<typeof inputSchema> = {
  name: 'lint_blueprint',
  title: 'Lint a journey',
  description:
    "Checks a journey's draft against journeymapper's lint rules and returns every warning: " +
    'stages without an intended outcome, elements without an owner role, decisions with no ' +
    'or only weak evidence, elements and sources not verified in the last 90 days, handoffs ' +
    'that lead to nothing, agents with no escalation, agents with delegated or autonomous ' +
    'authority under a hard limit, hard limits that apply to nothing, and steps marked at risk. ' +
    'Each warning ' +
    "has its rule, the kind and id of what it's about, and a plain message. Warnings never " +
    'block anything. ' +
    'Use it to find gaps worth suggesting fixes for, and after suggest_changes to check what a ' +
    'suggestion leaves. audit_blueprint gives the same warnings ranked by what to fix first. It ' +
    'only reads: nothing changes.',
  inputSchema,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async handler({ journeyId }, ctx) {
    const answer = await ctx.api.state();
    if (!answer.ok) {
      return apiErrorResult(answer.error);
    }
    const journey = answer.value.state.journeys[journeyId];
    if (journey === undefined) {
      return toolError(unknownJourneyMessage(journeyId));
    }
    const { draft, records } = journey;
    const result: LintBlueprintResult = {
      journeyId,
      journeyName: draft.journey.name,
      issues: lint(draft, { evidence: records.evidence, now: ctx.now() }),
    };
    return toolResult(lintSentence(result.journeyName, result.issues.length), result);
  },
};
