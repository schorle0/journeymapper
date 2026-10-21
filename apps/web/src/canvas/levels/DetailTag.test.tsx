import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { DetailName, DetailTag } from './DetailTag';

// The detail marker (DEPTH-CONTRACT 6.3): its markup, where the stylesheets put it so no box moves
// and nothing else in the card is covered, and its colours against the tokens. jsdom loads no CSS,
// and Vitest empties imported CSS, so the stylesheets are read from disk.

const tokens = readFileSync(resolve(import.meta.dirname, '../../styles/tokens.css'), 'utf8');
const css = readFileSync(resolve(import.meta.dirname, 'DetailTag.css'), 'utf8');
const cardCss = readFileSync(resolve(import.meta.dirname, 'Card.css'), 'utf8');

/** A token's value, as written in tokens.css. */
function token(name: string): string {
  const value = new RegExp(`--jm-${name}:\\s*([^;]+);`).exec(tokens)?.[1];
  if (value === undefined) throw new Error(`Expected tokens.css to define --jm-${name}.`);
  return value.trim();
}

/** The body of the rule in `source` whose selector list holds exactly this selector. */
function ruleIn(source: string, selector: string): string {
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const body = new RegExp(`${escaped}\\s*(?:,[^{}]*)?\\{([^}]*)\\}`).exec(source)?.[1];
  if (body === undefined) throw new Error(`Expected the stylesheet to hold ${selector}.`);
  return body;
}

/** The value of one declaration in a rule body. */
function valueOf(rule: string, property: string): string | undefined {
  return new RegExp(`(?:^|[\\s;])${property}:\\s*([^;]*);`).exec(rule)?.[1]?.trim();
}

/** A colour declaration's token, resolved to `#rrggbb`. */
function colourOf(rule: string, property: string): string {
  const name = /var\(--jm-(color-[a-z-]+)\)/.exec(valueOf(rule, property) ?? '')?.[1];
  if (name === undefined) throw new Error(`Expected ${property} to come from a colour token.`);
  return token(name);
}

/** A spacing token such as `var(--jm-space-3)`, a bare 0 or a pixel size, in pixels. */
function px(value: string | undefined): number {
  const word = (value ?? '').trim();
  if (word === '0') return 0;
  const pixels = /^(\d+)px$/.exec(word)?.[1];
  if (pixels !== undefined) return Number(pixels);
  const name = /^var\(--jm-space-(\d)\)$/.exec(word)?.[1];
  if (name === undefined) throw new Error(`Expected a spacing token or pixels, not "${word}".`);
  return px(token(`space-${name}`));
}

/** WCAG 2.2's relative luminance of `#rrggbb`. */
function luminance(colour: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(colour.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** WCAG 2.2's contrast ratio of two colours, from 1 to 21. */
function contrast(first: string, second: string): number {
  const [lighter = 0, darker = 0] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('DetailTag', () => {
  it('is a marker hidden from assistive technology, with an icon and a word', () => {
    const { container } = render(<DetailTag />);

    const tag = container.firstElementChild;
    expect(tag).toHaveClass('jm-detail-tag');
    expect(tag).not.toHaveClass('jm-detail-tag--icon-only');
    expect(tag).toHaveAttribute('aria-hidden', 'true');
    expect([...(tag?.children ?? [])].map((part) => part.getAttribute('class'))).toStrictEqual([
      'jm-detail-tag__icon',
      'jm-detail-tag__word',
    ]);
    expect(tag?.querySelector('svg')).toHaveAttribute('focusable', 'false');
    // No inline box: the stylesheet places it.
    expect(tag).not.toHaveAttribute('style');
  });

  it('draws the word from data-word, so it is no text of the card it sits in', () => {
    const { container } = render(<DetailTag />);

    expect(container.querySelector('.jm-detail-tag__word')).toHaveAttribute('data-word', 'Detail');
    expect(container).toHaveTextContent(/^$/);
    expect(css).toMatch(/\.jm-detail-tag__word::after\s*\{[^}]*content:\s*attr\(data-word\)/);
  });

  it('is the icon alone at level 1', () => {
    const { container } = render(<DetailTag iconOnly />);

    const tag = container.firstElementChild;
    expect(tag).toHaveClass('jm-detail-tag', 'jm-detail-tag--icon-only');
    expect([...(tag?.children ?? [])].map((part) => part.getAttribute('class'))).toStrictEqual([
      'jm-detail-tag__icon',
    ]);
    expect(container.querySelector('[data-word]')).toBeNull();
  });
});

describe('DetailName', () => {
  it('says ", has detail" in visually hidden text', () => {
    render(<DetailName />);
    expect(screen.getByText(', has detail')).toHaveClass('jm-visually-hidden');
  });
});

describe('where the marker sits, from the stylesheets', () => {
  it('is out of the card’s flow, so no box moves, and takes no pointer events', () => {
    const rule = ruleIn(css, '.jm-detail-tag');
    expect(valueOf(rule, 'position')).toBe('absolute');
    expect(valueOf(rule, 'pointer-events')).toBe('none');
  });

  it('takes the bottom right corner on a full card, not the top right of the other markers', () => {
    const rule = ruleIn(css, '.jm-detail-tag');
    expect(valueOf(rule, 'right')).toBe('0');
    expect(valueOf(rule, 'bottom')).toBe('0');
    expect(valueOf(rule, 'top')).toBeUndefined();
  });

  it('sits in the expanded card’s header, which is its containing block', () => {
    expect(valueOf(ruleIn(cardCss, '.jm-card__header'), 'position')).toBe('relative');
  });

  it('is a 12px icon in the middle of the compact card’s right edge, clear of the corners', () => {
    const rule = ruleIn(css, '.jm-detail-tag--icon-only');
    expect(valueOf(rule, 'top')).toBe('50%');
    expect(valueOf(rule, 'bottom')).toBe('auto');
    expect(valueOf(rule, 'transform')).toBe('translateY(-50%)');
    const icon = ruleIn(css, '.jm-detail-tag__icon');
    expect(valueOf(icon, 'height')).toBe('12px');

    // The compact card is 48px tall with a 1px border. Centred, the icon spans 18px to 30px; the
    // decision's 8px diamond, turned 45°, reaches 16.7px from the top at the top right corner
    // (top 6px) and 31.3px at the bottom right (bottom 6px). The stale dot reaches 15px or 33px.
    const card = 48;
    const iconTop = 1 + (card - 2 - 12) / 2;
    const iconBottom = iconTop + 12;
    const halfDiagonal = (8 * Math.SQRT2) / 2;
    expect(iconTop).toBeGreaterThan(1 + 6 + 4 + halfDiagonal);
    expect(iconBottom).toBeLessThan(card - 1 - 6 - 4 - halfDiagonal);
  });

  it('leaves the compact card’s title 20px from the edge, or 32px beside a diamond and a dot', () => {
    const card = '.jm-card--level-1';
    const kinds = {
      plain: { marks: '', padding: card },
      decision: { marks: '.jm-card--decision', padding: `${card}.jm-card--decision` },
      stale: { marks: '.jm-card--stale', padding: `${card}.jm-card--stale` },
      both: {
        marks: '.jm-card--decision.jm-card--stale',
        padding: `${card}.jm-card--decision.jm-card--stale`,
      },
    } as const;
    const inset = (kind: keyof typeof kinds): number => {
      const { marks, padding } = kinds[kind];
      const rule = ruleIn(cardCss, padding);
      const right =
        kind === 'plain'
          ? valueOf(rule, 'padding')?.split(/\s+(?=var)/)[1]
          : valueOf(rule, 'padding-right');
      const title = ruleIn(
        cardCss.replaceAll(/\s*\n\s*/g, ' '),
        `${card}.jm-card--has-detail${marks}:not([data-mark]) .jm-card__title`,
      );
      return px(right) + px(valueOf(title, 'margin-right'));
    };
    // The icon is 12px wide and 2px in from the edge, so 20px leaves it 4px of air.
    const right = px(valueOf(ruleIn(css, '.jm-detail-tag--icon-only'), 'right'));
    expect(right + 12 + 4).toBe(18);
    expect(inset('plain')).toBe(20);
    expect(inset('decision')).toBe(20);
    expect(inset('stale')).toBe(20);
    expect(inset('both')).toBe(32);
  });

  it('stands aside for a review tag’s room on a marked compact card', () => {
    // Each rule that leaves the icon room applies only without a mark: a tag's room is wider.
    const rules = cardCss.match(/\.jm-card--has-detail[^{]*\{/g) ?? [];
    const titleRules = rules.filter((rule) => rule.includes('.jm-card__title'));
    expect(titleRules.length).toBeGreaterThanOrEqual(3);
    for (const rule of titleRules) {
      expect(rule).toContain(':not([data-mark])');
    }
  });
});

describe('the marker’s contrast, from the tokens', () => {
  it('draws its word and icon in the text colour on the muted surface, 4.5:1 or better', () => {
    const rule = ruleIn(css, '.jm-detail-tag');
    const background = colourOf(rule, 'background');
    expect(background).toBe(token('color-surface-muted'));
    expect(colourOf(rule, 'color')).toBe(token('color-text'));
    const ratio = contrast(colourOf(rule, 'color'), background);
    expect(ratio).toBeGreaterThanOrEqual(4.5);
    expect(ratio).toBeCloseTo(14.1, 1);
  });

  it('draws the level 1 icon in the muted text colour on the card’s white, 3:1 or better', () => {
    const colour = colourOf(ruleIn(css, '.jm-detail-tag--icon-only'), 'color');
    expect(colour).toBe(token('color-text-muted'));
    const ratio = contrast(colour, token('color-surface'));
    expect(ratio).toBeGreaterThanOrEqual(3);
    expect(ratio).toBeCloseTo(7.5, 1);
  });
});
