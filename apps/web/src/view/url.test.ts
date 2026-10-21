import { describe, expect, it } from 'vitest';

import { formatUrl, parseUrl } from './index';
import type { Focus, Level, ViewState } from './index';
import {
  DRAFT_KEY,
  formatReviewUrl,
  formatShellUrl,
  parseBranch,
  parseDecisionMode,
  parseSuggestion,
} from './url';
import type { BranchMode, UrlBranch, UrlDecisionMode } from './url';

// The view in the URL (contract 7.5): keys in the contract's order, only those the level uses,
// ULIDs only, and bad levels falling back to level 0. While a review is open, `suggestion`
// follows the level keys (MCP contract 8.5); while a branch is shown, `branch` follows them and
// the `suggestion` key, then `compare=side` or `mode=adjust` (BRANCH-CONTRACT 6.7); a decision
// mode's keys come last: `proposal`, `decision`, or `from` and `to`, then `compare=side`
// (DECISION-CONTRACT 6.9).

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

  it("writes level 4 with level 3's keys", () => {
    expect(formatUrl(viewOf(4, focus))).toBe(`?level=4&${FULL}`);
    expect(formatUrl(viewOf(4, { ...focus, elementId: null }))).toBe(
      `?level=4&service=${SERVICE}&journey=${JOURNEY}&stage=${STAGE}`,
    );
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

  it("reads level 4 with level 3's keys, and gives it back as it was written", () => {
    const level4 = {
      level: 4,
      serviceId: SERVICE,
      journeyId: JOURNEY,
      stageId: STAGE,
      elementId: ELEMENT,
    };
    expect(parseUrl(`?level=4&${FULL}`)).toStrictEqual(level4);
    expect(parseUrl(`level=4&element=${ELEMENT}&stage=${STAGE}&${FULL}`)).toStrictEqual(level4);
    expect(parseUrl(formatUrl(viewOf(4, level4)))).toStrictEqual(level4);
    expect(parseUrl(`?level=4&service=${SERVICE}&element=bad`)).toStrictEqual({
      level: 4,
      serviceId: SERVICE,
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
      `?level=5&service=${SERVICE}`,
      `?level=4.0&service=${SERVICE}`,
      `?level=04&service=${SERVICE}`,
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

describe('parseSuggestion', () => {
  const SUGGESTION = '01M3TC5H00QWERTYZXCVBNMASD';

  it('reads the suggestion key wherever it stands, with or without the leading "?"', () => {
    expect(parseSuggestion(`?suggestion=${SUGGESTION}`)).toBe(SUGGESTION);
    expect(parseSuggestion(`?level=1&${FULL}&suggestion=${SUGGESTION}`)).toBe(SUGGESTION);
    expect(parseSuggestion(`suggestion=${SUGGESTION}&level=0`)).toBe(SUGGESTION);
  });

  it('is null without the key, or for a value that is not a ULID', () => {
    for (const search of [
      '',
      '?',
      `?level=1&${FULL}`,
      '?suggestion=',
      '?suggestion=abc',
      `?suggestion=${SUGGESTION.toLowerCase()}`,
      `?suggestion=${SUGGESTION.slice(1)}`,
      `?suggestion=8${SUGGESTION.slice(1)}`,
    ]) {
      expect(parseSuggestion(search)).toBeNull();
    }
  });

  it('takes the first value of a repeated key', () => {
    expect(parseSuggestion(`?suggestion=${SUGGESTION}&suggestion=${SERVICE}`)).toBe(SUGGESTION);
  });

  it('leaves parseUrl alone: the key is not part of the level and focus', () => {
    expect(parseUrl(`?level=1&${FULL}&suggestion=${SUGGESTION}`)).toStrictEqual(
      parseUrl(`?level=1&${FULL}`),
    );
  });
});

describe('formatReviewUrl', () => {
  const SUGGESTION = '01M3TC5H00QWERTYZXCVBNMASD';
  const focus = { serviceId: SERVICE, journeyId: JOURNEY, stageId: STAGE, elementId: ELEMENT };

  it('writes the suggestion after the level keys', () => {
    expect(formatReviewUrl(viewOf(1, focus), SUGGESTION)).toBe(
      `?level=1&service=${SERVICE}&journey=${JOURNEY}&suggestion=${SUGGESTION}`,
    );
    expect(formatReviewUrl(viewOf(3, focus), SUGGESTION)).toBe(
      `?level=3&${FULL}&suggestion=${SUGGESTION}`,
    );
    expect(formatReviewUrl(viewOf(0, {}), SUGGESTION)).toBe(`?level=0&suggestion=${SUGGESTION}`);
  });

  it('is exactly formatUrl with no suggestion, or one that is not a ULID', () => {
    for (const level of [0, 1, 2, 3] as const) {
      const view = viewOf(level, focus);
      expect(formatReviewUrl(view, null)).toBe(formatUrl(view));
      expect(formatReviewUrl(view, 'not-an-id')).toBe(formatUrl(view));
    }
  });

  it('round-trips through parseSuggestion and parseUrl', () => {
    const url = formatReviewUrl(viewOf(2, focus), SUGGESTION);
    expect(parseSuggestion(url)).toBe(SUGGESTION);
    expect(parseUrl(url)).toStrictEqual({
      level: 2,
      serviceId: SERVICE,
      journeyId: JOURNEY,
      stageId: STAGE,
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

describe('parseBranch', () => {
  const BRANCH = '01M3TC5H00BRANCHZZZZZZZZZZ';

  it('reads the branch and how it is shown, wherever the keys stand', () => {
    expect(parseBranch(`?level=1&${FULL}&branch=${BRANCH}`)).toStrictEqual({
      branchId: BRANCH,
      mode: 'overlay',
    });
    expect(parseBranch(`branch=${BRANCH}&compare=side`)).toStrictEqual({
      branchId: BRANCH,
      mode: 'side',
    });
    expect(parseBranch(`?mode=adjust&level=1&branch=${BRANCH}`)).toStrictEqual({
      branchId: BRANCH,
      mode: 'adjust',
    });
  });

  it('adjusts when both `mode=adjust` and `compare=side` are there', () => {
    expect(parseBranch(`?branch=${BRANCH}&compare=side&mode=adjust`)).toStrictEqual({
      branchId: BRANCH,
      mode: 'adjust',
    });
  });

  it('shows an overlay for any other value of `compare` or `mode`', () => {
    for (const extra of ['&compare=SIDE', '&compare=', '&mode=overlay', '&mode=ADJUST', '']) {
      expect(parseBranch(`?branch=${BRANCH}${extra}`)).toStrictEqual({
        branchId: BRANCH,
        mode: 'overlay',
      });
    }
  });

  it('is null without the key, or for a value that is not a ULID', () => {
    for (const search of [
      '',
      `?level=1&${FULL}`,
      '?compare=side&mode=adjust',
      '?branch=',
      '?branch=abc',
      `?branch=${BRANCH.toLowerCase()}`,
      `?branch=8${BRANCH.slice(1)}`,
    ]) {
      expect(parseBranch(search)).toBeNull();
    }
  });

  it('takes the first value of a repeated key', () => {
    expect(parseBranch(`?branch=${BRANCH}&branch=${SERVICE}&mode=adjust&mode=x`)).toStrictEqual({
      branchId: BRANCH,
      mode: 'adjust',
    });
  });

  it('leaves parseUrl and parseSuggestion alone', () => {
    const search = `?level=2&${FULL}&branch=${BRANCH}&compare=side`;
    expect(parseUrl(search)).toStrictEqual(parseUrl(`?level=2&${FULL}`));
    expect(parseSuggestion(search)).toBeNull();
  });
});

describe('formatShellUrl', () => {
  const SUGGESTION = '01M3TC5H00QWERTYZXCVBNMASD';
  const BRANCH = '01M3TC5H00BRANCHZZZZZZZZZZ';
  const focus = { serviceId: SERVICE, journeyId: JOURNEY, stageId: STAGE, elementId: ELEMENT };
  const LEVEL_1 = `?level=1&service=${SERVICE}&journey=${JOURNEY}`;

  it('writes the branch after the level keys, with its mode', () => {
    const view = viewOf(1, focus);
    expect(formatShellUrl(view, { branch: { branchId: BRANCH, mode: 'overlay' } })).toBe(
      `${LEVEL_1}&branch=${BRANCH}`,
    );
    expect(formatShellUrl(view, { branch: { branchId: BRANCH, mode: 'side' } })).toBe(
      `${LEVEL_1}&branch=${BRANCH}&compare=side`,
    );
    expect(formatShellUrl(view, { branch: { branchId: BRANCH, mode: 'adjust' } })).toBe(
      `${LEVEL_1}&branch=${BRANCH}&mode=adjust`,
    );
    expect(formatShellUrl(viewOf(3, focus), { branch: { branchId: BRANCH, mode: 'side' } })).toBe(
      `?level=3&${FULL}&branch=${BRANCH}&compare=side`,
    );
  });

  it('writes the branch after the suggestion key', () => {
    expect(
      formatShellUrl(viewOf(1, focus), {
        suggestionId: SUGGESTION,
        branch: { branchId: BRANCH, mode: 'overlay' },
      }),
    ).toBe(`${LEVEL_1}&suggestion=${SUGGESTION}&branch=${BRANCH}`);
  });

  it('is exactly formatReviewUrl with no branch, or one whose id is not a ULID', () => {
    for (const level of [0, 1, 2, 3] as const) {
      const view = viewOf(level, focus);
      expect(formatShellUrl(view)).toBe(formatUrl(view));
      expect(formatShellUrl(view, { branch: null })).toBe(formatUrl(view));
      expect(formatShellUrl(view, { suggestionId: SUGGESTION })).toBe(
        formatReviewUrl(view, SUGGESTION),
      );
      expect(formatShellUrl(view, { branch: { branchId: 'not-an-id', mode: 'side' } })).toBe(
        formatUrl(view),
      );
    }
  });

  it.each(['overlay', 'side', 'adjust'] as const)(
    'round-trips a branch shown as %s through parseBranch, parseUrl and parseSuggestion',
    (mode: BranchMode) => {
      const branch: UrlBranch = { branchId: BRANCH, mode };
      for (const level of [0, 1, 2, 3] as const) {
        const view = viewOf(level, focus);
        const url = formatShellUrl(view, { branch });
        expect(parseBranch(url)).toStrictEqual(branch);
        expect(parseUrl(url)).toStrictEqual(parseUrl(formatUrl(view)));
        expect(parseSuggestion(url)).toBeNull();
        // Written again from what was read, it is the same string.
        expect(formatShellUrl(view, { branch: parseBranch(url) })).toBe(url);
      }
    },
  );

  it('keeps My step’s adjust link as it is', () => {
    // BRANCH-CONTRACT 6.7: the link My step builds opens adjust mode.
    const link = `?level=1&service=${SERVICE}&journey=${JOURNEY}&branch=${BRANCH}&mode=adjust`;
    expect(parseUrl(link)).toStrictEqual({ level: 1, serviceId: SERVICE, journeyId: JOURNEY });
    expect(parseBranch(link)).toStrictEqual({ branchId: BRANCH, mode: 'adjust' });
    expect(formatShellUrl(viewOf(1, focus), { branch: parseBranch(link) })).toBe(link);
  });
});

describe('parseDecisionMode', () => {
  const PROPOSAL = '01M3TC5H00PR0P0SA1ZZZZZZZZ';
  const DECISION = '01M3TC5H00DEC1S10NZZZZZZZZ';
  const FROM = '01M3TC5H00VERS10N1ZZZZZZZZ';
  const TO = '01M3TC5H00VERS10N2ZZZZZZZZ';

  it('reads a proposal, a decision or a compare, wherever the keys stand', () => {
    expect(parseDecisionMode(`?level=1&${FULL}&proposal=${PROPOSAL}`)).toStrictEqual({
      kind: 'proposal',
      proposalId: PROPOSAL,
      shown: 'overlay',
    });
    expect(parseDecisionMode(`decision=${DECISION}&level=0`)).toStrictEqual({
      kind: 'decision',
      decisionId: DECISION,
      shown: 'overlay',
    });
    expect(parseDecisionMode(`?to=${TO}&level=1&from=${FROM}`)).toStrictEqual({
      kind: 'compare',
      fromId: FROM,
      to: TO,
      shown: 'overlay',
    });
    expect(parseDecisionMode(`?from=${FROM}&to=draft`)).toStrictEqual({
      kind: 'compare',
      fromId: FROM,
      to: DRAFT_KEY,
      shown: 'overlay',
    });
  });

  it('shows side by side with `compare=side`, and on one canvas for anything else', () => {
    expect(parseDecisionMode(`?proposal=${PROPOSAL}&compare=side`)).toMatchObject({
      shown: 'side',
    });
    expect(parseDecisionMode(`?decision=${DECISION}&compare=side`)).toMatchObject({
      shown: 'side',
    });
    expect(parseDecisionMode(`?from=${FROM}&to=${TO}&compare=side`)).toMatchObject({
      shown: 'side',
    });
    expect(parseDecisionMode(`?proposal=${PROPOSAL}&compare=sideways`)).toMatchObject({
      shown: 'overlay',
    });
  });

  it('takes one mode, in the URL’s order: a proposal, then a decision, then a compare', () => {
    const all = `?from=${FROM}&to=${TO}&decision=${DECISION}&proposal=${PROPOSAL}`;
    expect(parseDecisionMode(all)).toMatchObject({ kind: 'proposal' });
    expect(parseDecisionMode(`?from=${FROM}&to=${TO}&decision=${DECISION}`)).toMatchObject({
      kind: 'decision',
    });
    // A bad id is no key at all, so the next mode counts.
    expect(parseDecisionMode(`?proposal=nope&decision=${DECISION}`)).toMatchObject({
      kind: 'decision',
    });
  });

  it('is null without the keys, for ids that are not ULIDs, or a compare missing a side', () => {
    expect(parseDecisionMode(`?level=1&${FULL}`)).toBeNull();
    expect(parseDecisionMode('?proposal=not-an-id')).toBeNull();
    expect(parseDecisionMode('?decision=')).toBeNull();
    expect(parseDecisionMode(`?from=${FROM}`)).toBeNull();
    expect(parseDecisionMode(`?to=${TO}`)).toBeNull();
    expect(parseDecisionMode(`?from=draft&to=${TO}`)).toBeNull();
    expect(parseDecisionMode(`?from=${FROM}&to=the-draft`)).toBeNull();
  });

  it('takes the first value of a repeated key', () => {
    expect(parseDecisionMode(`?proposal=${PROPOSAL}&proposal=${DECISION}`)).toMatchObject({
      proposalId: PROPOSAL,
    });
    expect(parseDecisionMode(`?from=${FROM}&to=draft&to=${TO}`)).toMatchObject({
      to: DRAFT_KEY,
    });
  });

  it('leaves parseUrl, parseSuggestion and parseBranch alone', () => {
    const url = `?level=1&service=${SERVICE}&journey=${JOURNEY}&from=${FROM}&to=${TO}&compare=side`;
    expect(parseUrl(url)).toStrictEqual({ level: 1, serviceId: SERVICE, journeyId: JOURNEY });
    expect(parseSuggestion(url)).toBeNull();
    expect(parseBranch(url)).toBeNull();
  });
});

describe('formatShellUrl with a decision mode', () => {
  const PROPOSAL = '01M3TC5H00PR0P0SA1ZZZZZZZZ';
  const DECISION = '01M3TC5H00DEC1S10NZZZZZZZZ';
  const FROM = '01M3TC5H00VERS10N1ZZZZZZZZ';
  const TO = '01M3TC5H00VERS10N2ZZZZZZZZ';
  const focus = { serviceId: SERVICE, journeyId: JOURNEY, stageId: STAGE, elementId: ELEMENT };
  const LEVEL_1 = `?level=1&service=${SERVICE}&journey=${JOURNEY}`;

  it('writes the mode’s keys after the level keys, then `compare=side`', () => {
    const view = viewOf(1, focus);
    expect(
      formatShellUrl(view, {
        decision: { kind: 'proposal', proposalId: PROPOSAL, shown: 'overlay' },
      }),
    ).toBe(`${LEVEL_1}&proposal=${PROPOSAL}`);
    expect(
      formatShellUrl(view, { decision: { kind: 'proposal', proposalId: PROPOSAL, shown: 'side' } }),
    ).toBe(`${LEVEL_1}&proposal=${PROPOSAL}&compare=side`);
    expect(
      formatShellUrl(view, { decision: { kind: 'decision', decisionId: DECISION, shown: 'side' } }),
    ).toBe(`${LEVEL_1}&decision=${DECISION}&compare=side`);
    expect(
      formatShellUrl(viewOf(3, focus), {
        decision: { kind: 'compare', fromId: FROM, to: TO, shown: 'overlay' },
      }),
    ).toBe(`?level=3&${FULL}&from=${FROM}&to=${TO}`);
    expect(
      formatShellUrl(view, {
        decision: { kind: 'compare', fromId: FROM, to: DRAFT_KEY, shown: 'side' },
      }),
    ).toBe(`${LEVEL_1}&from=${FROM}&to=draft&compare=side`);
  });

  it('writes the modes in the contract’s order: suggestion, branch, then the decision mode', () => {
    expect(
      formatShellUrl(viewOf(1, focus), {
        suggestionId: '01M3TC5H00QWERTYZXCVBNMASD',
        branch: { branchId: '01M3TC5H00BRANCHZZZZZZZZZZ', mode: 'overlay' },
        decision: { kind: 'decision', decisionId: DECISION, shown: 'overlay' },
      }),
    ).toBe(
      `${LEVEL_1}&suggestion=01M3TC5H00QWERTYZXCVBNMASD&branch=01M3TC5H00BRANCHZZZZZZZZZZ` +
        `&decision=${DECISION}`,
    );
  });

  it('leaves out a mode whose ids are not ULIDs, and is formatUrl’s with none', () => {
    const view = viewOf(2, focus);
    expect(formatShellUrl(view, { decision: null })).toBe(formatUrl(view));
    expect(
      formatShellUrl(view, { decision: { kind: 'proposal', proposalId: 'nope', shown: 'side' } }),
    ).toBe(formatUrl(view));
    expect(
      formatShellUrl(view, { decision: { kind: 'decision', decisionId: '', shown: 'overlay' } }),
    ).toBe(formatUrl(view));
    expect(
      formatShellUrl(view, {
        decision: { kind: 'compare', fromId: FROM, to: 'the-draft', shown: 'overlay' },
      }),
    ).toBe(formatUrl(view));
    expect(
      formatShellUrl(view, {
        decision: { kind: 'compare', fromId: 'draft', to: TO, shown: 'overlay' },
      }),
    ).toBe(formatUrl(view));
  });

  const modes: UrlDecisionMode[] = [
    { kind: 'proposal', proposalId: PROPOSAL, shown: 'overlay' },
    { kind: 'proposal', proposalId: PROPOSAL, shown: 'side' },
    { kind: 'decision', decisionId: DECISION, shown: 'overlay' },
    { kind: 'decision', decisionId: DECISION, shown: 'side' },
    { kind: 'compare', fromId: FROM, to: TO, shown: 'overlay' },
    { kind: 'compare', fromId: FROM, to: DRAFT_KEY, shown: 'side' },
  ];
  it.each(modes)('round-trips $kind $shown through parseDecisionMode and parseUrl', (mode) => {
    for (const level of [0, 1, 2, 3] as const) {
      const view = viewOf(level, focus);
      const url = formatShellUrl(view, { decision: mode });
      expect(parseDecisionMode(url)).toStrictEqual(mode);
      expect(parseUrl(url)).toStrictEqual(parseUrl(formatUrl(view)));
      expect(parseBranch(url)).toBeNull();
      expect(formatShellUrl(view, { decision: parseDecisionMode(url) })).toBe(url);
    }
  });

  it('keeps the board’s links as they are', () => {
    // DECISION-CONTRACT 6.8: the board links to `/?proposal=<id>` and `/?decision=<id>`.
    expect(parseDecisionMode(`?proposal=${PROPOSAL}`)).toStrictEqual({
      kind: 'proposal',
      proposalId: PROPOSAL,
      shown: 'overlay',
    });
    expect(parseDecisionMode(`?decision=${DECISION}`)).toMatchObject({ decisionId: DECISION });
  });
});
