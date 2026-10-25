import type { SceneInput } from '@journeymapper/scenes/recipe';

import type { DrawOutcome } from './protocol';
import { isDrawReply } from './protocol';
import type { Drawer } from './queue';

// The page's side of the drawing worker (VISUAL-CONTRACT 5.4). The worker is a module of the app,
// which Vite bundles with `three` inside it, so it loads from the app's own origin.

const STOPPED = 'The drawing worker stopped. Reload the page to draw pictures again.';

/**
 * A drawer that hands each scene to one Web Worker, or `null` when this browser has no workers or
 * no `OffscreenCanvas`, so it can't draw pictures at all. Whether it has WebGL2 the worker finds
 * out for itself, and answers `unsupported` when it hasn't.
 */
export function createWorkerDrawer(): Drawer | null {
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') {
    return null;
  }
  let worker: Worker;
  try {
    worker = new Worker(new URL('./draw.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
  const waiting = new Map<number, (outcome: DrawOutcome) => void>();
  let nextId = 1;
  let stopped = false;

  worker.addEventListener('message', (event: MessageEvent<unknown>) => {
    const reply = event.data;
    if (!isDrawReply(reply)) {
      return;
    }
    const answer = waiting.get(reply.id);
    waiting.delete(reply.id);
    answer?.(
      reply.ok
        ? { ok: true, png: reply.png }
        : { ok: false, reason: reply.reason, message: reply.message },
    );
  });
  worker.addEventListener('error', (event) => {
    // A worker that failed to start or threw at the top level answers nothing more.
    event.preventDefault();
    stopped = true;
    for (const answer of waiting.values()) {
      answer({ ok: false, reason: 'failed', message: STOPPED });
    }
    waiting.clear();
  });

  return {
    draw: (input: SceneInput) =>
      new Promise<DrawOutcome>((resolve) => {
        if (stopped) {
          resolve({ ok: false, reason: 'failed', message: STOPPED });
          return;
        }
        const id = nextId;
        nextId += 1;
        waiting.set(id, resolve);
        worker.postMessage({ id, input });
      }),
  };
}
