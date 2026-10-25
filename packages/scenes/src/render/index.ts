// @journeymapper/scenes/render: the picture kit's drawing half, for the browser (a page or a
// worker). It builds a recipe's scene with three and draws it with the kit's soft accumulated
// lighting into a canvas with WebGL2 (VISUAL-CONTRACT 3.1, 3.4).
import * as THREE from 'three';
import { RecipeError } from '../recipe/errors.js';
import type { SceneInput } from '../recipe/types.js';
import { validateRecipe } from '../recipe/validate.js';
import { OUTPUTS } from '../recipe/vocabulary.js';
import { buildScene, cameraFraming } from './scene.js';
import { renderSoft } from './soft.js';

export { RecipeError } from '../recipe/errors.js';

/** Frames accumulated for each output. Changing them changes drawings, so it moves KIT_VERSION. */
export const SAMPLES = { frame: 48, thumb: 48 } as const;

type DrawCanvas = HTMLCanvasElement | OffscreenCanvas;

// One renderer per canvas, kept for its next drawing: compiled shaders are reused, and three
// keeps track of the context's state. Nothing else carries over: each drawing makes its own
// materials, geometry, lights and render targets (base.ts `resetShared`, soft.ts), so a drawing is
// the one a fresh page would make.
const renderers = new WeakMap<DrawCanvas, THREE.WebGLRenderer>();

function rendererFor(canvas: DrawCanvas): THREE.WebGLRenderer {
  const known = renderers.get(canvas);
  if (known && !known.getContext().isContextLost()) return known;
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      preserveDrawingBuffer: true,
    });
  } catch (cause) {
    throw new Error("Pictures can't be drawn here: this browser has no WebGL2.", { cause });
  }
  renderer.setPixelRatio(1);
  renderers.set(canvas, renderer);
  return renderer;
}

/**
 * Draw a recipe into a canvas: `frame` at 832 × 480 (the recipe's framing, close by default) or
 * `thumb` at 192 × 192 (the kit's square framing), on a white backdrop. The canvas is resized to
 * the output and keeps the drawing until the next one. When `expression` is given, the recipe's
 * subject (or first person) takes it unless the recipe sets that person's own. Deterministic: the
 * same input gives the same pixels on the same machine, whatever was drawn before, on this canvas
 * or another; the pixels are those of the same input drawn first in a fresh page. Rejects with a
 * RecipeError when the kit can't draw the recipe, and with an Error when the browser has no WebGL2.
 *
 * The kit keeps a WebGL context and renderer for each canvas it draws into, so reuse one canvas for
 * one drawing after another (read each out first, with toBlob or convertToBlob): browsers allow
 * only about 16 live WebGL contexts and drop the oldest beyond that.
 */
export function drawScene(canvas: DrawCanvas, input: SceneInput): Promise<void> {
  try {
    const issues = validateRecipe(input.recipe, input.cast);
    if (issues.length) throw new RecipeError(issues);
    const output = (OUTPUTS as Partial<Record<string, { width: number; height: number }>>)[
      input.framing
    ];
    if (!output)
      throw new RangeError(`Unknown framing "${input.framing}". The kit draws: frame, thumb.`);
    const renderer = rendererFor(canvas);
    const built = buildScene(input.recipe, input.cast, {
      width: output.width,
      height: output.height,
      framing: cameraFraming(input.framing, input.recipe.framing),
      ...(input.expression !== undefined ? { expression: input.expression } : {}),
    });
    try {
      renderSoft(renderer, built, {
        width: output.width,
        height: output.height,
        samples: SAMPLES[input.framing],
      });
    } finally {
      built.dispose();
    }
    return Promise.resolve();
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}
