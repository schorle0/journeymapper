import { applyToWorkspace, emptyWorkspace, LOCAL_USER } from '@journeymapper/model';
import type { AnyCommand, Branch, Id, WorkspaceState } from '@journeymapper/model';
import { buildFrailtySeed, createSeedContext } from '@journeymapper/seed';

// The frailty demo as a workspace in memory, for component tests (contract 6.3). It applies the
// seed plan in the same order as the server's `loadSeed`, one command at a time, then releases
// version 1 of each journey and the past release (the medicines journey's draft changes, then
// version 2 with its decision), so components see the state the server would serve. Proposals,
// decisions and investigations are not part of the workspace, so this leaves them out. Tests
// only: it imports the seed, a dev dependency.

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

  for (const { journeyKey, id, note } of plan.versions) {
    const journey = plan.journeys.find((entry) => entry.key === journeyKey)?.journey;
    if (journey === undefined) {
      throw new Error(`The seed has a version for the unknown journey "${journeyKey}".`);
    }
    step(
      null,
      {
        type: 'releaseVersion',
        version: { id, journeyId: journey.id, number: 1, note, releasedAt: now },
      },
      `The seed failed while releasing version 1 of the journey "${journeyKey}"`,
    );
  }

  // The past release (DECISION-CONTRACT 7): the coordinator's changes to the medicines draft, one
  // command at a time, then the merge's release of version 2 at the decision's time. The person's
  // proposal and the decision itself are records outside the workspace.
  const { pastRelease } = plan.flow;
  const released = plan.journeys.find((entry) => entry.key === pastRelease.journeyKey)?.journey;
  if (released === undefined) {
    throw new Error(
      `The seed has a past release of the unknown journey "${pastRelease.journeyKey}".`,
    );
  }
  for (const [index, command] of pastRelease.commands.entries()) {
    step(
      released.id,
      command,
      `The seed failed in the past release of the journey "${pastRelease.journeyKey}" at command ${index + 1} of ${pastRelease.commands.length} ("${command.type}")`,
    );
  }
  step(
    null,
    {
      type: 'releaseVersion',
      version: {
        id: pastRelease.versionId,
        journeyId: released.id,
        number: 2,
        note: pastRelease.decision.note,
        releasedAt: pastRelease.decision.decidedAt,
        decisionId: pastRelease.decision.id,
      },
    },
    `The seed failed while releasing version 2 of the journey "${pastRelease.journeyKey}"`,
  );

  return state;
}

/** The seed's branches, as the server's `loadSeed` inserts them, for the store's branch list. */
export function seedBranches(now: string = SEED_NOW): Branch[] {
  return buildFrailtySeed(createSeedContext(now)).branches.map((entry) => entry.branch);
}
