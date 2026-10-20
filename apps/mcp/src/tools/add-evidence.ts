import { IdSchema, NonBlankSchema } from '@journeymapper/model';
import type { Evidence, Id } from '@journeymapper/model';
import { z } from 'zod';

import type { AddEvidenceRequest, LocalApi } from '../api.js';
import { apiErrorResult, toolResult } from '../format.js';
import type { ToolDefinition } from './index.js';
import { elementTitleIn, hasStageIn } from './shared.js';

// `add_evidence` (DECISION-CONTRACT 5.2, 4.3, D22, B63): adds a piece of evidence to a journey,
// attached to a step, a stage, a gap, a proposal, a decision or an investigation of it. It is one
// of the three things Claude writes directly, and the evidence shows as Claude's. It writes one
// entry in the command log, an `addEvidence` by the assistant, and never changes a draft or a
// version. Claude may give evidence up to `quantitative`: `tested` evidence comes from a person,
// and the tool refuses it before it asks the server.

/** The strengths Claude may give, weakest first: up to `quantitative` (D22). */
const STRENGTHS = ['assumption', 'anecdote', 'qualitative', 'quantitative'] as const;

/** The most characters of the summary and of the source (DECISION-CONTRACT 4.3). */
const MAX_SUMMARY_LENGTH = 2_000;
const MAX_SOURCE_LENGTH = 500;

/** The input error for a strength Claude can't give; `tested` is named, because it is the likely one. */
export const TESTED_MESSAGE =
  'Claude can add evidence up to quantitative. Tested evidence comes from a person, so you ' +
  "can't add it: choose assumption, anecdote, qualitative or quantitative.";

/** The input error for any other strength. */
export const STRENGTH_MESSAGE = 'must be assumption, anecdote, qualitative or quantitative';

/** What the sentence calls the thing the evidence is attached to when it can't be told. */
export const UNKNOWN_TARGET = 'the item';

const inputSchema = z.strictObject({
  journeyId: IdSchema.describe(
    'The id of the journey the evidence belongs to, as list_journeys gives it.',
  ),
  attachedTo: IdSchema.describe(
    'The id of what the evidence is about: a step or stage of the journey (from ' +
      'get_blueprint_context), a gap (from list_gaps), or a proposal, decision or investigation ' +
      'of the journey (from list_open_decisions or get_decision). Ids are never guessed.',
  ),
  strength: z
    .enum(STRENGTHS, {
      error: (issue) => (issue.input === 'tested' ? TESTED_MESSAGE : STRENGTH_MESSAGE),
    })
    .describe(
      'How strong the evidence is, never stronger than it is: assumption (something believed ' +
        "and not checked), anecdote (one person's account), qualitative (what several people " +
        'say, gathered on purpose) or quantitative (something counted or measured). You cannot ' +
        'add tested evidence: it comes from a person.',
    ),
  summary: NonBlankSchema.max(
    MAX_SUMMARY_LENGTH,
    `can be at most ${MAX_SUMMARY_LENGTH.toLocaleString('en-GB')} characters; say only what ` +
      'the evidence shows',
  ).describe(
    `What the evidence shows, in plain words, at most ${MAX_SUMMARY_LENGTH.toLocaleString('en-GB')} ` +
      'characters. Say only what the source says: never invent a number or a finding.',
  ),
  source: NonBlankSchema.max(
    MAX_SOURCE_LENGTH,
    `can be at most ${MAX_SOURCE_LENGTH} characters; name the source briefly`,
  ).describe(
    `Where the evidence comes from, at most ${MAX_SOURCE_LENGTH} characters, for example "Ward ` +
      'audit, March". It must be a real source the person gave you.',
  ),
});

/** What `add_evidence` returns. */
export interface AddEvidenceResult {
  evidenceId: Id;
  journeyId: Id;
  attachedTo: Id;
  strength: Evidence['strength'];
}

/** How the sentence names a strength: `quantitative`, but `anecdotal` for an anecdote. */
const STRENGTH_WORDS: Readonly<Record<Evidence['strength'], string>> = {
  assumption: 'assumption-level',
  anecdote: 'anecdotal',
  qualitative: 'qualitative',
  quantitative: 'quantitative',
  tested: 'tested',
};

/**
 * The sentence before the result: `Added quantitative evidence to 'Call the pharmacy'. It shows
 * as Claude's.` `target` is what the evidence is attached to: the step's title in quotes, or
 * `the stage`, `the gap`, `the proposal`, `the decision` or `the investigation`.
 */
export function evidenceSentence(strength: Evidence['strength'], target: string): string {
  return `Added ${STRENGTH_WORDS[strength]} evidence to ${target}. It shows as Claude's.`;
}

/**
 * What the sentence calls the thing the evidence is attached to. The server only accepts a step
 * or stage of the journey, a gap of it now, or its proposal, decision or investigation, so what
 * isn't a step, a stage or in the flow is a gap.
 */
async function targetWords(api: LocalApi, journeyId: Id, attachedTo: Id): Promise<string> {
  const state = await api.state();
  if (!state.ok) {
    return UNKNOWN_TARGET;
  }
  const title = elementTitleIn(state.value.state, journeyId, attachedTo);
  if (title !== undefined) {
    return `'${title}'`;
  }
  if (hasStageIn(state.value.state, journeyId, attachedTo)) {
    return 'the stage';
  }
  const flow = await api.flow({ journeyId });
  if (!flow.ok) {
    return UNKNOWN_TARGET;
  }
  if (flow.value.proposals.some((proposal) => proposal.id === attachedTo)) {
    return 'the proposal';
  }
  if (flow.value.decisions.some((decision) => decision.id === attachedTo)) {
    return 'the decision';
  }
  if (flow.value.investigations.some((investigation) => investigation.id === attachedTo)) {
    return 'the investigation';
  }
  return 'the gap';
}

export const addEvidenceTool: ToolDefinition<typeof inputSchema> = {
  name: 'add_evidence',
  title: 'Add evidence',
  description:
    'Adds a piece of evidence to a journey, attached to a step, a stage, a gap, a proposal, a ' +
    'decision or an investigation of it. It shows in the journeymapper app as yours, with its ' +
    'strength, summary and source. It changes no draft and no version: it is a record beside ' +
    'the journey. ' +
    'Add evidence only when the person has given you a real source, such as a document, a set ' +
    'of interview notes or a log, and cite it in source. Never invent a number, a finding or a ' +
    "source, and never rate evidence higher than it is: one person's account is an anecdote. " +
    'You can add evidence up to quantitative; tested evidence comes from a person, and is ' +
    'refused. ' +
    'To cite evidence in a proposal, add it first and pass the id it returns (evidenceId) in ' +
    'propose_change as evidenceIds. If anything is wrong, nothing is added and you get the ' +
    'problem in plain words.',
  inputSchema,
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  async handler({ journeyId, attachedTo, strength, summary, source }, ctx) {
    const body: AddEvidenceRequest = {
      client: ctx.client(),
      attachedTo,
      strength,
      summary,
      source,
    };
    const added = await ctx.api.addEvidence(journeyId, body);
    if (!added.ok) {
      return apiErrorResult(added.error);
    }

    const { evidence } = added.value;
    const result: AddEvidenceResult = {
      evidenceId: evidence.id,
      journeyId,
      attachedTo: evidence.attachedTo,
      strength: evidence.strength,
    };

    // The evidence is saved whatever happens here, so the words around it only get less exact
    // when they can't be read: a step reads by its title, anything else by its kind.
    const target = await targetWords(ctx.api, journeyId, evidence.attachedTo);
    return toolResult(evidenceSentence(evidence.strength, target), result);
  },
};
