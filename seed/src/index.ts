// The demo seed: a plan of typed commands for the "Frailty pathway (demo)" service, and the
// drawings of its pictures (seed/renders). Loading the plan and the drawings into the store is the
// seed loader's job (apps/server).

export const SEED_PACKAGE = '@journeymapper/seed';

export { buildFrailtySeed } from './frailty.js';
export { SEED_EPOCH_MS, seedId } from './ids.js';
export { createSeedContext } from './plan.js';
export {
  readSeedRenders,
  seedRenderFileName,
  seedRenderKeyOf,
  seedRendersDir,
  seedRenders,
} from './renders.js';
export type { SeedRender, SeedRenderFile } from './renders.js';
export type {
  ExpectedGap,
  ExpectedLint,
  SeedBranch,
  SeedBranchDiff,
  SeedContext,
  SeedFlow,
  SeedJourney,
  SeedPlan,
  SeedVersion,
} from './plan.js';
