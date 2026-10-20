import { LOCAL_USER } from '@journeymapper/model';
import type { AnyCommand, Id } from '@journeymapper/model';
import { buildFrailtySeed, createSeedContext } from '@journeymapper/seed';
import type { SeedPlan } from '@journeymapper/seed';

import type { BlueprintStore, StoreResult } from '../store/index.js';

// The seed loader: puts the demo plan into a store through the command log, so the log can
// replay it. The plan is typed commands (see `@journeymapper/seed`); this file only runs them.
// After the commands it releases version 1 of each journey (a logged command, B47) and inserts
// the plan's branches, which live in their own table outside the log (B48).

export interface LoadedSeed {
  serviceId: Id;
  /** Each seed journey's id, by the plan's key for it (`frailty`, `medicines`), in plan order. */
  journeyIds: Record<string, Id>;
  /** Each seed journey's version 1 id, by the plan's key for the journey, in plan order. */
  versionIds: Record<string, Id>;
  /** Each seed branch's id, by the plan's key for it (`nurse`, `gp`, ...), in plan order. */
  branchIds: Record<string, Id>;
  /** How many log entries the load wrote: releasing a version is one, inserting a branch is none. */
  entries: number;
}

/**
 * Loads the frailty pathway demo into `store`: the service, every journey, then for each
 * journey its records and its blueprint commands, one log entry per command, all made by the
 * local user at `options.now`. Then it releases version 1 of each journey, one log entry each,
 * and inserts the plan's branches in plan order. Stops at the first failure and returns that
 * error, with a message naming the step: the journey and the command's position in it (counted
 * from 1), the version being released, or the branch being added.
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

  const versionIds: Record<string, Id> = {};
  for (const { journeyKey, id, note } of plan.versions) {
    const journey = plan.journeys.find((candidate) => candidate.key === journeyKey);
    if (journey === undefined) {
      return {
        ok: false,
        error: {
          code: 'NOT_FOUND',
          message: `The seed failed while releasing version 1: it has no journey "${journeyKey}".`,
        },
      };
    }
    const released = write(
      null,
      {
        type: 'releaseVersion',
        version: { id, journeyId: journey.journey.id, number: 1, note, releasedAt: options.now },
      },
      `The seed failed while releasing version 1 of the journey "${journeyKey}"`,
    );
    if (!released.ok) {
      return released;
    }
    versionIds[journeyKey] = id;
    entries += 1;
  }

  const branchIds: Record<string, Id> = {};
  for (const { key, branch } of plan.branches) {
    const inserted = store.insertBranch(branch);
    if (!inserted.ok) {
      const { code, message } = inserted.error;
      return {
        ok: false,
        error: { code, message: `The seed failed while adding the branch "${key}": ${message}` },
      };
    }
    branchIds[key] = branch.id;
  }

  return {
    ok: true,
    value: {
      serviceId: plan.service.id,
      journeyIds: Object.fromEntries(plan.journeys.map(({ key, journey }) => [key, journey.id])),
      versionIds,
      branchIds,
      entries,
    },
  };
}
