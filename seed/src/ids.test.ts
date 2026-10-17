import { createHash } from 'node:crypto';

import { isId, ULID_ALPHABET } from '@journeymapper/model';
import { describe, expect, it } from 'vitest';

import { SEED_EPOCH_MS, seedId } from './ids.js';

/** Reads a run of ULID characters back into a number of bits, most significant first. */
function decodeBits(characters: string): bigint {
  let bits = 0n;
  for (const character of characters) {
    bits = (bits << 5n) | BigInt(ULID_ALPHABET.indexOf(character));
  }
  return bits;
}

describe('SEED_EPOCH_MS', () => {
  it('is 1 October 2026, 00:00 UTC', () => {
    expect(new Date(SEED_EPOCH_MS).toISOString()).toBe('2026-10-01T00:00:00.000Z');
  });
});

describe('seedId', () => {
  it('gives the same id for the same key, every time', () => {
    expect(seedId('stage.access-care')).toBe(seedId('stage.access-care'));
  });

  it('gives a known id for a known key', () => {
    // Worked out apart from seedId: the SHA-256 of 'journeymapper-seed:stage.access-care'
    // starts with 79a89b2c3db54f8b5f22, and the epoch is 1790812800000 ms.
    expect(seedId('stage.access-care')).toBe('01M3TC5H00F6M9PB1XPN7RPQS2');
  });

  it('is a valid id', () => {
    for (const key of ['stage.access-care', 'element.call-the-family', '', 'journey.medicines']) {
      expect(isId(seedId(key))).toBe(true);
    }
  });

  it('holds the epoch in its time part and the key’s hash in its random part', () => {
    const key = 'element.call-the-family';
    const id = seedId(key);
    const digest = createHash('sha256').update(`journeymapper-seed:${key}`).digest();
    expect(decodeBits(id.slice(0, 10))).toBe(BigInt(SEED_EPOCH_MS));
    expect(decodeBits(id.slice(10))).toBe(BigInt(`0x${digest.subarray(0, 10).toString('hex')}`));
  });

  it('gives different ids for different keys', () => {
    const keys = [
      'stage.access-care',
      'stage.cared-for',
      'element.access-care',
      'Stage.access-care',
    ];
    const ids = keys.map((key) => seedId(key));
    expect(new Set(ids).size).toBe(keys.length);
  });
});
