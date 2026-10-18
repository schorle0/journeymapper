import type { Id, LogEntry } from '@journeymapper/model';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchHistory } from '../api/client';
import type { ApiResult } from '../api/types';
import { HISTORY_REFRESH_MS, NO_HISTORY, useElementHistory } from './use-element-history';

// The history hook with the client's fetch replaced, and fake timers for the refresh's wait.

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return { ...actual, fetchHistory: vi.fn() };
});

const JOURNEY = '01M3TC5H00GGTRT5TN1R9TZ3V5';
const ELEMENT_A = '01M3TC5H00Z8PG4WTN3PFXNJDE';
const ELEMENT_B = '01M3TC5H001FMDG4TRJRH1A2QZ';

function entry(seq: number): LogEntry {
  return {
    seq,
    at: '2026-10-17T12:00:00.000Z',
    actor: { kind: 'person', userId: '00000000000000000000000001' },
    journeyId: JOURNEY,
    kind: 'do',
    targetSeq: null,
    commands: [],
    inverse: [],
  };
}

/** A fetch the test answers by hand, one call at a time. */
function deferredFetches() {
  const pending: ((result: ApiResult<LogEntry[]>) => void)[] = [];
  vi.mocked(fetchHistory).mockImplementation(
    () =>
      new Promise((resolve) => {
        pending.push(resolve);
      }),
  );
  return {
    async answer(index: number, result: ApiResult<LogEntry[]>): Promise<void> {
      await act(async () => {
        pending[index]?.(result);
        await Promise.resolve();
      });
    },
  };
}

interface Props {
  journeyId: Id | null;
  elementId: Id | null;
  seq: number;
}

function renderHistory(initial: Props) {
  return renderHook(
    (props: Props) => useElementHistory(props.journeyId, props.elementId, props.seq),
    {
      initialProps: initial,
    },
  );
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('useElementHistory', () => {
  it('is empty and fetches nothing without an element', () => {
    const { result } = renderHistory({ journeyId: JOURNEY, elementId: null, seq: 1 });

    expect(result.current).toBe(NO_HISTORY);
    expect(fetchHistory).not.toHaveBeenCalled();
  });

  it('loads a new element at once and shows its entries', async () => {
    const fetches = deferredFetches();
    const { result } = renderHistory({ journeyId: JOURNEY, elementId: ELEMENT_A, seq: 1 });

    expect(fetchHistory).toHaveBeenCalledWith(JOURNEY, ELEMENT_A);
    expect(result.current).toStrictEqual({ entries: null, loading: true, error: null });

    await fetches.answer(0, { ok: true, value: [entry(3)] });
    expect(result.current).toStrictEqual({ entries: [entry(3)], loading: false, error: null });
  });

  it('fetches again once a run of new seqs has settled, keeping the entries meanwhile', async () => {
    const fetches = deferredFetches();
    const { result, rerender } = renderHistory({
      journeyId: JOURNEY,
      elementId: ELEMENT_A,
      seq: 1,
    });
    await fetches.answer(0, { ok: true, value: [entry(3)] });

    rerender({ journeyId: JOURNEY, elementId: ELEMENT_A, seq: 2 });
    act(() => {
      vi.advanceTimersByTime(HISTORY_REFRESH_MS - 1);
    });
    rerender({ journeyId: JOURNEY, elementId: ELEMENT_A, seq: 3 });
    act(() => {
      vi.advanceTimersByTime(HISTORY_REFRESH_MS - 1);
    });
    expect(fetchHistory).toHaveBeenCalledTimes(1);
    expect(result.current.entries).toStrictEqual([entry(3)]);
    expect(result.current.loading).toBe(false);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(fetchHistory).toHaveBeenCalledTimes(2);
    await fetches.answer(1, { ok: true, value: [entry(4), entry(3)] });
    expect(result.current.entries).toStrictEqual([entry(4), entry(3)]);
  });

  it('keeps the entries beside the message when a refresh fails', async () => {
    const fetches = deferredFetches();
    const { result, rerender } = renderHistory({
      journeyId: JOURNEY,
      elementId: ELEMENT_A,
      seq: 1,
    });
    await fetches.answer(0, { ok: true, value: [entry(3)] });

    rerender({ journeyId: JOURNEY, elementId: ELEMENT_A, seq: 2 });
    act(() => {
      vi.advanceTimersByTime(HISTORY_REFRESH_MS);
    });
    await fetches.answer(1, {
      ok: false,
      error: { status: 0, code: 'NETWORK', message: "Can't reach the local server." },
    });

    expect(result.current).toStrictEqual({
      entries: [entry(3)],
      loading: false,
      error: "Can't reach the local server.",
    });
  });

  it('drops an answer for an element that is no longer shown', async () => {
    const fetches = deferredFetches();
    const { result, rerender } = renderHistory({
      journeyId: JOURNEY,
      elementId: ELEMENT_A,
      seq: 1,
    });

    rerender({ journeyId: JOURNEY, elementId: ELEMENT_B, seq: 1 });
    expect(fetchHistory).toHaveBeenLastCalledWith(JOURNEY, ELEMENT_B);
    await fetches.answer(0, { ok: true, value: [entry(9)] });
    expect(result.current.loading).toBe(true);

    await fetches.answer(1, { ok: true, value: [entry(5)] });
    expect(result.current.entries).toStrictEqual([entry(5)]);
  });
});
