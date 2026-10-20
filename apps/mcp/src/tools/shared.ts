import type {
  Conflict,
  DescribeNames,
  Id,
  JourneySnapshot,
  WorkspaceState,
} from '@journeymapper/model';

import { UNKNOWN_JOURNEY_NAME } from './suggest-changes.js';

// Small helpers the M4 tools share (DECISION-CONTRACT 5.2): counting in plain words, naming a
// journey in a sentence, and reading a record by its own keys. Nothing here asks the server.

/** A value of `record` under its own key `key`, never one from the prototype chain. */
export function own<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** Counts a noun in plain words: `1 line`, `8 lines`, `2 branches` (with its plural given). */
export function counted(count: number, noun: string, plural = `${noun}s`): string {
  return `${count} ${count === 1 ? noun : plural}`;
}

/** The journey in a sentence: `'Frailty pathway'`, or `the journey` when its name is unknown. */
export function journeyIn(name: string | undefined): string {
  return name === undefined ? UNKNOWN_JOURNEY_NAME : `'${name}'`;
}

/**
 * The names a summary line needs that aren't in a snapshot: the journey's metrics and every
 * journey by its draft's name. The same names the server gives the lines it writes.
 */
export function describeNamesFor(state: WorkspaceState, journeyId: Id): DescribeNames {
  const journey = own(state.journeys, journeyId);
  return {
    metrics: Object.fromEntries(
      Object.values(journey?.records.metrics ?? {}).map((metric) => [metric.id, metric.name]),
    ),
    journeys: Object.fromEntries(
      Object.values(state.journeys).map((other) => [
        other.draft.journey.id,
        other.draft.journey.name,
      ]),
    ),
  };
}

/** One line of a proposal or a branch as Claude reads it: its number from 1, and what it does. */
export interface ReadableLine {
  line: number;
  text: string;
}

/** The lines in `texts`, numbered from 1. */
export function numbered(texts: readonly string[]): ReadableLine[] {
  return texts.map((text, index) => ({ line: index + 1, text }));
}

/** A conflict as Claude reads it: `Line 2: <the model's message>`, with the line numbered from 1. */
export function conflictLine(conflict: Conflict): string {
  return `Line ${conflict.commandIndex + 1}: ${conflict.message}`;
}

/** The snapshots of a journey a step or stage can be in: its draft, then its versions, newest first. */
function snapshotsOf(state: WorkspaceState, journeyId: Id): JourneySnapshot[] {
  const draft = own(state.journeys, journeyId)?.draft;
  const versions = Object.values(state.versions)
    .filter((version) => version.journeyId === journeyId)
    .toSorted((a, b) => b.number - a.number)
    .map((version) => version.snapshot);
  return draft === undefined ? versions : [draft, ...versions];
}

/** The title of a step of the journey, in its draft first and then its versions; else undefined. */
export function elementTitleIn(
  state: WorkspaceState,
  journeyId: Id,
  elementId: Id,
): string | undefined {
  return snapshotsOf(state, journeyId)
    .map((snapshot) => own(snapshot.elements, elementId)?.title)
    .find((title) => title !== undefined);
}

/** Whether `stageId` is a stage of the journey, in its draft or in any of its versions. */
export function hasStageIn(state: WorkspaceState, journeyId: Id, stageId: Id): boolean {
  return snapshotsOf(state, journeyId).some(
    (snapshot) => own(snapshot.stages, stageId) !== undefined,
  );
}
