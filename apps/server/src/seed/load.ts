import { LOCAL_USER } from '@journeymapper/model';
import type { AnyCommand, Id } from '@journeymapper/model';
import { buildFrailtySeed, createSeedContext } from '@journeymapper/seed';
import type { SeedPlan } from '@journeymapper/seed';

import type { BlueprintStore, StoreResult } from '../store/index.js';

// The seed loader: puts the demo plan into a store through the command log, so the log can
// replay it. The plan is typed commands (see `@journeymapper/seed`); this file only runs them.

export interface LoadedSeed {
  serviceId: Id;
  /** Each seed journey's id, by the plan's key for it (`frailty`, `medicines`), in plan order. */
  journeyIds: Record<string, Id>;
  /** How many log entries the load wrote. */
  entries: number;
}

/**
 * Loads the frailty pathway demo into `store`: the service, every journey, then for each
 * journey its records and its blueprint commands, one log entry per command, all made by the
 * local user at `options.now`. Stops at the first failure and returns that error, with a
 * message naming the journey and the command's position in it (counted from 1).
 */
export function loadSeed(store: BlueprintStore, options: { now: string }): StoreResult<LoadedSeed> {
  let plan: SeedPlan;
  try {
    plan = buildFrailtySeed(createSeedContext(options.now));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ok: false, error: { code: 'INVALID_COMMAND', message: reason } };
  }

  const write = (journeyId: Id | null, command: AnyCommand, where: string): StoreResult<null> => {
    const result = store.execute(journeyId, [command], LOCAL_USER, options.now);
    if (!result.ok) {
      const { code, message } = result.error;
      return { ok: false, error: { code, message: `${where}: ${message}` } };
    }
    return { ok: true, value: null };
  };

  const createdService = write(
    null,
    { type: 'createService', service: plan.service },
    'The seed failed while creating the service',
  );
  if (!createdService.ok) {
    return createdService;
  }
  let entries = 1;

  for (const { key, journey } of plan.journeys) {
    const createdJourney = write(
      null,
      { type: 'createJourney', journey },
      `The seed failed while creating the journey "${key}"`,
    );
    if (!createdJourney.ok) {
      return createdJourney;
    }
    entries += 1;
  }

  for (const { key, journey, records, commands } of plan.journeys) {
    const all: AnyCommand[] = [...records, ...commands];
    for (const [index, command] of all.entries()) {
      const written = write(
        journey.id,
        command,
        `The seed failed in the journey "${key}" at command ${index + 1} of ${all.length} ("${command.type}")`,
      );
      if (!written.ok) {
        return written;
      }
      entries += 1;
    }
  }

  return {
    ok: true,
    value: {
      serviceId: plan.service.id,
      journeyIds: Object.fromEntries(plan.journeys.map(({ key, journey }) => [key, journey.id])),
      entries,
    },
  };
}
