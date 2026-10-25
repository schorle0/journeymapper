import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

// The design tokens, the fonts and the shared control styles (VISUAL-CONTRACT 5.1, B91). jsdom
// loads no CSS and Vitest empties imported CSS, so the stylesheets are read from disk.

const read = (name: string): string => readFileSync(resolve(import.meta.dirname, name), 'utf8');
const tokens = read('tokens.css');
const fonts = read('fonts.css');
const controls = read('controls.css');
const base = read('base.css');

/** The value of a custom property in tokens.css, or undefined. */
function token(name: string): string | undefined {
  return new RegExp(`--jm-${name}:\\s*([^;]+);`).exec(tokens)?.[1]?.trim();
}

describe('tokens.css', () => {
  it('names the design system’s palette (VISUAL-CONTRACT 5.1)', () => {
    expect({
      page: token('color-page'),
      canvas: token('color-canvas'),
      card: token('color-surface'),
      border: token('color-border'),
      greyLine: token('color-grey-line'),
      muted: token('color-text-muted'),
      text: token('color-text'),
      primary: token('color-primary'),
      fix: token('color-fix'),
      navy: token('color-navy'),
      buttonDefault: token('color-button-default'),
      inputFill: token('color-input-fill'),
      fieldBorder: token('color-field-border'),
    }).toStrictEqual({
      page: '#fafafa',
      canvas: '#f5f5f5',
      card: '#ffffff',
      border: '#e5e5e5',
      greyLine: '#a1a1a1',
      muted: '#6b6b6b',
      text: '#0a0a0a',
      primary: '#171717',
      fix: '#c81e1e',
      navy: '#0e1233',
      buttonDefault: 'rgba(255, 253, 253, 0.5)',
      inputFill: 'rgba(229, 229, 229, 0.3)',
      fieldBorder: '#8f8f8f',
    });
  });

  it('maps the app’s existing tokens onto it, so the app is neutral', () => {
    expect(token('color-bg')).toBe(token('color-page'));
    expect(token('color-accent')).toBe(token('color-primary'));
    expect(token('color-accent-soft')).toBe(token('color-canvas'));
    expect(token('color-surface-muted')).toBe(token('color-canvas'));
    expect(token('color-off-target')).toBe(token('color-fix'));
    expect(token('color-connector')).toBe(token('color-grey-line'));
    // Only what needs fixing is red: the rest of the status colours are greys.
    expect(token('color-on-target')).toBe(token('color-text-muted'));
    expect(token('color-unknown')).toBe(token('color-text-muted'));
    expect(token('color-warning')).toBe(token('color-text-muted'));
  });

  it('has 2 px corners and keeps the 4 px spacing scale', () => {
    expect(token('radius-1')).toBe('2px');
    expect(token('radius-2')).toBe('2px');
    expect([1, 2, 3, 4, 5, 6].map((step) => token(`space-${step}`))).toStrictEqual([
      '4px',
      '8px',
      '12px',
      '16px',
      '24px',
      '32px',
    ]);
  });

  it('sets the interface in Libre Franklin, prose in Lora and ids in Geist Mono', () => {
    expect(token('font-sans')).toMatch(/^'Libre Franklin',/);
    expect(token('font-prose')).toMatch(/^'Lora',/);
    expect(token('font-mono')).toMatch(/^'Geist Mono',/);
  });
});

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

/** A token's `#rrggbb` value, from tokens.css. */
function colour(name: string): string {
  const value = token(`color-${name}`);
  if (value === undefined || !/^#[0-9a-f]{6}$/.test(value)) {
    throw new Error(`Expected tokens.css to define --jm-color-${name} as #rrggbb.`);
  }
  return value;
}

describe('contrast of the tokens (B97)', () => {
  it('gives muted text at least 4.5:1 on the canvas', () => {
    expect(contrast(colour('text-muted'), colour('canvas'))).toBeGreaterThanOrEqual(4.5);
  });

  it('gives the fix red at least 4.5:1 on the canvas', () => {
    expect(contrast(colour('fix'), colour('canvas'))).toBeGreaterThanOrEqual(4.5);
  });

  it('gives a field’s border at least 3:1 on white', () => {
    expect(contrast(colour('field-border'), colour('surface'))).toBeGreaterThanOrEqual(3);
  });

  it('is worked out by the WCAG formula: 21:1 for black on white, 1:1 for a colour on itself', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
  });
});

describe('fonts.css', () => {
  const faces = [...fonts.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, body = '']) => ({
    family: /font-family:\s*'([^']+)'/.exec(body)?.[1],
    style: /font-style:\s*(\w+)/.exec(body)?.[1],
    weight: /font-weight:\s*(\d+)/.exec(body)?.[1],
    file: /url\('(@fontsource\/[^']+\.woff2)'\)/.exec(body)?.[1],
  }));

  it('declares the three families in the weights the design uses', () => {
    expect(faces.map(({ family, style, weight }) => `${family} ${weight} ${style}`)).toStrictEqual([
      'Libre Franklin 400 normal',
      'Libre Franklin 500 normal',
      'Libre Franklin 600 normal',
      'Libre Franklin 700 normal',
      'Lora 400 normal',
      'Lora 400 italic',
      'Geist Mono 400 normal',
      'Geist Mono 500 normal',
    ]);
  });

  it('serves Latin woff2 files from the installed packages, and fetches nothing', () => {
    expect(fonts).not.toMatch(/https?:/);
    for (const { file } of faces) {
      expect(file).toMatch(/\/files\/[a-z-]+-latin-\d+-(normal|italic)\.woff2$/);
      expect(existsSync(resolve(import.meta.dirname, '../../node_modules', file ?? '?'))).toBe(
        true,
      );
    }
  });
});

describe('controls.css', () => {
  it('has the four kinds of button, and fields', () => {
    for (const selector of [
      '.jm-button',
      '.jm-button--primary',
      '.jm-button--ghost',
      '.jm-button--link',
      '.jm-input',
      '.jm-select',
      '.jm-textarea',
    ]) {
      expect(controls).toContain(selector);
    }
  });

  it('is at least 44 px high where the pointer is coarse', () => {
    const coarse = /@media \(pointer: coarse\)\s*\{([\s\S]*)\}\s*$/.exec(controls)?.[1] ?? '';
    expect(coarse).toMatch(/\.jm-button,\s*\.jm-input,\s*\.jm-select\s*\{\s*min-height:\s*44px;/);
  });

  it('presses to 97%, but only when motion is welcome', () => {
    const scales = [...controls.matchAll(/transform:\s*scale\(([\d.]+)\)/g)].map(([, by]) => by);
    expect(scales).toStrictEqual(['0.97']);
    expect(controls).toMatch(
      /@media \(prefers-reduced-motion: no-preference\)\s*\{[^}]*\{[^}]*scale\(0\.97\)/,
    );
  });

  it('gives fields 2 px corners (the radius token), the field border and the light fill', () => {
    const field = /\.jm-input,\s*\.jm-select,\s*\.jm-textarea\s*\{([^}]*)\}/.exec(controls)?.[1];
    expect(field).toContain('border: 1px solid var(--jm-color-field-border);');
    expect(field).toContain('border-radius: var(--jm-radius-1);');
    expect(field).toContain('background-color: var(--jm-color-input-fill);');
  });

  it('is brought in by base.css, before anything else', () => {
    expect(base).toMatch(/^[^@]*@import '\.\/controls\.css';/);
  });
});
