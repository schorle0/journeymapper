import { describe, expect, it } from 'vitest';
import { DEMO_CAST, DEMO_RECIPES } from '../fixtures/reference.js';
import type { SceneInput } from '../recipe/types.js';
import { RecipeError, SAMPLES, drawScene } from './index.js';

// Drawing needs WebGL2, so it is tested end to end in Chromium. In Node, drawScene still refuses
// what it can't draw before it asks for a context, and says so when there's no WebGL2.
const noWebGL = {
  getContext: () => null,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
} as unknown as OffscreenCanvas;

const input: SceneInput = {
  recipe: DEMO_RECIPES['plan'] as SceneInput['recipe'],
  cast: DEMO_CAST,
  framing: 'frame',
};

describe('drawScene', () => {
  it('refuses a recipe the kit cannot draw, with its issues', async () => {
    const bad: SceneInput = { ...input, recipe: { ...input.recipe, setting: { kind: 'garden' } } };
    const error: unknown = await drawScene(noWebGL, bad).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RecipeError);
    expect((error as RecipeError).issues[0]?.path).toBe('setting.kind');
  });

  it('refuses a framing it does not draw', async () => {
    await expect(drawScene(noWebGL, { ...input, framing: 'poster' as 'frame' })).rejects.toThrow(
      'Unknown framing "poster". The kit draws: frame, thumb.',
    );
  });

  it('says so when there is no WebGL2', async () => {
    await expect(drawScene(noWebGL, input)).rejects.toThrow(
      "Pictures can't be drawn here: this browser has no WebGL2.",
    );
  });

  it('accumulates the same number of frames for both outputs', () => {
    expect(SAMPLES).toEqual({ frame: 48, thumb: 48 });
  });
});
