// Saving an export (contract 10). The browser has no "save this blob" call, so a temporary link
// with a `download` name is clicked, which is how every in-page download works.

/**
 * Saves `blob` to the user's downloads under `filename`. The link is never visible and is gone
 * again before this returns.
 */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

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
 * A safe file name for a journey: lowercase letters and digits, with every other run of
 * characters turned into one hyphen and none at either end. Accented letters keep their base
 * letter first, so Danish names stay readable: "Hjemmepleje på Ærø" gives "hjemmepleje-pa-aero".
 * "Frailty pathway (demo)" gives "frailty-pathway-demo.svg"; a name with nothing usable in it
 * gives "journey".
 */
export function exportFilename(journeyName: string, extension: 'svg' | 'png'): string {
  const slug = journeyName
    .toLowerCase()
    .replace(/[æøœßđł]/g, (letter) => PLAIN_LETTERS[letter] ?? letter)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${slug === '' ? 'journey' : slug}.${extension}`;
}
