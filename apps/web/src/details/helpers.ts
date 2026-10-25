import type {
  AnyCommand,
  Evidence,
  EvidenceStrength,
  Id,
  JourneyRecords,
  JourneySnapshot,
  LogEntry,
  Metric,
  Outcome,
} from '@journeymapper/model';

// The pure parts of the detail components (contract 9.5 and 9.6): picking the records that belong
// to an element or a stage, ordering evidence, and the words for targets, trends and history.
// Nothing here reads a clock or the DOM, so each rule is tested on its own.

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function compareNumber(a: number, b: number): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** A time as milliseconds. One that can't be read counts as the earliest possible, as in the model. */
function timeOf(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
}

// --- Picking records ---------------------------------------------------------------------------

/** The evidence attached to an element, in id order so the same records always give the same list. */
export function elementEvidence(records: JourneyRecords, elementId: Id): Evidence[] {
  return Object.values(records.evidence)
    .filter((evidence) => evidence.attachedTo === elementId)
    .toSorted((a, b) => compareText(a.id, b.id));
}

/** The outcomes of a stage, in id order (the order the model uses for a stage's metrics). */
export function stageOutcomes(snapshot: JourneySnapshot, stageId: Id): Outcome[] {
  return Object.values(snapshot.outcomes)
    .filter((outcome) => outcome.stageId === stageId)
    .toSorted((a, b) => compareText(a.id, b.id));
}

// --- Evidence ----------------------------------------------------------------------------------

/** How many of the five meter steps each strength fills. A `Record`, so a new strength fails tsc. */
export const STRENGTH_STEPS: Record<EvidenceStrength, number> = {
  assumption: 1,
  anecdote: 2,
  qualitative: 3,
  quantitative: 4,
  tested: 5,
};

/** The number of steps on the strength meter. */
export const STRENGTH_STEP_COUNT = 5;

/**
 * Evidence for display: the strongest first, then the newest `addedAt` first. The id breaks a
 * tie, so the order never depends on the order the records came in.
 */
export function sortEvidence(evidence: readonly Evidence[]): Evidence[] {
  return evidence.toSorted(
    (a, b) =>
      STRENGTH_STEPS[b.strength] - STRENGTH_STEPS[a.strength] ||
      compareNumber(timeOf(b.addedAt), timeOf(a.addedAt)) ||
      compareText(a.id, b.id),
  );
}

// --- Metrics -----------------------------------------------------------------------------------

// Up to three decimals so a value close to its target is not rounded onto it ("3 minutes" for
// 2.996 would read as off target against "below 3 minutes").
const NUMBER_FORMAT = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 3 });

/** A metric value with its unit, "2.7 minutes" or "82 %". */
export function metricValueText(value: number, unit: string): string {
  return `${NUMBER_FORMAT.format(value)} ${unit}`.trim();
}

/** The target in words: "Target: below 3 minutes", "Target: above 85 %" or "No target set". */
export function targetText(metric: Metric): string {
  const { threshold } = metric;
  if (threshold === undefined) {
    return 'No target set';
  }
  const word = threshold.op === '<' ? 'below' : 'above';
  return `Target: ${word} ${metricValueText(threshold.value, metric.unit)}`;
}

/**
 * A series in `at` order, oldest first. Points whose time can't be read come first, and points
 * with the same time keep their order in the series, so the last point is the one the model's
 * `metricHealth` calls the latest.
 */
export function orderedSeries(series: Metric['series']): Metric['series'] {
  return series.toSorted((a, b) => compareNumber(timeOf(a.at), timeOf(b.at)));
}

/**
 * Where each point of a trend line sits in a box of `width` by `height`, inset on every side so
 * the stroke isn't clipped. Higher values are higher up. Points are evenly spaced: the line is a
 * glance at direction, not a chart to read values from. A flat series sits in the middle.
 */
export function trendCoordinates(
  values: readonly number[],
  width: number,
  height: number,
  inset: number,
): { x: number; y: number }[] {
  const min = Math.min(...values);
  const range = Math.max(...values) - min;
  const round = (n: number): number => Math.round(n * 100) / 100;
  return values.map((value, index) => ({
    x: round(
      values.length === 1 ? width / 2 : inset + (index * (width - 2 * inset)) / (values.length - 1),
    ),
    y: round(range === 0 ? height / 2 : inset + (1 - (value - min) / range) * (height - 2 * inset)),
  }));
}

/** The words that stand in for a trend line: "Trend over 12 points, from 4.2 to 2.7". */
export function trendText(series: Metric['series']): string {
  const ordered = orderedSeries(series);
  const first = ordered[0];
  const last = ordered.at(-1);
  if (first === undefined || last === undefined) {
    return 'No data yet';
  }
  if (ordered.length === 1) {
    return `Only one point so far, at ${NUMBER_FORMAT.format(first.value)}`;
  }
  return `Trend over ${ordered.length} points, from ${NUMBER_FORMAT.format(first.value)} to ${NUMBER_FORMAT.format(last.value)}`;
}

// --- History -----------------------------------------------------------------------------------

/**
 * What each command did, in the words the history uses. A `Record` over every command type, so a
 * command added to the model fails tsc here until it has a label.
 */
export const HISTORY_LABELS: Record<AnyCommand['type'], string> = {
  addStage: 'Added a stage',
  renameStage: 'Renamed a stage',
  moveStage: 'Moved a stage',
  removeStage: 'Removed a stage',
  addLane: 'Added a lane',
  moveLane: 'Moved a lane',
  removeLane: 'Removed a lane',
  addElement: 'Added',
  updateElement: 'Edited',
  moveElement: 'Moved',
  removeElement: 'Removed',
  linkElements: 'Linked',
  unlinkElements: 'Unlinked',
  setIntendedOutcome: 'Set the intended outcome',
  addOutcome: 'Added an outcome',
  removeOutcome: 'Removed an outcome',
  attachMetric: 'Attached a metric',
  detachMetric: 'Detached a metric',
  verifyElement: 'Verified',
  bindAgent: 'Bound an agent',
  unbindAgent: 'Unbound the agent',
  setPurpose: 'Set the purpose',
  clearPurpose: 'Cleared the purpose',
  addHardLimit: 'Added a hard limit',
  removeHardLimit: 'Removed a hard limit',
  addDetailPage: 'Added a detail page',
  updateDetailPage: 'Edited a detail page',
  removeDetailPage: 'Removed a detail page',
  addSource: 'Added a source',
  updateSource: 'Edited a source',
  removeSource: 'Removed a source',
  attachChildJourney: 'Attached a child journey',
  detachChildJourney: 'Detached the child journey',
  // M8 (VISUAL-CONTRACT 2.2): the journey's touchpoint registry and its cast.
  addTouchpoint: 'Added a touchpoint',
  updateTouchpoint: 'Edited a touchpoint',
  removeTouchpoint: 'Removed a touchpoint',
  addCastMember: 'Added someone to the cast',
  updateCastMember: 'Edited someone in the cast',
  removeCastMember: 'Removed someone from the cast',
  addEvidence: 'Added evidence',
  removeEvidence: 'Removed evidence',
  addMetric: 'Added a metric',
  removeMetric: 'Removed a metric',
  setMetricSeries: "Updated a metric's data",
  createService: 'Created the service',
  createJourney: 'Created the journey',
  releaseVersion: 'Released a version',
};

// The log schema allows an entry with no commands, though the store never writes one.
const EMPTY_ENTRY_LABEL = 'Changed the journey';

const KIND_PREFIXES: Record<LogEntry['kind'], string> = {
  do: '',
  undo: 'Undid: ',
  redo: 'Redid: ',
};

/**
 * What happened in a log entry: the label of its first command, "and N more changes" when it has
 * more, and "Undid: " or "Redid: " in front for an undo or a redo.
 */
export function historyLabel(entry: LogEntry): string {
  const [first] = entry.commands;
  const label = first === undefined ? EMPTY_ENTRY_LABEL : HISTORY_LABELS[first.type];
  const extra = entry.commands.length - 1;
  const more = extra > 0 ? ` and ${extra} more ${extra === 1 ? 'change' : 'changes'}` : '';
  return `${KIND_PREFIXES[entry.kind]}${label}${more}`;
}

/**
 * The line that says where a change came from, when it came from somewhere other than the
 * person's own edit: "From Claude's suggestion" for an entry that applies an accepted suggestion
 * (D25), "From a merged proposal" for one a merge wrote (D32), else null.
 */
export function historySource(entry: LogEntry): string | null {
  switch (entry.source?.kind) {
    case 'suggestion':
      return "From Claude's suggestion";
    case 'decision':
      return 'From a merged proposal';
    default:
      return null;
  }
}
