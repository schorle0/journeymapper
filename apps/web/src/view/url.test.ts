import { describe, expect, it } from 'vitest';

import { formatUrl, parseUrl } from './index';
import type { Focus, Level, ViewState } from './index';

// The view in the URL (contract 7.5): keys in the contract's order, only those the level uses,
// ULIDs only, and bad levels falling back to level 0.

const SERVICE = '01M3TC5H00F0Q4SNSVWKEDY76B';
const JOURNEY = '01M3TC5H00GGTRT5TN1R9TZ3V5';
const STAGE = '01M3TC5H00F6M9PB1XPN7RPQS2';
const ELEMENT = '01M3TC5H00Z8PG4WTN3PFXNJDE';

const FULL = `service=${SERVICE}&journey=${JOURNEY}&stage=${STAGE}&element=${ELEMENT}`;

function viewOf(level: Level, focus: Partial<Focus>): ViewState {
  return {
    level,
    focus: { serviceId: null, journeyId: null, stageId: null, elementId: null, ...focus },
    selection: null,
    camera: { scale: 1, x: 0, y: 0 },
    viewport: { width: 800, height: 600 },
    transition: null,
  };
}

describe('formatUrl', () => {
  const focus = { serviceId: SERVICE, journeyId: JOURNEY, stageId: STAGE, elementId: ELEMENT };

  it('writes the level and only the keys the level uses, in order', () => {
    expect(formatUrl(viewOf(0, { serviceId: SERVICE }))).toBe(`?level=0&service=${SERVICE}`);
    expect(formatUrl(viewOf(1, focus))).toBe(`?level=1&service=${SERVICE}&journey=${JOURNEY}`);
    expect(formatUrl(viewOf(2, focus))).toBe(
      `?level=2&service=${SERVICE}&journey=${JOURNEY}&stage=${STAGE}`,
    );
    expect(formatUrl(viewOf(3, focus))).toBe(`?level=3&${FULL}`);
  });

  it('leaves out ids that are missing or are not ULIDs', () => {
    expect(formatUrl(viewOf(0, {}))).toBe('?level=0');
    expect(
      formatUrl(viewOf(2, { serviceId: SERVICE, journeyId: 'not-an-id', stageId: STAGE })),
    ).toBe(`?level=2&service=${SERVICE}&stage=${STAGE}`);
  });
});

describe('parseUrl', () => {
  it('reads each level with the keys it uses', () => {
    expect(parseUrl(`?level=0&${FULL}`)).toStrictEqual({ level: 0, serviceId: SERVICE });
    expect(parseUrl(`?level=1&${FULL}`)).toStrictEqual({
      level: 1,
      serviceId: SERVICE,
      journeyId: JOURNEY,
    });
    expect(parseUrl(`?level=2&${FULL}`)).toStrictEqual({
      level: 2,
      serviceId: SERVICE,
      journeyId: JOURNEY,
      stageId: STAGE,
    });
    expect(parseUrl(`?level=3&${FULL}`)).toStrictEqual({
      level: 3,
      serviceId: SERVICE,
      journeyId: JOURNEY,
      stageId: STAGE,
      elementId: ELEMENT,
    });
  });

  it('reads keys in any order, with or without the leading "?"', () => {
    expect(
      parseUrl(`element=${ELEMENT}&stage=${STAGE}&level=3&journey=${JOURNEY}&service=${SERVICE}`),
    ).toStrictEqual(parseUrl(`?level=3&${FULL}`));
  });

  it('drops ids that are not ULIDs', () => {
    expect(
      parseUrl(`?level=2&service=${SERVICE}&journey=${JOURNEY.toLowerCase()}&stage=abc`),
    ).toStrictEqual({ level: 2, serviceId: SERVICE });
    // Too short, too long, a letter Crockford base32 leaves out, a first character above 7.
    for (const bad of [
      SERVICE.slice(1),
      `${SERVICE}0`,
      `${SERVICE.slice(0, -1)}U`,
      `8${SERVICE.slice(1)}`,
      '',
    ]) {
      expect(parseUrl(`?level=0&service=${bad}`)).toStrictEqual({ level: 0 });
    }
  });

  it('falls back to level 0 for a missing or bad level', () => {
    for (const search of [
      '',
      '?',
      `?service=${SERVICE}`,
      `?level=4&service=${SERVICE}`,
      `?level=-1&service=${SERVICE}`,
      `?level=1.0&service=${SERVICE}`,
      `?level=%201&service=${SERVICE}`,
      `?level=two&service=${SERVICE}`,
      `?level=__proto__&service=${SERVICE}`,
      `?level=&service=${SERVICE}`,
    ]) {
      const parsed = parseUrl(search);
      expect(parsed.level).toBe(0);
      expect(parsed.journeyId).toBeUndefined();
    }
    expect(parseUrl(`?level=9&${FULL}`)).toStrictEqual({ level: 0, serviceId: SERVICE });
  });

  it('takes the first value of a repeated key', () => {
    expect(parseUrl(`?level=1&level=3&service=${SERVICE}&journey=${JOURNEY}`)).toStrictEqual({
      level: 1,
      serviceId: SERVICE,
      journeyId: JOURNEY,
    });
  });
});

describe('a round trip', () => {
  it.each([0, 1, 2, 3] as const)('gives back the level and focus at level %i', (level) => {
    const view = viewOf(level, {
      serviceId: SERVICE,
      journeyId: level >= 1 ? JOURNEY : null,
      stageId: level >= 2 ? STAGE : null,
      elementId: level >= 3 ? ELEMENT : null,
    });
    const parsed = parseUrl(formatUrl(view));
    expect(parsed.level).toBe(view.level);
    expect({
      serviceId: parsed.serviceId ?? null,
      journeyId: parsed.journeyId ?? null,
      stageId: parsed.stageId ?? null,
      elementId: parsed.elementId ?? null,
    }).toStrictEqual(view.focus);
  });
});
