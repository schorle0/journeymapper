import type { Element, JourneySnapshot, Lane, Stage } from '@journeymapper/model';

import { BRANCH_COMMANDS } from './branch';

// What Claude reads when it turns an account into a branch (demo/artifact/README.md). Sampling is
// memoryless, so every call carries everything: the instructions, version 1 in a compact form, the
// worker's role and words, the draft commands it may use with their rules and an example, and the
// answer's format. The commands and placeholder rules are `record_branch`'s
// (apps/mcp/src/tools/record-branch.ts), limited to what a worker's account needs.

/** The page tool Claude checks its branch with. */
export const CHECK_TOOL_NAME = 'check_branch';

export const CHECK_TOOL_DESCRIPTION =
  "Checks a branch with journeymapper's own model against version 1, as record_branch does on " +
  'the server. Give it the whole list of draft commands. Returns "ok" with the line My step ' +
  'will show for each command, or every problem, naming each command by its number. Call it ' +
  'before you answer, and again after each fix, until it says ok.';

export const CHECK_TOOL_SCHEMA = {
  type: 'object' as const,
  properties: {
    commands: {
      type: 'array',
      description: 'The whole branch: the draft commands, in order.',
      items: { type: 'object' },
    },
  },
  required: ['commands'],
};

/** The answer Claude gives: the commands, and one sentence for the worker. */
export interface BranchAnswer {
  commands: unknown[];
  summary: string;
}

/**
 * Reads Claude's parsed answer: the object asked for, or a bare list of commands with no summary.
 * `null` when it is neither.
 */
export function readAnswer(value: unknown): BranchAnswer | null {
  if (Array.isArray(value)) {
    return { commands: value, summary: '' };
  }
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const { commands, summary } = value as Record<string, unknown>;
  if (!Array.isArray(commands)) {
    return null;
  }
  return { commands, summary: typeof summary === 'string' ? summary.trim() : '' };
}

/** The stages in journey order. */
export function stagesInOrder(snapshot: JourneySnapshot): Stage[] {
  return snapshot.journey.stageIds.flatMap((id) => snapshot.stages[id] ?? []);
}

/** The lanes from top to bottom. */
export function lanesInOrder(snapshot: JourneySnapshot): Lane[] {
  return snapshot.journey.laneIds.flatMap((id) => snapshot.lanes[id] ?? []);
}

/** The steps by stage order, then lane order, then slot: how the grid reads. */
export function stepsInOrder(snapshot: JourneySnapshot): Element[] {
  const stage = new Map(snapshot.journey.stageIds.map((id, index) => [id, index]));
  const lane = new Map(snapshot.journey.laneIds.map((id, index) => [id, index]));
  return Object.values(snapshot.elements).sort(
    (a, b) =>
      (stage.get(a.stageId) ?? 0) - (stage.get(b.stageId) ?? 0) ||
      (lane.get(a.laneId) ?? 0) - (lane.get(b.laneId) ?? 0) ||
      a.slot - b.slot,
  );
}

/** One JSON object per line: compact for Claude, and each id stays whole on its line. */
function lines(items: readonly unknown[]): string {
  return items.map((item) => JSON.stringify(item)).join('\n');
}

function stepLine(snapshot: JourneySnapshot, element: Element): Record<string, unknown> {
  const touchpoints = (element.touchpointIds ?? []).map(
    (id) => snapshot.touchpoints?.[id]?.name ?? id,
  );
  return {
    id: element.id,
    title: element.title,
    type: element.type,
    stage: snapshot.stages[element.stageId]?.name,
    stageId: element.stageId,
    lane: snapshot.lanes[element.laneId]?.name,
    laneId: element.laneId,
    ownerRole: element.ownerRole,
    status: element.status ?? 'live',
    ...(element.plannedFor === undefined ? {} : { plannedFor: element.plannedFor }),
    description: element.description,
    ...(element.feeling === undefined ? {} : { feeling: element.feeling }),
    ...(touchpoints.length === 0 ? {} : { touchpoints, touchpointIds: element.touchpointIds }),
    ...(element.agent === undefined ? {} : { agent: element.agent }),
  };
}

/** Version 1 as Claude reads it: the purpose, then stages, lanes, touchpoints, steps and links. */
export function compactBlueprint(
  snapshot: JourneySnapshot,
  serviceName: string,
  versionNumber: number,
): string {
  const titleOf = (id: string): string => snapshot.elements[id]?.title ?? id;
  const purpose = snapshot.purpose;
  const parts = [
    `Journey: "${snapshot.journey.name}", in the service "${serviceName}". Version ${versionNumber}, the official blueprint.`,
    ...(purpose === undefined
      ? []
      : [
          `Purpose: ${purpose.identity}`,
          `Hard limits: ${purpose.hardLimits.map((limit) => limit.text).join(' ')}`,
        ]),
    '',
    'STAGES, in order:',
    lines(
      stagesInOrder(snapshot).map((stage) => ({
        id: stage.id,
        name: stage.name,
        intendedOutcome: stage.intendedOutcome,
      })),
    ),
    '',
    'LANES, top to bottom:',
    lines(
      lanesInOrder(snapshot).map((lane) => ({ id: lane.id, name: lane.name, kind: lane.kind })),
    ),
    '',
    'TOUCHPOINTS:',
    lines(
      Object.values(snapshot.touchpoints ?? {}).map((touchpoint) => ({
        id: touchpoint.id,
        name: touchpoint.name,
        kind: touchpoint.kind,
      })),
    ),
    '',
    'STEPS, by stage, then lane, then position in the cell:',
    lines(stepsInOrder(snapshot).map((element) => stepLine(snapshot, element))),
    '',
    'LINKS:',
    lines(
      Object.values(snapshot.links).map((link) => ({
        id: link.id,
        kind: link.kind,
        from: link.from,
        to: link.to,
        fromTitle: titleOf(link.from),
        toTitle: titleOf(link.to),
      })),
    ),
  ];
  return parts.join('\n');
}

/** The one step with this title, for the example; throws if version 1 doesn't have it. */
function stepTitled(snapshot: JourneySnapshot, title: string): Element {
  const found = Object.values(snapshot.elements).find((element) => element.title === title);
  if (found === undefined) {
    throw new Error(`Version 1 has no step titled "${title}".`);
  }
  return found;
}

/** The example's account: another worker's, so Claude sees the form without a ready answer. */
export const EXAMPLE_FOR = {
  role: 'Clinic doctor',
  account:
    'The visit note goes to the GP by post, so it takes about a week to get there. So the next ' +
    'morning I phone the family myself to check on the baby.',
};

/** The example branch for `EXAMPLE_FOR`, with version 1's real ids. It passes the check. */
export function exampleCommands(snapshot: JourneySnapshot): unknown[] {
  const note = stepTitled(snapshot, 'Send the visit note to the GP');
  const explain = stepTitled(snapshot, 'Explain what to watch for');
  const home = stagesInOrder(snapshot).find((stage) => stage.name === 'Home again');
  const helpline = lanesInOrder(snapshot).find((lane) => lane.name === 'Helpline and clinic');
  if (home === undefined || helpline === undefined) {
    throw new Error('Version 1 has no "Home again" stage or "Helpline and clinic" lane.');
  }
  return [
    {
      type: 'updateElement',
      elementId: note.id,
      patch: {
        status: 'atRisk',
        description: 'The note goes to the GP by post, so it takes about a week to get there.',
      },
    },
    {
      type: 'addElement',
      element: {
        id: '$call-family',
        stageId: home.id,
        laneId: helpline.id,
        type: 'action',
        title: 'Phone the family the next morning',
        description:
          'The doctor phones the family the next morning to check on the baby, because the ' +
          'visit note takes a week to reach the GP.',
        ownerRole: 'Clinic doctor',
      },
    },
    {
      type: 'linkElements',
      link: { from: explain.id, to: '$call-family', kind: 'flow' },
    },
  ];
}

const COMMAND_REFERENCE = `DRAFT COMMANDS you may use, and no others (${BRANCH_COMMANDS.join(', ')}):

1. Add a step:
{"type": "addElement", "element": {"id": "$placeholder", "stageId": "<stage id>", "laneId": "<lane id>", "type": "action", "title": "…", "description": "…", "ownerRole": "…"}}
   - type is one of action, touchpoint, handoff, decision, system, agentTask.
   - Optional: "status", "plannedFor", "feeling", "touchpointIds", "agent" (see below), and "slot" (its 0-based position in the cell; leave it out to put the step at the end).
   - Give "id" a placeholder only when a later command refers to the new step; otherwise leave "id" out.
   - An agentTask sits in the AI agents lane and needs "agent": {"agentName": "…", "authority": "assistive" | "collaborative" | "delegated" | "autonomous", "escalatesTo": "<role>", "accountableRole": "<role>"}.

2. Change a step:
{"type": "updateElement", "elementId": "<step id or placeholder>", "patch": {…}}
   - The patch sets one or more of: "title", "description", "ownerRole", "type", "status", "plannedFor", "feeling", "touchpointIds".
   - null removes a field (not "type" or "title"). A status of null means live.
   - To keep what a description already says and add to it, write the whole new description.

3. Link two steps:
{"type": "linkElements", "link": {"from": "<step id or placeholder>", "to": "<step id or placeholder>", "kind": "flow"}}
   - kind is flow, handoff or escalation. Leave out the link's "id" unless a later command refers to it.

4. Remove a link:
{"type": "unlinkElements", "linkId": "<link id>"}

5. Remove a step, with its links:
{"type": "removeElement", "elementId": "<step id>"}

FIELDS AND RULES
- Ids: refer to the stages, lanes, steps, links and touchpoints above by their ids, copied exactly (26 characters). Never invent one.
- Placeholders: "$" then a letter, then up to 63 letters, digits, "_" or "-", for example "$send-to-emergency". Define each once, as the "id" of the step you add, before any command refers to it.
- status: proposed, planned, built, live, atRisk or retired. A step with no status is live, so leave it out for live. Use atRisk for something that exists on paper but fails in practice. "plannedFor" (such as "Q2 2027") only with planned.
- feeling: {"score": -2 to 2, "word": "one word or two", "quote": "their own words, optional", "basis": "assumption" | "anecdote" | "qualitative" | "quantitative" | "tested"}. Only on the steps of the person served, and only when the account says how they feel.
- touchpointIds: ids from TOUCHPOINTS, each once; the list replaces the step's touchpoints.
- No pictures, stages, lanes or other commands.
- Commands apply in order to version 1. Keep the branch small: usually 2 to 8 commands.`;

/** The full prompt for one call. `withTool` says whether Claude has `check_branch`. */
export function buildPrompt(input: {
  snapshot: JourneySnapshot;
  serviceName: string;
  versionNumber: number;
  role: string;
  account: string;
  withTool: boolean;
}): string {
  const { snapshot, serviceName, versionNumber, role, account, withTool } = input;
  const example = exampleCommands(snapshot);
  const check = withTool
    ? `BEFORE YOU ANSWER, call the tool ${CHECK_TOOL_NAME} with your commands. It runs journeymapper's own check against version ${versionNumber} and answers "ok" or lists every problem. Fix every problem and call it again, until it says ok. Answer with the commands it last said ok to.`
    : `The page checks your commands with journeymapper's own model against version ${versionNumber} when you answer, and draws nothing if one is wrong, so take every id from the blueprint exactly.`;

  return `You work inside journeymapper, a living service blueprint that frontline workers and AI agents work from. A worker has said how their part of the service really works. Turn their account into a branch of the official blueprint: a short list of draft commands that change version ${versionNumber} into what they describe. The branch is a draft the worker reviews and shares with their team. Nothing official changes.

How to write the branch:
- Record only what the account says differs from version ${versionNumber}. Don't add what it doesn't say, and don't invent numbers, names or rules.
- Keep the worker's facts and, where it helps, their words: quote them in a description.
- Prefer changing an existing step to adding one. Add a step for something the blueprint doesn't have, and link it where it happens.
- A rule or a choice someone makes is a decision. A system that fails in practice is atRisk, with a description that says how it fails.
- Write titles as the blueprint does: short, starting with a verb, in sentence case. Plain British English.
- A nurse or doctor makes every clinical decision; never give one to an agent.

THE WORKER
Role: ${role}
Their account, word for word:
"""
${account}
"""

THE BLUEPRINT
${compactBlueprint(snapshot, serviceName, versionNumber)}

${COMMAND_REFERENCE}

EXAMPLE, for a different account. Don't copy it.
A ${EXAMPLE_FOR.role} says: "${EXAMPLE_FOR.account}"
Commands:
${JSON.stringify(example, null, 1)}

${check}

ANSWER with only this JSON object and no other text:
{"commands": [ … ], "summary": "One plain sentence to the worker, as you, on what the branch records."}`;
}
