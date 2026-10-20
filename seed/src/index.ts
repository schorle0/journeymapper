// The demo seed: a plan of typed commands for the "Frailty pathway (demo)" service. Loading the
// plan into the store is the seed loader's job (apps/server).

export const SEED_PACKAGE = '@journeymapper/seed';

export { buildFrailtySeed } from './frailty.js';
export { SEED_EPOCH_MS, seedId } from './ids.js';
export { createSeedContext } from './plan.js';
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
