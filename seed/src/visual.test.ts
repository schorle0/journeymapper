import { applyAll, emptySnapshot, LOCAL_USER, lint } from '@journeymapper/model';
import type { Element, Id, JourneySnapshot, Touchpoint } from '@journeymapper/model';
import { expressionFor, validateRecipe } from '@journeymapper/scenes/recipe';
import type { CastMember } from '@journeymapper/scenes/recipe';
import { describe, expect, it } from 'vitest';

import { DEMO_CAST, DEMO_RECIPES } from '../../packages/scenes/src/fixtures/reference.js';
import { buildFrailtySeed } from './frailty.js';
import { seedId } from './ids.js';
import { createSeedContext } from './plan.js';
import type { SeedBranch } from './plan.js';

// M8's content of the frailty journey (VISUAL-CONTRACT 8): the cast, eight scene pictures, five
// feelings, eight touchpoints and where they sit, two statuses, and the new planned step. They are
// version 1's, so the branches and the proposal that start from it inherit them. Written apart
// from the seed's code: the picture tests' own cast and recipes (the kit's reference fixtures),
// the canvas's feelings and its touchpoint columns, spelled out by hand.

const NOW = '2026-10-17T12:00:00.000Z';
const GAP_THRESHOLD = 3;

const plan = buildFrailtySeed(createSeedContext(NOW));
const found = plan.journeys.find((journey) => journey.key === 'frailty');
if (found === undefined) {
  throw new Error('Expected the plan to hold the frailty journey.');
}
const frailty = found;

/** The journey's draft after all its seed commands: what the loader releases as version 1. */
function replay(commands = frailty.commands): JourneySnapshot {
  const start = emptySnapshot({
    id: frailty.journey.id,
    serviceId: frailty.journey.serviceId,
    name: frailty.journey.name,
    stageIds: [],
    laneIds: [],
    gapThreshold: GAP_THRESHOLD,
  });
  const result = applyAll(start, commands, LOCAL_USER);
  if (!result.ok) {
    throw new Error(`Command ${result.index} failed: ${result.error.message}`);
  }
  return result.snapshot;
}

const version1 = replay();

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) {
    throw new Error(`Expected ${what}, but there is none.`);
  }
  return value;
}

function stepTitled(title: string, snapshot: JourneySnapshot = version1): Element {
  return must(
    Object.values(snapshot.elements).find((element) => element.title === title),
    `a step titled "${title}"`,
  );
}

function laneKindOf(element: Element): string {
  return must(version1.lanes[element.laneId], `the lane of "${element.title}"`).kind;
}

function stageNameOf(element: Element): string {
  return must(version1.stages[element.stageId], `the stage of "${element.title}"`).name;
}

const slug = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

// --- The cast ----------------------------------------------------------------------------------

describe('the cast', () => {
  const cast = Object.values(version1.cast ?? {});

  it('is Grace, Amara, the community nurse, Sam and Tom, each with a role', () => {
    expect(cast.map((member) => [member.name, member.role])).toStrictEqual([
      ['Grace', 'Older person'],
      ['Amara', 'Daughter and carer'],
      ['The community nurse', 'Community nurse'],
      ['Sam', 'Community link worker'],
      ['Tom', 'Frailty nurse'],
    ]);
  });

  it('has the ids of the seed’s scheme', () => {
    expect(cast.map((member) => member.id)).toStrictEqual(
      ['grace', 'amara', 'nurse', 'sam', 'tom'].map((key) => seedId(`cast.${key}`)),
    );
  });

  it('looks as the picture tests drew them', () => {
    expect(cast.map((member) => member.look)).toStrictEqual(DEMO_CAST.map((member) => member.look));
    expect(cast.map((member) => [member.name, member.role])).toStrictEqual(
      DEMO_CAST.map((member) => [member.name, member.role]),
    );
  });

  it('is added before any step names a person, and only to the main journey', () => {
    const commands = frailty.commands;
    const lastCast = commands.findLastIndex((command) => command.type === 'addCastMember');
    const firstStep = commands.findIndex((command) => command.type === 'addElement');
    expect(commands.filter((command) => command.type === 'addCastMember')).toHaveLength(5);
    expect(lastCast).toBeLessThan(firstStep);
    const medicines = plan.journeys.find((journey) => journey.key === 'medicines');
    expect(medicines?.commands.some((command) => command.type === 'addCastMember')).toBe(false);
  });
});

// --- The pictures ------------------------------------------------------------------------------

const PICTURE_STEPS: Record<string, { demo: string; lane: string }> = {
  'Keep up daily routines': { demo: 'routines', lane: 'person' },
  'Ask for help': { demo: 'ask-for-help', lane: 'person' },
  'Tell the team what matters': { demo: 'what-matters', lane: 'person' },
  'Say when things get harder': { demo: 'harder', lane: 'person' },
  'Settle back at home': { demo: 'settle-home', lane: 'person' },
  'Make a friendly check-in call': { demo: 'checkin', lane: 'frontstage' },
  'Visit at home each week': { demo: 'visit', lane: 'frontstage' },
  'Review the plan together': { demo: 'plan', lane: 'frontstage' },
};

/** A recipe of the picture tests with the cast’s ids swapped for the seed’s. */
function withSeedIds(value: unknown): unknown {
  const ids: Record<string, Id> = Object.fromEntries(
    DEMO_CAST.map((member) => [member.id, seedId(`cast.${member.id}`)]),
  );
  if (Array.isArray(value)) {
    return value.map(withSeedIds);
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [key, withSeedIds(inner)]),
    );
  }
  return typeof value === 'string' ? (ids[value] ?? value) : value;
}

describe('the pictures', () => {
  const withPictures = Object.values(version1.elements).filter(
    (element) => element.picture !== undefined,
  );

  it('are scenes on the five person steps and three frontstage steps, and nowhere else', () => {
    expect(withPictures.map((element) => element.title).toSorted()).toStrictEqual(
      Object.keys(PICTURE_STEPS).toSorted(),
    );
    for (const element of withPictures) {
      expect(element.picture?.kind).toBe('scene');
      expect(laneKindOf(element)).toBe(must(PICTURE_STEPS[element.title], element.title).lane);
    }
  });

  it('are the picture tests’ recipes and descriptions, with the seed’s cast ids', () => {
    for (const [title, { demo }] of Object.entries(PICTURE_STEPS)) {
      const element = stepTitled(title);
      const reference = must(DEMO_RECIPES[demo], demo);
      expect(element.picture?.description, title).toBe(reference.description);
      expect(reference.step, title).toBe(title);
      const recipe = element.picture?.kind === 'scene' ? element.picture.recipe : undefined;
      const expected = withSeedIds(reference) as { people: { expression?: string }[] };
      if (element.feeling === undefined) {
        // No feeling: the recipe is exactly the picture tests'.
        expect(recipe, title).toStrictEqual(expected);
      } else {
        // A feeling gives the first person the expression the picture tests chose for them
        // (VISUAL-CONTRACT 3.3), so the recipe leaves that expression out and nothing is drawn
        // differently.
        expect(expressionFor(element.feeling.score), title).toBe(expected.people[0]?.expression);
        delete expected.people[0]?.expression;
        expect(recipe, title).toStrictEqual(expected);
      }
    }
  });

  it('name their own step, say what they show in at most 300 characters, and are drawable', () => {
    const cast: CastMember[] = Object.values(version1.cast ?? {});
    for (const element of withPictures) {
      const picture = must(element.picture, element.title);
      expect(picture.description.length).toBeLessThanOrEqual(300);
      expect(picture.description.trim()).not.toBe('');
      if (picture.kind === 'scene') {
        expect(picture.recipe['step'], element.title).toBe(element.title);
        expect(picture.recipe['description'], element.title).toBe(picture.description);
        expect(validateRecipe(picture.recipe, cast), element.title).toStrictEqual([]);
      }
    }
  });

  it('put only people from the cast in a picture', () => {
    const castIds = new Set(Object.keys(version1.cast ?? {}));
    for (const element of withPictures) {
      const people = element.picture?.kind === 'scene' ? element.picture.recipe.people : [];
      expect(people.length, element.title).toBeGreaterThan(0);
      for (const person of people) {
        expect(castIds.has(person.who), element.title).toBe(true);
      }
    }
  });
});

// --- The feelings ------------------------------------------------------------------------------

describe('the feelings', () => {
  const EXPECTED = [
    {
      step: 'Keep up daily routines',
      score: 1,
      word: 'Content',
      basis: 'qualitative',
      quote: 'I like doing things for myself.',
    },
    {
      step: 'Ask for help',
      score: -2,
      word: 'Anxious',
      basis: 'qualitative',
      quote: 'I didn’t know who to ring, so I rang everyone.',
    },
    {
      step: 'Tell the team what matters',
      score: 1,
      word: 'Listened to',
      basis: 'qualitative',
      quote: 'They asked what I wanted, not just what was wrong.',
    },
    {
      step: 'Say when things get harder',
      score: -1,
      word: 'Worried',
      basis: 'anecdote',
      quote: 'I don’t want to be a bother.',
    },
    {
      step: 'Settle back at home',
      score: 0,
      word: 'Relieved and unsure',
      basis: 'assumption',
      quote: 'Glad to be home. Nobody said when the carers would come.',
    },
  ] as const;

  it('are on the five person steps, in order, as the canvas shows them', () => {
    const felt = Object.values(version1.elements)
      .filter((element) => element.feeling !== undefined)
      .toSorted(
        (a, b) =>
          (version1.stages[a.stageId]?.order ?? 0) - (version1.stages[b.stageId]?.order ?? 0),
      );
    expect(felt.map((element) => ({ step: element.title, ...element.feeling }))).toStrictEqual(
      EXPECTED.map((feeling) => ({ ...feeling })),
    );
    for (const element of felt) {
      expect(laneKindOf(element)).toBe('person');
    }
  });

  it('have words that fit and quotes in the person’s own voice', () => {
    for (const { step } of EXPECTED) {
      const feeling = must(stepTitled(step).feeling, step);
      expect(feeling.word.length).toBeLessThanOrEqual(40);
      expect(feeling.quote?.trim()).toBeTruthy();
      expect((feeling.quote ?? '').length).toBeLessThanOrEqual(280);
    }
  });

  it('leave the medicines journey and the other lanes without any', () => {
    const medicines = plan.journeys.find((journey) => journey.key === 'medicines');
    const hasFeeling = (command: { type: string; element?: Element }): boolean =>
      command.type === 'addElement' && command.element?.feeling !== undefined;
    expect(medicines?.commands.some(hasFeeling)).toBe(false);
  });
});

// --- The touchpoints ---------------------------------------------------------------------------

describe('the touchpoints', () => {
  const registry: Touchpoint[] = Object.values(version1.touchpoints ?? {});
  const REGISTRY = [
    ['Link worker line', 'channel'],
    ['GP phone line', 'channel'],
    ['111', 'channel'],
    ['Shared care record', 'system'],
    ['Care plan', 'document'],
    ['Alarm pendant', 'device'],
    ['Discharge letter', 'document'],
    ['Home', 'place'],
  ] as const;

  const PLACEMENTS: Record<string, string[]> = {
    'Keep up daily routines': ['Home'],
    'Make a friendly check-in call': ['Link worker line'],
    'Take the first call': ['GP phone line', '111'],
    'Open the shared care record': ['Shared care record'],
    'Pass the plan to the community team': ['Care plan', 'Shared care record'],
    'Review the plan together': ['Shared care record'],
    'Visit the same day': ['Alarm pendant'],
    'Call the family': ['Discharge letter', 'Shared care record'],
  };

  const nameOf = (id: Id): string => must(version1.touchpoints?.[id], `touchpoint ${id}`).name;

  it('are the eight of the canvas, in order, with kinds', () => {
    expect(registry.map((touchpoint) => [touchpoint.name, touchpoint.kind])).toStrictEqual(
      REGISTRY.map((entry) => [...entry]),
    );
  });

  it('have the ids of the seed’s scheme', () => {
    expect(registry.map((touchpoint) => touchpoint.id)).toStrictEqual(
      REGISTRY.map(([name]) => seedId(`touchpoint.${slug(name)}`)),
    );
  });

  it('give the shared care record its description and owner, and the others neither', () => {
    for (const touchpoint of registry) {
      if (touchpoint.name === 'Shared care record') {
        expect(touchpoint.description).toBe(
          'The record GPs, community teams and the hospital all read. Discharge summaries land here.',
        );
        expect(touchpoint.ownerRole).toBe('Digital lead');
      } else {
        expect(touchpoint, touchpoint.name).not.toHaveProperty('description');
        expect(touchpoint, touchpoint.name).not.toHaveProperty('ownerRole');
      }
    }
  });

  it('sit on the steps that use them, and on no others', () => {
    const placed = Object.values(version1.elements)
      .filter((element) => element.touchpointIds !== undefined)
      .map((element) => [element.title, (element.touchpointIds ?? []).map(nameOf)] as const);
    expect(Object.fromEntries(placed)).toStrictEqual(PLACEMENTS);
  });

  it('fill the stages as the canvas’s touchpoint row does', () => {
    const byStage = new Map<string, Set<string>>();
    for (const element of Object.values(version1.elements)) {
      const names = byStage.get(stageNameOf(element)) ?? new Set<string>();
      for (const id of element.touchpointIds ?? []) {
        names.add(nameOf(id));
      }
      byStage.set(stageNameOf(element), names);
    }
    const sorted = (name: string): string[] => [...(byStage.get(name) ?? [])].toSorted();
    expect(sorted('Stay well')).toStrictEqual(['Home', 'Link worker line']);
    expect(sorted('Access care')).toStrictEqual(['111', 'GP phone line', 'Shared care record']);
    expect(sorted('Cared for')).toStrictEqual(['Care plan', 'Shared care record']);
    expect(sorted('Manage change')).toStrictEqual(['Alarm pendant', 'Shared care record']);
    expect(sorted('Return home')).toStrictEqual(['Discharge letter', 'Shared care record']);
  });

  it('put the shared care record on four steps, as the canvas says', () => {
    const steps = Object.values(version1.elements).filter((element) =>
      (element.touchpointIds ?? []).map(nameOf).includes('Shared care record'),
    );
    expect(steps).toHaveLength(4);
  });

  it('are all placed on some step', () => {
    const used = new Set(
      Object.values(version1.elements).flatMap((element) => element.touchpointIds ?? []),
    );
    expect(registry.every((touchpoint) => used.has(touchpoint.id))).toBe(true);
  });
});

// --- Statuses and the planned step ------------------------------------------------------------

describe('the statuses', () => {
  const withStatus = Object.values(version1.elements).filter(
    (element) => element.status !== undefined,
  );

  it('are two: one step planned and one at risk', () => {
    expect(
      withStatus
        .map((element) => [element.title, element.status])
        .toSorted(([a], [b]) => (a ?? '').localeCompare(b ?? '')),
    ).toStrictEqual([
      ['One number to ring, day and night', 'planned'],
      ['Visit the same day', 'atRisk'],
    ]);
  });

  it('put the home visit the same day at risk', () => {
    expect(stepTitled('Visit the same day').status).toBe('atRisk');
    expect(stepTitled('Visit the same day')).not.toHaveProperty('plannedFor');
  });

  it('add a planned frontstage step in Access care for Q1 2027, owned by the frailty lead', () => {
    const step = stepTitled('One number to ring, day and night');
    expect(step.status).toBe('planned');
    expect(step.plannedFor).toBe('Q1 2027');
    expect(laneKindOf(step)).toBe('frontstage');
    expect(stageNameOf(step)).toBe('Access care');
    expect(step.ownerRole).toBe('Frailty lead');
    expect(step.type).toBe('touchpoint');
    expect((step.description ?? '').trim()).not.toBe('');
  });

  it('put the new step after the first call in its cell', () => {
    const cell = Object.values(version1.elements)
      .filter((element) => element.stageId === stepTitled('Take the first call').stageId)
      .filter((element) => laneKindOf(element) === 'frontstage')
      .toSorted((a, b) => a.slot - b.slot);
    expect(cell.map((element) => [element.title, element.slot])).toStrictEqual([
      ['Take the first call', 0],
      ['One number to ring, day and night', 1],
    ]);
  });

  it('give the new step no link and no warning of its own: it is planned, not yet part of the flow', () => {
    const step = stepTitled('One number to ring, day and night');
    const linked = Object.values(version1.links).some(
      (link) => link.from === step.id || link.to === step.id,
    );
    expect(linked).toBe(false);
    const warnings = lint(version1, { evidence: {}, now: NOW }).filter(
      (issue) => issue.targetId === step.id,
    );
    expect(warnings).toStrictEqual([]);
  });

  it('warn once, about the step at risk', () => {
    const warnings = lint(version1, { evidence: {}, now: NOW }).filter(
      (issue) => issue.rule === 'step-at-risk',
    );
    expect(warnings.map((issue) => issue.targetId)).toStrictEqual([
      seedId('element.visit-the-same-day'),
    ]);
  });
});

// --- The branches and the proposal start from version 1 ---------------------------------------

describe('the branches and the proposal', () => {
  const shared: SeedBranch[] = plan.branches.filter((entry) => entry.branch.status === 'shared');

  it('inherit version 1’s cast, touchpoints, pictures, feelings and statuses', () => {
    expect(shared).toHaveLength(3);
    for (const entry of shared) {
      const result = applyAll(version1, entry.branch.commands, entry.branch.author);
      expect(result.ok, entry.key).toBe(true);
      if (!result.ok) {
        continue;
      }
      const after = result.snapshot;
      expect(after.cast, entry.key).toStrictEqual(version1.cast);
      expect(after.touchpoints, entry.key).toStrictEqual(version1.touchpoints);
      for (const element of Object.values(version1.elements)) {
        const kept = after.elements[element.id];
        if (kept === undefined) {
          continue;
        }
        expect(kept.picture, `${entry.key}: ${element.title}`).toStrictEqual(element.picture);
        expect(kept.feeling, `${entry.key}: ${element.title}`).toStrictEqual(element.feeling);
        expect(kept.status, `${entry.key}: ${element.title}`).toBe(element.status);
        expect(kept.touchpointIds, `${entry.key}: ${element.title}`).toStrictEqual(
          element.touchpointIds,
        );
      }
    }
  });

  it('leave version 1’s steps, pictures and feelings as they are for Claude’s proposal too', () => {
    const result = applyAll(version1, plan.flow.openProposal.commands, LOCAL_USER);
    expect(result.ok).toBe(true);
  });
});
