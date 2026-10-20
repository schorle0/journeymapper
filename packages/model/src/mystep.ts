import { fail } from './errors.js';
import {
  linksTouching,
  orderedLanes,
  orderedStages,
  sortById,
  sortByPosition,
} from './snapshot.js';
import type {
  AgentBinding,
  CommandError,
  Element,
  ElementType,
  Id,
  JourneySnapshot,
  LaneKind,
  Outcome,
  Stage,
} from './types.js';

// My step (BRANCH-CONTRACT 2.7): the projection a frontline worker reads before writing how the
// work really goes. It answers four questions for one stage or one role: what happens here, what
// good looks like, which agents are involved, and when to escalate. Pure: nothing here changes its
// inputs, and the same snapshot and focus always give the same brief.

/** What a brief is about: one stage, or every step that names a role. */
export type MyStepFocus = { kind: 'stage'; stageId: Id } | { kind: 'role'; role: string };

export interface MyStepBrief {
  focus: MyStepFocus;
  /** The stages the brief covers, in journey order, each with its outcomes (by id). */
  stages: {
    id: Id;
    name: string;
    intendedOutcome: string;
    outcomes: { level: Outcome['level']; statement: string }[];
  }[];
  /** The lanes that hold a matching element, in lane order; elements by stage order, then slot. */
  lanes: {
    id: Id;
    name: string;
    kind: LaneKind;
    elements: { id: Id; title: string; type: ElementType; ownerRole?: string; stageId: Id }[];
  }[];
  /** The matching elements that have an agent bound, by stage order, then lane order, then slot. */
  agents: {
    elementId: Id;
    title: string;
    agentName: string;
    authority: AgentBinding['authority'];
    escalatesTo: string;
    accountableRole: string;
  }[];
  /** Escalation links first (by link id), then one line per agent that names who it escalates to. */
  escalations: { fromTitle: string; toTitle: string }[];
}

/** How roles are compared: trimmed and case-insensitive. A blank role has the empty key. */
function roleKey(role: string | undefined): string {
  return role === undefined ? '' : role.trim().toLowerCase();
}

/** The three places an element can name a role: its owner, and its agent's accountable role and escalation. */
function rolesOf(element: Element): (string | undefined)[] {
  return [element.ownerRole, element.agent?.accountableRole, element.agent?.escalatesTo];
}

/** Every element, in position order: stage order, then lane order, then slot. */
function elementsInOrder(snapshot: JourneySnapshot): Element[] {
  return sortByPosition(snapshot, Object.values(snapshot.elements));
}

/**
 * What My step shows for one stage or one role in a journey's snapshot (the official version).
 *
 * A stage focus covers that stage. A role focus covers the elements whose `ownerRole`, agent's
 * `accountableRole` or agent's `escalatesTo` equals the role, ignoring case and surrounding spaces.
 * A stage with no elements still gives its brief, with an empty `lanes` list.
 *
 * Fails with `NOT_FOUND` for a stage the snapshot doesn't have, and for a role no element names.
 */
export function myStepBrief(
  snapshot: JourneySnapshot,
  focus: MyStepFocus,
): { ok: true; brief: MyStepBrief } | { ok: false; error: CommandError } {
  const all = elementsInOrder(snapshot);
  let elements: Element[];
  let stages: Stage[];
  if (focus.kind === 'stage') {
    const stage = snapshot.stages[focus.stageId];
    if (stage === undefined) {
      return fail(
        'NOT_FOUND',
        `"${snapshot.journey.name}" has no stage with the id ${focus.stageId}. Pick one of its stages.`,
      );
    }
    elements = all.filter((element) => element.stageId === stage.id);
    stages = [stage];
  } else {
    const wanted = roleKey(focus.role);
    elements =
      wanted === ''
        ? []
        : all.filter((element) => rolesOf(element).some((r) => roleKey(r) === wanted));
    if (elements.length === 0) {
      return fail(
        'NOT_FOUND',
        `No step in "${snapshot.journey.name}" names the role "${focus.role}".`,
      );
    }
    const held = new Set(elements.map((element) => element.stageId));
    stages = orderedStages(snapshot).filter((stage) => held.has(stage.id));
  }

  const outcomes = sortById(Object.values(snapshot.outcomes));
  return {
    ok: true,
    brief: {
      focus,
      stages: stages.map((stage) => ({
        id: stage.id,
        name: stage.name,
        intendedOutcome: stage.intendedOutcome,
        outcomes: outcomes
          .filter((outcome) => outcome.stageId === stage.id)
          .map(({ level, statement }) => ({ level, statement })),
      })),
      lanes: orderedLanes(snapshot).flatMap((lane) => {
        const held = elements.filter((element) => element.laneId === lane.id);
        return held.length === 0
          ? []
          : [
              {
                id: lane.id,
                name: lane.name,
                kind: lane.kind,
                elements: held.map((element) => ({
                  id: element.id,
                  title: element.title,
                  type: element.type,
                  ...(element.ownerRole === undefined ? {} : { ownerRole: element.ownerRole }),
                  stageId: element.stageId,
                })),
              },
            ];
      }),
      agents: elements.flatMap((element) =>
        element.agent === undefined
          ? []
          : [
              {
                elementId: element.id,
                title: element.title,
                agentName: element.agent.agentName,
                authority: element.agent.authority,
                escalatesTo: element.agent.escalatesTo,
                accountableRole: element.agent.accountableRole,
              },
            ],
      ),
      escalations: escalationsAmong(snapshot, elements),
    },
  };
}

/**
 * The escalations that touch the elements: the escalation links with an end among them, by link
 * id, then one line for each bound agent with a non-blank `escalatesTo` (the role, trimmed).
 */
function escalationsAmong(
  snapshot: JourneySnapshot,
  elements: readonly Element[],
): MyStepBrief['escalations'] {
  const ids = new Set(elements.map((element) => element.id));
  const fromLinks = linksTouching(snapshot, ids)
    .filter((link) => link.kind === 'escalation')
    .flatMap((link) => {
      const from = snapshot.elements[link.from];
      const to = snapshot.elements[link.to];
      // A link whose end is missing breaks the invariants, so a checked snapshot never has one.
      return from === undefined || to === undefined
        ? []
        : [{ fromTitle: from.title, toTitle: to.title }];
    });
  const fromAgents = elements.flatMap((element) =>
    element.agent === undefined || element.agent.escalatesTo.trim() === ''
      ? []
      : [{ fromTitle: element.title, toTitle: element.agent.escalatesTo.trim() }],
  );
  return [...fromLinks, ...fromAgents];
}

/** Orders roles by name, ignoring case and accents; roles that tie that way fall back to code order. */
function compareRoles(a: string, b: string): number {
  return a.localeCompare(b, 'en', { sensitivity: 'base' }) || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * The roles a journey names: every non-blank `ownerRole`, agent `accountableRole` and agent
 * `escalatesTo`, trimmed, each once whatever its case (the first spelling found wins, scanning
 * elements in position order), sorted with `localeCompare` in English with base sensitivity.
 */
export function rolesIn(snapshot: JourneySnapshot): string[] {
  const roles = new Map<string, string>();
  for (const element of elementsInOrder(snapshot)) {
    for (const value of rolesOf(element)) {
      const role = value?.trim() ?? '';
      if (role !== '' && !roles.has(role.toLowerCase())) {
        roles.set(role.toLowerCase(), role);
      }
    }
  }
  return [...roles.values()].sort(compareRoles);
}
