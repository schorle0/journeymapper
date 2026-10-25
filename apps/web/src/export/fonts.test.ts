import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { FONT_FILES, loadFontCss } from './fonts';
import type { FontFetch, FontFile } from './fonts';

// --- Fakes -------------------------------------------------------------------------------------

/** Bytes that differ from file to file and cover every byte value, so base64 mistakes show. */
function bytesFor(url: string, length = 300): Uint8Array<ArrayBuffer> {
  const seed = Array.from(url).reduce((sum, char) => sum + (char.codePointAt(0) ?? 0), 0);
  return Uint8Array.from({ length }, (_, index) => (seed + index * 7) % 256);
}

function base64Of(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

function okResponse(bytes: Uint8Array<ArrayBuffer>): Awaited<ReturnType<FontFetch>> {
  return { ok: true, status: 200, arrayBuffer: () => Promise.resolve(bytes.buffer) };
}

function fakeFetch(length?: number): ReturnType<typeof vi.fn<FontFetch>> {
  return vi.fn<FontFetch>((url) => Promise.resolve(okResponse(bytesFor(url, length))));
}

interface Rule {
  family: string | undefined;
  weight: string | undefined;
  style: string | undefined;
  src: string | undefined;
}

/** The declarations of each `@font-face` rule, in order. */
function parseRules(css: string): Rule[] {
  return [...css.matchAll(/@font-face\{([^}]*)\}/g)].map(([, body = '']) => {
    const declaration = (property: string): string | undefined =>
      new RegExp(`${property}:([^;]*)`).exec(body)?.[1];
    return {
      family: declaration('font-family'),
      weight: declaration('font-weight'),
      style: declaration('font-style'),
      // The data URL holds a ";", so the source is read up to its closing format().
      src: /src:(url\(.*\) format\('woff2'\))/.exec(body)?.[1],
    };
  });
}

// --- The bundled files -------------------------------------------------------------------------

describe('FONT_FILES', () => {
  it('lists Libre Franklin, Lora and Geist Mono in the weights of fonts.css, in its order (B91)', () => {
    expect(
      FONT_FILES.map(({ family, weight, style }) => `${family} ${weight} ${style}`),
    ).toStrictEqual([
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

  it('declares each face as styles/fonts.css does: its family, weight and style', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../styles/fonts.css'), 'utf8');
    const faces = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, body = '']) => {
      const read = (property: string): string =>
        new RegExp(`${property}:\\s*([^;]*);`).exec(body)?.[1]?.trim() ?? '';
      return `${read('font-family').replaceAll("'", '')} ${read('font-weight')} ${read('font-style')}`;
    });
    expect(faces).toStrictEqual(
      FONT_FILES.map(({ family, weight, style }) => `${family} ${weight} ${style}`),
    );
  });

  it('points at the same woff2 files that styles/fonts.css does', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../styles/fonts.css'), 'utf8');
    const named = [...css.matchAll(/url\('@fontsource\/[^']*\/files\/([^']+\.woff2)'\)/g)].map(
      (match) => match[1],
    );
    expect(named).toHaveLength(8);
    FONT_FILES.forEach((file, index) => {
      expect(file.url.endsWith(`/${named[index]}`)).toBe(true);
    });
  });
});

// --- loadFontCss -------------------------------------------------------------------------------

describe('loadFontCss', () => {
  it('gives eight @font-face rules with the right families, weights, styles and data URLs', async () => {
    const css = await loadFontCss(fakeFetch());
    const rules = parseRules(css);
    expect(rules).toHaveLength(8);
    expect(css.match(/@font-face/g)).toHaveLength(8);

    const expected = [
      ['Libre Franklin', '400', 'normal'],
      ['Libre Franklin', '500', 'normal'],
      ['Libre Franklin', '600', 'normal'],
      ['Libre Franklin', '700', 'normal'],
      ['Lora', '400', 'normal'],
      ['Lora', '400', 'italic'],
      ['Geist Mono', '400', 'normal'],
      ['Geist Mono', '500', 'normal'],
    ];
    rules.forEach((rule, index) => {
      const [family, weight, style] = expected[index] ?? [];
      const url = FONT_FILES[index]?.url ?? '';
      expect(rule.family).toBe(`'${family}'`);
      expect(rule.weight).toBe(weight);
      expect(rule.style).toBe(style);
      expect(rule.src).toBe(
        `url(data:font/woff2;base64,${base64Of(bytesFor(url))}) format('woff2')`,
      );
    });
  });

  it('requests each of the eight files once, and only from the same origin', async () => {
    const fetchFont = fakeFetch();
    await loadFontCss(fetchFont);
    expect(fetchFont).toHaveBeenCalledTimes(8);
    const requested = fetchFont.mock.calls.map(([url]) => url);
    expect(requested).toStrictEqual(FONT_FILES.map((file) => file.url));
    for (const url of requested) {
      expect(new URL(url, globalThis.location.href).origin).toBe(globalThis.location.origin);
      expect(url).toMatch(/\.woff2$/);
    }
  });

  it('encodes a large file correctly, past the size it converts in one go', async () => {
    const css = await loadFontCss(fakeFetch(100_003));
    const [first] = parseRules(css);
    const expected = base64Of(bytesFor(FONT_FILES[0]?.url ?? '', 100_003));
    expect(first?.src).toBe(`url(data:font/woff2;base64,${expected}) format('woff2')`);
  });

  it('writes an empty file as an empty data URL rather than failing', async () => {
    const css = await loadFontCss(fakeFetch(0));
    expect(parseRules(css)[0]?.src).toBe("url(data:font/woff2;base64,) format('woff2')");
  });

  it('has no network address in it, only data', async () => {
    const css = await loadFontCss(fakeFetch());
    expect(css).not.toMatch(/https?:|\/\/|@import/);
  });

  it('rejects with the file and status when a file cannot be loaded', async () => {
    const missing = vi.fn<FontFetch>((url) =>
      Promise.resolve(
        url.includes('libre-franklin-latin-600-normal')
          ? { ok: false, status: 404, arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) }
          : okResponse(bytesFor(url)),
      ),
    );
    await expect(loadFontCss(missing)).rejects.toThrow(
      /libre-franklin-latin-600-normal\.woff2 could not be loaded \(status 404\)/,
    );
  });

  it('passes on a fetch that fails, such as a network error, as it is', async () => {
    const down = vi.fn<FontFetch>(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(loadFontCss(down)).rejects.toThrow('Failed to fetch');
  });

  describe('same-origin guard', () => {
    const file = (url: string): FontFile => ({
      family: 'Libre Franklin',
      weight: 400,
      style: 'normal',
      url,
    });

    it.each([
      'https://fonts.example.com/franklin.woff2',
      '//cdn.example.com/franklin.woff2',
      'http://localhost:3001/franklin.woff2',
      'data:font/woff2;base64,AAAA',
    ])('refuses %s without fetching it', async (url) => {
      const fetchFont = fakeFetch();
      await expect(loadFontCss(fetchFont, [file(url)])).rejects.toThrow(
        /not on this app's own origin/,
      );
      expect(fetchFont).not.toHaveBeenCalled();
    });

    it.each([
      '/assets/libre-franklin-latin-400-normal-abc123.woff2',
      'assets/franklin.woff2',
      `${globalThis.location.origin}/assets/franklin.woff2`,
    ])('allows %s', async (url) => {
      const fetchFont = fakeFetch();
      await expect(loadFontCss(fetchFont, [file(url)])).resolves.toContain('@font-face');
      expect(fetchFont).toHaveBeenCalledExactlyOnceWith(url);
    });

    it('fetches nothing at all when any one file is from another origin', async () => {
      const fetchFont = fakeFetch();
      const files = [file('/a.woff2'), file('https://fonts.example.com/b.woff2')];
      await expect(loadFontCss(fetchFont, files)).rejects.toThrow(/not on this app's own origin/);
      // The first file may already be on its way, but the second was never asked for.
      expect(fetchFont.mock.calls.map(([url]) => url)).not.toContain(
        'https://fonts.example.com/b.woff2',
      );
    });
  });
});
