import type { SceneInput } from '@journeymapper/scenes/recipe';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createWorkerDrawer } from './worker-drawer';

// The page's side of the drawing worker (VISUAL-CONTRACT 5.4), with a fake Worker: each scene
// is posted with an id, each answer goes to the drawing it is for, and a worker that stops
// answers every drawing still waiting.

const INPUT: SceneInput = {
  recipe: { v: 1, setting: { kind: 'kitchen' }, people: [], props: [] },
  cast: [],
  framing: 'frame',
};

class FakeWorker extends EventTarget {
  static made: FakeWorker[] = [];
  readonly url: string;
  readonly options: WorkerOptions | undefined;
  readonly posted: unknown[] = [];

  constructor(url: URL | string, options?: WorkerOptions) {
    super();
    this.url = String(url);
    this.options = options;
    FakeWorker.made.push(this);
  }

  postMessage(message: unknown): void {
    this.posted.push(message);
  }

  /** The worker answers. */
  reply(data: unknown): void {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
}

afterEach(() => {
  FakeWorker.made = [];
  vi.unstubAllGlobals();
});

/** Stands in for `OffscreenCanvas`, which the drawer only looks for. */
const FakeCanvas = vi.fn();

function stubBrowser(): void {
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('OffscreenCanvas', FakeCanvas);
}

describe('createWorkerDrawer', () => {
  it('is null without workers or without OffscreenCanvas, and makes no worker', () => {
    expect(createWorkerDrawer()).toBeNull();
    vi.stubGlobal('Worker', FakeWorker);
    expect(createWorkerDrawer()).toBeNull();
    expect(FakeWorker.made).toHaveLength(0);
  });

  it('starts the app’s own module worker', () => {
    stubBrowser();
    expect(createWorkerDrawer()).not.toBeNull();
    expect(FakeWorker.made).toHaveLength(1);
    expect(FakeWorker.made[0]?.url).toMatch(/\/draw\.worker\.ts(\?|$)/);
    expect(FakeWorker.made[0]?.options).toStrictEqual({ type: 'module' });
  });

  it('posts each scene with an id, and gives each answer to its own drawing', async () => {
    stubBrowser();
    const drawer = createWorkerDrawer();
    const worker = FakeWorker.made[0];
    if (drawer === null || worker === undefined) throw new Error('Expected a drawer.');

    const first = drawer.draw(INPUT);
    const second = drawer.draw({ ...INPUT, framing: 'thumb' });
    expect(worker.posted).toStrictEqual([
      { id: 1, input: INPUT },
      { id: 2, input: { ...INPUT, framing: 'thumb' } },
    ]);

    const png = new Blob(['png']);
    worker.reply({ id: 2, ok: false, reason: 'refused', message: 'Unknown setting.' });
    worker.reply({ id: 1, ok: true, png });
    // A message that isn't a reply, or answers nothing, is ignored.
    worker.reply({ hello: true });
    worker.reply({ id: 9, ok: true, png });

    await expect(first).resolves.toStrictEqual({ ok: true, png });
    await expect(second).resolves.toStrictEqual({
      ok: false,
      reason: 'refused',
      message: 'Unknown setting.',
    });
  });

  it('answers every waiting drawing, and every later one, once the worker stops', async () => {
    stubBrowser();
    const drawer = createWorkerDrawer();
    const worker = FakeWorker.made[0];
    if (drawer === null || worker === undefined) throw new Error('Expected a drawer.');

    const waiting = drawer.draw(INPUT);
    worker.dispatchEvent(new Event('error', { cancelable: true }));

    await expect(waiting).resolves.toMatchObject({ ok: false, reason: 'failed' });
    await expect(drawer.draw(INPUT)).resolves.toMatchObject({ ok: false, reason: 'failed' });
    expect(worker.posted).toHaveLength(1);
  });

  it('is null when the worker can’t be made', () => {
    vi.stubGlobal(
      'Worker',
      vi.fn(() => {
        throw new Error('Refused by the CSP.');
      }),
    );
    vi.stubGlobal('OffscreenCanvas', FakeCanvas);
    expect(createWorkerDrawer()).toBeNull();
  });
});
