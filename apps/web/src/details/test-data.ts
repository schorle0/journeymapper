import { LOCAL_USER } from '@journeymapper/model';
import type {
  AnyCommand,
  Element,
  Evidence,
  Freshness,
  JourneyRecords,
  JourneySnapshot,
  LogEntry,
  Metric,
  Outcome,
  Source,
} from '@journeymapper/model';

// Small hand-made records for the detail components' tests. They name no real ULIDs: the
// components only compare ids, and a readable id makes a failing test easier to read. Tests that
// want the frailty demo use `seedWorkspace()` instead. Test use only; the app imports none of it.

/** The time every test calls "now". */
export const NOW = '2026-10-17T12:00:00.000Z';

const MS_PER_DAY = 86_400_000;

/** An ISO time a whole number of days before `from`. */
export function daysBefore(days: number, from: string = NOW): string {
  return new Date(Date.parse(from) - days * MS_PER_DAY).toISOString();
}

/** Freshness verified by the local user `days` before `NOW`. */
export function verifiedDaysAgo(days: number): Freshness {
  return { verifiedAt: daysBefore(days), verifiedBy: LOCAL_USER };
}

export function makeElement(overrides: Partial<Element> = {}): Element {
  return {
    id: 'element-1',
    stageId: 'stage-1',
    laneId: 'lane-1',
    slot: 0,
    type: 'action',
    title: 'Take the first call',
    freshness: verifiedDaysAgo(10),
    ...overrides,
  };
}

/** A source on a step (D38): a web link in SharePoint, checked 10 days before `NOW`. */
export function makeSource(overrides: Partial<Source> = {}): Source {
  return {
    id: 'source-1',
    label: 'Discharge policy',
    url: 'https://example.org/sharepoint/discharge-policy',
    system: 'SharePoint',
    freshness: verifiedDaysAgo(10),
    ...overrides,
  };
}

export function makeEvidence(overrides: Partial<Evidence> = {}): Evidence {
  return {
    id: 'evidence-1',
    attachedTo: 'element-1',
    strength: 'qualitative',
    summary: 'People say they repeat their story.',
    source: 'Demo placeholder: interviews',
    addedBy: LOCAL_USER,
    addedAt: daysBefore(30),
    ...overrides,
  };
}

export function makeMetric(overrides: Partial<Metric> = {}): Metric {
  return {
    id: 'metric-1',
    name: 'Wait before a call is answered',
    unit: 'minutes',
    source: 'csv',
    synthetic: false,
    series: [
      { at: daysBefore(60), value: 4 },
      { at: daysBefore(30), value: 3.5 },
      { at: daysBefore(0), value: 2.5 },
    ],
    threshold: { op: '<', value: 3 },
    ...overrides,
  };
}

export function makeOutcome(overrides: Partial<Outcome> = {}): Outcome {
  return {
    id: 'outcome-1',
    stageId: 'stage-1',
    level: 'operations',
    statement: 'Calls are answered quickly.',
    metricIds: [],
    ...overrides,
  };
}

/** A log entry applied at `at`, by the local user, of the given commands. Only `type` is read. */
export function makeEntry(
  seq: number,
  commandTypes: readonly AnyCommand['type'][],
  overrides: Partial<LogEntry> = {},
): LogEntry {
  return {
    seq,
    at: '2026-10-17T19:30:00.000Z',
    actor: LOCAL_USER,
    journeyId: 'journey-1',
    kind: 'do',
    targetSeq: null,
    // The label is chosen from `type` alone, so a bare `{ type }` stands in for a whole command.
    commands: commandTypes.map((type) => ({ type }) as AnyCommand),
    inverse: [],
    ...overrides,
  };
}

/** A snapshot holding only the given outcomes (and the elements), in stage `stage-1`. */
export function makeSnapshot(
  parts: { outcomes?: Outcome[]; elements?: Element[] } = {},
): JourneySnapshot {
  return {
    journey: {
      id: 'journey-1',
      serviceId: 'service-1',
      name: 'Frailty pathway',
      stageIds: ['stage-1'],
      laneIds: ['lane-1'],
      gapThreshold: 3,
    },
    stages: { 'stage-1': { id: 'stage-1', name: 'Access care', intendedOutcome: '', order: 0 } },
    lanes: { 'lane-1': { id: 'lane-1', kind: 'person', name: 'Person', order: 0 } },
    elements: Object.fromEntries((parts.elements ?? []).map((element) => [element.id, element])),
    links: {},
    outcomes: Object.fromEntries((parts.outcomes ?? []).map((outcome) => [outcome.id, outcome])),
    detailPages: {},
  };
}

export function makeRecords(
  parts: { evidence?: Evidence[]; metrics?: Metric[] } = {},
): JourneyRecords {
  return {
    evidence: Object.fromEntries((parts.evidence ?? []).map((item) => [item.id, item])),
    metrics: Object.fromEntries((parts.metrics ?? []).map((metric) => [metric.id, metric])),
  };
}
