import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NOW_REFRESH_MS, useNow } from './use-now';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-17T12:00:00.000Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('useNow', () => {
  it('gives the time now and moves it on every minute', () => {
    const { result, unmount } = renderHook(() => useNow());
    expect(result.current).toBe('2026-10-17T12:00:00.000Z');

    act(() => {
      vi.advanceTimersByTime(NOW_REFRESH_MS - 1);
    });
    expect(result.current).toBe('2026-10-17T12:00:00.000Z');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe('2026-10-17T12:01:00.000Z');

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
