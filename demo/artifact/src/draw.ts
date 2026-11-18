import type { SceneInput } from '@journeymapper/scenes/recipe';

import { isDrawReply } from '../../../apps/web/src/pictures/protocol';

// Drawing a scene in the page (demo/artifact/README.md). The app's own drawing worker,
// apps/web/src/pictures/draw.worker.ts, is bundled with the picture kit's render half and three
// into one script, which build.mjs puts in the page as text (`#jm-draw-worker`). Here it starts
// from a blob URL, draws on an OffscreenCanvas with WebGL2 one scene at a time, and answers with a
// PNG. Nothing is fetched. A browser without workers, OffscreenCanvas or WebGL2 gets a rejection,
// which the page turns into one quiet line.

/** How long one drawing may take: SwiftShader, with no GPU, takes up to half a minute. */
const DRAW_LIMIT_MS = 120_000;

let worker: Worker | null | undefined;
const waiting = new Map<number, { resolve: (png: Blob) => void; reject: (error: Error) => void }>();
let nextId = 1;

function fail(message: string): Error {
  return new Error(message);
}

/** The drawing worker, started once; `null` when this browser can't run it. */
function drawingWorker(): Worker | null {
  if (worker !== undefined) {
    return worker;
  }
  worker = null;
  const source = document.getElementById('jm-draw-worker')?.textContent ?? '';
  if (
    source.trim() === '' ||
    typeof Worker === 'undefined' ||
    typeof OffscreenCanvas === 'undefined'
  ) {
    return null;
  }
  try {
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    const started = new Worker(url);
    started.addEventListener('message', (event: MessageEvent<unknown>) => {
      const reply = event.data;
      if (!isDrawReply(reply)) {
        return;
      }
      const waiter = waiting.get(reply.id);
      waiting.delete(reply.id);
      if (reply.ok) {
        waiter?.resolve(reply.png);
      } else {
        waiter?.reject(fail(reply.message));
      }
    });
    started.addEventListener('error', (event) => {
      // A worker that failed to start, or threw at the top level, answers nothing more.
      event.preventDefault();
      for (const waiter of waiting.values()) {
        waiter.reject(fail('The drawing worker stopped.'));
      }
      waiting.clear();
      worker = null;
    });
    worker = started;
  } catch {
    worker = null;
  }
  return worker;
}

/** Draws a scene as a PNG. Rejects when it can't: no worker, no WebGL2, a refusal or a timeout. */
export function drawPicture(input: SceneInput): Promise<Blob> {
  const drawer = drawingWorker();
  if (drawer === null) {
    return Promise.reject(fail("Pictures can't be drawn in this browser."));
  }
  const id = nextId;
  nextId += 1;
  return new Promise<Blob>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      waiting.delete(id);
      reject(fail('The drawing took too long.'));
    }, DRAW_LIMIT_MS);
    waiting.set(id, {
      resolve: (png) => {
        window.clearTimeout(timer);
        resolve(png);
      },
      reject: (error) => {
        window.clearTimeout(timer);
        reject(error);
      },
    });
    // The input is plain JSON, so it crosses to the worker as it is.
    drawer.postMessage({ id, input });
  });
}
