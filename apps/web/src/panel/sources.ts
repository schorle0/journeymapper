import {
  MAX_SOURCE_LABEL_LENGTH,
  MAX_SOURCE_SYSTEM_LENGTH,
  MAX_SOURCE_URL_LENGTH,
} from '@journeymapper/model';
import type { Actor, Command, Element as BlueprintElement, Id, Source } from '@journeymapper/model';

import {
  BLANK_SOURCE_LABEL,
  SOURCE_LABEL_ONE_LINE,
  SOURCE_SYSTEM_ONE_LINE,
  sourceTooLong,
} from './words';

// The commands and checks of the element panel's Sources section (CONTEXT-CONTRACT 2.2 and 2.7).
// Pure: the caller passes ids and times. Every text is trimmed before it is checked or sent, so
// stray spaces never reach the model, and the checks are the model's own limits for a source.

/** What the source form holds, as the person typed it. A type alias, so it is a record of strings. */
export type SourceFields = {
  label: string;
  /** The link or location: a web address, a SharePoint path, a file path. */
  url: string;
  system: string;
};

/** What is wrong with each field; empty when nothing is. */
export type SourceProblems = Partial<Record<keyof SourceFields, string>>;

/** An empty form, for a new source. */
export const NO_SOURCE_FIELDS: SourceFields = { label: '', url: '', system: '' };

/**
 * Line breaks of any kind, the Unicode ones included: the same characters as the model's one-line
 * rule for a source's label and system (`OneLineSchema`). A link or location may hold them.
 */
const LINE_BREAK = /[\n\r\v\f\u0085\u2028\u2029]/u;

/** The form's fields for a source as it is stored: an absent link or system is empty. */
export function sourceFields(source: Source): SourceFields {
  return { label: source.label, url: source.url ?? '', system: source.system ?? '' };
}

/** The fields as they will be sent: each trimmed. */
function trimmed(fields: SourceFields): SourceFields {
  return { label: fields.label.trim(), url: fields.url.trim(), system: fields.system.trim() };
}

/**
 * Checks the fields as the model will, once trimmed: a label of 1 to 200 characters on one line;
 * a link or location of at most 2,000 characters; a system of at most 100 characters on one line.
 * An empty link or system is no link or system, so it is never a problem.
 */
export function sourceProblems(fields: SourceFields): SourceProblems {
  const { label, url, system } = trimmed(fields);
  const problems: SourceProblems = {};
  if (label === '') {
    problems.label = BLANK_SOURCE_LABEL;
  } else if (LINE_BREAK.test(label)) {
    problems.label = SOURCE_LABEL_ONE_LINE;
  } else if (label.length > MAX_SOURCE_LABEL_LENGTH) {
    problems.label = sourceTooLong('the label', MAX_SOURCE_LABEL_LENGTH);
  }
  if (url.length > MAX_SOURCE_URL_LENGTH) {
    problems.url = sourceTooLong('the link or location', MAX_SOURCE_URL_LENGTH);
  }
  if (LINE_BREAK.test(system)) {
    problems.system = SOURCE_SYSTEM_ONE_LINE;
  } else if (system.length > MAX_SOURCE_SYSTEM_LENGTH) {
    problems.system = sourceTooLong('the system', MAX_SOURCE_SYSTEM_LENGTH);
  }
  return problems;
}

/**
 * `addSource` for a new source at the end of the element's list: the fields trimmed, an empty
 * link or system left out, and checked now by `actor`.
 */
export function addSourceCommand(input: {
  elementId: Id;
  id: Id;
  fields: SourceFields;
  now: string;
  actor: Actor;
}): Command {
  const { label, url, system } = trimmed(input.fields);
  return {
    type: 'addSource',
    elementId: input.elementId,
    source: {
      id: input.id,
      label,
      ...(url === '' ? {} : { url }),
      ...(system === '' ? {} : { system }),
      freshness: { verifiedAt: input.now, verifiedBy: input.actor },
    },
  };
}

/**
 * `updateSource` with only the fields that differ from the source, trimmed on both sides; an
 * emptied link or system is `null`, which removes it. `null` when nothing differs. An edit never
 * changes when the source was checked: that is `Mark as checked`.
 */
export function updateSourceCommand(source: Source, fields: SourceFields): Command | null {
  const before = trimmed(sourceFields(source));
  const after = trimmed(fields);
  const patch: { label?: string; url?: string | null; system?: string | null } = {};
  if (after.label !== before.label) {
    patch.label = after.label;
  }
  if (after.url !== before.url) {
    patch.url = after.url === '' ? null : after.url;
  }
  if (after.system !== before.system) {
    patch.system = after.system === '' ? null : after.system;
  }
  return Object.keys(patch).length === 0
    ? null
    : { type: 'updateSource', sourceId: source.id, patch };
}

/** Marks a source as checked now by `actor`: `updateSource` with a new `freshness` and nothing else. */
export function checkSourceCommand(sourceId: Id, now: string, actor: Actor): Command {
  return {
    type: 'updateSource',
    sourceId,
    patch: { freshness: { verifiedAt: now, verifiedBy: actor } },
  };
}

export function removeSourceCommand(sourceId: Id): Command {
  return { type: 'removeSource', sourceId };
}

/** What the confirmation dialog says before a source is removed. */
export function sourceRemoval(
  source: Source,
  element: BlueprintElement,
): { title: string; message: string; confirmLabel: string } {
  return {
    title: `Remove "${source.label}"?`,
    message: `This removes the source "${source.label}" from "${element.title}". You can undo this.`,
    confirmLabel: 'Remove source',
  };
}
