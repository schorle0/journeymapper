import { isId, LOCAL_USER } from '@journeymapper/model';
import { describe, expect, it } from 'vitest';

import {
  buildFrailtySeed,
  createSeedContext,
  readSeedRenders,
  SEED_EPOCH_MS,
  SEED_PACKAGE,
  seedRendersDir,
  seedId,
  seedRenders,
} from './index.js';

const NOW = '2026-10-17T12:00:00.000Z';
const MS_PER_DAY = 86_400_000;

describe('@journeymapper/seed', () => {
  it('names its package', () => {
    expect(SEED_PACKAGE).toBe('@journeymapper/seed');
  });

  it('exports the seed builder and its id helpers', () => {
    const plan = buildFrailtySeed(createSeedContext(NOW));
    expect(plan.service.name).toBe('Frailty pathway (demo)');
    expect(isId(seedId('service.frailty'))).toBe(true);
    expect(SEED_EPOCH_MS).toBe(Date.UTC(2026, 9, 1));
  });

  it('exports the drawings that ship with the seed, and where they are', async () => {
    const plan = buildFrailtySeed(createSeedContext(NOW));
    expect(await seedRenders(plan)).toHaveLength(11);
    expect(readSeedRenders()).toHaveLength(11);
    expect(seedRendersDir()).toMatch(/seed[\\/]renders[\\/]?$/);
  });
});

describe('createSeedContext', () => {
  const ctx = createSeedContext(NOW);

  it('makes ids with seedId', () => {
    expect(ctx.id('stage.access-care')).toBe(seedId('stage.access-care'));
  });

  it('counts days back from now, in UTC', () => {
    expect(ctx.at(0)).toBe(NOW);
    expect(ctx.at(1)).toBe('2026-10-16T12:00:00.000Z');
    expect(ctx.at(30)).toBe('2026-09-17T12:00:00.000Z');
    expect(Date.parse(NOW) - Date.parse(ctx.at(120))).toBe(120 * MS_PER_DAY);
  });

  it('acts as the single local user', () => {
    expect(ctx.actor).toStrictEqual(LOCAL_USER);
  });

  it('refuses a now that is not a date', () => {
    expect(() => createSeedContext('last Tuesday')).toThrow(RangeError);
  });
});
