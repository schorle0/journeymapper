// The render key: the SHA-256, in lower-case hex, of a stable serialisation of everything that
// changes a drawing (B90): the recipe, the looks of the cast members it names, the expression the
// drawing applies, the framing, the size and the kit's version.
import { appliedExpression } from './expression.js';
import type { SceneInput } from './types.js';
import { KIT_VERSION } from './types.js';
import { OUTPUTS } from './vocabulary.js';

/**
 * JSON with every object's keys sorted and undefined values left out, so the same value always
 * gives the same text however it was built. Inside an array, undefined is written as null, as
 * JSON.stringify writes it.
 */
export function stableStringify(value: unknown): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return JSON.stringify(value);
    case 'number':
      return Number.isFinite(value) ? JSON.stringify(value) : 'null';
    case 'object': {
      if (Array.isArray(value)) {
        const items: unknown[] = value;
        return `[${items.map((x) => (x === undefined ? 'null' : stableStringify(x))).join(',')}]`;
      }
      const record = value as Record<string, unknown>;
      const parts: string[] = [];
      for (const k of Object.keys(record).sort()) {
        const v = record[k];
        if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
        parts.push(`${JSON.stringify(k)}:${stableStringify(v)}`);
      }
      return `{${parts.join(',')}}`;
    }
    default:
      throw new TypeError(`A render key can't hold a ${typeof value}.`);
  }
}

/** UTF-8 bytes of a string; a lone surrogate becomes U+FFFD, as TextEncoder writes it. */
function utf8(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (next - 0xdc00);
        i++;
      } else {
        c = 0xfffd;
      }
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      c = 0xfffd;
    }
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else if (c < 0x10000) bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    else
      bytes.push(
        0xf0 | (c >> 18),
        0x80 | ((c >> 12) & 0x3f),
        0x80 | ((c >> 6) & 0x3f),
        0x80 | (c & 0x3f),
      );
  }
  return Uint8Array.from(bytes);
}

interface SubtleLike {
  digest(algorithm: 'SHA-256', data: Uint8Array): Promise<ArrayBuffer>;
}

/** SHA-256 of a string, in lower-case hex, through WebCrypto (browsers, workers and Node). */
export async function sha256Hex(text: string): Promise<string> {
  const subtle = (globalThis as { crypto?: { subtle?: SubtleLike } }).crypto?.subtle;
  if (!subtle) throw new Error('A render key needs WebCrypto (globalThis.crypto.subtle).');
  const digest = new Uint8Array(await subtle.digest('SHA-256', utf8(text)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/** What the key hashes, before serialisation. */
export function renderKeyMaterial(input: SceneInput): Record<string, unknown> {
  const output = (OUTPUTS as Partial<Record<string, { width: number; height: number }>>)[
    input.framing
  ];
  if (!output)
    throw new RangeError(`Unknown framing "${input.framing}". The kit draws: frame, thumb.`);
  const recipe: unknown = input.recipe;
  // the looks of the cast members the recipe names; their names and roles don't change a drawing
  const looks: Record<string, unknown> = {};
  const people: unknown = isRecord(recipe) ? recipe['people'] : undefined;
  if (Array.isArray(people)) {
    for (const person of people as unknown[]) {
      const who = isRecord(person) ? person['who'] : undefined;
      const member = input.cast.find((m) => m.id === who);
      if (member) looks[member.id] = member.look;
    }
  }
  return {
    kit: KIT_VERSION,
    framing: input.framing,
    size: [output.width, output.height],
    recipe,
    cast: looks,
    expression: appliedExpression(recipe, input.expression),
  };
}

/** The render key of a drawing: SHA-256 (lower-case hex) of its stable serialisation. */
export async function renderKey(input: SceneInput): Promise<string> {
  return sha256Hex(stableStringify(renderKeyMaterial(input)));
}
