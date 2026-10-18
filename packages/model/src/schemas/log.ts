import { z } from 'zod';

import { AnyCommandSchema } from './commands.js';
import { ActorSchema, IdSchema, IsoDateTimeSchema, PositiveIntSchema } from './entities.js';

/** One entry of the append-only command log (contract section 10). */
export const LogEntrySchema = z.strictObject({
  seq: PositiveIntSchema, // 1, 2, 3, … with no gaps
  at: IsoDateTimeSchema, // when it was applied
  actor: ActorSchema,
  journeyId: IdSchema.nullable(), // null for workspace commands
  kind: z.enum(['do', 'undo', 'redo']),
  targetSeq: PositiveIntSchema.nullable(), // undo: the entry it undoes; redo: the undo entry it reverses
  commands: z.array(AnyCommandSchema),
  inverse: z.array(AnyCommandSchema), // what undoes this entry, in the order to apply it
  // D25: only on the entries that apply an accepted suggestion.
  source: z.strictObject({ kind: z.literal('suggestion'), suggestionId: IdSchema }).optional(),
});
