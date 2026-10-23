import type { ElementType, LaneKind, Link } from '@journeymapper/model';

import { INVESTIGATIONS_TAB } from '../decisions/panel-words';
import { ELEMENT_TYPE_LABELS, LANE_KIND_LABELS, LINK_KIND_LABELS } from '../labels';
import type { AddChoice } from './types';

// The panel's fixed wording and option lists, so a message that two forms show is written once.

export const AGENT_TASK_HINT = 'An agent task needs an agent binding first.';
export const BLANK_ELEMENT_TITLE = 'Give the element a title.';
export const BLANK_STAGE_NAME = 'Give the stage a name.';
export const BLANK_LANE_NAME = 'Give the lane a name.';

// A step's sources (CONTEXT-CONTRACT 2.7). The checks match the model's limits for a source.
export const SOURCES_HEADING = 'Sources';
export const NO_SOURCES = 'No sources yet.';
export const ADD_SOURCE = 'Add source';
export const SAVE_SOURCE = 'Save source';
export const SOURCE_LABEL_FIELD = 'Label';
export const SOURCE_URL_FIELD = 'Link or location';
export const SOURCE_SYSTEM_FIELD = 'System';
export const BLANK_SOURCE_LABEL = 'Give the source a label.';
export const SOURCE_LABEL_ONE_LINE = 'Keep the label on one line.';
export const SOURCE_SYSTEM_ONE_LINE = 'Keep the system on one line.';

/** "Keep the label to 200 characters or fewer.", with a thousands comma: "2,000". */
export function sourceTooLong(what: string, max: number): string {
  return `Keep ${what} to ${max.toLocaleString('en-GB')} characters or fewer.`;
}

/** The element panel's section of its investigations (DECISION-CONTRACT 6.5): the tab's name. */
export const INVESTIGATIONS_HEADING = INVESTIGATIONS_TAB;

/** "1 stage", "5 stages". */
export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

// The label records list every value in the order the app shows them, and a new value fails
// tsc there, so these lists follow the types without a second place to keep up to date.
export const ELEMENT_TYPES = Object.keys(ELEMENT_TYPE_LABELS) as ElementType[];
export const LANE_KINDS = Object.keys(LANE_KIND_LABELS) as LaneKind[];
export const LINK_KINDS = Object.keys(LINK_KIND_LABELS) as Link['kind'][];

/** The option a form control's text stands for, or `undefined` when it isn't one of them. */
export function pick<T extends string>(options: readonly T[], value: string): T | undefined {
  return options.find((option) => option === value);
}

/** The kind select of the "add lane" forms. */
export const LANE_KIND_CHOICE: AddChoice = {
  label: 'Kind',
  options: LANE_KINDS.map((kind) => ({ value: kind, label: LANE_KIND_LABELS[kind] })),
  initial: LANE_KINDS[0] ?? 'person',
};

/**
 * The type select of the "add element" form. A new element has no agent binding, so the model
 * would refuse an agent task; it is listed but disabled, with the reason beside it.
 */
export const ELEMENT_TYPE_CHOICE: AddChoice = {
  label: 'Type',
  options: ELEMENT_TYPES.map((type) => ({
    value: type,
    label: ELEMENT_TYPE_LABELS[type],
    disabled: type === 'agentTask',
  })),
  initial: 'action',
  hint: AGENT_TASK_HINT,
};
