// Placeholder entry point; later tasks replace it with the local HTTP server.
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { MODEL_PACKAGE } from '@journeymapper/model';
import { SEED_PACKAGE } from '@journeymapper/seed';

export const SERVER_PACKAGE = '@journeymapper/server';

/** Names the workspace packages the server is built from. */
export function describeWorkspace(): readonly string[] {
  return [MODEL_PACKAGE, SEED_PACKAGE, SERVER_PACKAGE];
}

/** True when this file is the entry point Node was started with, not an import. */
function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) {
    return false;
  }
  try {
    return pathToFileURL(realpathSync(entry)).href === import.meta.url;
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  for (const name of describeWorkspace()) {
    console.log(name);
  }
}
