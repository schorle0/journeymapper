import { encodeUlid } from './ids.js';
import type { Id } from './types.js';

// Ids that come from a key rather than from a clock and a random source (BRANCH-CONTRACT 2.3).
// The same key always gives the same id, so a gap or a ghost keeps its id from one computation to
// the next. Pure: no clock, no randomness, no I/O.

// 128-bit FNV-1a: start from the offset basis; for each byte, XOR it in, then multiply by the
// prime, modulo 2^128.
const FNV_OFFSET_BASIS = 0x6c62272e07bb014262b821756295c58dn;
const FNV_PRIME = 0x0000000001000000000000000000013bn;
const HASH_BITS = 128n;
const HASH_MASK = (1n << HASH_BITS) - 1n;

const HASH_BYTE_COUNT = 16;
const ID_RANDOM_BYTE_COUNT = 10;
const BITS_PER_BYTE = 8n;
const BYTE_MASK = 0xffn;

/** U+FFFD, which stands for anything that has no UTF-8 form, as `TextEncoder` does. */
const REPLACEMENT_CHARACTER = 0xfffd;

/**
 * The UTF-8 bytes of a string, written out by hand because the model package has no DOM or Node
 * types, and so no `TextEncoder`. A lone surrogate becomes U+FFFD, as `TextEncoder` does.
 */
function utf8Bytes(text: string): number[] {
  const bytes: number[] = [];
  for (const character of text) {
    let codePoint = character.codePointAt(0) ?? REPLACEMENT_CHARACTER;
    if (codePoint >= 0xd800 && codePoint <= 0xdfff) {
      codePoint = REPLACEMENT_CHARACTER;
    }
    if (codePoint < 0x80) {
      bytes.push(codePoint);
    } else if (codePoint < 0x800) {
      bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
    } else if (codePoint < 0x10000) {
      bytes.push(
        0xe0 | (codePoint >> 12),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    }
  }
  return bytes;
}

/** The 128-bit FNV-1a hash of the key's UTF-8 bytes, as 16 bytes, most significant first. */
function fnv1a128(key: string): Uint8Array {
  let hash = FNV_OFFSET_BASIS;
  for (const byte of utf8Bytes(key)) {
    hash = ((hash ^ BigInt(byte)) * FNV_PRIME) & HASH_MASK;
  }
  const bytes = new Uint8Array(HASH_BYTE_COUNT);
  for (let index = HASH_BYTE_COUNT - 1; index >= 0; index -= 1) {
    bytes[index] = Number(hash & BYTE_MASK);
    hash >>= BITS_PER_BYTE;
  }
  return bytes;
}

/**
 * A stable ULID from a string: the time part is 0, and the random part is the first 10 bytes of
 * the key's 128-bit FNV-1a hash. Different keys practically never give the same id.
 */
export function derivedId(key: string): Id {
  return encodeUlid(0, fnv1a128(key).subarray(0, ID_RANDOM_BYTE_COUNT));
}
