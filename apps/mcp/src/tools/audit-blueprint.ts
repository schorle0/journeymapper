import { audit, IdSchema, officialVersion } from '@journeymapper/model';
import type { AuditFinding, Id, JourneySnapshot, WorkspaceState } from '@journeymapper/model';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';

import { apiErrorResult, toolError } from '../format.js';
import { noVersionMessage } from './get-blueprint-context.js';
import type { ToolDefinition } from './index.js';
import { unknownJourneyMessage } from './lint-blueprint.js';
import { counted, own } from './shared.js';

// `audit_blueprint` (CONTEXT-CONTRACT 3.3, D38): a journey's lint warnings ranked by what to fix
// first, in four tiers, each with the step, stage or hard limit it is about and one plain
// sentence on what to do. The ranking and the sentences are the model's `audit`, which reads
// the journey's evidence and the MCP process's clock like `lint_blueprint` does; this tool adds
// the names of the targets and the words around them. It reads the draft, or with
// `version: 'official'` the journey's official version, as `get_blueprint_context` does. It
// only reads.

const inputSchema = z.strictObject({
  journeyId: IdSchema.optional().describe(
    'The id of the journey to audit, as list_journeys gives it. Leave it out only when ' +
      'journeymapper holds a single journey: then that one is audited.',
  ),
  version: z
    .enum(['draft', 'official'], { error: 'must be draft or official' })
    .default('draft')
    .describe(
      'Which version of the journey to audit. draft (the default) is the working blueprint ' +
        "people edit. official is the journey's official version, as it was released. A journey " +
        'with no official version answers that it has none.',
    ),
});

/** An audit finding with the name of what it is about. */
export interface NamedFinding extends AuditFinding {
  /**
   * What the finding is about, in words: a step as `"Title" in Stage`, a stage by its name, a hard
   * limit by its text, all on one line.
   */
  targetName: string;
}

/** What `audit_blueprint` returns. */
export interface AuditBlueprintResult {
  journeyId: Id;
  version: 'draft' | 'official';
  /** How many findings each tier has, tier 1 being the one to fix first. */
  counts: { 1: number; 2: number; 3: number; 4: number };
  /** Every finding, tier 1 first, in the model's order. */
  findings: NamedFinding[];
}

/** The message for a call that names no journey, when there is more than one to choose from. */
export const SAY_WHICH_JOURNEY_MESSAGE =
  'Say which journey to audit: give journeyId. Call list_journeys to see the journeys and their ids.';

/** The tier numbers, first to fix first. */
const TIERS = [1, 2, 3, 4] as const;

/** Text on one line, with each run of white space as one space. */
function oneLine(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/**
 * What a finding is about, named from the snapshot that was audited: a step as `"Title" in Stage`
 * (the title alone when its stage can't be found), a stage by its name, a hard limit by its text.
 * A target the snapshot doesn't hold, which a checked snapshot never has, is its kind and id.
 */
export function targetNameOf(snapshot: JourneySnapshot, target: AuditFinding['target']): string {
  switch (target.kind) {
    case 'element': {
      const element = own(snapshot.elements, target.id);
      if (element === undefined) {
        break;
      }
      const stage = own(snapshot.stages, element.stageId);
      const title = `"${oneLine(element.title)}"`;
      return stage === undefined ? title : `${title} in ${oneLine(stage.name)}`;
    }
    case 'stage': {
      const stage = own(snapshot.stages, target.id);
      if (stage !== undefined) {
        return oneLine(stage.name);
      }
      break;
    }
    case 'hardLimit': {
      const limit = snapshot.purpose?.hardLimits.find((found) => found.id === target.id);
      if (limit !== undefined) {
        return oneLine(limit.text);
      }
      break;
    }
  }
  return `${target.kind} ${target.id}`;
}

/** How many findings each tier has. */
function countsOf(findings: readonly AuditFinding[]): AuditBlueprintResult['counts'] {
  const counts = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const finding of findings) {
    counts[finding.tier] += 1;
  }
  return counts;
}

/** The target as the text block says it: `the step "Book transport" in Assess`. */
function targetPhrase(finding: NamedFinding): string {
  switch (finding.target.kind) {
    case 'element':
      return `the step ${finding.targetName}`;
    case 'stage':
      return `the stage "${finding.targetName}"`;
    case 'hardLimit':
      return `the hard limit "${finding.targetName}"`;
  }
}

/**
 * The sentence before the findings: `'Frailty pathway' has no audit findings.`, or
 * `'Frailty pathway' has 5 audit findings: 2 in tier 1, 1 in tier 2, 2 in tier 3.` For an official
 * version, `officialNumber` adds it: `'Frailty pathway', official version 2, has …`.
 */
export function auditSentence(
  journeyName: string,
  counts: AuditBlueprintResult['counts'],
  officialNumber?: number,
): string {
  const subject =
    officialNumber === undefined
      ? `'${journeyName}'`
      : `'${journeyName}', official version ${officialNumber},`;
  const total = TIERS.reduce((sum, tier) => sum + counts[tier], 0);
  if (total === 0) {
    return `${subject} has no audit findings.`;
  }
  const byTier = TIERS.filter((tier) => counts[tier] > 0)
    .map((tier) => `${counts[tier]} in tier ${tier}`)
    .join(', ');
  return `${subject} has ${counted(total, 'audit finding')}: ${byTier}.`;
}

/**
 * The text block's body: one group for each tier that has findings, tier 1 first, under its number
 * and name, each finding numbered from 1 across the groups (so the number says what to fix first),
 * with what it is about and its fix, each on lines of its own under the number. A message is put on
 * one line, whatever white space a name inside it holds. Empty when there are no findings.
 */
export function auditBody(findings: readonly NamedFinding[]): string {
  let number = 0;
  return TIERS.flatMap((tier) => {
    const inTier = findings.filter((finding) => finding.tier === tier);
    const first = inTier[0];
    if (first === undefined) {
      return [];
    }
    const lines = inTier.map((finding) => {
      number += 1;
      const start = `${number}. `;
      const indent = ' '.repeat(start.length);
      return [
        `${start}${oneLine(finding.message)}`,
        `${indent}About: ${targetPhrase(finding)} (${finding.target.kind} ${finding.target.id})`,
        `${indent}Fix: ${finding.fix}`,
      ].join('\n');
    });
    return [`Tier ${tier}: ${first.tierName} (${inTier.length})\n\n${lines.join('\n\n')}`];
  }).join('\n\n');
}

/** The journey the call is about: the one `journeyId` names, or the only one there is. */
function journeyIdOf(
  state: WorkspaceState,
  journeyId: Id | undefined,
): { ok: true; id: Id } | { ok: false; message: string } {
  if (journeyId !== undefined) {
    return own(state.journeys, journeyId) === undefined
      ? { ok: false, message: unknownJourneyMessage(journeyId) }
      : { ok: true, id: journeyId };
  }
  const ids = Object.keys(state.journeys);
  const [only] = ids;
  return ids.length === 1 && only !== undefined
    ? { ok: true, id: only }
    : { ok: false, message: SAY_WHICH_JOURNEY_MESSAGE };
}

export const auditBlueprintTool: ToolDefinition<typeof inputSchema> = {
  name: 'audit_blueprint',
  title: 'Audit a journey',
  description:
    'Audits a journey: its lint warnings ranked by what to fix first. Tier 1, Agents and hard ' +
    'limits: an agent with no escalation, an agent free to act under a hard limit, and a hard ' +
    'limit that applies to nothing. Tier 2, Ownership and hand-offs: steps with no owner role, ' +
    'hand-offs that lead to nothing, decisions on weak evidence and steps marked at risk. Tier 3, ' +
    'Freshness: sources ' +
    'and steps not checked for more than 90 days. Tier 4, Tidiness: stages with no intended ' +
    'outcome. Each finding has its tier, the rule, a plain message, the kind and id of what it ' +
    'is about with its name (a step with its stage, a stage, or a hard limit), and one sentence ' +
    'on how to fix it. The text lists them tier by tier, the first to fix first; the structured ' +
    'result also has the count for each tier. It reads the draft, or with version official the ' +
    "journey's official version. " +
    'Use it to see what needs attention in a journey, to explain the top findings in plain ' +
    'words, and to find fixes worth suggesting with suggest_changes. Some fixes you can make ' +
    'from what the blueprint says, such as linking a hand-off to the step that receives it. ' +
    'Others only a person knows, such as an owner, the role an agent escalates to, why a step is ' +
    'at risk, or whether a source still holds: ask them. It only reads: nothing changes.',
  inputSchema,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async handler({ journeyId, version }, ctx): Promise<CallToolResult> {
    const answer = await ctx.api.state();
    if (!answer.ok) {
      return apiErrorResult(answer.error);
    }
    const { state } = answer.value;
    const found = journeyIdOf(state, journeyId);
    if (!found.ok) {
      return toolError(found.message);
    }
    const journey = own(state.journeys, found.id);
    if (journey === undefined) {
      throw new Error(`The journey ${found.id} is not in the state the call read.`);
    }

    // The snapshot that is audited, and the number of the official version when it is one.
    let snapshot = journey.draft;
    let officialNumber: number | undefined;
    if (version === 'official') {
      const official = officialVersion(state, found.id);
      if (official === undefined) {
        return toolError(noVersionMessage(journey.draft.journey.name));
      }
      snapshot = official.snapshot;
      officialNumber = official.number;
    }

    const findings = audit(snapshot, journey.records, ctx.now()).map((finding): NamedFinding => ({
      ...finding,
      targetName: targetNameOf(snapshot, finding.target),
    }));
    const result: AuditBlueprintResult = {
      journeyId: found.id,
      version,
      counts: countsOf(findings),
      findings,
    };
    const sentence = auditSentence(snapshot.journey.name, result.counts, officialNumber);
    return {
      content: [
        {
          type: 'text',
          text: findings.length === 0 ? sentence : `${sentence}\n\n${auditBody(findings)}`,
        },
      ],
      structuredContent: result,
    };
  },
};
