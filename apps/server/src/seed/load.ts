import { LOCAL_USER } from '@journeymapper/model';
import type { AnyCommand, Id } from '@journeymapper/model';
import { buildFrailtySeed, createSeedContext, readSeedRenders } from '@journeymapper/seed';
import type { SeedPlan, SeedRenderFile } from '@journeymapper/seed';

import type { BlueprintStore, StoreResult } from '../store/index.js';

// The seed loader: puts the demo plan into a store through the command log, so the log can
// replay it. The plan is typed commands (see `@journeymapper/seed`); this file only runs them.
// After the commands it releases version 1 of each journey (a logged command, B47) and inserts
// the plan's branches, which live in their own table outside the log (B48). Last comes the
// decision flow's history (DECISION-CONTRACT 7), told through the store's own methods: a past
// release of the medicines journey, Claude's open proposal and the open investigation. The very
// last step puts the drawings of the demo's pictures, which ship with the seed (B96), into the
// `renders` table, so the demo shows its pictures at once instead of drawing them on first open.

export interface LoadedSeed {
  serviceId: Id;
  /** Each seed journey's id, by the plan's key for it (`frailty`, `medicines`), in plan order. */
  journeyIds: Record<string, Id>;
  /** Each seed journey's version 1 id, by the plan's key for the journey, in plan order. */
  versionIds: Record<string, Id>;
  /** Each seed branch's id, by the plan's key for it (`nurse`, `gp`, ...), in plan order. */
  branchIds: Record<string, Id>;
  /**
   * How many log entries the load wrote: releasing a version is one, inserting a branch is none,
   * and the decision flow writes the past release's draft commands and its merge's release.
   * Filing a proposal and opening an investigation write none.
   */
  entries: number;
  /** What the decision flow made, by the plan's ids as the store reports them back. */
  flow: LoadedFlow;
  /**
   * How many drawings of the demo's pictures the load stored in `renders`. They are a cache, not
   * log entries (B90).
   */
  renders: number;
}

export interface LoadSeedOptions {
  /** The time every write is made at. */
  now: string;
  /**
   * The drawings to store in `renders`. Without them, the ones that ship with the seed
   * (`seed/renders`), if the folder is there.
   */
  renders?: readonly SeedRenderFile[];
}

export interface LoadedFlow {
  proposalIds: {
    /** A person's proposal to release the medicines journey's draft, decided by the merge. */
    release: Id;
    /** Claude's proposal on the frailty journey, still open. */
    open: Id;
  };
  /** The merge that released version 2 of the medicines journey. */
  decisionId: Id;
  /** Version 2 of the medicines journey. */
  versionId: Id;
  /** The open investigation on the gap that moves the pharmacist's medicines check. */
  investigationId: Id;
}

type Failure = Extract<StoreResult<never>, { ok: false }>;

/**
 * A `newId` that gives the ids the plan names, in order. A store that asks for another is not
 * the one the contract describes, so that throws instead of making up an id.
 */
function plannedIds(ids: readonly Id[], step: string): () => Id {
  let next = 0;
  return () => {
    const id = ids[next];
    if (id === undefined) {
      throw new Error(
        `The seed planned ${ids.length === 1 ? '1 id' : `${ids.length} ids`} for ${step}, but the store asked for more.`,
      );
    }
    next += 1;
    return id;
  };
}

/** A failure that says which step of the load it stopped at, keeping its code and its issues. */
function stopped(where: string, failure: Failure): Failure {
  const { code, message } = failure.error;
  const issues = failure.issues?.map((issue) => ` ${issue.message}`).join('') ?? '';
  return { ok: false, error: { code, message: `${where}: ${message}${issues}` } };
}

/**
 * Loads the frailty pathway demo into `store`: the service, every journey, then for each
 * journey its records and its blueprint commands, one log entry per command, all made by the
 * local user at `options.now`. Then it releases version 1 of each journey, one log entry each,
 * and inserts the plan's branches in plan order. Last, the decision flow, as the local user
 * unless said otherwise, each at its plan time: the coordinator's changes to the medicines
 * draft, one log entry each; the person's proposal to release them; its merge, which releases
 * version 2 with the decision; Claude's open proposal; and the open investigation. Stops at the
 * first failure and returns that error, with a message naming the step: the journey and the
 * command's position in it (counted from 1), the version being released, the branch being
 * added, or the proposal, decision or investigation being made, or the drawing being stored.
 */
export function loadSeed(store: BlueprintStore, options: LoadSeedOptions): StoreResult<LoadedSeed> {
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

  const { pastRelease, openProposal, investigation } = plan.flow;
  const journeyIdFor = (key: string, step: string): StoreResult<Id> => {
    const found = plan.journeys.find((candidate) => candidate.key === key);
    if (found === undefined) {
      return {
        ok: false,
        error: {
          code: 'NOT_FOUND',
          message: `The seed failed while ${step}: it has no journey "${key}".`,
        },
      };
    }
    return { ok: true, value: found.journey.id };
  };

  const medicinesId = journeyIdFor(pastRelease.journeyKey, 'releasing version 2');
  if (!medicinesId.ok) {
    return medicinesId;
  }
  for (const [index, command] of pastRelease.commands.entries()) {
    const written = write(
      medicinesId.value,
      command,
      `The seed failed in the past release of the journey "${pastRelease.journeyKey}" at command ${index + 1} of ${pastRelease.commands.length} ("${command.type}")`,
    );
    if (!written.ok) {
      return written;
    }
    entries += 1;
  }

  const filedRelease = store.fileProposal(
    {
      journeyId: medicinesId.value,
      title: pastRelease.proposal.title,
      rationale: pastRelease.proposal.rationale,
      source: { kind: 'person' },
      commands: [],
      evidenceIds: [],
    },
    LOCAL_USER,
    pastRelease.proposal.createdAt,
    plannedIds([pastRelease.proposal.id], 'the proposal to release the draft'),
  );
  if (!filedRelease.ok) {
    return stopped(
      `The seed failed while filing the proposal "${pastRelease.proposal.title}"`,
      filedRelease,
    );
  }

  const merged = store.decideProposal(
    pastRelease.proposal.id,
    {
      outcome: 'merge',
      rationale: pastRelease.decision.rationale,
      loop: pastRelease.decision.loop,
      note: pastRelease.decision.note,
    },
    LOCAL_USER,
    pastRelease.decision.decidedAt,
    plannedIds([pastRelease.decision.id, pastRelease.versionId], 'the merge'),
  );
  if (!merged.ok) {
    return stopped(
      `The seed failed while merging the proposal "${pastRelease.proposal.title}"`,
      merged,
    );
  }
  const { decision, version } = merged.value;
  if (version === undefined) {
    return {
      ok: false,
      error: {
        code: 'NOT_FOUND',
        message: `The seed failed while merging the proposal "${pastRelease.proposal.title}": it released no version.`,
      },
    };
  }
  entries += merged.value.writes.length;

  const frailtyId = journeyIdFor(openProposal.journeyKey, "filing Claude's proposal");
  if (!frailtyId.ok) {
    return frailtyId;
  }
  const filedOpen = store.fileProposal(
    {
      journeyId: frailtyId.value,
      title: openProposal.title,
      rationale: openProposal.rationale,
      source: { kind: 'assistant' },
      commands: openProposal.commands,
      evidenceIds: openProposal.evidenceIds,
    },
    { kind: 'assistant', client: openProposal.client },
    openProposal.createdAt,
    plannedIds([openProposal.id], "Claude's proposal"),
  );
  if (!filedOpen.ok) {
    return stopped(`The seed failed while filing the proposal "${openProposal.title}"`, filedOpen);
  }

  const investigationJourneyId = journeyIdFor(
    investigation.journeyKey,
    'opening the investigation',
  );
  if (!investigationJourneyId.ok) {
    return investigationJourneyId;
  }
  const opened = store.openInvestigation(
    {
      journeyId: investigationJourneyId.value,
      gapId: investigation.gapId,
      elementId: investigation.elementId,
      hypothesis: investigation.hypothesis,
      ownerRole: investigation.ownerRole,
      dueAt: investigation.dueAt,
    },
    investigation.openedAt,
    investigation.id,
  );
  if (!opened.ok) {
    return stopped(
      `The seed failed while opening the investigation on the journey "${investigation.journeyKey}"`,
      opened,
    );
  }

  let renders: readonly SeedRenderFile[];
  try {
    renders = options.renders ?? readSeedRenders();
    for (const render of renders) {
      store.putRender(render.key, render.png, render.kitVersion, options.now);
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      error: {
        code: 'INVALID_COMMAND',
        message: `The seed failed while storing the drawings of its pictures: ${reason}`,
      },
    };
  }

  return {
    ok: true,
    value: {
      serviceId: plan.service.id,
      journeyIds: Object.fromEntries(plan.journeys.map(({ key, journey }) => [key, journey.id])),
      versionIds,
      branchIds,
      entries,
      flow: {
        proposalIds: { release: filedRelease.value.proposal.id, open: filedOpen.value.proposal.id },
        decisionId: decision.id,
        versionId: version.id,
        investigationId: opened.value.id,
      },
      renders: renders.length,
    },
  };
}
