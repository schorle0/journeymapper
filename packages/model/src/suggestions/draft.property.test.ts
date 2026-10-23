import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { applyAll } from '../apply/index.js';
import { encodeUlid } from '../ids.js';
import { CommandSchema } from '../schemas/commands.js';
import { canonical, cellElementIds, deepEqual } from '../snapshot.js';
import {
  arbIntents,
  deepFreeze,
  emptyJourneySnapshot,
  FIXED_AT,
  fixedActor,
  richJourneySnapshot,
  runIntents,
  smallJourneySnapshot,
} from '../testing/index.js';
import type { IntentStep } from '../testing/index.js';
import type { Command, Id, JourneySnapshot } from '../types.js';
import { DraftCommandSchema, resolveDraft, SuggestionIssueSchema } from './draft.js';
import type { ResolveContext, ResolveResult } from './draft.js';

// Property tests for resolveDraft (docs/MCP-CONTRACT.md section 3.3).
//
// A random valid command sequence comes from `runIntents` (its successful steps only). It is
// turned into drafts the way Claude would write them: each created id becomes a placeholder,
// every later use of that id the same placeholder, and the optional positions are left out where
// the command put the entity at the end. Resolving those drafts must give the same journey, with
// ids mapped through `ids`. Other properties check purity and the success guarantees.

const RUNS = 150;
const MAX_INTENTS = 40;
/** Generous, because the machine is often busy. */
const TIMEOUT_MS = 60_000;

const FIXTURES: readonly (readonly [string, JourneySnapshot])[] = [
  ['the small journey', smallJourneySnapshot],
  ['the rich journey', richJourneySnapshot],
];

/** The context's time and actor: the fixtures' own, so their freshness counts as "left out". */
const NOW = FIXED_AT;
const ACTOR = fixedActor;
const DEFAULT_FRESHNESS = { verifiedAt: NOW, verifiedBy: ACTOR };

/** Ids minted for the tests: their own time range, apart from fixture and generated ids. */
function mintedId(n: number): Id {
  return encodeUlid(2_100_000_000_000 + n, new Uint8Array(10));
}

function setup(): { ctx: ResolveContext; drawn: Id[] } {
  const drawn: Id[] = [];
  const ctx: ResolveContext = {
    newId: () => {
      const id = mintedId(drawn.length);
      drawn.push(id);
      return id;
    },
    now: NOW,
    actor: ACTOR,
  };
  return { ctx, drawn };
}

// --- Turning commands into drafts --------------------------------------------------------------

type Obj = Record<string, unknown>;

function asObj(value: unknown): Obj {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Expected an object.');
  }
  return value as Obj;
}

/** The field holding the entity a command creates, for the commands that create one. */
const CREATED_FIELD: Partial<Record<Command['type'], string>> = {
  addStage: 'stage',
  addLane: 'lane',
  addElement: 'element',
  linkElements: 'link',
  addOutcome: 'outcome',
  addDetailPage: 'page',
  addHardLimit: 'hardLimit',
  setPurpose: 'purpose',
  addSource: 'source',
};

const NO_SKIP: ReadonlySet<string> = new Set();
/** Freshness holds actor and branch ids, never an entity's: drafts leave it alone. */
const SKIP_FRESHNESS: ReadonlySet<string> = new Set(['freshness']);

/**
 * Replaces every string (and object key) found in `map`, at any depth, except under the keys in
 * `skip`. Explicit `undefined` values stay as they are.
 */
function replaceIds(
  value: unknown,
  map: ReadonlyMap<string, string>,
  skip: ReadonlySet<string>,
): unknown {
  if (typeof value === 'string') {
    return map.get(value) ?? value;
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => replaceIds(item, map, skip));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        map.get(key) ?? key,
        skip.has(key) ? item : replaceIds(item, map, skip),
      ]),
    );
  }
  return value;
}

interface Drafts {
  drafts: Obj[];
  /** Each placeholder with the id the original run gave the entity. */
  original: Map<string, Id>;
}

/**
 * Drafts for the steps, as Claude would write them. Only successful steps define placeholders
 * and drop positions; with `trim`, freshness and empty defaults equal to what resolveDraft would
 * fill in are left out too (R4, R5).
 */
function toDrafts(steps: readonly IntentStep[], trim: boolean): Drafts {
  const toPlaceholder = new Map<Id, string>();
  const original = new Map<string, Id>();
  const drafts = steps.map((step, index): Obj => {
    const { command, before } = step;
    const draft = { ...asObj(replaceIds(command, toPlaceholder, SKIP_FRESHNESS)) };
    if (!step.result.ok) {
      return draft;
    }

    const field = CREATED_FIELD[command.type];
    if (field !== undefined) {
      const entity = { ...asObj(draft[field]) };
      const id = asObj(asObj(command)[field]).id;
      if (typeof id !== 'string') {
        throw new Error(`${command.type} has no created id.`);
      }
      if (command.type === 'setPurpose' && before.purpose?.id === id) {
        delete entity.id; // R2: the existing purpose
      } else {
        const placeholder = `$c${index}`;
        toPlaceholder.set(id, placeholder);
        original.set(placeholder, id);
        entity.id = placeholder;
      }
      draft[field] = entity;
    }

    dropDefaults(command, before, draft, trim);
    return draft;
  });
  return { drafts, original };
}

/** Leaves out the positions that put the entity at the end, and with `trim` the R4 and R5 defaults. */
function dropDefaults(command: Command, before: JourneySnapshot, draft: Obj, trim: boolean): void {
  const freshDefault = (value: unknown): boolean => trim && deepEqual(value, DEFAULT_FRESHNESS);
  switch (command.type) {
    case 'addStage': {
      const stage = asObj(draft.stage);
      if (command.stage.order === before.journey.stageIds.length) {
        delete stage.order;
      }
      if (trim && command.stage.intendedOutcome === '') {
        delete stage.intendedOutcome;
      }
      break;
    }
    case 'addLane':
      if (command.lane.order === before.journey.laneIds.length) {
        delete asObj(draft.lane).order;
      }
      break;
    case 'addElement': {
      const { element } = command;
      const copy = { ...asObj(draft.element) };
      if (
        element.slot === cellElementIds(before.elements, element.stageId, element.laneId).length
      ) {
        delete copy.slot;
      }
      if (freshDefault(element.freshness)) {
        delete copy.freshness;
      }
      if (element.sources !== undefined && Array.isArray(copy.sources)) {
        // D38: the sources it carries leave out their freshness too, where it is the default.
        const drafted: unknown[] = copy.sources;
        copy.sources = element.sources.map((source, index) => {
          const item = { ...asObj(drafted[index]) };
          if (freshDefault(source.freshness)) {
            delete item.freshness;
          }
          return item;
        });
      }
      draft.element = copy;
      break;
    }
    case 'moveElement': {
      const others = cellElementIds(before.elements, command.stageId, command.laneId).filter(
        (id) => id !== command.elementId,
      );
      if (command.slot === others.length) {
        delete draft.slot;
      }
      break;
    }
    case 'addOutcome':
      if (trim && command.outcome.metricIds.length === 0) {
        delete asObj(draft.outcome).metricIds;
      }
      break;
    case 'addDetailPage': {
      const { page } = command;
      const copy = { ...asObj(draft.page) };
      if (trim && page.audienceRoles.length === 0) {
        delete copy.audienceRoles;
      }
      if (trim && page.refs.length === 0) {
        delete copy.refs;
      }
      if (freshDefault(page.freshness)) {
        delete copy.freshness;
      }
      draft.page = copy;
      break;
    }
    case 'verifyElement':
      if (freshDefault(command.freshness)) {
        delete draft.freshness;
      }
      break;
    case 'addSource':
      if (freshDefault(command.source.freshness)) {
        const source = { ...asObj(draft.source) };
        delete source.freshness;
        draft.source = source;
      }
      break;
    default:
      break;
  }
}

function issuesText(result: ResolveResult): string {
  return result.ok ? '' : result.issues.map((issue) => issue.message).join('\n');
}

/** A few drafts that break a rule of pass 2 or pass 3, to mix into a suggestion. */
const arbCorruption = fc.constantFrom<Obj | undefined>(
  undefined,
  undefined,
  undefined,
  { type: 'addEvidence' },
  { type: 'renameStage', stageId: '$nobody', name: 'Nobody' },
  { type: 'addStage', stage: {} },
  { type: 'frobnicate' },
);

// --- Properties --------------------------------------------------------------------------------

describe('DraftCommandSchema, property', () => {
  it.each([...FIXTURES, ['the empty journey', emptyJourneySnapshot] as const])(
    'accepts every command CommandSchema accepts, from runs on %s',
    (_, base) => {
      fc.assert(
        fc.property(arbIntents({ maxLength: MAX_INTENTS }), (intents) => {
          for (const { command } of runIntents(base, intents, fixedActor)) {
            if (CommandSchema.safeParse(command).success) {
              const draft = DraftCommandSchema.safeParse(command);
              expect(draft.error?.issues ?? [], JSON.stringify(command)).toEqual([]);
            }
          }
        }),
        { numRuns: RUNS },
      );
    },
    TIMEOUT_MS,
  );
});

describe('resolveDraft, properties', () => {
  it.each(FIXTURES)(
    'resolves drafts of a valid run on %s to the same journey, with ids mapped through `ids`',
    (_, base) => {
      fc.assert(
        fc.property(
          arbIntents({ minLength: 1, maxLength: MAX_INTENTS }),
          fc.boolean(),
          (intents, trim) => {
            const steps = runIntents(base, intents, fixedActor);
            const valid = steps.filter((step) => step.result.ok);
            fc.pre(valid.length > 0);
            const final = steps.at(-1)?.after ?? base;
            const { drafts, original } = toDrafts(valid, trim);

            const result = resolveDraft(base, drafts, setup().ctx);
            if (!result.ok) {
              throw new Error(`The drafts didn't resolve:\n${issuesText(result)}`);
            }

            // `ids` maps exactly the placeholders, each to a fresh id of its own.
            expect(Object.keys(result.ids).sort()).toEqual([...original.keys()].sort());
            const toNew = new Map<Id, Id>();
            for (const [placeholder, id] of original) {
              const minted = result.ids[placeholder];
              expect(minted).toBeDefined();
              toNew.set(id, minted ?? '');
            }
            expect(new Set(toNew.values()).size).toBe(toNew.size);

            // The same journey, and the same commands in canonical form.
            expect(result.after).toStrictEqual(replaceIds(final, toNew, NO_SKIP));
            expect(result.commands).toStrictEqual(
              valid.map((step) => canonical(replaceIds(step.command, toNew, SKIP_FRESHNESS))),
            );

            // On success: real commands that replay to `after`.
            for (const command of result.commands) {
              expect(CommandSchema.safeParse(command).success).toBe(true);
            }
            const replay = applyAll(base, result.commands, ACTOR);
            expect(replay.ok).toBe(true);
            expect(replay.ok && replay.snapshot).toStrictEqual(result.after);
          },
        ),
        { numRuns: RUNS },
      );
    },
    TIMEOUT_MS,
  );

  it.each(FIXTURES)(
    'never changes its frozen inputs, gives the same result twice, and replays on success, on %s',
    (_, base) => {
      fc.assert(
        fc.property(
          arbIntents({ minLength: 1, maxLength: MAX_INTENTS }),
          fc.boolean(),
          arbCorruption,
          fc.nat(),
          (intents, trim, corruption, at) => {
            // Every step, failed ones too, so the passes see placeholder and apply problems.
            const steps = runIntents(base, intents, fixedActor);
            const { drafts } = toDrafts(steps, trim);
            if (corruption !== undefined) {
              drafts.splice(at % (drafts.length + 1), 0, corruption);
            }
            const input = deepFreeze(drafts);
            const frozenBase = deepFreeze(base);

            const first = setup();
            const second = setup();
            const a = resolveDraft(frozenBase, input, deepFreeze(first.ctx));
            const b = resolveDraft(frozenBase, input, deepFreeze(second.ctx));
            expect(a).toStrictEqual(b);
            expect(first.drawn).toEqual(second.drawn);

            if (!a.ok) {
              expect(a.issues.length).toBeGreaterThan(0);
              for (const issue of a.issues) {
                expect(SuggestionIssueSchema.safeParse(issue).success).toBe(true);
              }
              return;
            }
            for (const command of a.commands) {
              expect(CommandSchema.safeParse(command).success).toBe(true);
            }
            const replay = applyAll(frozenBase, a.commands, ACTOR);
            expect(replay.ok).toBe(true);
            expect(replay.ok && replay.snapshot).toStrictEqual(a.after);
            expect(Object.keys(a.ids).every((key) => key.startsWith('$'))).toBe(true);
          },
        ),
        { numRuns: RUNS },
      );
    },
    TIMEOUT_MS,
  );

  it.each(FIXTURES)(
    'changes only the words of the issues for another subject, and nothing on success, on %s',
    (_, base) => {
      fc.assert(
        fc.property(
          arbIntents({ minLength: 1, maxLength: MAX_INTENTS }),
          fc.boolean(),
          arbCorruption,
          fc.nat(),
          (intents, trim, corruption, at) => {
            const steps = runIntents(base, intents, fixedActor);
            const { drafts } = toDrafts(steps, trim);
            if (corruption !== undefined) {
              drafts.splice(at % (drafts.length + 1), 0, corruption);
            }

            // No subject is a suggestion, as before.
            const byDefault = resolveDraft(base, drafts, setup().ctx);
            expect(
              resolveDraft(base, drafts, { ...setup().ctx, subject: 'suggestion' }),
            ).toStrictEqual(byDefault);

            for (const subject of ['branch', 'proposal'] as const) {
              const result = resolveDraft(base, drafts, { ...setup().ctx, subject });
              if (byDefault.ok) {
                expect(result).toStrictEqual(byDefault);
                continue;
              }
              if (result.ok) {
                throw new Error(`The drafts resolved as a ${subject}, but not as a suggestion.`);
              }
              const where = (issue: { index: number | null; path: string; code: string }) =>
                [issue.index, issue.path, issue.code] as const;
              expect(result.issues.map(where)).toStrictEqual(byDefault.issues.map(where));
              for (const issue of result.issues) {
                expect(issue.message).not.toMatch(/suggestion/i);
              }
            }
          },
        ),
        { numRuns: RUNS },
      );
    },
    TIMEOUT_MS,
  );
});
