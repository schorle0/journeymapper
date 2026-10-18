// Freshness: how long ago something was verified, and whether that is too long
// (docs/APP-CONTRACT.md section 5). `isStale` makes the same comparison as the lint rule
// `element-not-verified`, so the app and the warning always agree.
//
// Both functions are pure: time comes in as `now`, so they read no clock and the same input
// always gives the same answer.

import { DEFAULT_NOT_VERIFIED_DAYS } from './lint.js';
import type { Freshness } from './types.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Whole days from `verifiedAt` to `now`, rounded down. Never negative: something verified after
 * `now` (clocks differ) counts as verified today, and so does a time that can't be read.
 */
export function daysSinceVerified(freshness: Freshness, now: string): number {
  const ageMs = Date.parse(now) - Date.parse(freshness.verifiedAt);
  // NaN, from a time that can't be read, fails this test too.
  return ageMs > 0 ? Math.floor(ageMs / MS_PER_DAY) : 0;
}

/**
 * Whether more than `notVerifiedDays` days (90 unless told otherwise), counted as 24 hours each,
 * have passed between `verifiedAt` and `now`. Exactly that long is not stale. Something verified
 * after `now`, or with a time that can't be read, is not stale.
 */
export function isStale(
  freshness: Freshness,
  now: string,
  notVerifiedDays = DEFAULT_NOT_VERIFIED_DAYS,
): boolean {
  const ageMs = Date.parse(now) - Date.parse(freshness.verifiedAt);
  // The same comparison as the lint rule `element-not-verified`: NaN is never greater.
  return ageMs > notVerifiedDays * MS_PER_DAY;
}
