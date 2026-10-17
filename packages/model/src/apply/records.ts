import { describeEntity, fail, formatZodIssues, notFound, wrongScope } from '../errors.js';
import type { Failure } from '../errors.js';
import { RecordCommandSchema } from '../schemas/commands.js';
import type { CommandOf } from '../schemas/commands.js';
import { canonical, deepEqual, withoutKeys } from '../snapshot.js';
import type { Actor, DomainEvent, Id, JourneyRecords, RecordCommand } from '../types.js';

// Record commands (contract section 3.5, D22): evidence and metrics live beside a journey's
// blueprint, never inside a version. `attachedTo` isn't checked (section 5).

export type ApplyRecordResult =
  { ok: true; records: JourneyRecords; events: DomainEvent[]; inverse: RecordCommand[] } | Failure;

/** The DUPLICATE_ID failure when a record id is taken by evidence or a metric, else `undefined`. */
function duplicateRecordId(records: JourneyRecords, id: Id): Failure | undefined {
  const evidence = records.evidence[id];
  const metric = records.metrics[id];
  if (evidence === undefined && metric === undefined) {
    return undefined;
  }
  const owner =
    metric === undefined
      ? describeEntity('evidence', id)
      : describeEntity('metric', id, metric.name);
  return fail('DUPLICATE_ID', `The id ${id} is already used by ${owner}. Use a new id.`);
}

function addEvidence(records: JourneyRecords, cmd: CommandOf<'addEvidence'>): ApplyRecordResult {
  const evidence = canonical(cmd.evidence);
  const duplicate = duplicateRecordId(records, evidence.id);
  if (duplicate !== undefined) {
    return duplicate;
  }
  return {
    ok: true,
    records: { ...records, evidence: { ...records.evidence, [evidence.id]: evidence } },
    events: [{ type: 'added', entity: 'evidence', id: evidence.id }],
    inverse: [{ type: 'removeEvidence', evidenceId: evidence.id }],
  };
}

function removeEvidence(
  records: JourneyRecords,
  cmd: CommandOf<'removeEvidence'>,
): ApplyRecordResult {
  const evidence = records.evidence[cmd.evidenceId];
  if (evidence === undefined) {
    return notFound('evidence', cmd.evidenceId);
  }
  return {
    ok: true,
    records: { ...records, evidence: withoutKeys(records.evidence, [evidence.id]) },
    events: [{ type: 'removed', entity: 'evidence', id: evidence.id }],
    inverse: [{ type: 'addEvidence', evidence }],
  };
}

function addMetric(records: JourneyRecords, cmd: CommandOf<'addMetric'>): ApplyRecordResult {
  const metric = canonical(cmd.metric);
  const duplicate = duplicateRecordId(records, metric.id);
  if (duplicate !== undefined) {
    return duplicate;
  }
  return {
    ok: true,
    records: { ...records, metrics: { ...records.metrics, [metric.id]: metric } },
    events: [{ type: 'added', entity: 'metric', id: metric.id }],
    inverse: [{ type: 'removeMetric', metricId: metric.id }],
  };
}

function removeMetric(records: JourneyRecords, cmd: CommandOf<'removeMetric'>): ApplyRecordResult {
  const metric = records.metrics[cmd.metricId];
  if (metric === undefined) {
    return notFound('metric', cmd.metricId);
  }
  return {
    ok: true,
    records: { ...records, metrics: withoutKeys(records.metrics, [metric.id]) },
    events: [{ type: 'removed', entity: 'metric', id: metric.id }],
    inverse: [{ type: 'addMetric', metric }],
  };
}

function setMetricSeries(
  records: JourneyRecords,
  cmd: CommandOf<'setMetricSeries'>,
): ApplyRecordResult {
  const metric = records.metrics[cmd.metricId];
  if (metric === undefined) {
    return notFound('metric', cmd.metricId);
  }
  const series = canonical(cmd.series);
  const inverse: RecordCommand[] = [
    { type: 'setMetricSeries', metricId: metric.id, series: metric.series },
  ];
  if (deepEqual(metric.series, series)) {
    return { ok: true, records, events: [], inverse };
  }
  return {
    ok: true,
    records: { ...records, metrics: { ...records.metrics, [metric.id]: { ...metric, series } } },
    events: [{ type: 'changed', entity: 'metric', id: metric.id }],
    inverse,
  };
}

/** Applies one record command to a journey's records: all or nothing, with its exact inverse. */
export function applyRecord(
  records: JourneyRecords,
  cmd: RecordCommand,
  // The contract's signature takes the actor, but it never changes the resulting records.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  actor: Actor,
): ApplyRecordResult {
  const parsed = RecordCommandSchema.safeParse(cmd);
  if (!parsed.success) {
    return (
      wrongScope(cmd, 'record') ??
      fail('INVALID_COMMAND', `The command isn't valid. ${formatZodIssues(parsed.error)}`)
    );
  }
  const command = parsed.data;
  switch (command.type) {
    case 'addEvidence':
      return addEvidence(records, command);
    case 'removeEvidence':
      return removeEvidence(records, command);
    case 'addMetric':
      return addMetric(records, command);
    case 'removeMetric':
      return removeMetric(records, command);
    case 'setMetricSeries':
      return setMetricSeries(records, command);
  }
}
