// Ids are ULIDs: 26 characters of Crockford base32. The first 10 characters hold a 48-bit
// millisecond timestamp, the last 16 hold 80 bits of randomness, most significant bits first.
// Ids are plain strings in the model, so this file imports nothing.

export const ULID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export const ULID_REGEX = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

const MAX_TIME_MS = 2 ** 48 - 1;
const RANDOM_BYTE_COUNT = 10;
const ULID_LENGTH = 26;
const BITS_PER_CHAR = 5n;
const BITS_PER_BYTE = 8n;
const RANDOM_BITS = BigInt(RANDOM_BYTE_COUNT) * BITS_PER_BYTE;
const CHAR_MASK = 31n;

/** Encodes 48 bits of time and 80 bits (10 bytes) of randomness as a 26-character ULID. */
export function encodeUlid(timeMs: number, random: Uint8Array): string {
  if (!Number.isInteger(timeMs) || timeMs < 0 || timeMs > MAX_TIME_MS) {
    throw new RangeError(
      `The time must be a whole number of milliseconds from 0 to ${MAX_TIME_MS}.`,
    );
  }
  if (random.length !== RANDOM_BYTE_COUNT) {
    throw new RangeError(`The random part must be exactly ${RANDOM_BYTE_COUNT} bytes.`);
  }

  // One 128-bit number: time in the top 48 bits, randomness in the bottom 80.
  let bits = BigInt(timeMs) << RANDOM_BITS;
  let shift = RANDOM_BITS;
  for (const byte of random) {
    shift -= BITS_PER_BYTE;
    bits |= BigInt(byte) << shift;
  }

  // 26 characters of 5 bits cover 130 bits, so the first character only ever reaches 0 to 7.
  let id = '';
  for (let index = 0; index < ULID_LENGTH; index += 1) {
    id = ULID_ALPHABET.charAt(Number(bits & CHAR_MASK)) + id;
    bits >>= BITS_PER_CHAR;
  }
  return id;
}

/** Makes an id factory from an injected clock and random source. */
export function createIdFactory(source: {
  now: () => number;
  random: (byteCount: number) => Uint8Array;
}): () => string {
  return () => encodeUlid(source.now(), source.random(RANDOM_BYTE_COUNT));
}

/** Makes an id from the real clock and the platform's secure random source. */
export function newId(): string {
  const secureRandom = (
    globalThis as { crypto?: { getRandomValues(array: Uint8Array): Uint8Array } }
  ).crypto;
  if (secureRandom === undefined) {
    throw new Error('No secure random source is available to make an id.');
  }
  return encodeUlid(Date.now(), secureRandom.getRandomValues(new Uint8Array(RANDOM_BYTE_COUNT)));
}

export function isId(value: unknown): value is string {
  return typeof value === 'string' && ULID_REGEX.test(value);
}

/** The single local user of the MVP. */
export const LOCAL_USER_ID = '00000000000000000000000001';

export const LOCAL_USER = { kind: 'person', userId: LOCAL_USER_ID } as const;
