import { describe, expect, it } from 'vitest';

import { slug, uniqueSlugs } from './slug.js';

// Slugs and the collision rule (DEPTH-CONTRACT 3).

describe('slug', () => {
  it('makes lower case', () => {
    expect(slug('Access Care')).toBe('access-care');
  });

  it('turns every run of other characters into one hyphen', () => {
    expect(slug('Frailty pathway, end to end (demo)')).toBe('frailty-pathway-end-to-end-demo');
    expect(slug('a   b___c///d')).toBe('a-b-c-d');
  });

  it('keeps digits', () => {
    expect(slug('Ward 7B Discharge 2026')).toBe('ward-7b-discharge-2026');
  });

  it('trims hyphens from both ends', () => {
    expect(slug('  --Hello, world!--  ')).toBe('hello-world');
    expect(slug('(demo)')).toBe('demo');
  });

  it('folds accents and spells out the letters that have no accent form', () => {
    expect(slug('på Ærø')).toBe('pa-aero');
    expect(slug('Café Straße Łódź Søndergård')).toBe('cafe-strasse-lodz-sondergard');
    expect(slug('Œuvre đ')).toBe('oeuvre-d');
    expect(slug('Zoë, Núñez')).toBe('zoe-nunez');
  });

  it('folds like the web app does for file names, on a Danish name', () => {
    // apps/web/src/export `exportFilename('Hjemmepleje på Ærø', 'svg')` is 'hjemmepleje-pa-aero.svg'.
    expect(slug('Hjemmepleje på Ærø')).toBe('hjemmepleje-pa-aero');
  });

  it('cuts to 64 characters', () => {
    const long = `${'abcdefgh-'.repeat(20)}end`;
    expect(slug(long)).toBe(`${'abcdefgh-'.repeat(7)}a`);
    expect(slug(long)).toHaveLength(64);
  });

  it('keeps all 64 characters when the cut leaves a letter at the end', () => {
    expect(slug('a'.repeat(64))).toBe('a'.repeat(64));
    expect(slug('a'.repeat(70))).toBe('a'.repeat(64));
  });

  it('leaves no hyphen at the end after a cut', () => {
    // The 64th character is where the hyphen falls: 63 letters, a space, then more letters.
    expect(slug(`${'a'.repeat(63)} bbb`)).toBe('a'.repeat(63));
    expect(slug(`${'a'.repeat(63)} ${'b'.repeat(10)}`)).toHaveLength(63);
    // One character further and the hyphen is inside the slug, so it stays.
    expect(slug(`${'a'.repeat(62)} bbb`)).toBe(`${'a'.repeat(62)}-b`);
  });

  it('gives "untitled" when nothing is left', () => {
    expect(slug('')).toBe('untitled');
    expect(slug('   ')).toBe('untitled');
    expect(slug('!!! ???')).toBe('untitled');
    expect(slug('日本語')).toBe('untitled');
  });

  it('only ever gives lower-case words joined by single hyphens, of at most 64 characters', () => {
    // A fixed pseudo-random walk over letters, accents, symbols and spaces.
    const alphabet = [
      'a',
      'A',
      'b',
      'Z',
      '0',
      '9',
      ' ',
      '-',
      '_',
      '.',
      '!',
      '(',
      'Ø',
      'æ',
      'é',
      'ü',
      '日',
      '\n',
      '/',
      '\\',
    ];
    let seed = 7;
    const next = (): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed;
    };
    for (let run = 0; run < 500; run += 1) {
      const length = next() % 120;
      let text = '';
      for (let index = 0; index < length; index += 1) {
        text += alphabet[next() % alphabet.length] ?? '';
      }
      const result = slug(text);
      expect(result).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/u);
      expect(result.length).toBeLessThanOrEqual(64);
    }
  });
});

describe('uniqueSlugs', () => {
  const slugsOf = (...texts: string[]): string[] =>
    uniqueSlugs(texts, (text) => text).map((entry) => entry.slug);

  it('leaves slugs that differ as they are', () => {
    expect(slugsOf('Stay well', 'Access care')).toStrictEqual(['stay-well', 'access-care']);
  });

  it('gives the second item with a slug -2, the third -3, in the order given', () => {
    expect(slugsOf('Care', 'care', 'CARE!', 'Other', 'Care?')).toStrictEqual([
      'care',
      'care-2',
      'care-3',
      'other',
      'care-4',
    ]);
  });

  it('compares the slugs, not the texts', () => {
    expect(slugsOf('På', 'Pa')).toStrictEqual(['pa', 'pa-2']);
  });

  it('gives items with nothing usable "untitled", "untitled-2" and so on', () => {
    expect(slugsOf('???', '日本', '')).toStrictEqual(['untitled', 'untitled-2', 'untitled-3']);
  });

  it('never repeats a slug, even when a suffixed one is already another item', () => {
    expect(slugsOf('A', 'A', 'A 2', 'A')).toStrictEqual(['a', 'a-2', 'a-2-2', 'a-3']);
  });

  it('lets a suffixed slug run past 64 characters when it is given no limit', () => {
    const long = 'a'.repeat(64);
    expect(slugsOf(long, long, long)).toStrictEqual([long, `${long}-2`, `${long}-3`]);
  });

  it('keeps a suffixed slug within a limit, cutting the slug to leave room for the suffix', () => {
    const long = 'a'.repeat(64);
    const slugs = uniqueSlugs([long, long, long], (text) => text, 64).map((entry) => entry.slug);
    expect(slugs).toStrictEqual([long, `${'a'.repeat(62)}-2`, `${'a'.repeat(62)}-3`]);
  });

  it('leaves room for a suffix of more digits, and none for a slug that is not repeated', () => {
    const long = 'a'.repeat(64);
    const slugs = uniqueSlugs(
      Array.from({ length: 101 }, () => long),
      (text) => text,
      64,
    ).map((entry) => entry.slug);
    expect(slugs[0]).toBe(long);
    expect(slugs[1]).toBe(`${'a'.repeat(62)}-2`);
    expect(slugs[9]).toBe(`${'a'.repeat(61)}-10`);
    expect(slugs[10]).toBe(`${'a'.repeat(61)}-11`);
    expect(slugs[100]).toBe(`${'a'.repeat(60)}-101`);
    expect(new Set(slugs).size).toBe(101);
    expect(Math.max(...slugs.map((entry) => entry.length))).toBe(64);
  });

  it('cuts a hyphen off the slug before the suffix', () => {
    // 61 letters, a hyphen, then more: cut to 62 for "-2", it ends in the hyphen.
    const slugs = uniqueSlugs(['x', 'y'], () => `${'a'.repeat(61)} bb`, 64).map(
      (entry) => entry.slug,
    );
    expect(slugs).toStrictEqual([`${'a'.repeat(61)}-bb`, `${'a'.repeat(61)}-2`]);
  });

  it('keeps each item with its slug', () => {
    const items = [{ name: 'Care' }, { name: 'Care' }];
    expect(uniqueSlugs(items, (item) => item.name)).toStrictEqual([
      { item: items[0], slug: 'care' },
      { item: items[1], slug: 'care-2' },
    ]);
  });
});
