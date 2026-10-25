import type { SceneInput } from '@journeymapper/scenes/recipe';
import { describe, expect, it } from 'vitest';

import type { DrawOutcome } from './protocol';
import { DrawQueue } from './queue';
import type { Drawer } from './queue';

// The drawing queue (VISUAL-CONTRACT 5.4): one drawing at a time, on-screen steps first, one
// drawing per render key, and nothing made for a frame that no longer wants it.

function input(name: string): SceneInput {
  return {
    recipe: { v: 1, frame: name, setting: { kind: 'kitchen' }, people: [], props: [] },
    cast: [],
    framing: 'frame',
  };
}

/** The frame a drawn input was asked for under, from the recipe's `frame`. */
const nameOf = (drawn: SceneInput): string => drawn.recipe.frame ?? '';

/** A drawer that holds each drawing until the test finishes it. */
function heldDrawer() {
  const drawn: string[] = [];
  const waiting: ((outcome: DrawOutcome) => void)[] = [];
  const drawer: Drawer = {
    draw: (given) => {
      drawn.push(nameOf(given));
      return new Promise((resolve) => {
        waiting.push(resolve);
      });
    },
  };
  return {
    drawer,
    drawn,
    /** Finishes the drawing under way with `outcome`, and lets the queue move on. */
    finish: async (outcome: DrawOutcome = { ok: true, png: new Blob(['png']) }) => {
      const next = waiting.shift();
      if (next === undefined) throw new Error('Nothing is being drawn.');
      next(outcome);
      await flush();
    },
  };
}

async function flush(): Promise<void> {
  for (let step = 0; step < 10; step += 1) {
    await Promise.resolve();
  }
}

describe('DrawQueue: one at a time', () => {
  it('draws the second only after the first has settled', async () => {
    const held = heldDrawer();
    const queue = new DrawQueue({ drawer: () => held.drawer });

    const first = queue.request('a', input('a'));
    queue.request('b', input('b'));
    await flush();
    expect(held.drawn).toStrictEqual(['a']);
    expect(queue.running).toBe('a');
    expect(queue.waiting).toStrictEqual(['b']);

    await held.finish();
    await expect(first.result).resolves.toMatchObject({ ok: true });
    expect(held.drawn).toStrictEqual(['a', 'b']);
    expect(queue.running).toBe('b');
    await held.finish();
    expect(queue.running).toBeNull();
    expect(queue.waiting).toStrictEqual([]);
  });

  it('makes no drawer until a drawing is asked for, and only one', async () => {
    let made = 0;
    const held = heldDrawer();
    const queue = new DrawQueue({
      drawer: () => {
        made += 1;
        return held.drawer;
      },
    });
    expect(made).toBe(0);

    queue.request('a', input('a'));
    queue.request('b', input('b'));
    await flush();
    await held.finish();
    await held.finish();
    expect(made).toBe(1);
  });
});

describe('DrawQueue: on-screen steps first', () => {
  it('draws those on screen before those off it, each group in the order asked', async () => {
    const held = heldDrawer();
    const queue = new DrawQueue({ drawer: () => held.drawer });

    queue.request('off-1', input('off-1'), false);
    queue.request('on-1', input('on-1'), true);
    queue.request('off-2', input('off-2'), false);
    queue.request('on-2', input('on-2'), true);
    await flush();
    expect(held.drawn).toStrictEqual(['on-1']);
    expect(queue.waiting).toStrictEqual(['on-2', 'off-1', 'off-2']);

    for (let step = 0; step < 4; step += 1) {
      await held.finish();
    }
    expect(held.drawn).toStrictEqual(['on-1', 'on-2', 'off-1', 'off-2']);
  });

  it('moves a frame up when it scrolls on screen, and down when it leaves', async () => {
    const held = heldDrawer();
    const queue = new DrawQueue({ drawer: () => held.drawer });

    queue.request('first', input('first'), true);
    const later = queue.request('later', input('later'), false);
    const visible = queue.request('visible', input('visible'), true);
    await flush();
    expect(queue.waiting).toStrictEqual(['visible', 'later']);

    later.setOnScreen(true);
    visible.setOnScreen(false);
    expect(queue.waiting).toStrictEqual(['later', 'visible']);
    await held.finish();
    expect(held.drawn).toStrictEqual(['first', 'later']);
  });

  it('counts a drawing as on screen when any frame that wants it is', async () => {
    const held = heldDrawer();
    const queue = new DrawQueue({ drawer: () => held.drawer });

    queue.request('busy', input('busy'), true);
    queue.request('a', input('a'), false);
    queue.request('b', input('b'), false);
    queue.request('b', input('b'), true);
    await flush();
    expect(queue.waiting).toStrictEqual(['b', 'a']);
  });
});

describe('DrawQueue: one drawing per key', () => {
  it('draws a key asked for twice once, and both get it', async () => {
    const held = heldDrawer();
    const queue = new DrawQueue({ drawer: () => held.drawer });
    const png = new Blob(['the drawing']);

    const one = queue.request('a', input('a'));
    const two = queue.request('a', input('a'));
    await flush();
    await held.finish({ ok: true, png });

    expect(held.drawn).toStrictEqual(['a']);
    await expect(one.result).resolves.toStrictEqual({ ok: true, png });
    await expect(two.result).resolves.toStrictEqual({ ok: true, png });
  });

  it('shares a drawing already under way', async () => {
    const held = heldDrawer();
    const queue = new DrawQueue({ drawer: () => held.drawer });

    const one = queue.request('a', input('a'));
    await flush();
    expect(queue.running).toBe('a');
    const two = queue.request('a', input('a'));
    await flush();
    await held.finish();

    expect(held.drawn).toStrictEqual(['a']);
    expect(await two.result).toStrictEqual(await one.result);
  });

  it('draws a key again when asked after its drawing settled', async () => {
    const held = heldDrawer();
    const queue = new DrawQueue({ drawer: () => held.drawer });

    queue.request('a', input('a'));
    await flush();
    await held.finish();
    queue.request('a', input('a'));
    await flush();
    expect(held.drawn).toStrictEqual(['a', 'a']);
  });

  it('keeps each new drawing with onDrawn once, and never a failed one', async () => {
    const held = heldDrawer();
    const kept: [string, Blob][] = [];
    const queue = new DrawQueue({
      drawer: () => held.drawer,
      onDrawn: (key, png) => kept.push([key, png]),
    });
    const png = new Blob(['a']);

    queue.request('a', input('a'));
    queue.request('a', input('a'));
    queue.request('b', input('b'));
    await flush();
    await held.finish({ ok: true, png });
    await held.finish({ ok: false, reason: 'refused', message: 'No.' });

    expect(kept).toStrictEqual([['a', png]]);
  });
});

describe('DrawQueue: frames that no longer want a drawing', () => {
  it('drops a drawing nobody wants before it starts, and settles it as cancelled', async () => {
    const held = heldDrawer();
    const queue = new DrawQueue({ drawer: () => held.drawer });

    queue.request('busy', input('busy'));
    const gone = queue.request('gone', input('gone'));
    await flush();
    gone.release();
    await expect(gone.result).resolves.toMatchObject({ ok: false, reason: 'cancelled' });
    await held.finish();

    expect(held.drawn).toStrictEqual(['busy']);
    expect(queue.waiting).toStrictEqual([]);
  });

  it('still draws it while another frame wants it', async () => {
    const held = heldDrawer();
    const queue = new DrawQueue({ drawer: () => held.drawer });

    queue.request('busy', input('busy'));
    const one = queue.request('shared', input('shared'));
    const two = queue.request('shared', input('shared'));
    await flush();
    one.release();
    await held.finish();
    await held.finish();

    expect(held.drawn).toStrictEqual(['busy', 'shared']);
    await expect(two.result).resolves.toMatchObject({ ok: true });
  });

  it('finishes a drawing under way, which it can no longer stop, and keeps it', async () => {
    const held = heldDrawer();
    const kept: string[] = [];
    const queue = new DrawQueue({ drawer: () => held.drawer, onDrawn: (key) => kept.push(key) });

    const ticket = queue.request('a', input('a'));
    await flush();
    ticket.release();
    await held.finish();

    expect(kept).toStrictEqual(['a']);
  });
});

describe('DrawQueue: when drawing fails', () => {
  it('answers unsupported for every drawing when the browser has no drawer', async () => {
    const queue = new DrawQueue({ drawer: () => null });

    const one = queue.request('a', input('a'));
    const two = queue.request('b', input('b'));

    await expect(one.result).resolves.toStrictEqual({
      ok: false,
      reason: 'unsupported',
      message: "Pictures can't be drawn in this browser",
    });
    await expect(two.result).resolves.toMatchObject({ ok: false, reason: 'unsupported' });
  });

  it('counts a drawer that can’t be made as no drawer', async () => {
    const queue = new DrawQueue({
      drawer: () => {
        throw new Error('No workers here.');
      },
    });
    await expect(queue.request('a', input('a')).result).resolves.toMatchObject({
      reason: 'unsupported',
    });
  });

  it('settles a drawing that throws or rejects as failed, and goes on to the next', async () => {
    let calls = 0;
    const queue = new DrawQueue({
      drawer: () => ({
        draw: () => {
          calls += 1;
          if (calls === 1) throw new Error('The context was lost.');
          if (calls === 2) return Promise.reject(new Error('Out of memory.'));
          return Promise.resolve({ ok: true, png: new Blob(['c']) });
        },
      }),
    });

    const one = queue.request('a', input('a'));
    const two = queue.request('b', input('b'));
    const three = queue.request('c', input('c'));

    await expect(one.result).resolves.toStrictEqual({
      ok: false,
      reason: 'failed',
      message: 'The context was lost.',
    });
    await expect(two.result).resolves.toStrictEqual({
      ok: false,
      reason: 'failed',
      message: 'Out of memory.',
    });
    await expect(three.result).resolves.toMatchObject({ ok: true });
  });

  it('settles every frame even when keeping the drawing throws', async () => {
    const queue = new DrawQueue({
      drawer: () => ({ draw: () => Promise.resolve({ ok: true, png: new Blob(['a']) }) }),
      onDrawn: () => {
        throw new Error('The server is away.');
      },
    });
    await expect(queue.request('a', input('a')).result).resolves.toMatchObject({ ok: true });
    await expect(queue.request('b', input('b')).result).resolves.toMatchObject({ ok: true });
  });
});
