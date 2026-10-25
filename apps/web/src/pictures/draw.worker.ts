import { drawScene, RecipeError } from '@journeymapper/scenes/render';

import type { DrawReply } from './protocol';
import { isDrawRequest, UNSUPPORTED_MESSAGE } from './protocol';

// The drawing worker (VISUAL-CONTRACT 5.4): one `OffscreenCanvas`, kept for every drawing, since
// browsers allow only about 16 WebGL contexts and the kit keeps one renderer per canvas. It draws
// one scene at a time with the kit's `drawScene` and answers with a PNG. `three` comes bundled
// with the app, so nothing is fetched from anywhere.

/** The parts of the worker's global scope this file uses. The app's types are the page's. */
interface WorkerScope {
  addEventListener: (type: 'message', listener: (event: MessageEvent<unknown>) => void) => void;
  postMessage: (message: DrawReply) => void;
}

const scope = self as unknown as WorkerScope;

let canvas: OffscreenCanvas | null = null;
let webgl2: boolean | null = null;

/**
 * Whether this worker can draw: it has `OffscreenCanvas` and WebGL2. Asked once, on a canvas of
 * its own, so the drawing canvas's context is made by the kit with the settings it needs.
 */
function canDraw(): boolean {
  if (webgl2 === null) {
    try {
      const probe = new OffscreenCanvas(1, 1);
      const context = probe.getContext('webgl2');
      webgl2 = context !== null;
      context?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      webgl2 = false;
    }
  }
  return webgl2;
}

async function draw(id: number, input: Parameters<typeof drawScene>[1]): Promise<DrawReply> {
  if (!canDraw()) {
    return { id, ok: false, reason: 'unsupported', message: UNSUPPORTED_MESSAGE };
  }
  try {
    canvas ??= new OffscreenCanvas(1, 1);
    await drawScene(canvas, input);
    const png = await canvas.convertToBlob({ type: 'image/png' });
    return { id, ok: true, png };
  } catch (error) {
    if (error instanceof RecipeError) {
      return { id, ok: false, reason: 'refused', message: error.message };
    }
    return {
      id,
      ok: false,
      reason: 'failed',
      message: error instanceof Error ? error.message : 'The picture could not be drawn.',
    };
  }
}

// One drawing after another, in the order they arrive, even if the page sent two at once.
let last: Promise<void> = Promise.resolve();

scope.addEventListener('message', (event) => {
  const request = event.data;
  if (!isDrawRequest(request)) {
    return;
  }
  last = last.then(async () => {
    scope.postMessage(await draw(request.id, request.input));
  });
});
