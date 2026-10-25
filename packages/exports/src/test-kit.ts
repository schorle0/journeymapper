import { applyToWorkspace, emptyWorkspace, LOCAL_USER } from '@journeymapper/model';
import type {
  AgentBinding,
  AnyCommand,
  Command,
  DetailPage,
  ElementType,
  Feeling,
  Id,
  JourneyRecords,
  JourneySnapshot,
  LaneKind,
  Link,
  Picture,
  Source,
  StepStatus,
  Touchpoint,
  Version,
  WorkspaceState,
} from '@journeymapper/model';
import {
  emptyJourneySnapshot,
  fixedFreshness,
  fixtureId,
  mustApplyAll,
} from '@journeymapper/model/testing';
import { buildFrailtySeed, createSeedContext } from '@journeymapper/seed';

// Fixtures for the tests: the frailty demo as the server would hold it, and small versions built
// from a snapshot. Tests only, so it imports the seed, a dev dependency; the build leaves it out.

/** The time the demo is built and released at, so every test sees the same dates. */
export const SEED_NOW = '2026-10-17T12:00:00.000Z';

/** The frailty seed with version 1 of both of its journeys released, the way `loadSeed` does it. */
export function seedState(now: string = SEED_NOW): {
  state: WorkspaceState;
  frailty: Version;
  medicines: Version;
} {
  const plan = buildFrailtySeed(createSeedContext(now));
  let state = emptyWorkspace();
  const step = (journeyId: Id | null, command: AnyCommand, where: string): void => {
    const result = applyToWorkspace(state, journeyId, [command], LOCAL_USER);
    if (!result.ok) {
      throw new Error(`${where}: ${result.error.message}`);
    }
    state = result.state;
  };

  step(null, { type: 'createService', service: plan.service }, 'creating the service');
  for (const { key, journey } of plan.journeys) {
    step(null, { type: 'createJourney', journey }, `creating the journey "${key}"`);
  }
  for (const { key, journey, records, commands } of plan.journeys) {
    for (const command of [...records, ...commands]) {
      step(journey.id, command, `running "${command.type}" in the journey "${key}"`);
    }
  }
  const versionIds: Record<string, Id> = {};
  for (const { journeyKey, id, note } of plan.versions) {
    const journey = plan.journeys.find((entry) => entry.key === journeyKey)?.journey;
    if (journey === undefined) {
      throw new Error(`The seed releases a version of the unknown journey "${journeyKey}".`);
    }
    step(
      null,
      {
        type: 'releaseVersion',
        version: { id, journeyId: journey.id, number: 1, note, releasedAt: now },
      },
      `releasing version 1 of "${journeyKey}"`,
    );
    versionIds[journeyKey] = id;
  }
  const versionOfJourney = (key: string): Version => {
    const id = versionIds[key];
    const version = id === undefined ? undefined : state.versions[id];
    if (version === undefined) {
      throw new Error(`The seed has no version 1 for the journey "${key}".`);
    }
    return version;
  };
  return { state, frailty: versionOfJourney('frailty'), medicines: versionOfJourney('medicines') };
}

/** A released version of a snapshot, with the number, date and note a test names. */
export function versionOf(
  snapshot: JourneySnapshot,
  details: { number?: number; releasedAt?: string; note?: string } = {},
): Version {
  return {
    id: snapshot.journey.id,
    journeyId: snapshot.journey.id,
    number: details.number ?? 1,
    snapshot,
    note: details.note ?? '',
    releasedAt: details.releasedAt ?? SEED_NOW,
  };
}

/** A workspace holding just these versions, as far as an export needs one. */
export function stateOf(...versions: Version[]): WorkspaceState {
  return {
    ...emptyWorkspace(),
    versions: Object.fromEntries(versions.map((version) => [version.id, version])),
  };
}

/** No evidence and no metrics. */
export const NO_RECORDS: JourneyRecords = { evidence: {}, metrics: {} };

// --- Small journeys ----------------------------------------------------------------------------

/** A step of a small journey. `n` names it in links and limits: its id is `stepId(n)`. */
export interface StepSpec {
  n: number;
  /** The stage's place in `JourneySpec.stages`. */
  stage: number;
  /** The lane's place in the journey's lanes (person, frontstage, agent); the frontstage lane if left out. */
  lane?: 0 | 1 | 2;
  title: string;
  type?: ElementType;
  description?: string;
  owner?: string;
  agent?: AgentBinding;
  /** The step's sources, in the order shown (D38). */
  sources?: Source[];
  /** Where the step stands; left out means live (VISUAL-CONTRACT 2.1). */
  status?: StepStatus;
  /** When a planned step is planned for. */
  plannedFor?: string;
  /** The touchpoints the step places, by their `n` in `JourneySpec.touchpoints`, in the order shown. */
  touchpoints?: number[];
  picture?: Picture;
  feeling?: Feeling;
}

/** A detail page of a small journey, on the step `step`. */
export interface PageSpec {
  n: number;
  step: number;
  kind?: DetailPage['kind'];
  title: string;
  body?: string;
  audience?: string[];
  refs?: DetailPage['refs'];
}

export interface JourneySpec {
  stages: { name: string; intended?: string }[];
  steps: StepSpec[];
  /** Links between steps, by their `n`. */
  links?: [kind: Link['kind'], from: number, to: number][];
  pages?: PageSpec[];
  /** The touchpoint registry, each with the number `n` that steps place it by: its id is `touchpointId(n)`. */
  touchpoints?: (Omit<Touchpoint, 'id'> & { n: number })[];
  /** Hard limits: what they say, and the ids of the stages or steps they apply to. */
  limits?: { text: string; appliesTo: Id[] }[];
}

/** The id of the stage at a place in `JourneySpec.stages`. */
export const stageId = (index: number): Id => fixtureId(10 + index);
/** The id of the step with the number `n`. */
export const stepId = (n: number): Id => fixtureId(100 + n);
/** The id of the touchpoint with the number `n`. */
export const touchpointId = (n: number): Id => fixtureId(600 + n);

const LANES: { kind: LaneKind; name: string }[] = [
  { kind: 'person', name: 'Person' },
  { kind: 'frontstage', name: 'Ward' },
  { kind: 'agent', name: 'Agents' },
];

/**
 * A small journey called "Hospital discharge" (the model's fixture journey), built by applying commands so it satisfies the model's
 * invariants: the stages and the three lanes, the touchpoint registry, each step in its cell in the
 * order given, then the links, the pages and the hard limits.
 */
export function journeyOf(spec: JourneySpec): JourneySnapshot {
  const slots = new Map<string, number>();
  const commands: Command[] = [
    ...spec.stages.map((stage, order): Command => ({
      type: 'addStage',
      stage: {
        id: stageId(order),
        name: stage.name,
        intendedOutcome: stage.intended ?? '',
        order,
      },
    })),
    ...LANES.map((lane, order): Command => ({
      type: 'addLane',
      lane: { id: fixtureId(20 + order), kind: lane.kind, name: lane.name, order },
    })),
    ...(spec.touchpoints ?? []).map(({ n, ...touchpoint }): Command => ({
      type: 'addTouchpoint',
      touchpoint: { id: touchpointId(n), ...touchpoint },
    })),
    ...spec.steps.flatMap((step): Command[] => {
      const lane = step.lane ?? 1;
      const cell = `${step.stage}/${lane}`;
      const slot = slots.get(cell) ?? 0;
      slots.set(cell, slot + 1);
      const isAgentTask = step.type === 'agentTask';
      return [
        {
          type: 'addElement',
          element: {
            id: stepId(step.n),
            stageId: stageId(step.stage),
            laneId: fixtureId(20 + lane),
            slot,
            type: step.type ?? 'action',
            title: step.title,
            ...(step.description === undefined ? {} : { description: step.description }),
            ...(step.owner === undefined ? {} : { ownerRole: step.owner }),
            freshness: fixedFreshness,
            ...(isAgentTask && step.agent !== undefined ? { agent: step.agent } : {}),
            ...(step.sources === undefined ? {} : { sources: step.sources }),
            ...(step.status === undefined ? {} : { status: step.status }),
            ...(step.plannedFor === undefined ? {} : { plannedFor: step.plannedFor }),
            ...(step.touchpoints === undefined
              ? {}
              : { touchpointIds: step.touchpoints.map(touchpointId) }),
            ...(step.picture === undefined ? {} : { picture: step.picture }),
            ...(step.feeling === undefined ? {} : { feeling: step.feeling }),
          },
        },
        ...(!isAgentTask && step.agent !== undefined
          ? [{ type: 'bindAgent', elementId: stepId(step.n), binding: step.agent } as const]
          : []),
      ];
    }),
    ...(spec.links ?? []).map(([kind, from, to], index): Command => ({
      type: 'linkElements',
      link: { id: fixtureId(200 + index), from: stepId(from), to: stepId(to), kind },
    })),
    ...(spec.pages ?? []).map((page): Command => ({
      type: 'addDetailPage',
      page: {
        id: fixtureId(300 + page.n),
        elementId: stepId(page.step),
        kind: page.kind ?? 'note',
        title: page.title,
        body: page.body ?? '',
        audienceRoles: page.audience ?? [],
        refs: page.refs ?? [],
        freshness: fixedFreshness,
      },
    })),
    ...(spec.limits === undefined
      ? []
      : [
          {
            type: 'setPurpose',
            purpose: {
              id: fixtureId(500),
              identity: 'Identity',
              intent: 'Intent',
              operations: 'Operations',
            },
          } as const,
          ...spec.limits.map((limit, index): Command => ({
            type: 'addHardLimit',
            hardLimit: { id: fixtureId(400 + index), ...limit },
          })),
        ]),
  ];
  return mustApplyAll(emptyJourneySnapshot, commands);
}

// --- Reading a SKILL.md as strictly as a YAML parser ---------------------------------------------

/** Whether YAML can hold the code point in a quoted scalar on one line. A line break can't be in one. */
function yamlPrintable(codePoint: number): boolean {
  return (
    codePoint === 0x09 ||
    (codePoint >= 0x20 && codePoint <= 0x7e) ||
    (codePoint >= 0xa0 && codePoint <= 0xd7ff && codePoint !== 0x2028 && codePoint !== 0x2029) ||
    (codePoint >= 0xe000 && codePoint <= 0xfffd) ||
    (codePoint >= 0x10000 && codePoint <= 0x10ffff)
  );
}

/**
 * Reads the front matter of a SKILL.md the way a strict YAML parser would read the one shape the
 * export writes, and throws on anything else. The repo has no YAML library, so this checks
 * exactly that shape:
 *
 *     ---
 *     name: <lower-case letters and digits in hyphen-separated words, at most 64 characters>
 *     description: '<text, with every quote doubled>'
 *     ---
 *
 * The description is a single-quoted scalar on one line: no quote in it stands alone (only `''`
 * pairs), and it holds no character YAML can't. It comes back unescaped, at most 1,024 characters.
 * `rest` is everything after the closing rule.
 */
export function strictFrontMatter(text: string): {
  name: string;
  description: string;
  rest: string;
} {
  const lines = text.split('\n');
  const [open, nameLine, descriptionLine, close] = lines;
  if (
    open !== '---' ||
    close !== '---' ||
    nameLine === undefined ||
    descriptionLine === undefined
  ) {
    throw new Error('The front matter is not two lines between two "---" rules.');
  }
  const name = /^name: ([a-z0-9]+(?:-[a-z0-9]+)*)$/u.exec(nameLine)?.[1];
  if (name === undefined || name.length > 64) {
    throw new Error(
      `Not a valid name line (at most 64 characters of words and hyphens): ${nameLine}`,
    );
  }
  const inside = /^description: '(.*)'$/u.exec(descriptionLine)?.[1];
  if (inside === undefined) {
    throw new Error(`The description is not a single-quoted scalar: ${descriptionLine}`);
  }
  if (inside.replaceAll("''", '').includes("'")) {
    throw new Error(`The description has a quote that is not doubled: ${descriptionLine}`);
  }
  for (const character of inside) {
    if (!yamlPrintable(character.codePointAt(0) ?? -1)) {
      throw new Error(
        `The description holds a character YAML can't: U+${character.codePointAt(0)?.toString(16) ?? '?'}`,
      );
    }
  }
  const description = inside.replaceAll("''", "'");
  if (description.length > 1024) {
    throw new Error(`The description is ${description.length} characters; the most is 1,024.`);
  }
  return { name, description, rest: lines.slice(4).join('\n') };
}
