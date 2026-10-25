import { notFound } from '../errors.js';
import { daysSinceVerified, isStale } from '../freshness.js';
import { rolesIn } from '../mystep.js';
import {
  findTouchpoint,
  linksTouching,
  orderedStages,
  sortById,
  sortByPosition,
} from '../snapshot.js';
import type {
  AgentBinding,
  CommandError,
  Element,
  Feeling,
  HardLimit,
  Id,
  JourneySnapshot,
  Link,
  Outcome,
  Source,
  Stage,
} from '../types.js';
import { BASIS_WORDS, scoreText, STATUS_WORDS } from './words.js';

// The briefs (DEPTH-CONTRACT 2.1): a stage or a whole journey in plain-language Markdown. Claude
// reads one through `get_blueprint_context`, and every release exports the stage brief as a SKILL.md,
// so this is the text an agent working in a stage follows. Pure: nothing here changes its inputs,
// and the same snapshot always gives the same text.
//
// Every section is always there, in the same order, so a reader never has to guess whether a
// section was left out: when a section has nothing in it, it says so in one sentence. No id appears
// anywhere. References that no longer resolve (MODEL-CONTRACT 5) are skipped.

const NO_PURPOSE = 'No purpose is recorded.';
const NO_INTENDED_OUTCOME = 'No intended outcome is recorded.';
const NO_ESCALATION = 'No escalation is recorded.';
const NO_STAGE_AGENTS = 'No agents work in this stage.';
const NO_STAGE_LIMITS = 'No hard limits apply here.';
const NO_HANDOFFS = 'No hand-offs are recorded.';
const NO_SOURCES = 'No sources are recorded.';
const NO_STATUSES = 'Every step is live.';
const NO_TOUCHPOINTS = 'No touchpoints are recorded.';
const NO_FEELINGS = 'No feelings are recorded.';
const NO_ONE_NAMED = 'no one named';
// The contract gives no sentence for these four empty sections, so each says it the same way.
const NO_STEPS = 'No steps are recorded in this stage.';
const NO_STAGES = 'No stages are recorded.';
const NO_ROLES = 'No roles are recorded.';
const NO_JOURNEY_AGENTS = 'No agents work in this journey.';
const NO_JOURNEY_LIMITS = 'No hard limits are recorded.';

/** What each authority means for the person reading, in the contract's words. */
const AUTHORITY_WORDS: Record<AgentBinding['authority'], string> = {
  assistive: 'suggests; a person decides and acts',
  collaborative: 'works alongside a person',
  delegated: 'acts for a person within set limits',
  autonomous: 'acts on its own and reports back',
};

/** The outcome levels in the order the brief lists them. */
const OUTCOME_LEVELS: readonly Outcome['level'][] = ['person', 'business', 'operations'];

/** The word each outcome level gets in its line. */
const OUTCOME_WORDS: Record<Outcome['level'], string> = {
  person: 'Person',
  business: 'Business',
  operations: 'Operations',
};

// --- Text --------------------------------------------------------------------------------------

/**
 * A stored text as it goes on one line: line breaks (including the Unicode ones) become one space
 * and the ends are trimmed. Text that is already one line comes out as it was, so names and titles
 * read as they are stored; a value that holds a line break can't start a heading or a list item
 * of its own and so can't forge a section.
 */
function oneLine(text: string): string {
  return text
    .split(/[\n\r\v\f\u0085\u2028\u2029]+/u)
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .join(' ');
}

/** A title as the brief quotes it: in straight double quotes. */
function quoted(title: string): string {
  return `"${oneLine(title)}"`;
}

/** `label value`, or just the label when the value is blank, so no line ends in a space. */
function labelled(label: string, value: string): string {
  const text = oneLine(value);
  return text === '' ? label : `${label} ${text}`;
}

/** A role, or `no one named` when it is blank. */
function roleOrNoOne(role: string): string {
  const text = oneLine(role);
  return text === '' ? NO_ONE_NAMED : text;
}

/** One section: its heading, then its lines straight under it. */
function section(heading: string, lines: readonly string[]): string {
  return [`## ${heading}`, ...lines].join('\n');
}

/** The sections of a brief, a blank line between each, ending in a single newline. */
function document(sections: readonly string[]): string {
  return `${sections.join('\n\n')}\n`;
}

/** Bullet lines for a list, or the one sentence that says it is empty. */
function bullets(items: readonly string[], whenEmpty: string): string[] {
  return items.length === 0 ? [whenEmpty] : items.map((item) => `- ${item}`);
}

// --- What the sections draw on -----------------------------------------------------------------

/** Every element, in position order: stage order, then lane order, then slot. */
function elementsInOrder(snapshot: JourneySnapshot): Element[] {
  return sortByPosition(snapshot, Object.values(snapshot.elements));
}

/** The `## Purpose` lines: the purpose's three texts, or the sentence that there is none. */
function purposeLines(snapshot: JourneySnapshot): string[] {
  const { purpose } = snapshot;
  return purpose === undefined
    ? [NO_PURPOSE]
    : [
        labelled('Identity:', purpose.identity),
        labelled('Intent:', purpose.intent),
        labelled('How it operates:', purpose.operations),
      ];
}

/**
 * One agent as a line: its name, the step it works on (and its stage, in a journey brief), what its
 * authority lets it do, who is accountable and who it escalates to.
 */
function agentLine(step: Element, agent: AgentBinding, stage?: Stage): string {
  const where = stage === undefined ? '' : ` in ${oneLine(stage.name)}`;
  return (
    `${oneLine(agent.agentName)}, on ${quoted(step.title)}${where}: ` +
    `${AUTHORITY_WORDS[agent.authority]}. ` +
    `Accountable: ${roleOrNoOne(agent.accountableRole)}. ` +
    `Escalates to: ${roleOrNoOne(agent.escalatesTo)}.`
  );
}

/** The links of one kind that have an end among the ids, by link id; links with an end that is gone are skipped. */
function linkPairs(
  snapshot: JourneySnapshot,
  ids: ReadonlySet<Id>,
  kind: Link['kind'],
): { from: Element; to: Element }[] {
  return linksTouching(snapshot, ids).flatMap((link) => {
    const from = snapshot.elements[link.from];
    const to = snapshot.elements[link.to];
    // A link whose end is missing breaks the invariants, so a checked snapshot never has one.
    return link.kind !== kind || from === undefined || to === undefined ? [] : [{ from, to }];
  });
}

/**
 * One source as the brief writes it: its label, then in brackets the system and the location (a
 * web address, a path, any text), separated by a comma; only the one that is there when the other
 * is missing, and no brackets when both are. Every part goes on one line. With a clock (`now`), a
 * source `isStale` ends `, not checked for <n> days`, n being the whole days since it was checked.
 */
function sourceText(source: Source, now: string | undefined): string {
  const where = [source.system, source.url]
    .map((part) => oneLine(part ?? ''))
    .filter((part) => part !== '')
    .join(', ');
  const text = where === '' ? oneLine(source.label) : `${oneLine(source.label)} (${where})`;
  return now !== undefined && isStale(source.freshness, now)
    ? `${text}, not checked for ${daysSinceVerified(source.freshness, now)} days`
    : text;
}

/**
 * A feeling as the briefs and the manual write it: `<word> (<score>), <basis>`, the score as
 * `-2`, `-1`, `0`, `+1` or `+2` and the basis in its plain word (`assumed` for an assumption).
 * Without the person's own words, which the stage brief adds after it.
 */
export function feelingText(feeling: Feeling): string {
  return `${oneLine(feeling.word)} (${scoreText(feeling.score)}), ${BASIS_WORDS[feeling.basis]}`;
}

/**
 * Where a step stands, when it isn't live: its status word, and after `planned` the date it is
 * planned for. A step with no status, or a status of `live`, has none.
 */
function statusText(step: Element): string | undefined {
  if (step.status === undefined || step.status === 'live') {
    return undefined;
  }
  const word = STATUS_WORDS[step.status];
  const date = step.status === 'planned' ? oneLine(step.plannedFor ?? '') : '';
  return date === '' ? word : `${word}, ${date}`;
}

/**
 * The names of the touchpoints a step places, in the step's own order, joined with `; ` since a
 * name may hold a comma. An id the registry no longer holds is skipped.
 */
function touchpointNames(snapshot: JourneySnapshot, step: Element): string[] {
  return (step.touchpointIds ?? []).flatMap((id) => {
    const name = oneLine(findTouchpoint(snapshot, id)?.name ?? '');
    return name === '' ? [] : [name];
  });
}

/** `- "<step>": <text>` lines for the steps that have something to say, in the steps' order. */
function stepLines(
  steps: readonly Element[],
  textOf: (step: Element) => string | undefined,
): string[] {
  return steps.flatMap((step) => {
    const text = textOf(step);
    return text === undefined ? [] : [`${quoted(step.title)}: ${text}`];
  });
}

// --- A stage -----------------------------------------------------------------------------------

/** The stage's outcomes by level (person, business, operations), then by id. */
function outcomesOf(snapshot: JourneySnapshot, stage: Stage): Outcome[] {
  const mine = sortById(Object.values(snapshot.outcomes)).filter(
    (outcome) => outcome.stageId === stage.id,
  );
  return OUTCOME_LEVELS.flatMap((level) => mine.filter((outcome) => outcome.level === level));
}

/** `What good looks like`: the intended outcome, then each outcome of the stage. */
function goodLines(snapshot: JourneySnapshot, stage: Stage): string[] {
  const intended = oneLine(stage.intendedOutcome);
  return [
    intended === '' ? NO_INTENDED_OUTCOME : intended,
    ...outcomesOf(snapshot, stage).map(
      (outcome) => `- ${labelled(`${OUTCOME_WORDS[outcome.level]} outcome:`, outcome.statement)}`,
    ),
  ];
}

/**
 * `Who does what`: each owner role with the titles of its steps, the roles in the order of their
 * first step, compared trimmed and ignoring case (the first spelling found wins); then the steps
 * that have no owner. The steps come in position order.
 */
function ownershipItems(steps: readonly Element[]): string[] {
  const roles = new Map<string, { role: string; titles: string[] }>();
  const unowned: string[] = [];
  for (const step of steps) {
    const title = oneLine(step.title);
    const role = oneLine(step.ownerRole ?? '');
    if (role === '') {
      unowned.push(title);
      continue;
    }
    const held = roles.get(role.toLowerCase());
    if (held === undefined) {
      roles.set(role.toLowerCase(), { role, titles: [title] });
    } else {
      held.titles.push(title);
    }
  }
  const items = [...roles.values()].map(({ role, titles }) => `${role}: ${titles.join(', ')}`);
  return unowned.length === 0 ? items : [...items, `No owner: ${unowned.join(', ')}`];
}

/**
 * `When to escalate`: the escalation links with an end in the stage, by link id, then one line for
 * each agent in the stage that names who it escalates to (the role, trimmed).
 */
function escalationLines(
  snapshot: JourneySnapshot,
  steps: readonly Element[],
  ids: ReadonlySet<Id>,
): string[] {
  const fromLinks = linkPairs(snapshot, ids, 'escalation').map(
    ({ from, to }) => `"${oneLine(from.title)}" escalates to "${oneLine(to.title)}".`,
  );
  const fromAgents = steps.flatMap(({ agent }) =>
    agent === undefined || oneLine(agent.escalatesTo) === ''
      ? []
      : [`${oneLine(agent.agentName)} escalates to ${oneLine(agent.escalatesTo)}.`],
  );
  return bullets([...fromLinks, ...fromAgents], NO_ESCALATION);
}

/** The hard limits that apply to the stage or to one of its steps, in the purpose's order. */
function limitsOf(snapshot: JourneySnapshot, stage: Stage, ids: ReadonlySet<Id>): HardLimit[] {
  return (snapshot.purpose?.hardLimits ?? []).filter((limit) =>
    limit.appliesTo.some((id) => id === stage.id || ids.has(id)),
  );
}

/**
 * The brief for one stage of a journey's snapshot: what good looks like, who does what, its
 * agents and their authority, when to escalate, its hard limits, its hand-offs, the sources its
 * steps rely on, and each step's status, touchpoints and feelings, as Markdown with the sections
 * of DEPTH-CONTRACT 2.1, CONTEXT-CONTRACT 2.5 and VISUAL-CONTRACT 2.5 in that order.
 *
 * Steps and agents come in position order (lane order, then slot), escalation and hand-off links
 * by link id, outcomes by level and then id, hard limits in the purpose's order, each step's
 * sources in the order shown and its touchpoints in the order it places them. `Status` lists the
 * steps that aren't live, `Touchpoints` those that place a touchpoint the registry holds, and
 * `Feelings` those with a feeling, one line each, so no line of the earlier sections changes (B100).
 *
 * `now` is the time staleness is counted to: with it, a source that `isStale` says is old ends
 * `, not checked for <n> days` (a SKILL.md passes the day its version was released). Without it the
 * brief reads no clock and says nothing about staleness.
 *
 * Fails with `NOT_FOUND` for a stage the snapshot doesn't have.
 */
export function stageBrief(
  snapshot: JourneySnapshot,
  stageId: Id,
  now?: string,
): { ok: true; brief: string } | { ok: false; error: CommandError } {
  const stage = Object.hasOwn(snapshot.stages, stageId) ? snapshot.stages[stageId] : undefined;
  if (stage === undefined) {
    return notFound('stage', stageId);
  }
  const steps = elementsInOrder(snapshot).filter((element) => element.stageId === stage.id);
  const ids = new Set(steps.map((step) => step.id));
  const agents = steps.flatMap((step) =>
    step.agent === undefined ? [] : [agentLine(step, step.agent)],
  );
  const handoffs = linkPairs(snapshot, ids, 'handoff').map(
    ({ from, to }) => `"${oneLine(from.title)}" hands over to "${oneLine(to.title)}".`,
  );
  const sources = steps.flatMap((step) =>
    step.sources === undefined || step.sources.length === 0
      ? []
      : [
          `${quoted(step.title)}: ${step.sources.map((source) => sourceText(source, now)).join('; ')}`,
        ],
  );

  const statuses = stepLines(steps, statusText);
  const touchpoints = stepLines(steps, (step) => {
    const names = touchpointNames(snapshot, step);
    return names.length === 0 ? undefined : names.join('; ');
  });
  const feelings = stepLines(steps, ({ feeling }) => {
    if (feeling === undefined) {
      return undefined;
    }
    const quote = oneLine(feeling.quote ?? '');
    return quote === '' ? feelingText(feeling) : `${feelingText(feeling)}; "${quote}"`;
  });

  return {
    ok: true,
    brief: document([
      `# ${oneLine(stage.name)}`,
      `Part of ${oneLine(snapshot.journey.name)}.`,
      section('Purpose', purposeLines(snapshot)),
      section('What good looks like', goodLines(snapshot, stage)),
      section('Who does what', bullets(ownershipItems(steps), NO_STEPS)),
      section('Agents', bullets(agents, NO_STAGE_AGENTS)),
      section('When to escalate', escalationLines(snapshot, steps, ids)),
      section(
        'Hard limits',
        bullets(
          limitsOf(snapshot, stage, ids).map((limit) => oneLine(limit.text)),
          NO_STAGE_LIMITS,
        ),
      ),
      section('Hand-offs', bullets(handoffs, NO_HANDOFFS)),
      section('Sources', bullets(sources, NO_SOURCES)),
      section('Status', bullets(statuses, NO_STATUSES)),
      section('Touchpoints', bullets(touchpoints, NO_TOUCHPOINTS)),
      section('Feelings', bullets(feelings, NO_FEELINGS)),
    ]),
  };
}

// --- A journey ---------------------------------------------------------------------------------

/**
 * What a hard limit applies to, as the journey brief names it: the stages it holds by name, in
 * stage order, then the steps by quoted title, in position order. An id that names neither (a
 * stale reference) is skipped.
 */
function appliesToWords(
  snapshot: JourneySnapshot,
  limit: HardLimit,
  elements: readonly Element[],
): string[] {
  const named = new Set(limit.appliesTo);
  return [
    ...orderedStages(snapshot)
      .filter((stage) => named.has(stage.id))
      .map((stage) => oneLine(stage.name)),
    ...elements.filter((element) => named.has(element.id)).map((element) => quoted(element.title)),
  ];
}

/**
 * The brief for a whole journey's snapshot: its purpose, its stages with their intended outcomes,
 * the roles it names, every agent with its stage, and every hard limit with what it applies to, as
 * Markdown with the sections of DEPTH-CONTRACT 2.1 in that order.
 *
 * Stages come in journey order, agents in position order, and hard limits in the purpose's order.
 */
export function journeyBrief(snapshot: JourneySnapshot): string {
  const elements = elementsInOrder(snapshot);
  const stages = orderedStages(snapshot).map((stage) => {
    const intended = oneLine(stage.intendedOutcome);
    return `${oneLine(stage.name)}: ${intended === '' ? 'no intended outcome' : intended}`;
  });
  const roles = rolesIn(snapshot).map(oneLine).join(', ');
  const agents = elements.flatMap((element) => {
    const stage = snapshot.stages[element.stageId];
    // An element whose stage is missing breaks the invariants, so a checked snapshot never has one.
    return element.agent === undefined || stage === undefined
      ? []
      : [agentLine(element, element.agent, stage)];
  });
  const limits = (snapshot.purpose?.hardLimits ?? []).map((limit) => {
    const targets = appliesToWords(snapshot, limit, elements);
    return `${oneLine(limit.text)} (applies to ${targets.length === 0 ? 'nothing yet' : targets.join(', ')})`;
  });

  return document([
    `# ${oneLine(snapshot.journey.name)}`,
    section('Purpose', purposeLines(snapshot)),
    section('Stages', bullets(stages, NO_STAGES)),
    section('Roles', [roles === '' ? NO_ROLES : roles]),
    section('Agents', bullets(agents, NO_JOURNEY_AGENTS)),
    section('Hard limits', bullets(limits, NO_JOURNEY_LIMITS)),
  ]);
}
