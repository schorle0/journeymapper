import { describe, expect, it, vi } from 'vitest';

// The recipe half must load without three: the server, the MCP server and the model import it.
vi.mock('three', () => {
  throw new Error('The recipe half imported three.');
});
vi.mock('three/addons/geometries/RoundedBoxGeometry.js', () => {
  throw new Error('The recipe half imported three.');
});

describe('@journeymapper/scenes/recipe', () => {
  it('loads and works without three', async () => {
    const recipe = await import('./index.js');
    expect(recipe.KIT_VERSION).toBe('1.2.0');
    expect(recipe.describeKit().kit).toBe('1.2.0');
    expect(recipe.validateRecipe({ v: 1, setting: { kind: 'stage' }, people: [] }, [])).toEqual([]);
    expect(
      await recipe.renderKey({
        recipe: { v: 1, setting: { kind: 'stage' }, people: [] },
        cast: [],
        framing: 'thumb',
      }),
    ).toMatch(/^[0-9a-f]{64}$/);
    expect(recipe.expressionFor(-2)).toBe('upset');
  });

  it('really would fail if it imported three', async () => {
    await expect(import('../render/scene.js')).rejects.toThrow();
  });
});
