import { applyToWorkspace, emptyWorkspace, LOCAL_USER } from '@journeymapper/model';
import type { AnyCommand, Id, WorkspaceState } from '@journeymapper/model';
import { buildFrailtySeed, createSeedContext } from '@journeymapper/seed';

// The frailty demo as a workspace in memory, for component tests (contract 6.3). It applies the
// seed plan in the same order as the server's `loadSeed`, one command at a time, so components
// see the state the server would serve. Tests only: it imports the seed, a dev dependency.

/** The default "now" the seed is built at, so every test sees the same timestamps. */
export const SEED_NOW = '2026-10-17T12:00:00.000Z';

export function seedWorkspace(now: string = SEED_NOW): WorkspaceState {
  const plan = buildFrailtySeed(createSeedContext(now));
  let state = emptyWorkspace();

  const step = (journeyId: Id | null, command: AnyCommand, where: string): void => {
    const result = applyToWorkspace(state, journeyId, [command], LOCAL_USER);
    if (!result.ok) {
      throw new Error(`${where}: ${result.error.message}`);
    }
    state = result.state;
  };

  step(
    null,
    { type: 'createService', service: plan.service },
    'The seed failed while creating the service',
  );
  for (const { key, journey } of plan.journeys) {
    step(
      null,
      { type: 'createJourney', journey },
      `The seed failed while creating the journey "${key}"`,
    );
  }
  for (const { key, journey, records, commands } of plan.journeys) {
    const all: AnyCommand[] = [...records, ...commands];
    for (const [index, command] of all.entries()) {
      step(
        journey.id,
        command,
        `The seed failed in the journey "${key}" at command ${index + 1} of ${all.length} ("${command.type}")`,
      );
    }
  }

  return state;
}
