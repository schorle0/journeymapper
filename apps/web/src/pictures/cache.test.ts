import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ObjectUrlCache, REVOKE_AFTER_MS } from './cache';
import { isDrawReply, isDrawRequest } from './protocol';

// Object URLs for drawings (VISUAL-CONTRACT 5.4): one per render key, shared, and revoked once
// no frame has shown it for a while. And the messages the page and the worker exchange.

function cache(delayMs = 100) {
  const created: Blob[] = [];
  const revoked: string[] = [];
  const urls = new ObjectUrlCache(
    {
      create: (blob) => {
        created.push(blob);
        return `blob:${created.length}`;
      },
      revoke: (url) => revoked.push(url),
    },
    delayMs,
  );
  return { urls, created, revoked };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('ObjectUrlCache', () => {
  it('makes one URL for a key, from the first blob, and shares it', () => {
    const { urls, created } = cache();
    const blob = new Blob(['a']);

    expect(urls.acquire('k')).toBeUndefined();
    expect(urls.acquire('k', blob)).toBe('blob:1');
    expect(urls.acquire('k', new Blob(['b']))).toBe('blob:1');
    expect(urls.acquire('k')).toBe('blob:1');
    expect(created).toStrictEqual([blob]);
    expect(urls.size).toBe(1);
  });

  it('revokes a URL only after its last user has gone, and the wait has passed', () => {
    const { urls, revoked } = cache(100);
    urls.acquire('k', new Blob(['a']));
    urls.acquire('k');

    urls.release('k');
    vi.advanceTimersByTime(1_000);
    expect(revoked).toStrictEqual([]);

    urls.release('k');
    vi.advanceTimersByTime(99);
    expect(revoked).toStrictEqual([]);
    vi.advanceTimersByTime(1);
    expect(revoked).toStrictEqual(['blob:1']);
    expect(urls.size).toBe(0);
    expect(urls.acquire('k')).toBeUndefined();
  });

  it('waits the whole time after the last user goes, not after the first', () => {
    const { urls, revoked } = cache(100);
    urls.acquire('k', new Blob(['a']));
    urls.acquire('k');

    urls.release('k');
    vi.advanceTimersByTime(50);
    urls.release('k');
    vi.advanceTimersByTime(60);
    expect(revoked).toStrictEqual([]);
    vi.advanceTimersByTime(40);
    expect(revoked).toStrictEqual(['blob:1']);
  });

  it('starts the wait again when a URL used again is let go again', () => {
    const { urls, revoked } = cache(100);
    urls.acquire('k', new Blob(['a']));
    urls.release('k');
    vi.advanceTimersByTime(50);
    urls.acquire('k');
    vi.advanceTimersByTime(30);
    urls.release('k');

    vi.advanceTimersByTime(99);
    expect(revoked).toStrictEqual([]);
    vi.advanceTimersByTime(1);
    expect(revoked).toStrictEqual(['blob:1']);
  });

  it('keeps a URL used again within the wait', () => {
    const { urls, revoked } = cache(100);
    urls.acquire('k', new Blob(['a']));
    urls.release('k');
    vi.advanceTimersByTime(50);

    expect(urls.acquire('k')).toBe('blob:1');
    vi.advanceTimersByTime(1_000);
    expect(revoked).toStrictEqual([]);
  });

  it('ignores a release with no user, and one for a key it doesn’t know', () => {
    const { urls, revoked } = cache(100);
    urls.release('nothing');
    urls.acquire('k', new Blob(['a']));
    urls.release('k');
    urls.release('k');
    urls.acquire('k');
    vi.advanceTimersByTime(1_000);
    expect(revoked).toStrictEqual([]);
  });

  it('waits 30 seconds by default', () => {
    expect(REVOKE_AFTER_MS).toBe(30_000);
  });
});

describe('the worker’s messages', () => {
  const recipe = { v: 1, setting: { kind: 'kitchen' }, people: [], props: [] };

  it('knows a request by its id, recipe, cast and framing', () => {
    expect(isDrawRequest({ id: 1, input: { recipe, cast: [], framing: 'frame' } })).toBe(true);
    expect(isDrawRequest({ id: 1, input: { recipe, cast: [], framing: 'thumb' } })).toBe(true);
    for (const bad of [
      null,
      { input: { recipe, cast: [], framing: 'frame' } },
      { id: 1, input: { recipe, cast: [], framing: 'poster' } },
      { id: 1, input: { recipe, cast: {}, framing: 'frame' } },
      { id: 1, input: { recipe: [], cast: [], framing: 'frame' } },
      { id: '1', input: { recipe, cast: [], framing: 'frame' } },
    ]) {
      expect(isDrawRequest(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it('knows a reply by its id, and a PNG or a known reason with words', () => {
    expect(isDrawReply({ id: 1, ok: true, png: new Blob(['a']) })).toBe(true);
    for (const reason of ['refused', 'unsupported', 'failed', 'cancelled']) {
      expect(isDrawReply({ id: 1, ok: false, reason, message: 'Why.' })).toBe(true);
    }
    for (const bad of [
      null,
      { ok: true, png: new Blob(['a']) },
      { id: 1, ok: true, png: 'png' },
      { id: 1, ok: false, reason: 'tired', message: 'Why.' },
      { id: 1, ok: false, reason: 'failed' },
      { id: 1, ok: 'yes' },
    ]) {
      expect(isDrawReply(bad)).toBe(false);
    }
  });
});
