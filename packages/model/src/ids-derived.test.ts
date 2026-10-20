import { describe, expect, it } from 'vitest';

import { derivedId } from './ids-derived.js';
import { isId, ULID_ALPHABET } from './ids.js';

// --- The independent oracle ---------------------------------------------------------------------
//
// The literal ids below were worked out with a separate Python script (int arithmetic, `bytes`
// and `str.encode('utf-8')`, its own Crockford encoder), not with this code. The script first
// checks itself against the published FNV-1a 128-bit vectors: the empty string hashes to the
// offset basis, "a" to d228cb696f1a8caf78912b704e4a8964 and "foobar" to
// 343e1662793c64bf6f0d3597ba446f18.
//
// `referenceDerivedId` below is a second check, written differently from `ids-derived.ts` on
// purpose: it gets UTF-8 from `encodeURIComponent`, hashes with a modulo instead of a mask, and
// encodes with `BigInt.prototype.toString(32)` and an alphabet map instead of a shift loop.

const OFFSET_BASIS = BigInt('0x6c62272e07bb014262b821756295c58d');
const PRIME = BigInt('0x0000000001000000000000000000013B');
const TWO_TO_128 = 2n ** 128n;
const JS_BASE32 = '0123456789abcdefghijklmnopqrstuv';

function utf8ViaUri(key: string): number[] {
  const encoded = encodeURIComponent(key);
  const bytes: number[] = [];
  for (let index = 0; index < encoded.length; index += 1) {
    if (encoded.charAt(index) === '%') {
      bytes.push(Number.parseInt(encoded.slice(index + 1, index + 3), 16));
      index += 2;
    } else {
      bytes.push(encoded.charCodeAt(index));
    }
  }
  return bytes;
}

function referenceDerivedId(key: string): string {
  let hash = OFFSET_BASIS;
  for (const byte of utf8ViaUri(key)) {
    hash = ((hash ^ BigInt(byte)) * PRIME) % TWO_TO_128;
  }
  // The first 10 of the 16 big-endian bytes are the first 20 hex digits.
  const first10Bytes = BigInt(`0x${hash.toString(16).padStart(32, '0').slice(0, 20)}`);
  return first10Bytes
    .toString(32)
    .padStart(26, '0')
    .split('')
    .map((char) => ULID_ALPHABET.charAt(JS_BASE32.indexOf(char)))
    .join('');
}

// A small seeded generator (mulberry32), so the "random" keys are the same on every run.
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// One to four UTF-8 bytes per character: ASCII, Latin-1, the Euro sign, CJK and emoji.
const POOL = [
  ...['a', 'b', 'c', 'X', 'Y', 'Z', '0', '1', '9', ' ', ':', '_', '-', '.'],
  ...['ø', 'é', '€', '日', '本', '語', '🙂', '🧭'],
];

function randomKey(next: () => number): string {
  const length = Math.floor(next() * 40);
  return Array.from({ length }, () => POOL[Math.floor(next() * POOL.length)] ?? '').join('');
}

// --- Tests --------------------------------------------------------------------------------------

describe('derivedId', () => {
  it('is stable: two keys have known ids (worked out with the independent Python script)', () => {
    expect(derivedId('gap:01HZZZ00000000000000000011:missing:01HZZZ00000000000000000030')).toBe(
      '00000000001JDXK2A6DSP0619C',
    );
    expect(derivedId('ghost:01HZZZ00000000000000000030')).toBe('0000000000X3EPQG69RJ8KX3GG');
  });

  it('matches the Python script on the published FNV-1a vectors and the empty key', () => {
    expect(derivedId('')).toBe('0000000000DHH2EBG7QC0M4RNR');
    expect(derivedId('a')).toBe('0000000000T8MCPTBF3A6AYY4H');
    expect(derivedId('foobar')).toBe('00000000006GZ1CRKS7HJBYVRD');
  });

  it('gives the same id every time it is asked', () => {
    const key = 'gap:01HZZZ00000000000000000011:differs:01HZZZ00000000000000000030';
    expect(derivedId(key)).toBe(derivedId(key));
  });

  it('makes ids that pass isId, with a zero time part', () => {
    for (const key of ['', 'a', 'ghost:x', 'Smørrebrød', '🙂', 'a'.repeat(5000)]) {
      const id = derivedId(key);
      expect(isId(id)).toBe(true);
      expect(id).toHaveLength(26);
      expect(id.startsWith('0000000000')).toBe(true);
    }
  });

  it('handles non-ASCII keys as UTF-8', () => {
    // 'ø' is two bytes in UTF-8, so these are not the same key as 'o' or 'oe'.
    expect(derivedId('Smørrebrød')).toBe('000000000058P352NKMBCG88EK');
    expect(derivedId('🙂 emoji')).toBe('00000000006W5VS2CB1G9GA0WD');
    expect(derivedId('Smørrebrød')).not.toBe(derivedId('Smorrebrod'));
    expect(derivedId('Smørrebrød')).not.toBe(derivedId('Smoerrebroed'));
  });

  it('treats a lone surrogate like U+FFFD, as UTF-8 encoders do', () => {
    expect(derivedId('\ud800')).toBe(derivedId('�'));
    expect(derivedId('a\udc00b')).toBe(derivedId('a�b'));
    expect(isId(derivedId('\ud83d'))).toBe(true);
  });

  it('agrees with the independently written reference on 2,000 seeded keys', () => {
    const next = seededRandom(20261020);
    for (let run = 0; run < 2000; run += 1) {
      const key = randomKey(next);
      expect(derivedId(key)).toBe(referenceDerivedId(key));
    }
  });

  it('gives 10,000 distinct keys 10,000 distinct ids', () => {
    const ids = new Set<string>();
    for (let index = 0; index < 10_000; index += 1) {
      ids.add(derivedId(`gap:01HZZZ00000000000000000011:missing:${index}`));
    }
    expect(ids.size).toBe(10_000);
  });

  it('tells similar keys apart', () => {
    const base = 'gap:J:missing:E1';
    const ids = new Set([
      derivedId(base),
      derivedId(`${base} `),
      derivedId(` ${base}`),
      derivedId(base.toUpperCase()),
      derivedId('gap:J:moved:E1'),
      derivedId('gap:J:missing:E2'),
    ]);
    expect(ids.size).toBe(6);
  });
});
