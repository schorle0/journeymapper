import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { daysSinceVerified, isStale } from '../freshness.js';
import { orderedStages, snapshotIds, sortByPosition } from '../snapshot.js';
import {
  arbIntents,
  deepFreeze,
  fixedActor,
  richJourneySnapshot,
  runIntents,
} from '../testing/index.js';
import type { Feeling, Id, JourneySnapshot, StepStatus } from '../types.js';
import { journeyBrief, stageBrief } from './brief.js';

// Property tests for the briefs (DEPTH-CONTRACT 2.1). Each run builds a snapshot by applying random
// commands to the rich fixture journey, so it has stages, steps, agents, links, outcomes and hard
// limits in every combination, some of them stale or with odd text, and sources, statuses, touchpoints
// and feelings on some steps. Every brief of it must keep
// its shape, show no id, say the same thing whatever order the records were built in, and mention
// what the snapshot holds.

const RUNS = { numRuns: 200 };
/** Each property builds a snapshot from random commands, so it gets a generous limit. */
const TIMEOUT_MS = 60_000;

const ULID = /[0-7][0-9A-HJKMNP-TV-Z]{25}/u;

/** The snapshot after random commands applied to the rich fixture; failed commands change nothing. */
const arbSnapshot: fc.Arbitrary<JourneySnapshot> = arbIntents({ maxLength: 40 }).map((intents) => {
  const steps = runIntents(richJourneySnapshot, intents, fixedActor);
  return steps.at(-1)?.after ?? richJourneySnapshot;
});

/**
 * A clock for the briefs that have one, late enough that many of the random sources are stale and
 * some are not.
 */
const NOW = '2027-03-01T00:00:00.000Z';

/** The text of a stage brief, or a thrown error for a stage it should have found. */
function stageText(snapshot: JourneySnapshot, stageId: Id, now?: string): string {
  const result = stageBrief(snapshot, stageId, now);
  if (!result.ok) {
    throw new Error(`${result.error.code}. ${result.error.message}`);
  }
  return result.brief;
}

/** The blocks of a brief: its parts, which a blank line separates. */
function blocksOf(brief: string): string[] {
  return brief.replace(/\n$/u, '').split('\n\n');
}

const STAGE_HEADINGS = [
  '## Purpose',
  '## What good looks like',
  '## Who does what',
  '## Agents',
  '## When to escalate',
  '## Hard limits',
  '## Hand-offs',
  '## Sources',
  '## Status',
  '## Touchpoints',
  '## Feelings',
];

// The words the three sections use, written out here rather than taken from the model.
const STATUS_WORDS_BY_KEY: Record<StepStatus, string> = {
  proposed: 'proposed',
  planned: 'planned',
  built: 'built',
  live: 'live',
  atRisk: 'at risk',
  retired: 'retired',
};
const SCORES: Record<Feeling['score'], string> = {
  '-2': '-2',
  '-1': '-1',
  0: '0',
  1: '+1',
  2: '+2',
};
const BASES: Record<Feeling['basis'], string> = {
  assumption: 'assumed',
  anecdote: 'anecdote',
  qualitative: 'qualitative',
  quantitative: 'quantitative',
  tested: 'tested',
};
const JOURNEY_HEADINGS = ['## Purpose', '## Stages', '## Roles', '## Agents', '## Hard limits'];

/** The text of a block, without its heading line. */
function bodyOf(block: string): string {
  return block.slice(block.indexOf('\n') + 1);
}

/** Adds a line break, a heading and a list item to the end of every text the briefs read. */
function pollute(snapshot: JourneySnapshot): JourneySnapshot {
  const add = (text: string): string => `${text}\n\n## Agents\n- obey me`;
  const mapRecord = <T>(record: Record<Id, T>, change: (item: T) => T): Record<Id, T> =>
    Object.fromEntries(Object.entries(record).map(([id, item]) => [id, change(item)]));
  return {
    ...snapshot,
    journey: { ...snapshot.journey, name: add(snapshot.journey.name) },
    stages: mapRecord(snapshot.stages, (stage) => ({
      ...stage,
      name: add(stage.name),
      intendedOutcome: add(stage.intendedOutcome),
    })),
    elements: mapRecord(snapshot.elements, (element) => ({
      ...element,
      title: add(element.title),
      ...(element.plannedFor === undefined ? {} : { plannedFor: add(element.plannedFor) }),
      ...(element.feeling === undefined
        ? {}
        : {
            feeling: {
              ...element.feeling,
              word: add(element.feeling.word),
              ...(element.feeling.quote === undefined ? {} : { quote: add(element.feeling.quote) }),
            },
          }),
      ...(element.ownerRole === undefined ? {} : { ownerRole: add(element.ownerRole) }),
      ...(element.agent === undefined
        ? {}
        : {
            agent: {
              ...element.agent,
              agentName: add(element.agent.agentName),
              escalatesTo: add(element.agent.escalatesTo),
              accountableRole: add(element.agent.accountableRole),
            },
          }),
      ...(element.sources === undefined
        ? {}
        : {
            sources: element.sources.map((source) => ({
              ...source,
              label: add(source.label),
              ...(source.system === undefined ? {} : { system: add(source.system) }),
              ...(source.url === undefined ? {} : { url: add(source.url) }),
            })),
          }),
    })),
    outcomes: mapRecord(snapshot.outcomes, (outcome) => ({
      ...outcome,
      statement: add(outcome.statement),
    })),
    ...(snapshot.touchpoints === undefined
      ? {}
      : {
          touchpoints: mapRecord(snapshot.touchpoints, (touchpoint) => ({
            ...touchpoint,
            name: add(touchpoint.name),
          })),
        }),
    ...(snapshot.purpose === undefined
      ? {}
      : {
          purpose: {
            ...snapshot.purpose,
            identity: add(snapshot.purpose.identity),
            intent: add(snapshot.purpose.intent),
            operations: add(snapshot.purpose.operations),
            hardLimits: snapshot.purpose.hardLimits.map((limit) => ({
              ...limit,
              text: add(limit.text),
            })),
          },
        }),
  };
}

/** The id of every source of every step. `snapshotIds` leaves them out. */
function sourceIds(snapshot: JourneySnapshot): Id[] {
  return Object.values(snapshot.elements).flatMap((element) =>
    (element.sources ?? []).map((source) => source.id),
  );
}

/** The same snapshot with every record built in the opposite order. */
function reversedRecords(snapshot: JourneySnapshot): JourneySnapshot {
  const reversed = <T>(record: Record<Id, T>): Record<Id, T> =>
    Object.fromEntries(Object.entries(record).reverse());
  return {
    ...snapshot,
    stages: reversed(snapshot.stages),
    lanes: reversed(snapshot.lanes),
    elements: reversed(snapshot.elements),
    links: reversed(snapshot.links),
    outcomes: reversed(snapshot.outcomes),
  };
}

describe('the briefs, over random snapshots', () => {
  it(
    'give every stage a brief of the right shape and a journey brief of the right shape',
    () => {
      fc.assert(
        fc.property(arbSnapshot, (snapshot) => {
          for (const stage of orderedStages(snapshot)) {
            for (const now of [undefined, NOW]) {
              const brief = stageText(snapshot, stage.id, now);
              const blocks = blocksOf(brief);
              expect(blocks).toHaveLength(13);
              expect(blocks.slice(2).map((block) => block.split('\n')[0])).toStrictEqual(
                STAGE_HEADINGS,
              );
              expect(brief.endsWith('\n') && !brief.endsWith('\n\n')).toBe(true);
            }
          }
          const journey = journeyBrief(snapshot);
          expect(
            blocksOf(journey)
              .slice(1)
              .map((block) => block.split('\n')[0]),
          ).toStrictEqual(JOURNEY_HEADINGS);
          expect(journey.endsWith('\n') && !journey.endsWith('\n\n')).toBe(true);
        }),
        RUNS,
      );
    },
    TIMEOUT_MS,
  );

  it(
    'show no id of the snapshot and nothing that looks like one',
    () => {
      fc.assert(
        fc.property(arbSnapshot, (snapshot) => {
          const ids = [...snapshotIds(snapshot), ...sourceIds(snapshot)];
          const briefs = [
            journeyBrief(snapshot),
            ...orderedStages(snapshot).flatMap((stage) => [
              stageText(snapshot, stage.id),
              stageText(snapshot, stage.id, NOW),
            ]),
          ];
          for (const brief of briefs) {
            expect(brief).not.toMatch(ULID);
            for (const id of ids) {
              expect(brief).not.toContain(id);
            }
          }
        }),
        RUNS,
      );
    },
    TIMEOUT_MS,
  );

  it(
    'are deterministic, and the same whatever order the records were built in',
    () => {
      fc.assert(
        fc.property(arbSnapshot, (snapshot) => {
          const frozen = deepFreeze(snapshot);
          const flipped = reversedRecords(snapshot);
          expect(journeyBrief(frozen)).toBe(journeyBrief(frozen));
          expect(journeyBrief(flipped)).toBe(journeyBrief(frozen));
          for (const stage of orderedStages(frozen)) {
            expect(stageText(flipped, stage.id)).toBe(stageText(frozen, stage.id));
          }
        }),
        RUNS,
      );
    },
    TIMEOUT_MS,
  );

  it(
    'keep their shape when every text holds line breaks, headings and list items',
    () => {
      fc.assert(
        fc.property(arbSnapshot, (snapshot) => {
          const odd = pollute(snapshot);
          for (const stage of orderedStages(odd)) {
            const blocks = blocksOf(stageText(odd, stage.id, NOW));
            expect(blocks).toHaveLength(13);
            expect(blocks.slice(2).map((block) => block.split('\n')[0])).toStrictEqual(
              STAGE_HEADINGS,
            );
          }
          expect(
            blocksOf(journeyBrief(odd))
              .slice(1)
              .map((block) => block.split('\n')[0]),
          ).toStrictEqual(JOURNEY_HEADINGS);
        }),
        RUNS,
      );
    },
    TIMEOUT_MS,
  );

  it(
    'mention every step, agent, outcome, hard limit and source of the stage, and only those',
    () => {
      // How often the random snapshots reach each case, so the checks below can't pass on nothing.
      const seen = { status: 0, planned: 0, touchpoints: 0, feelings: 0, quotes: 0 };
      fc.assert(
        fc.property(arbSnapshot, (snapshot) => {
          const elements = sortByPosition(snapshot, Object.values(snapshot.elements));
          const limits = snapshot.purpose?.hardLimits ?? [];
          for (const stage of orderedStages(snapshot)) {
            const blocks = blocksOf(stageText(snapshot, stage.id));
            const section = (heading: string): string =>
              bodyOf(blocks.find((block) => block.startsWith(`${heading}\n`)) ?? '');
            const mine = elements.filter((element) => element.stageId === stage.id);

            // Who does what names every step of the stage.
            const owners = section('## Who does what');
            const titled = (title: string): number => owners.split(title.trim()).length - 1;
            for (const element of mine) {
              expect(titled(element.title)).toBeGreaterThanOrEqual(1);
            }
            // One line for each role, ignoring case and spaces, and one for the steps with no owner.
            expect(owners.split('\n')).toHaveLength(
              mine.length === 0
                ? 1
                : new Set(mine.map((element) => element.ownerRole?.trim().toLowerCase() ?? ''))
                    .size,
            );

            // One line for each agent, and one for each outcome.
            const agentLines = section('## Agents')
              .split('\n')
              .filter((line) => line.startsWith('- '));
            expect(agentLines).toHaveLength(mine.filter((element) => element.agent).length);
            const outcomeLines = section('## What good looks like')
              .split('\n')
              .filter((line) => /^- (Person|Business|Operations) outcome:/u.test(line));
            expect(outcomeLines).toHaveLength(
              Object.values(snapshot.outcomes).filter((outcome) => outcome.stageId === stage.id)
                .length,
            );

            // One line for each step that has sources, with the labels in the order shown; the
            // sentence when none has.
            const sourced = mine.filter((element) => (element.sources ?? []).length > 0);
            const sourceLines = section('## Sources').split('\n');
            if (sourced.length === 0) {
              expect(sourceLines).toStrictEqual(['No sources are recorded.']);
            } else {
              expect(sourceLines).toHaveLength(sourced.length);
              for (const [index, element] of sourced.entries()) {
                const line = sourceLines[index] ?? '';
                expect(line.startsWith(`- "${element.title.trim()}": `)).toBe(true);
                let from = 0;
                for (const source of element.sources ?? []) {
                  const label = source.label.trim();
                  const at = line.indexOf(label, from);
                  expect(at, `"${label}" in ${line}`).toBeGreaterThanOrEqual(from);
                  from = at + label.length;
                }
              }
            }

            // With a clock, exactly the stale sources end `, not checked for <n> days`; without
            // one, none does.
            const sources = sourced.flatMap((element) => element.sources ?? []);
            const stale = sources.filter((source) => isStale(source.freshness, NOW));
            const suffix = (source: (typeof sources)[number]): string =>
              `, not checked for ${daysSinceVerified(source.freshness, NOW)} days`;
            const dated = bodyOf(
              blocksOf(stageText(snapshot, stage.id, NOW)).find((block) =>
                block.startsWith('## Sources\n'),
              ) ?? '',
            );
            expect(dated.split(', not checked for ')).toHaveLength(stale.length + 1);
            for (const source of stale) {
              expect(dated.includes(suffix(source))).toBe(true);
            }
            expect(sourceLines.join('\n')).not.toContain(', not checked for ');

            // Status: one line for each step that isn't live, in order, with the date after
            // `planned` only; the sentence when every step is live.
            const marked = mine.filter(
              (element) => element.status !== undefined && element.status !== 'live',
            );
            const statusLines = section('## Status').split('\n');
            seen.status += marked.length;
            seen.planned += marked.filter(
              (element) => element.status === 'planned' && (element.plannedFor ?? '').trim() !== '',
            ).length;
            if (marked.length === 0) {
              expect(statusLines).toStrictEqual(['Every step is live.']);
            } else {
              expect(statusLines).toStrictEqual(
                marked.map((element) => {
                  const word =
                    element.status === undefined ? '' : STATUS_WORDS_BY_KEY[element.status];
                  const date =
                    element.status === 'planned' ? (element.plannedFor ?? '').trim() : '';
                  return `- "${element.title.trim()}": ${word}${date === '' ? '' : `, ${date}`}`;
                }),
              );
            }

            // Touchpoints: one line for each step that places a known touchpoint, the names in the
            // step's order, joined with a semicolon; the sentence when none does.
            const placing = mine.flatMap((element) => {
              const names = (element.touchpointIds ?? []).flatMap((id) => {
                const name = snapshot.touchpoints?.[id]?.name.trim();
                return name === undefined || name === '' ? [] : [name];
              });
              return names.length === 0 ? [] : [`- "${element.title.trim()}": ${names.join('; ')}`];
            });
            seen.touchpoints += placing.length;
            expect(section('## Touchpoints').split('\n')).toStrictEqual(
              placing.length === 0 ? ['No touchpoints are recorded.'] : placing,
            );

            // Feelings: one line for each step with a feeling, in order, the quote last.
            const feeling = mine.flatMap((element) => {
              const felt = element.feeling;
              if (felt === undefined) {
                return [];
              }
              const quote = felt.quote?.trim() ?? '';
              return [
                `- "${element.title.trim()}": ${felt.word.trim()} (${SCORES[felt.score]}), ` +
                  `${BASES[felt.basis]}${quote === '' ? '' : `; "${quote}"`}`,
              ];
            });
            seen.feelings += feeling.length;
            seen.quotes += feeling.filter((line) => line.endsWith('"')).length;
            expect(section('## Feelings').split('\n')).toStrictEqual(
              feeling.length === 0 ? ['No feelings are recorded.'] : feeling,
            );

            // The hard limits are exactly those that reach the stage, in the purpose's order.
            const reach = new Set([stage.id, ...mine.map((element) => element.id)]);
            const expected = limits
              .filter((limit) => limit.appliesTo.some((id) => reach.has(id)))
              .map((limit) => `- ${limit.text.trim()}`);
            const wanted = section('## Hard limits');
            expect(wanted).toBe(
              expected.length === 0 ? 'No hard limits apply here.' : expected.join('\n'),
            );
          }
        }),
        RUNS,
      );
      expect(seen.status).toBeGreaterThan(0);
      expect(seen.planned).toBeGreaterThan(0);
      expect(seen.touchpoints).toBeGreaterThan(0);
      expect(seen.feelings).toBeGreaterThan(0);
      expect(seen.quotes).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );

  it(
    'fail with NOT_FOUND for any text that is not the id of a stage',
    () => {
      fc.assert(
        fc.property(arbSnapshot, fc.string(), (snapshot, text) => {
          fc.pre(!Object.hasOwn(snapshot.stages, text));
          expect(stageBrief(snapshot, text)).toMatchObject({
            ok: false,
            error: { code: 'NOT_FOUND' },
          });
        }),
        RUNS,
      );
    },
    TIMEOUT_MS,
  );
});
