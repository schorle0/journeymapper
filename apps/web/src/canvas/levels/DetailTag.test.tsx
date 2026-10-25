import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { DetailName, DetailTag } from './DetailTag';

// The detail marker (DEPTH-CONTRACT 6.3), on the expanded card since M8 (VISUAL-CONTRACT 5.2): its
// markup, where the stylesheets put it so no box moves, and its colours against the tokens. jsdom
// loads no CSS, and Vitest empties imported CSS, so the stylesheets are read from disk.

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

  it('is on the expanded card only: the collapsed card carries one marker (VISUAL-CONTRACT 5.2)', () => {
    // No rule makes room for it on a compact card any more, and it has no icon-only form.
    expect(css).not.toContain('--icon-only');
    expect(cardCss).not.toMatch(/\.jm-card--has-detail[^{]*\.jm-card__title/);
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
    // The ratio the stylesheet's comment states: near-black on the canvas grey (B97).
    expect(ratio).toBeCloseTo(18.2, 1);
  });

  it('edges the chip with the hairline, as round 4 draws a chip', () => {
    const rule = ruleIn(css, '.jm-detail-tag');
    expect(valueOf(rule, 'box-shadow')).toBe('inset 0 0 0 1px var(--jm-color-border)');
    expect(token('color-border')).toBe('#e5e5e5');
  });
});
