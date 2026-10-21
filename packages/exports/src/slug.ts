// Slugs (DEPTH-CONTRACT 3): the folder and file names of an export.

/** The longest a slug can be. */
const MAX_SLUG_LENGTH = 64;

/** What a slug is when nothing in the text can be used. */
const NOTHING_LEFT = 'untitled';

/** Letters that don't split into a base letter and an accent, spelt out in plain letters. */
const PLAIN_LETTERS: Readonly<Record<string, string>> = {
  æ: 'ae',
  ø: 'o',
  œ: 'oe',
  ß: 'ss',
  đ: 'd',
  ł: 'l',
};

/**
 * A file-name-safe version of a name: lower case, with accents folded the way the web app folds
 * the file names of its image exports (`på Ærø` gives `pa-aero`), every run of characters outside
 * `a-z0-9` turned into one hyphen, no hyphen at either end, and at most 64 characters, cut so
 * that it doesn't end in a hyphen. Text with nothing usable in it gives `untitled`.
 */
export function slug(text: string): string {
  const hyphenated = text
    .toLowerCase()
    .replace(/[æøœßđł]/gu, (letter) => PLAIN_LETTERS[letter] ?? letter)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+/u, '');
  const cut = hyphenated.slice(0, MAX_SLUG_LENGTH).replace(/-+$/u, '');
  return cut === '' ? NOTHING_LEFT : cut;
}

/**
 * Gives each item the slug of its text, and the second item with a slug the suffix `-2`, the
 * third `-3` and so on, in the order the items come in. A suffixed slug another item already
 * has (`A`, `A`, `A 2`) is stepped on to the next free one, so no two items share a slug.
 *
 * With a `maxLength`, a suffixed slug stays within it: the slug is cut to leave room for the
 * suffix, and a hyphen the cut leaves at its end goes, so the suffix never follows one.
 */
export function uniqueSlugs<T>(
  items: readonly T[],
  textOf: (item: T) => string,
  maxLength: number = Number.POSITIVE_INFINITY,
): { item: T; slug: string }[] {
  const taken = new Set<string>();
  return items.map((item) => {
    const base = slug(textOf(item));
    let candidate = base;
    for (let count = 2; taken.has(candidate); count += 1) {
      const suffix = `-${count}`;
      candidate = `${base.slice(0, maxLength - suffix.length).replace(/-+$/u, '')}${suffix}`;
    }
    taken.add(candidate);
    return { item, slug: candidate };
  });
}
