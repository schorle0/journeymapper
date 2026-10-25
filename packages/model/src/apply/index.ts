import { fail, formatZodIssues, wrongScope } from '../errors.js';
import { checkInvariants } from '../invariants.js';
import { CommandSchema } from '../schemas/commands.js';
import type { CommandOf } from '../schemas/commands.js';
import type {
  Actor,
  ApplyResult,
  Command,
  CommandError,
  DomainEvent,
  JourneySnapshot,
} from '../types.js';
import { detailHandlers } from './detail.js';
import { elementHandlers } from './elements.js';
import { meaningHandlers } from './meaning.js';
import { registryHandlers } from './registry.js';
import { sourceHandlers } from './sources.js';
import { structureHandlers } from './structure.js';

// `apply` and `applyAll` (contract section 2). Each blueprint command has a handler that checks
// the command's preconditions and builds the new snapshot, its events and its exact inverse.
// `apply` wraps every handler with Zod validation before and `checkInvariants` after.

/**
 * A command handler: checks preconditions in the order the contract's Rejects column lists them,
 * then returns the new snapshot, events and inverse. It never mutates its inputs. It runs on a
 * command that already passed its Zod schema, and `apply` checks the invariants afterwards.
 */
export type Handler<T extends Command['type']> = (
  snapshot: JourneySnapshot,
  cmd: CommandOf<T>,
  actor: Actor,
) => ApplyResult;

/** A handler for every blueprint command type: leaving one out is a type error. */
export type CompleteHandlerTable = { [T in Command['type']]: Handler<T> };

/** Any subset of the handlers: each group of handlers (structure, elements, ...) declares its own. */
export type HandlerTable = Partial<CompleteHandlerTable>;

const HANDLERS: CompleteHandlerTable = {
  ...structureHandlers,
  ...elementHandlers,
  ...meaningHandlers,
  ...detailHandlers,
  ...sourceHandlers,
  ...registryHandlers,
};

function runHandler<T extends Command['type']>(
  type: T,
  snapshot: JourneySnapshot,
  cmd: CommandOf<T>,
  actor: Actor,
): ApplyResult {
  const handler: Handler<T> = HANDLERS[type];
  return handler(snapshot, cmd, actor);
}

/** Applies one blueprint command: all or nothing, with its events and exact inverse. */
export function apply(snapshot: JourneySnapshot, cmd: Command, actor: Actor): ApplyResult {
  const parsed = CommandSchema.safeParse(cmd);
  if (!parsed.success) {
    return (
      wrongScope(cmd, 'blueprint') ??
      fail('INVALID_COMMAND', `The command isn't valid. ${formatZodIssues(parsed.error)}`)
    );
  }

  const result = runHandler(parsed.data.type, snapshot, parsed.data, actor);
  if (!result.ok) {
    return result;
  }

  const violations = checkInvariants(result.snapshot);
  if (violations.length > 0) {
    const listed = violations
      .map((violation) => `${violation.code}: ${violation.message}`)
      .join('; ');
    return fail(
      'INVARIANT_VIOLATION',
      `The command "${parsed.data.type}" would break the blueprint's rules, so nothing changed. ${listed}`,
    );
  }
  return result;
}

/**
 * Applies a list of commands in order, all or nothing. The inverse undoes the whole list: each
 * command's inverse, in reverse command order.
 */
export function applyAll(
  snapshot: JourneySnapshot,
  cmds: Command[],
  actor: Actor,
):
  | { ok: true; snapshot: JourneySnapshot; events: DomainEvent[]; inverse: Command[] }
  | { ok: false; error: CommandError; index: number } {
  let current = snapshot;
  const events: DomainEvent[] = [];
  const inverses: Command[][] = [];
  for (const [index, cmd] of cmds.entries()) {
    const result = apply(current, cmd, actor);
    if (!result.ok) {
      return { ok: false, error: result.error, index };
    }
    current = result.snapshot;
    events.push(...result.events);
    inverses.push(result.inverse);
  }
  return { ok: true, snapshot: current, events, inverse: inverses.reverse().flat() };
}
