import { describe, expect, it } from 'vitest';

import { emptyRecords } from '../snapshot.js';
import {
  codeOf,
  deepFreeze,
  fixedActor,
  fixtureId,
  IDS,
  smallJourneySnapshot,
} from '../testing/index.js';
import type {
  Command,
  Evidence,
  JourneyRecords,
  Metric,
  RecordCommand,
  WorkspaceCommand,
} from '../types.js';
import { apply } from './index.js';
import { applyRecord } from './records.js';
import type { ApplyRecordResult } from './records.js';

// Unit tests for the record commands (contract section 3.5) and for the scope rules between
// blueprint, record and workspace commands (section 2).

const evidence: Evidence = {
  id: fixtureId(200),
  attachedTo: IDS.elements.assessFrailty,
  strength: 'anecdote',
  summary: 'A nurse said the family is often not asked.',
  source: 'Ward visit',
  addedBy: fixedActor,
  addedAt: '2026-10-01T09:00:00.000Z',
};

const metric: Metric = {
  id: fixtureId(201),
  name: 'Days from ready to home',
  unit: 'days',
  source: 'manual',
  synthetic: true,
  series: [{ at: '2026-09-01T00:00:00.000Z', value: 3.5 }],
  threshold: { op: '<', value: 2 },
};

/** Records holding the evidence and the metric above, frozen so nothing can change them. */
const R: JourneyRecords = deepFreeze({
  evidence: { [evidence.id]: evidence },
  metrics: { [metric.id]: metric },
});

type RecordApplied = Extract<ApplyRecordResult, { ok: true }>;

function mustApplyRecord(records: JourneyRecords, cmd: RecordCommand): RecordApplied {
  const result = applyRecord(records, cmd, fixedActor);
  if (!result.ok) {
    throw new Error(`${cmd.type} failed: ${result.error.code}. ${result.error.message}`);
  }
  return result;
}

/** Applies the command, then its inverse, and expects the exact starting records back. */
function expectRoundTrip(records: JourneyRecords, cmd: RecordCommand): void {
  const result = mustApplyRecord(records, cmd);
  let back = result.records;
  for (const inverse of result.inverse) {
    back = mustApplyRecord(back, inverse).records;
  }
  expect(back).toStrictEqual(records);
}

describe('addEvidence', () => {
  it('adds the evidence', () => {
    const result = mustApplyRecord(emptyRecords(), { type: 'addEvidence', evidence });
    expect(result).toStrictEqual({
      ok: true,
      records: { evidence: { [evidence.id]: evidence }, metrics: {} },
      events: [{ type: 'added', entity: 'evidence', id: evidence.id }],
      inverse: [{ type: 'removeEvidence', evidenceId: evidence.id }],
    });
  });

  it("doesn't check what it's attached to", () => {
    const loose = { ...evidence, id: fixtureId(202), attachedTo: fixtureId(999) };
    expect(codeOf(applyRecord(R, { type: 'addEvidence', evidence: loose }, fixedActor))).toBe('OK');
  });

  it('rejects an id used by evidence or a metric with DUPLICATE_ID', () => {
    expect(codeOf(applyRecord(R, { type: 'addEvidence', evidence }, fixedActor))).toBe(
      'DUPLICATE_ID',
    );
    const clash = { ...evidence, id: metric.id };
    const result = applyRecord(R, { type: 'addEvidence', evidence: clash }, fixedActor);
    expect(result).toStrictEqual({
      ok: false,
      error: {
        code: 'DUPLICATE_ID',
        message: `The id ${metric.id} is already used by the metric "Days from ready to home". Use a new id.`,
      },
    });
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(R, { type: 'addEvidence', evidence: { ...evidence, id: fixtureId(202) } });
  });
});

describe('removeEvidence', () => {
  it('removes the evidence', () => {
    const result = mustApplyRecord(R, { type: 'removeEvidence', evidenceId: evidence.id });
    expect(result.records).toStrictEqual({ evidence: {}, metrics: R.metrics });
    expect(result.events).toStrictEqual([{ type: 'removed', entity: 'evidence', id: evidence.id }]);
    expect(result.inverse).toStrictEqual([{ type: 'addEvidence', evidence }]);
  });

  it('rejects missing evidence with NOT_FOUND', () => {
    const cmd: RecordCommand = { type: 'removeEvidence', evidenceId: fixtureId(999) };
    expect(codeOf(applyRecord(R, cmd, fixedActor))).toBe('NOT_FOUND');
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(R, { type: 'removeEvidence', evidenceId: evidence.id });
  });
});

describe('addMetric', () => {
  it('adds the metric, leaving out optional fields sent as undefined', () => {
    const plain = { ...metric, id: fixtureId(203), threshold: undefined };
    const result = mustApplyRecord(R, { type: 'addMetric', metric: plain });
    const { threshold: _threshold, ...stored } = plain;
    expect(_threshold).toBeUndefined();
    expect(result.records).toStrictEqual({
      evidence: R.evidence,
      metrics: { ...R.metrics, [plain.id]: stored },
    });
    expect(result.events).toStrictEqual([{ type: 'added', entity: 'metric', id: plain.id }]);
    expect(result.inverse).toStrictEqual([{ type: 'removeMetric', metricId: plain.id }]);
  });

  it('rejects a taken id with DUPLICATE_ID', () => {
    expect(codeOf(applyRecord(R, { type: 'addMetric', metric }, fixedActor))).toBe('DUPLICATE_ID');
    const clash = { ...metric, id: evidence.id };
    expect(codeOf(applyRecord(R, { type: 'addMetric', metric: clash }, fixedActor))).toBe(
      'DUPLICATE_ID',
    );
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(R, { type: 'addMetric', metric: { ...metric, id: fixtureId(203) } });
  });
});

describe('removeMetric', () => {
  it('removes the metric', () => {
    const result = mustApplyRecord(R, { type: 'removeMetric', metricId: metric.id });
    expect(result.records).toStrictEqual({ evidence: R.evidence, metrics: {} });
    expect(result.events).toStrictEqual([{ type: 'removed', entity: 'metric', id: metric.id }]);
    expect(result.inverse).toStrictEqual([{ type: 'addMetric', metric }]);
  });

  it('rejects a missing metric with NOT_FOUND', () => {
    const cmd: RecordCommand = { type: 'removeMetric', metricId: fixtureId(999) };
    expect(codeOf(applyRecord(R, cmd, fixedActor))).toBe('NOT_FOUND');
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(R, { type: 'removeMetric', metricId: metric.id });
  });
});

describe('setMetricSeries', () => {
  const series = [
    { at: '2026-09-01T00:00:00.000Z', value: 3.5 },
    { at: '2026-10-01T00:00:00.000Z', value: 2.5 },
  ];

  it('replaces the series', () => {
    const result = mustApplyRecord(R, { type: 'setMetricSeries', metricId: metric.id, series });
    expect(result.records).toStrictEqual({
      evidence: R.evidence,
      metrics: { [metric.id]: { ...metric, series } },
    });
    expect(result.events).toStrictEqual([{ type: 'changed', entity: 'metric', id: metric.id }]);
    expect(result.inverse).toStrictEqual([
      { type: 'setMetricSeries', metricId: metric.id, series: metric.series },
    ]);
  });

  it('succeeds with no events when the series is the same', () => {
    const cmd: RecordCommand = {
      type: 'setMetricSeries',
      metricId: metric.id,
      series: metric.series,
    };
    const result = mustApplyRecord(R, cmd);
    expect(result.records).toStrictEqual(R);
    expect(result.events).toStrictEqual([]);
  });

  it('rejects a missing metric with NOT_FOUND', () => {
    const cmd: RecordCommand = { type: 'setMetricSeries', metricId: fixtureId(999), series };
    expect(codeOf(applyRecord(R, cmd, fixedActor))).toBe('NOT_FOUND');
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(R, { type: 'setMetricSeries', metricId: metric.id, series: [] });
  });
});

describe('command scopes', () => {
  const blueprint: Command = { type: 'renameStage', stageId: IDS.stages.arrive, name: 'Arrival' };
  const workspace: WorkspaceCommand = {
    type: 'createService',
    service: { id: fixtureId(300), name: 'Frailty', audience: 'Older people' },
  };
  const record: RecordCommand = { type: 'addEvidence', evidence };

  it('applyRecord returns WRONG_SCOPE for a blueprint or workspace command', () => {
    const result = applyRecord(R, blueprint as unknown as RecordCommand, fixedActor);
    expect(result).toStrictEqual({
      ok: false,
      error: {
        code: 'WRONG_SCOPE',
        message:
          "The command \"renameStage\" changes a journey's blueprint, so it can't be applied here. Send it with the journey's id.",
      },
    });
    expect(codeOf(applyRecord(R, workspace as unknown as RecordCommand, fixedActor))).toBe(
      'WRONG_SCOPE',
    );
  });

  it('apply returns WRONG_SCOPE for a record command and a workspace command', () => {
    const S = smallJourneySnapshot;
    expect(codeOf(apply(S, record as unknown as Command, fixedActor))).toBe('WRONG_SCOPE');
    expect(apply(S, workspace as unknown as Command, fixedActor)).toStrictEqual({
      ok: false,
      error: {
        code: 'WRONG_SCOPE',
        message:
          'The command "createService" changes the workspace (a service, a journey or a version), so it can\'t be applied here. Send it on its own, without a journey id.',
      },
    });
  });

  it('applyRecord rejects a malformed record command with INVALID_COMMAND', () => {
    const bad = { type: 'addEvidence', evidence: { ...evidence, strength: 'rumour' } };
    const result = applyRecord(R, bad as unknown as RecordCommand, fixedActor);
    expect(codeOf(result)).toBe('INVALID_COMMAND');
    expect(result.ok ? '' : result.error.message).toContain('evidence.strength: ');
  });
});
