import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createIdFactory,
  encodeUlid,
  isId,
  LOCAL_USER,
  LOCAL_USER_ID,
  newId,
  ULID_ALPHABET,
  ULID_REGEX,
} from './ids.js';

// The time and random parts of the id in the ULID spec's example, 01ARYZ6S41TSV4RRFFQ69G5FAV.
const SPEC_TIME_MS = 1469918176385;
const SPEC_TIME_PART = '01ARYZ6S41';
const MAX_TIME_MS = 2 ** 48 - 1;

const zeros = new Uint8Array(10);
const allOnes = new Uint8Array(10).fill(0xff);

// A small seeded generator (mulberry32), so the "random" inputs are the same on every run.
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomBytes(next: () => number, count: number): Uint8Array {
  return Uint8Array.from({ length: count }, () => Math.floor(next() * 256));
}

function randomTimeMs(next: () => number): number {
  // 16 high bits and 32 low bits make a 48-bit integer.
  return Math.floor(next() * 65536) * 4294967296 + Math.floor(next() * 4294967296);
}

// An independent decoder: reads the characters back into one number, then splits it.
function decodeUlid(id: string): { timeMs: number; random: Uint8Array } {
  let bits = 0n;
  for (const char of id) {
    const value = ULID_ALPHABET.indexOf(char);
    if (value < 0) {
      throw new Error(`Not a ULID character: ${char}`);
    }
    bits = (bits << 5n) | BigInt(value);
  }
  const randomBits = bits & ((1n << 80n) - 1n);
  const random = new Uint8Array(10);
  for (let index = 0; index < 10; index += 1) {
    random[index] = Number((randomBits >> BigInt(8 * (9 - index))) & 0xffn);
  }
  return { timeMs: Number(bits >> 80n), random };
}

describe('encodeUlid', () => {
  it('encodes the spec example time and zero randomness', () => {
    const id = encodeUlid(SPEC_TIME_MS, zeros);
    expect(id.startsWith(SPEC_TIME_PART)).toBe(true);
    expect(id.endsWith('0000000000000000')).toBe(true);
    expect(id).toHaveLength(26);
  });

  it('encodes the smallest and largest values', () => {
    expect(encodeUlid(0, zeros)).toBe('00000000000000000000000000');
    expect(encodeUlid(MAX_TIME_MS, allOnes)).toBe('7ZZZZZZZZZZZZZZZZZZZZZZZZZ');
  });

  it('puts the time first and the randomness last', () => {
    expect(encodeUlid(SPEC_TIME_MS, allOnes)).toBe('01ARYZ6S41ZZZZZZZZZZZZZZZZ');
    expect(encodeUlid(SPEC_TIME_MS, Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]))).toBe(
      '01ARYZ6S41000G40R40M30E209',
    );
    expect(encodeUlid(SPEC_TIME_MS + 1, new Uint8Array(10).fill(1))).toBe(
      '01ARYZ6S42040G2081040G2081',
    );
    expect(
      encodeUlid(1700000000000, Uint8Array.from([0xde, 0xad, 0xbe, 0xef, 0, 1, 2, 3, 4, 5])),
    ).toBe('01HF7YAT00VTPVXVR004106105');
  });

  it('round-trips random times and bytes', () => {
    const next = seededRandom(20261017);
    for (let run = 0; run < 300; run += 1) {
      const timeMs = randomTimeMs(next);
      const random = randomBytes(next, 10);
      const id = encodeUlid(timeMs, random);
      expect(id).toMatch(ULID_REGEX);
      expect(decodeUlid(id)).toEqual({ timeMs, random });
    }
  });

  it('sorts as a plain string in time order', () => {
    const next = seededRandom(7);
    const times: number[] = [];
    let timeMs = 0;
    for (let index = 0; index < 100; index += 1) {
      // Steps from 1 ms up to about 10^12 ms, so neighbours differ in anything from the last
      // time character to the first.
      timeMs += 1 + Math.floor(next() * 10 ** Math.floor(next() * 13));
      times.push(timeMs);
    }
    expect(times).toHaveLength(100);
    expect(times.at(-1)).toBeLessThanOrEqual(MAX_TIME_MS);
    // Random parts are unrelated to the order, so only the time can decide it.
    const ids = times.map((time) => encodeUlid(time, randomBytes(next, 10)));
    expect(ids.toSorted()).toEqual(ids);
  });

  it('sorts ids made in the same millisecond by their randomness', () => {
    const low = encodeUlid(SPEC_TIME_MS, Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 1]));
    const high = encodeUlid(SPEC_TIME_MS, Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0, 1, 0]));
    expect(low < high).toBe(true);
  });

  it('throws a RangeError for a time that is not a whole number from 0 to 2^48 - 1', () => {
    for (const timeMs of [-1, 2 ** 48, 1.5, Number.NaN, Infinity, -Infinity, 2 ** 53]) {
      expect(() => encodeUlid(timeMs, zeros)).toThrow(RangeError);
    }
    expect(() => encodeUlid(-1, zeros)).toThrow(/whole number of milliseconds/);
  });

  it('throws a RangeError unless the randomness is exactly 10 bytes', () => {
    expect(() => encodeUlid(0, new Uint8Array(9))).toThrow(RangeError);
    expect(() => encodeUlid(0, new Uint8Array(11))).toThrow(RangeError);
    expect(() => encodeUlid(0, new Uint8Array(0))).toThrow(RangeError);
    expect(() => encodeUlid(0, new Uint8Array(9))).toThrow(/exactly 10 bytes/);
  });
});

describe('createIdFactory', () => {
  it('makes ids from the injected clock and random source', () => {
    const scripted = [
      new Uint8Array(10),
      Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]),
      new Uint8Array(10).fill(0xff),
    ];
    const byteCounts: number[] = [];
    let calls = 0;
    const nextId = createIdFactory({
      now: () => SPEC_TIME_MS,
      random: (byteCount) => {
        byteCounts.push(byteCount);
        const bytes = scripted[calls];
        calls += 1;
        if (bytes === undefined) {
          throw new Error('The scripted random source ran out.');
        }
        return bytes;
      },
    });

    expect(nextId()).toBe('01ARYZ6S410000000000000000');
    expect(nextId()).toBe('01ARYZ6S41000G40R40M30E209');
    expect(nextId()).toBe('01ARYZ6S41ZZZZZZZZZZZZZZZZ');
    expect(byteCounts).toEqual([10, 10, 10]);
  });

  it('reads the clock on every call and keeps no counter', () => {
    let time = SPEC_TIME_MS;
    const nextId = createIdFactory({
      now: () => time,
      random: () => new Uint8Array(10).fill(1),
    });

    const first = nextId();
    const sameMillisecond = nextId();
    time += 1;
    const next = nextId();

    expect(sameMillisecond).toBe(first);
    expect(first).toBe('01ARYZ6S41040G2081040G2081');
    expect(next).toBe('01ARYZ6S42040G2081040G2081');
  });
});

describe('newId', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('makes ids that pass isId, and does not repeat', () => {
    const ids = new Set<string>();
    for (let index = 0; index < 1000; index += 1) {
      const id = newId();
      expect(isId(id)).toBe(true);
      ids.add(id);
    }
    expect(ids.size).toBe(1000);
  });

  it('uses the current time for the time part', () => {
    vi.useFakeTimers();
    vi.setSystemTime(SPEC_TIME_MS);
    expect(newId().startsWith(SPEC_TIME_PART)).toBe(true);
  });

  it('throws a plain error when there is no secure random source', () => {
    vi.stubGlobal('crypto', undefined);
    expect(() => newId()).toThrow(Error);
    expect(() => newId()).toThrow(/no secure random source/i);
  });
});

describe('isId', () => {
  it('accepts a well-formed id', () => {
    expect(isId('01ARYZ6S41TSV4RRFFQ69G5FAV')).toBe(true);
    expect(isId('7ZZZZZZZZZZZZZZZZZZZZZZZZZ')).toBe(true);
    expect(isId('00000000000000000000000000')).toBe(true);
  });

  it('rejects anything that is not a string', () => {
    for (const value of [undefined, null, 42, true, {}, [], ['01ARYZ6S41TSV4RRFFQ69G5FAV']]) {
      expect(isId(value)).toBe(false);
    }
    expect(isId(Symbol('id'))).toBe(false);
    expect(isId(10n)).toBe(false);
  });

  it('rejects lower case', () => {
    expect(isId('01aryz6s41tsv4rrffq69g5fav')).toBe(false);
    expect(isId('01ARYZ6S41TSV4RRFFQ69G5FAv')).toBe(false);
  });

  it('rejects the wrong length', () => {
    expect(isId('')).toBe(false);
    expect(isId('01ARYZ6S41TSV4RRFFQ69G5FA')).toBe(false);
    expect(isId('01ARYZ6S41TSV4RRFFQ69G5FAVV')).toBe(false);
  });

  it('rejects a first character above 7', () => {
    expect(isId('81ARYZ6S41TSV4RRFFQ69G5FAV')).toBe(false);
    expect(isId('ZZZZZZZZZZZZZZZZZZZZZZZZZZ')).toBe(false);
  });

  it('rejects the letters I, L, O and U', () => {
    const base = '01ARYZ6S41TSV4RRFFQ69G5FAV';
    for (const letter of ['I', 'L', 'O', 'U']) {
      expect(isId(letter + base.slice(1))).toBe(false);
      expect(isId(base.slice(0, 12) + letter + base.slice(13))).toBe(false);
      expect(isId(base.slice(0, 25) + letter)).toBe(false);
    }
  });

  it('rejects ids with surrounding whitespace or line breaks', () => {
    expect(isId(' 01ARYZ6S41TSV4RRFFQ69G5FAV')).toBe(false);
    expect(isId('01ARYZ6S41TSV4RRFFQ69G5FAV\n')).toBe(false);
  });
});

describe('LOCAL_USER', () => {
  it('has an id that passes isId', () => {
    expect(isId(LOCAL_USER_ID)).toBe(true);
    expect(LOCAL_USER_ID).toBe('00000000000000000000000001');
  });

  it('is the single local person', () => {
    expect(LOCAL_USER).toEqual({ kind: 'person', userId: LOCAL_USER_ID });
  });
});
