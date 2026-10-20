import { derivedId } from '@journeymapper/model';
import { describe, expect, it } from 'vitest';

import {
  adjustOnGridHref,
  formatMyStepUrl,
  MAX_URL_ROLE_LENGTH,
  myStepHref,
  NO_PICK,
  parseMyStepUrl,
  sameMyStepUrl,
  workingGridHref,
} from './url.js';
import type { MyStepUrl } from './url.js';

// My step's URL (BRANCH-CONTRACT 6.7): parsing and formatting, both ways.

const JOURNEY = derivedId('url-test:journey');
const STAGE = derivedId('url-test:stage');
const BRANCH = derivedId('url-test:branch');
const SERVICE = derivedId('url-test:service');

describe('parseMyStepUrl', () => {
  it('reads nothing from an empty query string', () => {
    expect(parseMyStepUrl('')).toStrictEqual(NO_PICK);
    expect(parseMyStepUrl('?')).toStrictEqual(NO_PICK);
  });

  it('reads a journey and a stage, with or without the leading "?"', () => {
    const expected: MyStepUrl = {
      journeyId: JOURNEY,
      focus: { kind: 'stage', stageId: STAGE },
      branchId: null,
    };
    expect(parseMyStepUrl(`?journey=${JOURNEY}&stage=${STAGE}`)).toStrictEqual(expected);
    expect(parseMyStepUrl(`journey=${JOURNEY}&stage=${STAGE}`)).toStrictEqual(expected);
  });

  it('reads a role, decoded and trimmed', () => {
    expect(parseMyStepUrl(`?journey=${JOURNEY}&role=%20Community+nurse%20`)).toStrictEqual({
      journeyId: JOURNEY,
      focus: { kind: 'role', role: 'Community nurse' },
      branchId: null,
    });
  });

  it('prefers a valid stage to a role', () => {
    expect(parseMyStepUrl(`?journey=${JOURNEY}&role=GP&stage=${STAGE}`).focus).toStrictEqual({
      kind: 'stage',
      stageId: STAGE,
    });
    // A stage that isn't a ULID doesn't count, so the role does.
    expect(parseMyStepUrl(`?journey=${JOURNEY}&stage=nope&role=GP`).focus).toStrictEqual({
      kind: 'role',
      role: 'GP',
    });
  });

  it('drops a stage or role without a journey, and ids that are not ULIDs', () => {
    expect(parseMyStepUrl(`?stage=${STAGE}&role=GP`)).toStrictEqual(NO_PICK);
    expect(parseMyStepUrl(`?journey=nope&stage=${STAGE}`)).toStrictEqual(NO_PICK);
    expect(parseMyStepUrl('?branch=nope')).toStrictEqual(NO_PICK);
  });

  it('drops a blank role and one longer than the limit', () => {
    expect(parseMyStepUrl(`?journey=${JOURNEY}&role=%20%20`).focus).toBeNull();
    const long = 'a'.repeat(MAX_URL_ROLE_LENGTH + 1);
    expect(parseMyStepUrl(`?journey=${JOURNEY}&role=${long}`).focus).toBeNull();
    const longest = 'a'.repeat(MAX_URL_ROLE_LENGTH);
    expect(parseMyStepUrl(`?journey=${JOURNEY}&role=${longest}`).focus).toStrictEqual({
      kind: 'role',
      role: longest,
    });
  });

  it('reads a branch on its own, as a review link carries it', () => {
    expect(parseMyStepUrl(`?branch=${BRANCH}`)).toStrictEqual({
      journeyId: null,
      focus: null,
      branchId: BRANCH,
    });
  });

  it('takes the first of a repeated key', () => {
    const other = derivedId('url-test:other');
    expect(parseMyStepUrl(`?journey=${JOURNEY}&journey=${other}`).journeyId).toBe(JOURNEY);
  });
});

describe('formatMyStepUrl', () => {
  it('writes nothing when nothing is picked', () => {
    expect(formatMyStepUrl(NO_PICK)).toBe('');
  });

  it('writes the journey, then the stage, then the branch', () => {
    expect(
      formatMyStepUrl({
        journeyId: JOURNEY,
        focus: { kind: 'stage', stageId: STAGE },
        branchId: BRANCH,
      }),
    ).toBe(`?journey=${JOURNEY}&stage=${STAGE}&branch=${BRANCH}`);
  });

  it('writes a role encoded, and trimmed', () => {
    expect(
      formatMyStepUrl({
        journeyId: JOURNEY,
        focus: { kind: 'role', role: ' Community nurse & GP ' },
        branchId: null,
      }),
    ).toBe(`?journey=${JOURNEY}&role=Community+nurse+%26+GP`);
  });

  it('leaves out a focus without a journey, and ids that are not ULIDs', () => {
    expect(
      formatMyStepUrl({
        journeyId: null,
        focus: { kind: 'stage', stageId: STAGE },
        branchId: null,
      }),
    ).toBe('');
    expect(
      formatMyStepUrl({
        journeyId: JOURNEY,
        focus: { kind: 'stage', stageId: 'x' },
        branchId: 'y',
      }),
    ).toBe(`?journey=${JOURNEY}`);
    expect(formatMyStepUrl({ journeyId: null, focus: null, branchId: BRANCH })).toBe(
      `?branch=${BRANCH}`,
    );
  });

  it('round-trips through parseMyStepUrl', () => {
    const urls: MyStepUrl[] = [
      NO_PICK,
      { journeyId: JOURNEY, focus: null, branchId: null },
      { journeyId: JOURNEY, focus: { kind: 'stage', stageId: STAGE }, branchId: null },
      { journeyId: JOURNEY, focus: { kind: 'role', role: 'Home care worker' }, branchId: BRANCH },
      { journeyId: null, focus: null, branchId: BRANCH },
    ];
    for (const url of urls) {
      expect(parseMyStepUrl(formatMyStepUrl(url))).toStrictEqual(url);
    }
  });
});

describe('links', () => {
  it('builds My step links on its path', () => {
    expect(myStepHref(NO_PICK)).toBe('/my-step');
    expect(myStepHref({ journeyId: JOURNEY, focus: null, branchId: null })).toBe(
      `/my-step?journey=${JOURNEY}`,
    );
  });

  it('builds the grid link for adjusting a branch, as the grid parses it', () => {
    expect(adjustOnGridHref(SERVICE, JOURNEY, BRANCH)).toBe(
      `/?level=1&service=${SERVICE}&journey=${JOURNEY}&branch=${BRANCH}&mode=adjust`,
    );
  });

  it('builds the working grid link, at the journey when one is picked', () => {
    expect(workingGridHref(null, null)).toBe('/');
    expect(workingGridHref(SERVICE, JOURNEY)).toBe(
      `/?level=1&service=${SERVICE}&journey=${JOURNEY}`,
    );
  });

  it('compares URLs by what they say', () => {
    expect(
      sameMyStepUrl(
        { journeyId: JOURNEY, focus: { kind: 'role', role: 'GP ' }, branchId: null },
        { journeyId: JOURNEY, focus: { kind: 'role', role: 'GP' }, branchId: null },
      ),
    ).toBe(true);
    expect(sameMyStepUrl(NO_PICK, { journeyId: JOURNEY, focus: null, branchId: null })).toBe(false);
  });
});
