import { z } from 'zod';

import { mapDocumentJob, promptInstructions, promptMessages } from '../content/rules.js';
import { CONTENT_VERSIONS } from '../content/versions.js';
import { embeddedModellingGuide } from '../resources/modelling-guide.js';
import type { PromptDefinition } from './index.js';

// `map_document` (MCP-CONTRACT 7.6): map a document into a journey, as a new journey in the
// closest service or into one that exists, with one `suggest_changes` call. It returns three user
// messages: the rules, the modelling guide as an embedded resource, and the document in a fence.

const argsSchema = z.object({
  document: z
    .string()
    .refine((text) => text.trim() !== '', 'must not be blank')
    .describe('The document to map into a journey. Paste its text here.'),
  journeyName: z
    .string()
    .optional()
    .describe(
      'Optional. The name for the new journey. Leave it out and Claude picks a short name from ' +
        'the document.',
    ),
  journeyId: z
    .string()
    .optional()
    .describe(
      'Optional. The id of an existing journey to map the document into, instead of proposing a ' +
        'new journey. Claude can find ids with list_journeys.',
    ),
});

export const mapDocumentPrompt: PromptDefinition<typeof argsSchema> = {
  name: 'map_document',
  title: `Map a document into a journey (v${CONTENT_VERSIONS.map_document})`,
  description:
    'Turn a document into suggested changes: a new journey in the closest service, or changes to ' +
    'a journey that exists. You review and accept them in the journeymapper app ' +
    `(v${CONTENT_VERSIONS.map_document}).`,
  argsSchema,
  async render({ document, journeyName, journeyId }, ctx) {
    return promptMessages({
      instructions: promptInstructions(mapDocumentJob({ journeyName, journeyId })),
      guide: await embeddedModellingGuide(ctx),
      materialIntro: 'The document to map is between the fences below.',
      material: document,
    });
  },
};
