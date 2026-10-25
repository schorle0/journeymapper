import type { SceneInput } from '@journeymapper/scenes/recipe';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import type { DrawReply } from './protocol';

// The drawing worker itself (VISUAL-CONTRACT 5.4), run in the test's own scope with the kit's
// drawing and `OffscreenCanvas` stubbed: one canvas for every drawing, a PNG back for each, the
// kit's refusal as `refused`, no WebGL2 as `unsupported`, and one drawing after another.

const drawScene = vi.fn<(canvas: unknown, input: SceneInput) => Promise<void>>();
vi.mock('@journeymapper/scenes/render', async () => {
  const recipe = await vi.importActual<typeof import('@journeymapper/scenes/recipe')>(
    '@journeymapper/scenes/recipe',
  );
  return { drawScene, RecipeError: recipe.RecipeError };
});

const INPUT: SceneInput = {
  recipe: { v: 1, setting: { kind: 'kitchen' }, people: [], props: [] },
  cast: [],
  framing: 'frame',
};

let canvases: FakeCanvas[] = [];
let webgl2 = true;

class FakeCanvas {
  readonly width: number;
  readonly height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    canvases.push(this);
  }
  getContext(type: string): unknown {
    return type === 'webgl2' && webgl2 ? { getExtension: () => ({ loseContext: vi.fn() }) } : null;
  }
  convertToBlob(options: { type: string }): Promise<Blob> {
    return Promise.resolve(new Blob([`drawn ${canvases.indexOf(this)}`], options));
  }
}

let posted: Mock<(message: DrawReply) => void>;

/** The worker's message listeners, taken off after each test so a fresh one starts alone. */
let listeners: EventListenerOrEventListenerObject[] = [];

async function startWorker(): Promise<void> {
  vi.resetModules();
  const add = window.addEventListener.bind(window);
  vi.spyOn(window, 'addEventListener').mockImplementation(
    (type: string, listener: EventListenerOrEventListenerObject) => {
      if (type === 'message') listeners.push(listener);
      add(type, listener);
    },
  );
  await import('./draw.worker');
}

function send(data: unknown): void {
  window.dispatchEvent(new MessageEvent('message', { data }));
}

async function flush(): Promise<void> {
  for (let step = 0; step < 20; step += 1) {
    await Promise.resolve();
  }
}

beforeEach(() => {
  canvases = [];
  webgl2 = true;
  drawScene.mockReset();
  drawScene.mockResolvedValue(undefined);
  vi.stubGlobal('OffscreenCanvas', FakeCanvas);
  posted = vi.fn();
  vi.spyOn(window, 'postMessage').mockImplementation(posted);
});
afterEach(() => {
  for (const listener of listeners) {
    window.removeEventListener('message', listener);
  }
  listeners = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the drawing worker', () => {
  it('draws on one canvas, kept for every drawing, and answers each with a PNG', async () => {
    await startWorker();

    send({ id: 1, input: INPUT });
    send({ id: 2, input: { ...INPUT, framing: 'thumb' } });
    await flush();

    expect(drawScene).toHaveBeenCalledTimes(2);
    const [[firstCanvas, firstInput], [secondCanvas, secondInput]] = drawScene.mock.calls as [
      [unknown, SceneInput],
      [unknown, SceneInput],
    ];
    expect(firstCanvas).toBe(secondCanvas);
    expect(firstInput).toStrictEqual(INPUT);
    expect(secondInput.framing).toBe('thumb');
    // The probe for WebGL2, then the one drawing canvas.
    expect(canvases).toHaveLength(2);

    const replies = posted.mock.calls.map(([reply]) => reply);
    expect(replies.map((reply) => reply.id)).toStrictEqual([1, 2]);
    for (const reply of replies) {
      expect(reply.ok).toBe(true);
      if (reply.ok) expect(reply.png.type).toBe('image/png');
    }
  });

  it('answers one drawing after another, in the order they came', async () => {
    let finishFirst: () => void = () => undefined;
    drawScene.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishFirst = resolve;
        }),
    );
    await startWorker();

    send({ id: 1, input: INPUT });
    send({ id: 2, input: INPUT });
    await flush();
    expect(drawScene).toHaveBeenCalledTimes(1);
    expect(posted).not.toHaveBeenCalled();

    finishFirst();
    await flush();
    expect(posted.mock.calls.map(([reply]) => reply.id)).toStrictEqual([1, 2]);
  });

  it('answers the kit’s refusal as refused, with its first issue', async () => {
    await startWorker();
    // The kit's own error, as the worker's copy of the module has it.
    const { RecipeError } = await import('@journeymapper/scenes/render');
    drawScene.mockRejectedValueOnce(
      new RecipeError([{ path: 'setting.kind', message: 'Unknown setting "moon".' }]),
    );

    send({ id: 3, input: INPUT });
    await flush();

    expect(posted).toHaveBeenCalledWith({
      id: 3,
      ok: false,
      reason: 'refused',
      message: 'Unknown setting "moon".',
    });
  });

  it('answers any other error as failed, with its message', async () => {
    drawScene.mockRejectedValueOnce(new Error('The context was lost.'));
    await startWorker();

    send({ id: 4, input: INPUT });
    await flush();

    expect(posted).toHaveBeenCalledWith({
      id: 4,
      ok: false,
      reason: 'failed',
      message: 'The context was lost.',
    });
  });

  it('answers unsupported without WebGL2, and draws nothing', async () => {
    webgl2 = false;
    await startWorker();

    send({ id: 5, input: INPUT });
    send({ id: 6, input: INPUT });
    await flush();

    expect(drawScene).not.toHaveBeenCalled();
    expect(posted.mock.calls.map(([reply]) => reply)).toStrictEqual([
      {
        id: 5,
        ok: false,
        reason: 'unsupported',
        message: "Pictures can't be drawn in this browser",
      },
      {
        id: 6,
        ok: false,
        reason: 'unsupported',
        message: "Pictures can't be drawn in this browser",
      },
    ]);
    // Asked once.
    expect(canvases).toHaveLength(1);
  });

  it('ignores a message that isn’t a request', async () => {
    await startWorker();

    send({ id: 7 });
    send('draw');
    await flush();

    expect(drawScene).not.toHaveBeenCalled();
    expect(posted).not.toHaveBeenCalled();
  });
});
