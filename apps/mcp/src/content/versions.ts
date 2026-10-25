// The versions of the texts that travel with the MCP server (MCP-CONTRACT 7.8, B43): the seven
// prompts and the modelling guide. Prompt descriptions and the guide's title and heading take
// their number from here. `content.test.ts` hashes each text and fails when a text changes
// without a new version: bump the number here, then record the new version and hash in
// `fixtures/content-hashes.json`.

export const CONTENT_VERSIONS = {
  map_document: 1,
  structure_account: 2,
  // M4 (DECISION-CONTRACT 5.3): the three prompts for proposals, gap labels and the board summary.
  draft_proposal: 1,
  group_gaps: 1,
  write_board_summary: 1,
  // M5 (DEPTH-CONTRACT 5): the guide gains "Briefs and exports". The prompts' own text is
  // unchanged, so they keep their versions (B54).
  // M7 (CONTEXT-CONTRACT 3.3): the prompt that audits a journey, and the guide's v5: the three
  // source commands, "Sources" and "The audit". The other prompts' own text is unchanged.
  audit_blueprint: 1,
  // M8 (VISUAL-CONTRACT 6): the prompt that draws a journey's pictures, and the guide's v6:
  // pictures and recipes, feelings and their basis, status and touchpoints, the cast, the six new
  // commands, and the three new sections of the stage brief. The other prompts' text is unchanged.
  draw_pictures: 1,
  'guide/modelling': 6,
} as const;

/** The name of a versioned text: a prompt's name, or `guide/modelling`. */
export type ContentName = keyof typeof CONTENT_VERSIONS;
