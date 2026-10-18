// The versions of the texts that travel with the MCP server (MCP-CONTRACT 7.8, B43): the two
// prompts and the modelling guide. Prompt descriptions and the guide's title and heading take
// their number from here. `content.test.ts` hashes each text and fails when a text changes
// without a new version: bump the number here, then record the new version and hash in
// `fixtures/content-hashes.json`.

export const CONTENT_VERSIONS = {
  map_document: 1,
  structure_account: 1,
  'guide/modelling': 1,
} as const;

/** The name of a versioned text: a prompt's name, or `guide/modelling`. */
export type ContentName = keyof typeof CONTENT_VERSIONS;
