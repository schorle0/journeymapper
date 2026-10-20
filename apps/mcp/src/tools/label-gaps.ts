import { IdSchema, MAX_GAP_LABEL_LENGTH, NonBlankSchema } from '@journeymapper/model';
import type { GapLabel, Id } from '@journeymapper/model';
import { z } from 'zod';

import { apiErrorResult, toolResult } from '../format.js';
import type { ToolDefinition } from './index.js';
import { counted, journeyIn, own } from './shared.js';
import { UNKNOWN_JOURNEY_NAME } from './suggest-changes.js';

// `label_gaps` (DECISION-CONTRACT 5.2, D33, B63): gives gaps short labels, so that gaps about the
// same underlying issue share one and show as a group in the app. It is one of the three things
// Claude writes directly, and each label is marked as Claude's. A label changes nothing else: not
// the gap, not its branches, not any version, and not the draft or the log. A new label replaces
// the gap's old one.

/** The most labels one call may carry (DECISION-CONTRACT 5.2). */
export const MAX_LABELS_PER_CALL = 100;

/** The title a label's gap reads as when the journey's gaps can't be read after labelling. */
export const UNKNOWN_GAP_TITLE = 'a gap';

const journeyIdField = IdSchema.describe(
  'The id of the journey whose gaps you label, as list_journeys gives it.',
);

const labelField = NonBlankSchema.max(
  MAX_GAP_LABEL_LENGTH,
  `can be at most ${MAX_GAP_LABEL_LENGTH} characters; use a few plain words`,
).describe(
  `A few plain words, at most ${MAX_GAP_LABEL_LENGTH} characters, with no roles and no names, ` +
    'for example "Medicines checks". Give gaps about the same issue the same label, spelled ' +
    'the same way, so they show as one group.',
);

const gapIdField = IdSchema.describe(
  'The id of the gap to label, exactly as list_gaps gives it. Ids are never guessed.',
);

const inputSchema = z.strictObject({
  journeyId: journeyIdField,
  labels: z
    .array(
      z.strictObject({
        gapId: gapIdField,
        label: labelField,
      }),
    )
    .min(1, 'must hold at least one label')
    .max(
      MAX_LABELS_PER_CALL,
      `can hold at most ${MAX_LABELS_PER_CALL} labels; send the rest in another call`,
    )
    .describe(
      `The labels for the journey's gaps, 1 to ${MAX_LABELS_PER_CALL} of them, each with the id ` +
        'of one gap and its label. Give each gap one label. A new label replaces the label the ' +
        'gap had.',
    ),
});

/** One label as `label_gaps` returns it, with the title of the gap it is on. */
export interface LabelledGap {
  gapId: Id;
  /** The label as the server saved it: trimmed. */
  label: string;
  /** The title of the gap's step, as list_gaps gives it. */
  title: string;
}

/** What `label_gaps` returns. */
export interface LabelGapsResult {
  journeyId: Id;
  journeyName: string;
  /** The labels this call wrote, in the order they were sent. */
  labels: LabelledGap[];
}

/**
 * The sentence before the result: `Labelled 5 gaps in 2 groups for 'Frailty pathway'.` A group is
 * gaps that share a label. A journey whose name couldn't be read is `the journey`.
 */
export function labelSentence(
  gapCount: number,
  groupCount: number,
  journeyName: string | undefined,
): string {
  return (
    `Labelled ${counted(gapCount, 'gap')} in ${counted(groupCount, 'group')} for ` +
    `${journeyIn(journeyName)}.`
  );
}

/** The labels the server saved for the gaps this call named, in the order they were sent. */
function writtenIn(saved: readonly GapLabel[], sent: readonly { gapId: Id }[]): GapLabel[] {
  return sent.flatMap(({ gapId }) => {
    const found = saved.find((label) => label.gapId === gapId);
    return found === undefined ? [] : [found];
  });
}

export const labelGapsTool: ToolDefinition<typeof inputSchema> = {
  name: 'label_gaps',
  title: 'Label gaps',
  description:
    "Gives a journey's gaps short labels, so that gaps about the same underlying issue share " +
    'one label and show as a group in the journeymapper app. A label is a few plain words of at ' +
    `most ${MAX_GAP_LABEL_LENGTH} characters, with no roles and no names, such as "Medicines ` +
    'checks". Give gaps about the same issue the same label, spelled the same way. Send all the ' +
    `labels for a journey in one call, ${MAX_LABELS_PER_CALL} at most, each with the id of a gap ` +
    "exactly as list_gaps gives it: call list_gaps first. A new label replaces the gap's old one. " +
    'It changes nothing else: not the gap, not the branches behind it, not any version and not ' +
    'the draft. The labels you write show as yours. ' +
    'If anything is wrong, nothing is labelled and you get the problem in plain words: fix it ' +
    'and send the whole call again. The result lists each label with the title of its gap.',
  inputSchema,
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  async handler({ journeyId, labels }, ctx) {
    const written = await ctx.api.labelGaps(journeyId, { client: ctx.client(), labels });
    if (!written.ok) {
      return apiErrorResult(written.error);
    }

    // The labels are saved whatever happens here, so the names around them only shorten the
    // answer when they can't be read: the gaps give each label's title, the state the journey's.
    const gaps = await ctx.api.gaps(journeyId);
    const titles = new Map(gaps.ok ? gaps.value.gaps.map((view) => [view.gap.id, view.title]) : []);
    const state = await ctx.api.state();
    const journeyName = state.ok
      ? own(state.value.state.journeys, journeyId)?.draft.journey.name
      : undefined;

    const saved = writtenIn(written.value.labels, labels).map((label): LabelledGap => ({
      gapId: label.gapId,
      label: label.label,
      title: titles.get(label.gapId) ?? UNKNOWN_GAP_TITLE,
    }));
    const result: LabelGapsResult = {
      journeyId,
      journeyName: journeyName ?? UNKNOWN_JOURNEY_NAME,
      labels: saved,
    };
    const groups = new Set(saved.map((label) => label.label)).size;
    return toolResult(labelSentence(saved.length, groups, journeyName), result);
  },
};
