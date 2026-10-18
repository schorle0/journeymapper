// The server package's public API: the local HTTP server (contract 3), the seed loader and the
// SQLite store. `main.ts` is the command line that starts it.
export const SERVER_PACKAGE = '@journeymapper/server';

export { startServer } from './http/server.js';
export type { RunningServer, ServerOptions } from './http/server.js';
export { loadSeed } from './seed/load.js';
export type { LoadedSeed } from './seed/load.js';
export { BlueprintStore } from './store/index.js';
export type { StoreResult, WriteResult } from './store/index.js';
