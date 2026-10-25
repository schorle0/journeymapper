import { feelingText, rolesIn, STATUS_WORDS } from '@journeymapper/model';
import type {
  DetailPage,
  Element,
  ElementType,
  Id,
  JourneyRecords,
  JourneySnapshot,
  Link,
  Source,
  Stage,
  Version,
} from '@journeymapper/model';

import { compareIds, elementsInOrder, orderedStages } from './order.js';
import { slug } from './slug.js';
import { formatReleased, oneLine, quoted } from './text.js';
import type { ExportFile } from './types.js';

// The delivery manual of one role (DEPTH-CONTRACT 3.2): every step the role owns or touches, stage
// by stage, with what good looks like in the stage, how the role relates to the step, where the
// step escalates, the hard limits that apply, the sources the step relies on (CONTEXT-CONTRACT 2.5),
// where it stands, the touchpoints it places, its picture and how the person feels (VISUAL-CONTRACT
// 2.5), and the detail pages addressed to the role. Every release writes one per role, for the
// people and agents who deliver the service.
//
// Roles are compared trimmed and ignoring case. Stored one-line texts (titles, names, roles,
// descriptions, limits) go on one line, as the briefs do; a detail page's body keeps its own lines.

/** The word each element type gets, as the app labels it (`ELEMENT_TYPE_LABELS` in the web app). */
const TYPE_WORDS: Record<ElementType, string> = {
  action: 'Action',
  touchpoint: 'Touchpoint',
  handoff: 'Handoff',
  decision: 'Decision',
  system: 'System',
  agentTask: 'Agent task',
};

/** The word each kind of detail page gets. */
const KIND_WORDS: Record<DetailPage['kind'], string> = {
  technical: 'Technical',
  manual: 'Manual',
  note: 'Note',
};

const NOT_RECORDED = 'not recorded';
const NO_ESCALATION = 'none recorded';
const NO_LIMITS = 'none';
const NO_SOURCES = 'none recorded';
const NO_TOUCHPOINTS = 'none';
// The contract gives no sentence for a role no step names, so this says it the way the briefs do.
const NO_STEPS = 'No steps are recorded for this role.';

// --- Roles -------------------------------------------------------------------------------------

/** How roles are compared: trimmed and case-insensitive. A blank role has the empty key. */
function roleKey(role: string | undefined): string {
  return role === undefined ? '' : role.trim().toLowerCase();
}

/** Orders roles by name, ignoring case and accents; roles that tie that way fall back to code order. */
function compareRoles(a: string, b: string): number {
  return a.localeCompare(b, 'en', { sensitivity: 'base' }) || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * The roles that get a delivery manual: every role `rolesIn` gives, then every role a detail page
 * is addressed to, trimmed and once whatever their case (the first spelling wins, `rolesIn`'s
 * first, then the pages by id), sorted as `rolesIn` sorts them.
 */
export function manualRoles(snapshot: JourneySnapshot): string[] {
  const roles = new Map<string, string>();
  const add = (value: string): void => {
    const role = value.trim();
    if (role !== '' && !roles.has(roleKey(role))) {
      roles.set(roleKey(role), role);
    }
  };
  rolesIn(snapshot).forEach(add);
  const pages = Object.values(snapshot.detailPages).sort((a, b) => compareIds(a.id, b.id));
  for (const page of pages) {
    page.audienceRoles.forEach(add);
  }
  return [...roles.values()].sort(compareRoles);
}

// --- What a role touches -----------------------------------------------------------------------

/** What one manual reads from a snapshot for one role, worked out once. */
interface RoleView {
  snapshot: JourneySnapshot;
  key: string;
  /** The ids of the steps the role owns. */
  owned: ReadonlySet<Id>;
  /** The handoff and escalation links, by link id. */
  links: readonly Link[];
}

function ownsStep(step: Element, key: string): boolean {
  return key !== '' && roleKey(step.ownerRole) === key;
}

/** The detail pages on a step that are addressed to the role, in the step's order. */
function pagesFor(view: RoleView, step: Element): DetailPage[] {
  if (view.key === '') {
    return [];
  }
  return (step.detailIds ?? []).flatMap((id) => {
    const page = view.snapshot.detailPages[id];
    return page !== undefined && page.audienceRoles.some((role) => roleKey(role) === view.key)
      ? [page]
      : [];
  });
}

/** Whether the role is named by the step's agent: accountable for it, or what it escalates to. */
function agentNames(step: Element, key: string): { accountable: boolean; escalatesTo: boolean } {
  return {
    accountable: key !== '' && roleKey(step.agent?.accountableRole) === key,
    escalatesTo: key !== '' && roleKey(step.agent?.escalatesTo) === key,
  };
}

/**
 * The steps the role touches, in position order: a step it owns, one whose agent it is
 * accountable for or that escalates to it, one with a detail page addressed to it, and one linked
 * by a handoff or an escalation to or from a step it owns.
 */
function touchedSteps(view: RoleView, steps: readonly Element[]): Element[] {
  const neighbours = new Set<Id>();
  for (const link of view.links) {
    if (view.owned.has(link.from)) {
      neighbours.add(link.to);
    }
    if (view.owned.has(link.to)) {
      neighbours.add(link.from);
    }
  }
  return steps.filter((step) => {
    const agent = agentNames(step, view.key);
    return (
      view.owned.has(step.id) ||
      agent.accountable ||
      agent.escalatesTo ||
      pagesFor(view, step).length > 0 ||
      neighbours.has(step.id)
    );
  });
}

// --- A step ------------------------------------------------------------------------------------

/** The quoted titles at the other end of the step's links of one kind, in one direction. */
function otherEnds(
  view: RoleView,
  step: Element,
  kind: Link['kind'],
  direction: 'in' | 'out',
): string[] {
  return view.links.flatMap((link) => {
    const near = direction === 'in' ? link.to : link.from;
    const far = direction === 'in' ? link.from : link.to;
    const other = view.snapshot.elements[far];
    return link.kind === kind && near === step.id && other !== undefined
      ? [quoted(other.title)]
      : [];
  });
}

/**
 * One sentence for each way the role relates to the step, in the contract's order: owning it,
 * being accountable for its agent, its agent escalating to the role, hand-overs in and out,
 * escalations in and out, and detail for the role. The hand-over and escalation sentences are in
 * the first person, so they describe only the steps the role owns; a step the role reaches only
 * through a link says nothing about it, and the owned step's own sentences name that step.
 */
function relations(view: RoleView, step: Element, pages: readonly DetailPage[]): string[] {
  const owned = view.owned.has(step.id);
  const agent = agentNames(step, view.key);
  const agentName = oneLine(step.agent?.agentName ?? '');
  return [
    ...(owned ? ['You own this step.'] : []),
    ...(agent.accountable ? [`You are accountable for its agent, ${agentName}.`] : []),
    ...(agent.escalatesTo ? [`Its agent, ${agentName}, escalates to you.`] : []),
    ...(owned
      ? [
          ...otherEnds(view, step, 'handoff', 'in').map(
            (title) => `${title} hands over to you here.`,
          ),
          ...otherEnds(view, step, 'handoff', 'out').map((title) => `You hand over to ${title}.`),
          ...otherEnds(view, step, 'escalation', 'in').map((title) => `${title} escalates to you.`),
          ...otherEnds(view, step, 'escalation', 'out').map((title) => `You escalate to ${title}.`),
        ]
      : []),
    ...(pages.length > 0 ? ['There is detail here for you.'] : []),
  ];
}

/**
 * Where the step escalates: the steps its escalation links lead to, quoted and by link id, then
 * the role its agent escalates to.
 */
function escalationText(view: RoleView, step: Element): string {
  const agentTarget = oneLine(step.agent?.escalatesTo ?? '');
  const items = [
    ...otherEnds(view, step, 'escalation', 'out'),
    ...(agentTarget === '' ? [] : [agentTarget]),
  ];
  return items.length === 0 ? NO_ESCALATION : items.join('; ');
}

/** The hard limits that apply to the step or to its stage, in the purpose's order. */
function limitsText(snapshot: JourneySnapshot, step: Element): string {
  const texts = (snapshot.purpose?.hardLimits ?? [])
    .filter((limit) => limit.appliesTo.some((id) => id === step.id || id === step.stageId))
    .map((limit) => oneLine(limit.text));
  return texts.length === 0 ? NO_LIMITS : texts.join('; ');
}

/**
 * A reference, or a source, as `label (system, address)`: each part in brackets only when it is
 * there, and the label alone when neither is.
 */
function referenceText(ref: Pick<Source, 'label' | 'system' | 'url'>): string {
  const where = [ref.system, ref.url]
    .map((part) => oneLine(part ?? ''))
    .filter((part) => part !== '')
    .join(', ');
  return where === '' ? oneLine(ref.label) : `${oneLine(ref.label)} (${where})`;
}

/** The sources the step relies on, in the order shown, or that none are recorded. */
function sourcesText(step: Element): string {
  const sources = step.sources ?? [];
  return sources.length === 0 ? NO_SOURCES : sources.map(referenceText).join('; ');
}

/**
 * The names of the touchpoints the step places, in the step's own order and joined with `; ` since
 * a name may hold a comma; an id the registry no longer holds is skipped. `none` when there are no
 * names.
 */
function touchpointsText(snapshot: JourneySnapshot, step: Element): string {
  const registry = snapshot.touchpoints ?? {};
  const names = (step.touchpointIds ?? []).flatMap((id) => {
    const name = oneLine(Object.hasOwn(registry, id) ? (registry[id]?.name ?? '') : '');
    return name === '' ? [] : [name];
  });
  return names.length === 0 ? NO_TOUCHPOINTS : names.join('; ');
}

/**
 * The lines a step adds after its sources: where it stands (unless it is live), its touchpoints,
 * its picture when it has one, and how the person feels when it has a feeling (on any step, B95).
 */
function visualLines(snapshot: JourneySnapshot, step: Element): string[] {
  return [
    ...(step.status === undefined || step.status === 'live'
      ? []
      : [`- Status: ${STATUS_WORDS[step.status]}`]),
    `- Touchpoints: ${touchpointsText(snapshot, step)}`,
    ...(step.picture === undefined ? [] : [`- Picture: ${oneLine(step.picture.description)}`]),
    ...(step.feeling === undefined ? [] : [`- How the person feels: ${feelingText(step.feeling)}`]),
  ];
}

/** A detail page: its heading, its body as written, and its references when it has any. */
function pageBlocks(page: DetailPage): string[] {
  const body = page.body.trimEnd();
  return [
    `#### ${oneLine(page.title)} (${KIND_WORDS[page.kind]})${body === '' ? '' : `\n${body}`}`,
    ...(page.refs.length === 0 ? [] : [`References: ${page.refs.map(referenceText).join('; ')}`]),
  ];
}

/** The blocks of one step. */
function stepBlocks(view: RoleView, step: Element): string[] {
  const pages = pagesFor(view, step);
  const description = oneLine(step.description ?? '');
  const lines = [
    `### ${oneLine(step.title)}`,
    [`${TYPE_WORDS[step.type]}.`, ...relations(view, step, pages)].join(' '),
    ...(description === '' ? [] : [description]),
  ];
  return [
    lines.join('\n'),
    [
      `- Escalation: ${escalationText(view, step)}`,
      `- Hard limits: ${limitsText(view.snapshot, step)}`,
      `- Sources: ${sourcesText(step)}`,
      ...visualLines(view.snapshot, step),
    ].join('\n'),
    ...pages.flatMap(pageBlocks),
  ];
}

// --- A stage and the file ----------------------------------------------------------------------

/**
 * A stage's `What good looks like` line. The sentence ends in a full stop, and an intended outcome
 * that already ends a sentence doesn't get a second one.
 */
function goodLine(stage: Stage): string {
  const intended = oneLine(stage.intendedOutcome);
  const text = intended === '' ? NOT_RECORDED : intended;
  return `What good looks like: ${text}${/[.!?]$/u.test(text) ? '' : '.'}`;
}

/**
 * The delivery manual of one role for a released version, as `manuals/<role slug>.md` (`exportVersion`
 * suffixes the slug when another role has the same one).
 *
 * `records` is the journey's evidence and metrics. A manual draws on neither, so it is only taken
 * to keep the contract's signature. A role that no step names gets a manual that says so.
 */
export function deliveryManual(
  version: Version,
  _records: JourneyRecords,
  role: string,
): ExportFile {
  const { snapshot } = version;
  const roleName = oneLine(role);
  const key = roleKey(role);
  const steps = elementsInOrder(snapshot);
  const links = Object.values(snapshot.links)
    .filter((link) => link.kind !== 'flow')
    .sort((a, b) => compareIds(a.id, b.id));
  const view: RoleView = {
    snapshot,
    key,
    owned: new Set(steps.filter((step) => ownsStep(step, key)).map((step) => step.id)),
    links,
  };
  const touched = touchedSteps(view, steps);

  const stageBlocks = orderedStages(snapshot).flatMap((stage) => {
    const held = touched.filter((step) => step.stageId === stage.id);
    return held.length === 0
      ? []
      : [
          `## ${oneLine(stage.name)}\n${goodLine(stage)}`,
          ...held.flatMap((s) => stepBlocks(view, s)),
        ];
  });

  const text = [
    `# Delivery manual: ${roleName}`,
    `${oneLine(snapshot.journey.name)}, version ${version.number}, released ` +
      `${formatReleased(version.releasedAt)}. Every step this role owns or touches, stage by stage.`,
    ...(stageBlocks.length === 0 ? [NO_STEPS] : stageBlocks),
  ].join('\n\n');

  return {
    path: `manuals/${slug(role)}.md`,
    kind: 'manual',
    title: `Delivery manual: ${roleName}`,
    text: `${text}\n`,
  };
}
