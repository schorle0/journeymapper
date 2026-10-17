import { createHash } from 'node:crypto';

import { encodeUlid } from '@journeymapper/model';
import type { Id } from '@journeymapper/model';

// Seed ids are derived from readable keys, so loading the seed twice, on any machine, gives
// the same ids. A seed id is a ULID: a fixed time (1 October 2026) and 10 bytes taken from
// the SHA-256 of the key.

/** The time part of every seed id: 1 October 2026, 00:00 UTC. */
export const SEED_EPOCH_MS = Date.UTC(2026, 9, 1);

const KEY_NAMESPACE = 'journeymapper-seed:';
const RANDOM_BYTE_COUNT = 10;

/** The same key always gives the same id. Different keys give different ids. */
export function seedId(key: string): Id {
  const digest = createHash('sha256')
    .update(KEY_NAMESPACE + key)
    .digest();
  return encodeUlid(SEED_EPOCH_MS, digest.subarray(0, RANDOM_BYTE_COUNT));
}
