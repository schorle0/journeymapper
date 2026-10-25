import type { z } from 'zod';

import {
  BLUEPRINT_COMMAND_TYPES,
  RECORD_COMMAND_TYPES,
  WORKSPACE_COMMAND_TYPES,
} from './schemas/commands.js';
import type { CommandError, EntityKind, ErrorCode, Id } from './types.js';

// Helpers for building plain-word command errors (contract sections 1.2 and 3). Messages name
// the entity by its name or title when it has one, and say what to do where there's an obvious fix.

/** A failed result: the `ok: false` branch shared by `apply`, `applyRecord` and their handlers. */
export interface Failure {
  ok: false;
  error: CommandError;
}

/** Builds a failed result with the given code and plain-word message. */
export function fail(code: ErrorCode, message: string): Failure {
  return { ok: false, error: { code, message } };
}

/** Lists each Zod issue as `path: message`, separated by semicolons. The root path reads `(command)`. */
export function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.map((part) => String(part)).join('.');
      return `${path === '' ? '(command)' : path}: ${issue.message}`;
    })
    .join('; ');
}

/** The words used for each entity kind in messages. */
const KIND_WORDS: Record<EntityKind, string> = {
  stage: 'stage',
  lane: 'lane',
  element: 'element',
  link: 'link',
  outcome: 'outcome',
  detailPage: 'detail page',
  purpose: 'purpose',
  hardLimit: 'hard limit',
  evidence: 'evidence',
  metric: 'metric',
  service: 'service',
  journey: 'journey',
  version: 'version',
  touchpoint: 'touchpoint',
  castMember: 'cast member',
};

/** The plain word for an entity kind, for example `detail page` for `detailPage`. */
export function kindWord(kind: EntityKind): string {
  return KIND_WORDS[kind];
}

/**
 * Names an entity for a message: `the stage "Return home"` when it has a non-blank label,
 * otherwise `the stage 01J…` with its id.
 */
export function describeEntity(kind: EntityKind, id: Id, label?: string): string {
  const word = kindWord(kind);
  if (label !== undefined && label.trim() !== '') {
    return `the ${word} "${label}"`;
  }
  return `the ${word} ${id}`;
}

/** Starts a message with a capital letter: `the stage "Arrive"` becomes `The stage "Arrive"`. */
export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Counts a noun in plain words: `1 element`, `4 elements`. */
export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** The message for an id that names nothing: `There is no stage with the id 01J…. Check the id …`. */
export function notFoundMessage(kind: EntityKind, id: Id): string {
  return `There is no ${kindWord(kind)} with the id ${id}. Check the id and send the command again.`;
}

/** Builds a NOT_FOUND failure for a missing entity. */
export function notFound(kind: EntityKind, id: Id): Failure {
  return fail('NOT_FOUND', notFoundMessage(kind, id));
}

// --- Command scopes ----------------------------------------------------------------------------

/** Where a command applies: a journey's blueprint, a journey's records, or the workspace. */
export type CommandScope = 'blueprint' | 'record' | 'workspace';

const SCOPES = new Map<string, CommandScope>([
  ...BLUEPRINT_COMMAND_TYPES.map((type) => [type, 'blueprint'] as const),
  ...RECORD_COMMAND_TYPES.map((type) => [type, 'record'] as const),
  ...WORKSPACE_COMMAND_TYPES.map((type) => [type, 'workspace'] as const),
]);

/** The `type` of a value that may not be a command at all, or `undefined` if it has none. */
export function commandTypeOf(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || !('type' in value)) {
    return undefined;
  }
  return typeof value.type === 'string' ? value.type : undefined;
}

/** The scope of a command by its `type`, or `undefined` for a value that names no command. */
export function commandScope(value: unknown): CommandScope | undefined {
  const type = commandTypeOf(value);
  return type === undefined ? undefined : SCOPES.get(type);
}

const SCOPE_WORDS: Record<CommandScope, string> = {
  blueprint: "changes a journey's blueprint",
  record: "changes a journey's evidence or metrics",
  workspace: 'changes the workspace (a service, a journey or a version)',
};

const SCOPE_FIXES: Record<CommandScope, string> = {
  blueprint: "Send it with the journey's id.",
  record: "Send it with the journey's id; it goes to the journey's records, not its blueprint.",
  workspace: 'Send it on its own, without a journey id.',
};

/** The WRONG_SCOPE failure for a command of the given type, which belongs to `scope`. */
export function scopeFailure(type: string, scope: CommandScope): Failure {
  return fail(
    'WRONG_SCOPE',
    `The command "${type}" ${SCOPE_WORDS[scope]}, so it can't be applied here. ${SCOPE_FIXES[scope]}`,
  );
}

/**
 * The WRONG_SCOPE failure for a command that belongs to another scope than `expected`, or
 * `undefined` when it belongs to `expected` or names no known command.
 */
export function wrongScope(value: unknown, expected: CommandScope): Failure | undefined {
  const scope = commandScope(value);
  if (scope === undefined || scope === expected) {
    return undefined;
  }
  return scopeFailure(commandTypeOf(value) ?? '', scope);
}
