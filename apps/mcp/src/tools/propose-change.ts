import {
  computeImpact,
  DraftCommandSchema,
  IdSchema,
  MAX_PROPOSAL_COMMANDS,
  MAX_PROPOSAL_TITLE_LENGTH,
  MAX_RATIONALE_LENGTH,
  NonBlankSchema,
  sourceChanges,
} from '@journeymapper/model';
import type { Command, Id, JourneySnapshot, Proposal, WorkspaceState } from '@journeymapper/model';
import { z } from 'zod';

import type { FileProposalRequest } from '../api.js';
import { apiErrorResult, toolResult } from '../format.js';
import type { ToolDefinition } from './index.js';
import { officialCast, refuseUndrawableScenes } from './recipe-check.js';
import { conflictLine, counted, journeyIn, numbered, own } from './shared.js';
import type { ReadableLine } from './shared.js';
import { UNKNOWN_JOURNEY_NAME } from './suggest-changes.js';

// `propose_change` (DECISION-CONTRACT 5.2): files Claude's draft commands with the local server as
// one open proposal against a journey's official version, with the shared branches it answers as
// its source or no one but Claude. A person merges it, declines it or investigates first, in the
// app. Claude can file a proposal and nothing else: the draft and every version never change, a
// `branches` source's branches become `proposed`, and the routes that edit or decide a proposal
// refuse a client with no `Origin` (the MCP rule, DECISION-CONTRACT 5.1).
//
// As in `suggest_changes` and `record_branch`, `tools/list` shows Claude the full draft-command
// schema, but the tool itself checks only the envelope. The commands go to the server as written,
// whose `resolveDraft` checks them against the official version and names every problem as
// `Command N (type "label")`, with the placeholders as Claude wrote them. Its issues come back
// word for word under `The proposal has N problems, so nothing was filed.`

const journeyIdField = IdSchema.describe(
  'The id of the journey the proposal changes, as list_journeys gives it. The journey needs an ' +
    'official version: the proposal asks for a change to it.',
);

const titleField = NonBlankSchema.max(
  MAX_PROPOSAL_TITLE_LENGTH,
  `can be at most ${MAX_PROPOSAL_TITLE_LENGTH} characters; say what changes in fewer words`,
).describe(
  `What the proposal changes, in plain words, at most ${MAX_PROPOSAL_TITLE_LENGTH} characters. ` +
    'It is what the person sees in their list of decisions.',
);

const rationaleField = NonBlankSchema.max(
  MAX_RATIONALE_LENGTH,
  `can be at most ${MAX_RATIONALE_LENGTH.toLocaleString('en-GB')} characters; keep to what the ` +
    'person needs to decide',
).describe(
  'Why the proposal is worth making, and what it rests on. When the source is branches, cite ' +
    'the roles of the people behind them and what their accounts say, in your own words and ' +
    'never by name, and say where the accounts differ. Never invent evidence or a number.',
);

const SOURCE_MESSAGE =
  'must be { "kind": "branches", "branchIds": [...] } or { "kind": "assistant" }; a person ' +
  'files their own proposals in the app';

const sourceField = z
  .discriminatedUnion(
    'kind',
    [
      z
        .strictObject({
          kind: z.literal('branches').describe('The proposal answers shared branches.'),
          branchIds: z
            .array(IdSchema)
            .min(1, 'must name at least one branch')
            .describe(
              'The ids of the shared branches the proposal answers: the branchIds of a gap from ' +
                'list_gaps, or the ids list_branches gives. Each must be shared, still on the ' +
                'official version and in no other proposal.',
            ),
        })
        .describe('The proposal answers shared branches, usually the ones behind a gap.'),
      z
        .strictObject({
          kind: z.literal('assistant').describe('The proposal is yours.'),
        })
        .describe('The proposal is yours, for the reason you give in the rationale.'),
    ],
    { error: SOURCE_MESSAGE },
  )
  .default({ kind: 'assistant' })
  .describe(
    'Where the proposal comes from. { "kind": "branches", "branchIds": [...] } when it answers ' +
      'shared branches, usually the ones behind a gap from list_gaps. { "kind": "assistant" } ' +
      'when you propose it on your own. Leave it out for assistant.',
  );

const evidenceIdsField = z
  .array(IdSchema)
  .optional()
  .describe(
    'The ids of evidence of this journey that the proposal rests on, as add_evidence gives them. ' +
      'Leave it out when you have none. Never invent evidence.',
  );

const COMMANDS_DESCRIPTION =
  `The whole proposal as draft commands, 1 to ${MAX_PROPOSAL_COMMANDS}, applied in order to the ` +
  "journey's OFFICIAL version, not its draft: read the official version with " +
  'get_blueprint_context and version "official", and take every id from that. Write only what ' +
  'your source supports, as separate changes that a person can judge one by one, all in this ' +
  'one call. Refer to what exists by those ids, and to what an earlier command in this call ' +
  'creates by a placeholder such as "$check", defined where it stands as the created id ' +
  '(stage.id, lane.id, element.id, link.id, outcome.id, page.id, hardLimit.id). Created ids, ' +
  'positions (order, slot), freshness and empty lists may be left out. The modelling guide, ' +
  "journeymapper://guide/modelling, lists every command's fields.";

const TOO_FEW_COMMANDS = 'must hold at least one command';

const TOO_MANY_COMMANDS =
  `can hold at most ${MAX_PROPOSAL_COMMANDS} commands; propose only the changes that matter ` +
  `most, in ${MAX_PROPOSAL_COMMANDS} commands or fewer`;

/**
 * What `tools/list` shows Claude: the envelope, and every draft command's own schema with its
 * descriptions, so Claude can write commands the server accepts.
 */
const advertisedSchema = z.strictObject({
  journeyId: journeyIdField,
  title: titleField,
  rationale: rationaleField,
  source: sourceField,
  commands: z
    .array(DraftCommandSchema)
    .min(1, TOO_FEW_COMMANDS)
    .max(MAX_PROPOSAL_COMMANDS, TOO_MANY_COMMANDS)
    .describe(COMMANDS_DESCRIPTION),
  evidenceIds: evidenceIdsField,
});

/**
 * What the tool checks itself: the envelope only. Each command goes to the server as Claude wrote
 * it, so every problem in one comes back in the server's words (DECISION-CONTRACT 3.2).
 */
const inputSchema = z.strictObject({
  journeyId: journeyIdField,
  title: titleField,
  rationale: rationaleField,
  source: sourceField,
  commands: z
    .array(z.unknown())
    .min(1, TOO_FEW_COMMANDS)
    .max(MAX_PROPOSAL_COMMANDS, TOO_MANY_COMMANDS)
    .describe(COMMANDS_DESCRIPTION),
  evidenceIds: evidenceIdsField,
});

/** What a proposal touches, by name (DECISION-CONTRACT 5.2). */
export interface ProposedImpact {
  /** Stage names. */
  stages: string[];
  /** Step titles: from the official version, else the draft, else the commands that add them. */
  elements: string[];
  roles: string[];
  agents: string[];
  /** Outcome statements. */
  outcomes: string[];
  /** One per conflict: `Line 2: <the model's message>`. */
  conflicts: string[];
  /** How many lint warnings the draft would have after the proposal. */
  checksAfter: number;
  /**
   * One line for each step whose sources the proposal changes, as the model words it
   * (CONTEXT-CONTRACT 2.3): `Sources on "Assess": 1 added, 1 changed`. Empty when it changes none.
   * Left out when the state couldn't be read, which a proposal can't be compared in.
   */
  sourceChanges?: string[];
}

/** What `propose_change` returns. */
export interface ProposeChangeResult {
  proposalId: Id;
  journeyId: Id;
  journeyName: string;
  /** A filed proposal is always open; a person decides it. */
  status: 'open';
  /** The official version the commands are written against; `number` is left out when the state couldn't be read. */
  baseVersion: { id: Id; number?: number };
  /** One readable line per command, numbered from 1, as the person sees them. */
  lines: ReadableLine[];
  /** Each placeholder, with its `$`, and the id it got. */
  ids: Record<string, Id>;
  impact: ProposedImpact;
  /** Where a person reviews and decides on the proposal in the app. */
  reviewUrl: string;
}

/** What an id that no snapshot or command names reads as, so the counts stay honest. */
const UNNAMED = { stage: 'a stage', element: 'a step', outcome: 'an outcome' } as const;

/** The names of what a snapshot holds, by id. */
interface NameMaps {
  stages: Map<Id, string>;
  elements: Map<Id, string>;
  outcomes: Map<Id, string>;
}

/** Adds what `snapshot` names to `maps`; a name already there stays. */
function addSnapshotNames(maps: NameMaps, snapshot: JourneySnapshot | undefined): void {
  if (snapshot === undefined) {
    return;
  }
  for (const stage of Object.values(snapshot.stages)) {
    if (!maps.stages.has(stage.id)) {
      maps.stages.set(stage.id, stage.name);
    }
  }
  for (const element of Object.values(snapshot.elements)) {
    if (!maps.elements.has(element.id)) {
      maps.elements.set(element.id, element.title);
    }
  }
  for (const outcome of Object.values(snapshot.outcomes)) {
    if (!maps.outcomes.has(outcome.id)) {
      maps.outcomes.set(outcome.id, outcome.statement);
    }
  }
}

/** Adds what the proposal's own commands create to `maps`; a name already there stays. */
function addCreatedNames(maps: NameMaps, commands: readonly Command[]): void {
  for (const command of commands) {
    if (command.type === 'addStage' && !maps.stages.has(command.stage.id)) {
      maps.stages.set(command.stage.id, command.stage.name);
    } else if (command.type === 'addElement' && !maps.elements.has(command.element.id)) {
      maps.elements.set(command.element.id, command.element.title);
    } else if (command.type === 'addOutcome' && !maps.outcomes.has(command.outcome.id)) {
      maps.outcomes.set(command.outcome.id, command.outcome.statement);
    }
  }
}

/** The name of `id` in `names`, or `unnamed` for one nothing names. */
function nameOf(names: ReadonlyMap<Id, string>, id: Id, unnamed: string): string {
  return names.get(id) ?? unnamed;
}

/**
 * What the proposal does to the sources of each step, in the model's words: its commands replayed
 * on the journey's draft as it is now, written against the version it names, exactly as the
 * server worked out its impact. Undefined when the state doesn't have the journey or the version.
 */
function sourceLinesIn(
  proposal: Proposal,
  state: WorkspaceState | undefined,
): string[] | undefined {
  const journey = state === undefined ? undefined : own(state.journeys, proposal.journeyId);
  const base = state === undefined ? undefined : own(state.versions, proposal.baseVersionId);
  if (journey === undefined || base === undefined) {
    return undefined;
  }
  // Lint plays no part in the diff, so no evidence is passed and the clock is the proposal's own.
  const { diff } = computeImpact({
    draft: journey.draft,
    base: base.snapshot,
    commands: proposal.commands,
    evidence: {},
    now: proposal.createdAt,
  });
  return sourceChanges(diff).map((change) => change.line);
}

/**
 * The proposal's impact by name. Stages, steps and outcomes are named as the official version
 * the proposal was written against names them, then as the draft does, then by the commands that
 * add them (a step the proposal creates is in neither version). Without the state, only the
 * commands name anything, and the rest read as `a stage`, `a step` or `an outcome`.
 */
export function impactIn(proposal: Proposal, state: WorkspaceState | undefined): ProposedImpact {
  const maps: NameMaps = { stages: new Map(), elements: new Map(), outcomes: new Map() };
  if (state !== undefined) {
    addSnapshotNames(maps, own(state.versions, proposal.baseVersionId)?.snapshot);
    addSnapshotNames(maps, own(state.journeys, proposal.journeyId)?.draft);
  }
  addCreatedNames(maps, proposal.commands);

  const { impact } = proposal;
  const sourceLines = sourceLinesIn(proposal, state);
  return {
    stages: impact.stagesTouched.map((id) => nameOf(maps.stages, id, UNNAMED.stage)),
    elements: impact.elementsTouched.map((id) => nameOf(maps.elements, id, UNNAMED.element)),
    roles: impact.rolesTouched,
    agents: impact.agentsTouched,
    outcomes: impact.outcomesTouched.map((id) => nameOf(maps.outcomes, id, UNNAMED.outcome)),
    conflicts: impact.conflicts.map(conflictLine),
    checksAfter: impact.lintAfter.length,
    ...(sourceLines === undefined ? {} : { sourceChanges: sourceLines }),
  };
}

/**
 * The sentence before the result: `Filed a proposal with 3 lines for 'Frailty pathway'. A person
 * decides on it in the app: <reviewUrl>`. A journey whose name couldn't be read is `the journey`,
 * without quotes.
 */
export function proposeSentence(
  lineCount: number,
  journeyName: string | undefined,
  reviewUrl: string,
): string {
  return (
    `Filed a proposal with ${counted(lineCount, 'line')} for ${journeyIn(journeyName)}. ` +
    `A person decides on it in the app: ${reviewUrl}`
  );
}

export const proposeChangeTool: ToolDefinition<typeof inputSchema> = {
  name: 'propose_change',
  title: 'Propose a change',
  description:
    "Files your draft commands as an open proposal to change a journey's official version, for a " +
    "person to decide on in the journeymapper app. Nothing else changes: the journey's draft and " +
    'every version stay as they are, and when the source is shared branches, those branches ' +
    'become proposed. A person merges the proposal, which releases the next version, declines ' +
    "it or investigates first, in the app. You can't decide it, edit it or remove its lines. " +
    'Read the resource journeymapper://guide/modelling first: it explains proposals, the model, ' +
    'every draft command and how to read an error. ' +
    "The commands are written against the journey's OFFICIAL version, not its draft: read it " +
    'with get_blueprint_context, version "official" and depth 2 first, and take every id from ' +
    'that. A proposal that answers shared branches names them in source, ' +
    '{ "kind": "branches", "branchIds": [...] }: take their ids from list_gaps or list_branches, ' +
    'and read what each branch says with list_branches. Each must be shared, still on the ' +
    'official version and in no other proposal. Leave source out for a proposal of your own, ' +
    'and give your reason in the rationale. ' +
    'Put the whole proposal in one call, using placeholders such as "$check" so that later ' +
    'commands can refer to what earlier ones create, and write only what your source supports. ' +
    'The server checks every command against the official version. If anything is wrong, ' +
    'nothing is filed and you get every problem in plain words, naming each command and your ' +
    'placeholders as you wrote them: fix every one and send the whole proposal again. ' +
    'The result has the proposal id, the official version it is written against, one readable ' +
    'line per command as the person will see it, the id each placeholder got, what it touches ' +
    '(impact: stages, steps, roles, agents and outcomes by name, the conflicts with their line ' +
    'numbers, checksAfter, the number of lint warnings after it, and sourceChanges, a line for ' +
    'each step whose sources it changes), and the link where a ' +
    'person reviews and decides on it, which you should give them. The picture kit checks any ' +
    'scene recipe (get_picture_kit lists what it can draw) before the proposal is filed.',
  inputSchema,
  advertisedSchema,
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  async handler({ journeyId, title, rationale, source, commands, evidenceIds }, ctx) {
    // The picture kit's check (VISUAL-CONTRACT 6), against the official version the commands are
    // written against: a scene recipe it can't draw never reaches a person.
    const refused = await refuseUndrawableScenes(ctx, 'proposal', commands, (state) =>
      officialCast(state, journeyId),
    );
    if (refused !== undefined) {
      return refused;
    }

    const body: FileProposalRequest = {
      client: ctx.client(),
      journeyId,
      title,
      rationale,
      source,
      commands,
      ...(evidenceIds === undefined ? {} : { evidenceIds }),
    };
    const filed = await ctx.api.fileProposal(body);
    if (!filed.ok) {
      // The server's own words, then each issue as it wrote it, naming placeholders as Claude did.
      return apiErrorResult(filed.error);
    }

    const { proposal, ids, lines, reviewUrl } = filed.value;
    // The proposal doesn't hold names; the state does. The proposal is filed whatever happens
    // here, so a state that can't be read only shortens the answer.
    const answer = await ctx.api.state();
    const state = answer.ok ? answer.value.state : undefined;
    const journeyName =
      state === undefined ? undefined : own(state.journeys, journeyId)?.draft.journey.name;
    const base = state === undefined ? undefined : own(state.versions, proposal.baseVersionId);

    const result: ProposeChangeResult = {
      proposalId: proposal.id,
      journeyId: proposal.journeyId,
      journeyName: journeyName ?? UNKNOWN_JOURNEY_NAME,
      status: 'open',
      baseVersion: {
        id: proposal.baseVersionId,
        ...(base === undefined ? {} : { number: base.number }),
      },
      lines: numbered(lines),
      ids,
      impact: impactIn(proposal, state),
      reviewUrl,
    };
    return toolResult(proposeSentence(result.lines.length, journeyName, reviewUrl), result);
  },
};
