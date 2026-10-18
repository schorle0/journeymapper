import monoRegularUrl from '@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2?url';
import monoSemiBoldUrl from '@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-600-normal.woff2?url';
import sansRegularUrl from '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff2?url';
import sansSemiBoldUrl from '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff2?url';

// The fonts for an exported file (B28, contract 10). A saved SVG can't point at the app's font
// files, so each is read once and written into the file as a data URL. The files are the ones
// styles/fonts.css uses; they come from the app's own origin, so export makes no outbound call.

export interface FontFile {
  family: string;
  weight: 400 | 600;
  url: string;
}

/** The four bundled faces, in the same order as styles/fonts.css. */
export const FONT_FILES: readonly FontFile[] = [
  { family: 'IBM Plex Sans', weight: 400, url: sansRegularUrl },
  { family: 'IBM Plex Sans', weight: 600, url: sansSemiBoldUrl },
  { family: 'IBM Plex Mono', weight: 400, url: monoRegularUrl },
  { family: 'IBM Plex Mono', weight: 600, url: monoSemiBoldUrl },
];

/** What `loadFontCss` needs of `fetch`, so a test can hand it a fake. */
export type FontFetch = (url: string) => Promise<Pick<Response, 'ok' | 'status' | 'arrayBuffer'>>;

const defaultFetch: FontFetch = (url) => fetch(url);

// btoa takes a binary string, and spreading a whole font into String.fromCharCode would overflow
// the call stack, so convert in slices.
const SLICE = 0x8000;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let start = 0; start < bytes.length; start += SLICE) {
    binary += String.fromCharCode(...bytes.subarray(start, start + SLICE));
  }
  return btoa(binary);
}

/** Throws unless `url` is on the page's own origin; a font from anywhere else is never fetched. */
function assertSameOrigin(url: string): void {
  const { origin, href } = globalThis.location;
  if (new URL(url, href).origin !== origin) {
    throw new Error(`The font file ${url} is not on this app's own origin, so it was not loaded.`);
  }
}

async function fontFaceRule(file: FontFile, fetchFont: FontFetch): Promise<string> {
  assertSameOrigin(file.url);
  const response = await fetchFont(file.url);
  if (!response.ok) {
    throw new Error(
      `The font file ${file.url} could not be loaded (status ${response.status}), so the export has no fonts.`,
    );
  }
  const data = toBase64(new Uint8Array(await response.arrayBuffer()));
  return `@font-face{font-family:'${file.family}';font-style:normal;font-weight:${file.weight};src:url(data:font/woff2;base64,${data}) format('woff2')}`;
}

/**
 * `@font-face` rules for IBM Plex Sans and Mono (400 and 600, latin), each file inlined as a
 * base64 data URL. Reads the files with `fetch` from the app's own origin; pass `fetchFont` and
 * `files` only to test.
 */
export async function loadFontCss(
  fetchFont: FontFetch = defaultFetch,
  files: readonly FontFile[] = FONT_FILES,
): Promise<string> {
  const rules = await Promise.all(files.map((file) => fontFaceRule(file, fetchFont)));
  return rules.join('\n');
}
