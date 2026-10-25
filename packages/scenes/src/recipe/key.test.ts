import { describe, expect, it } from 'vitest';
import { DEMO_CAST, DEMO_RECIPES } from '../fixtures/reference.js';
import { renderKey, renderKeyMaterial, sha256Hex, stableStringify } from './key.js';
import type { CastMember, SceneInput, SceneRecipe } from './types.js';
import { KIT_VERSION } from './types.js';

/** The same value with every object's keys in reverse order. */
function reversed(x: unknown): unknown {
  if (Array.isArray(x)) return (x as unknown[]).map(reversed);
  if (x && typeof x === 'object') {
    return Object.fromEntries(
      Object.entries(x as Record<string, unknown>)
        .reverse()
        .map(([k, v]) => [k, reversed(v)]),
    );
  }
  return x;
}

// Grace alone in her kitchen, with no expression of her own, so the step's feeling shows.
const recipe: SceneRecipe = {
  v: 1,
  frame: 'routines',
  setting: { kind: 'kitchen', light: 'morning' },
  people: [
    {
      who: 'grace',
      at: 'side-table.behind',
      action: 'water',
      toward: 'side-table.top',
      holds: ['walking-stick'],
    },
  ],
  props: [{ kind: 'plant', on: 'side-table.top' }],
};
const input: SceneInput = { recipe, cast: DEMO_CAST, expression: 'content', framing: 'frame' };
const grace = (cast: readonly CastMember[]) => cast.find((m) => m.id === 'grace');

describe('stableStringify', () => {
  it('sorts keys at every depth and leaves out undefined', () => {
    expect(
      stableStringify({ b: 1, a: { d: [1, { f: 2, e: undefined }], c: 'x' }, z: undefined }),
    ).toBe('{"a":{"c":"x","d":[1,{"f":2}]},"b":1}');
  });

  it('writes undefined in a list as null, as JSON does', () => {
    expect(stableStringify([1, undefined, null])).toBe('[1,null,null]');
  });

  it('writes numbers as JSON does', () => {
    expect(stableStringify([0.1, -0, 1e21, Number.NaN, Number.POSITIVE_INFINITY])).toBe(
      '[0.1,0,1e+21,null,null]',
    );
  });

  it('refuses what JSON cannot hold', () => {
    expect(() => stableStringify(1n)).toThrow(TypeError);
  });
});

describe('sha256Hex', () => {
  it('is SHA-256 in lower-case hex', async () => {
    expect(await sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(await sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });

  it('reads text as UTF-8', async () => {
    // "é", "€" and "😀" are two, three and four bytes; a lone surrogate becomes U+FFFD
    expect(await sha256Hex('é€😀')).toBe(await nodeSha('é€😀'));
    expect(await sha256Hex('a\ud800b')).toBe(await nodeSha('a�b'));
    expect(await sha256Hex('a\udc00b')).toBe(await nodeSha('a�b'));
  });
});

/** SHA-256 by WebCrypto and the platform's own encoder, to check the kit's encoder. */
async function nodeSha(text: string): Promise<string> {
  const subtle = (
    globalThis as { crypto: { subtle: { digest(a: string, d: Uint8Array): Promise<ArrayBuffer> } } }
  ).crypto.subtle;
  const Encoder = (
    globalThis as unknown as { TextEncoder: new () => { encode(s: string): Uint8Array } }
  ).TextEncoder;
  const digest = new Uint8Array(await subtle.digest('SHA-256', new Encoder().encode(text)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

describe('renderKey', () => {
  it('is 64 lower-case hex characters', async () => {
    expect(await renderKey(input)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('hashes the recipe, the looks it names, the expression applied, the framing, the size and the kit', () => {
    expect(renderKeyMaterial(input)).toEqual({
      kit: KIT_VERSION,
      framing: 'frame',
      size: [832, 480],
      recipe,
      cast: { grace: grace(DEMO_CAST)?.look },
      expression: 'content',
    });
    expect(renderKeyMaterial({ ...input, framing: 'thumb' })['size']).toEqual([192, 192]);
  });

  it('is stable across key order, cast order and copies', async () => {
    const key = await renderKey(input);
    const shuffled: SceneInput = {
      framing: 'frame',
      expression: 'content',
      cast: [...DEMO_CAST].reverse().map((m) => reversed(m) as CastMember),
      recipe: reversed(structuredClone(recipe)) as SceneRecipe,
    };
    expect(JSON.stringify(shuffled.recipe)).not.toBe(JSON.stringify(recipe));
    expect(await renderKey(shuffled)).toBe(key);
    expect(await renderKey(structuredClone(input))).toBe(key);
  });

  it('changes with each input', async () => {
    const key = await renderKey(input);
    const changed: SceneInput[] = [
      { ...input, recipe: { ...recipe, setting: { kind: 'kitchen', light: 'evening' } } },
      { ...input, recipe: { ...recipe, frame: 'routines-2' } },
      {
        ...input,
        cast: DEMO_CAST.map((m) =>
          m.id === 'grace' ? { ...m, look: { ...m.look, skin: '#F1C27D' } } : m,
        ),
      },
      { ...input, expression: 'happy' },
      { recipe, cast: DEMO_CAST, framing: 'frame' },
      { ...input, framing: 'thumb' },
    ];
    const keys = await Promise.all(changed.map(renderKey));
    for (const k of keys) expect(k).not.toBe(key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('holds the kit version, so a new kit never reuses an old drawing', () => {
    expect(stableStringify(renderKeyMaterial(input))).toContain(`"kit":"${KIT_VERSION}"`);
  });

  it('ignores what does not change the drawing', async () => {
    const key = await renderKey(input);
    // members the recipe doesn't name, and the names and roles of those it does
    const others = DEMO_CAST.map((m) =>
      m.id === 'tom' ? { ...m, look: { ...m.look, skin: '#FFFFFF' } } : m,
    );
    const renamed = DEMO_CAST.map((m) =>
      m.id === 'grace' ? { ...m, name: 'Gracie', role: 'Neighbour' } : m,
    );
    expect(await renderKey({ ...input, cast: others })).toBe(key);
    expect(await renderKey({ ...input, cast: renamed })).toBe(key);
    // a feeling no one takes: the recipe sets everyone's expression
    const plan = {
      recipe: DEMO_RECIPES['plan'] as SceneRecipe,
      cast: DEMO_CAST,
      framing: 'frame',
    } as const;
    expect(await renderKey({ ...plan, expression: 'upset' })).toBe(await renderKey(plan));
  });

  it('refuses a framing the kit does not draw', () => {
    expect(() => renderKeyMaterial({ ...input, framing: 'poster' as 'frame' })).toThrow(
      'Unknown framing "poster". The kit draws: frame, thumb.',
    );
  });

  it('hashes a recipe that is not drawable too, without failing', async () => {
    const odd = {
      recipe: { v: 1, people: 'x' } as unknown as SceneRecipe,
      cast: DEMO_CAST,
      framing: 'thumb',
    } as const;
    expect(await renderKey(odd)).toMatch(/^[0-9a-f]{64}$/);
  });
});
