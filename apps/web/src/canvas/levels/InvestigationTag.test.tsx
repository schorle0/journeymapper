import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { InvestigationName, InvestigationTag } from './InvestigationTag';

// The investigation marker (DECISION-CONTRACT 6.6): its markup, and its colours against the
// tokens. jsdom loads no CSS, and Vitest empties imported CSS, so the stylesheets are read from
// disk, as the SVG export's test reads the tokens.

const tokens = readFileSync(resolve(import.meta.dirname, '../../styles/tokens.css'), 'utf8');
const css = readFileSync(resolve(import.meta.dirname, 'InvestigationTag.css'), 'utf8');
const cardCss = readFileSync(resolve(import.meta.dirname, 'Card.css'), 'utf8');

/** A token's colour, as `#rrggbb`. */
function token(name: string): string {
  const value = new RegExp(`--jm-color-${name}:\\s*(#[0-9a-f]{6});`).exec(tokens)?.[1];
  if (value === undefined) throw new Error(`Expected tokens.css to define --jm-color-${name}.`);
  return value;
}

/** The body of the rule in `source` whose selector list holds exactly this selector. */
function ruleIn(source: string, selector: string): string {
  const escaped = selector.replaceAll('.', '\\.');
  // The selector ends the list or is followed by more selectors, up to the rule's brace.
  const body = new RegExp(`${escaped}\\s*(?:,[^{}]*)?\\{([^}]*)\\}`).exec(source)?.[1];
  if (body === undefined) throw new Error(`Expected the stylesheet to hold ${selector}.`);
  return body;
}

/** The body of the rule for exactly this selector in InvestigationTag.css. */
function ruleOf(selector: string): string {
  return ruleIn(css, selector);
}

/** The colour token a declaration of the rule points at, resolved from tokens.css. */
function colourOf(selector: string, property: string): string {
  const declaration = new RegExp(`(?:^|[\\s;])${property}:\\s*([^;]*);`).exec(
    ruleOf(selector),
  )?.[1];
  const name = /var\(--jm-color-([a-z-]+)\)/.exec(declaration ?? '')?.[1];
  if (name === undefined) {
    throw new Error(`Expected ${selector} to set ${property} from a colour token.`);
  }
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

describe('InvestigationTag', () => {
  it('is a marker that is hidden from assistive technology, with a ring and a word', () => {
    const { container } = render(<InvestigationTag />);

    const tag = container.firstElementChild;
    expect(tag).toHaveClass('jm-investigation-tag');
    expect(tag).toHaveAttribute('aria-hidden', 'true');
    expect(tag?.querySelector('.jm-investigation-tag__ring')).not.toBeNull();
    // Only the ring and the word, in that order, and no inline box: the stylesheet places it.
    expect([...(tag?.children ?? [])].map((part) => part.className)).toStrictEqual([
      'jm-investigation-tag__ring',
      'jm-investigation-tag__word',
    ]);
    expect(tag).not.toHaveAttribute('style');
  });

  it('draws the word from data-word, so it is no text of the card it sits in', () => {
    const { container } = render(<InvestigationTag />);

    expect(container.querySelector('.jm-investigation-tag__word')).toHaveAttribute(
      'data-word',
      'Investigating',
    );
    expect(container).toHaveTextContent(/^$/);
    expect(css).toMatch(
      /\.jm-investigation-tag__word::after\s*\{[^}]*content:\s*attr\(data-word\)/,
    );
  });

  it('is placed in the corner out of the card’s flow, so no box moves', () => {
    const rule = ruleOf('.jm-investigation-tag');
    expect(rule).toMatch(/position:\s*absolute/);
    expect(rule).toMatch(/top:\s*0;/);
    expect(rule).toMatch(/right:\s*0;/);
    expect(rule).toMatch(/pointer-events:\s*none/);
  });
});

describe('the header’s room beside the marker, from the stylesheets', () => {
  /** The value of one declaration in a rule body. */
  function valueOf(rule: string, property: string): string | undefined {
    return new RegExp(`(?:^|[\\s;])${property}:\\s*([^;]*);`).exec(rule)?.[1];
  }

  it('is on the expanded card only: the collapsed card carries one marker (VISUAL-CONTRACT 5.2)', () => {
    expect(cardCss).not.toMatch(/\.jm-card--level-[123]\.jm-card--investigating/);
  });

  it('keeps the word’s room, 84px, beside the expanded card’s title', () => {
    const rule = ruleIn(cardCss, '.jm-card--expanded.jm-card--investigating .jm-card__head');
    expect(valueOf(rule, 'margin-right')).toBe('calc(3 * var(--jm-space-6) - var(--jm-space-3))');
  });
});

describe('InvestigationName', () => {
  it('says ", under investigation" in visually hidden text', () => {
    render(<InvestigationName />);

    expect(screen.getByText(', under investigation')).toHaveClass('jm-visually-hidden');
  });
});

describe('the marker’s contrast, from the tokens', () => {
  const background = colourOf('.jm-investigation-tag', 'background');

  it('is greys only: the muted surface, the text colour and a ring in it', () => {
    expect(background).toBe(token('surface-muted'));
    expect(colourOf('.jm-investigation-tag', 'color')).toBe(token('text'));
    expect(colourOf('.jm-investigation-tag__ring', 'border')).toBe(token('text'));
  });

  it('gives its word at least 4.5:1 on its background (WCAG 2.2 AA)', () => {
    const ratio = contrast(colourOf('.jm-investigation-tag', 'color'), background);
    expect(ratio).toBeGreaterThanOrEqual(4.5);
    // The ratio the stylesheet's comment states.
    expect(ratio).toBeCloseTo(18.2, 1);
  });

  it('gives its ring at least 3:1 on its background (a UI part)', () => {
    const ratio = contrast(colourOf('.jm-investigation-tag__ring', 'border'), background);
    expect(ratio).toBeGreaterThanOrEqual(3);
    expect(ratio).toBeCloseTo(18.2, 1);
  });

  it('is worked out by the WCAG formula: 21:1 for black on white, 1:1 for a colour on itself', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
  });
});
