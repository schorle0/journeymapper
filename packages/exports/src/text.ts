// Small text helpers shared by the exports. Pure: the same input always gives the same text.

/**
 * A stored text as it goes on one line: line breaks (including the Unicode ones) become one space
 * and the ends are trimmed. This is how the stage and journey briefs write stored text
 * (DEPTH-CONTRACT 2.1), so a title or description in an export reads the same as in a brief and
 * can't carry a line break into the YAML front matter of a SKILL.md.
 */
export function oneLine(text: string): string {
  return text
    .split(/[\n\r\v\f\u0085\u2028\u2029]+/u)
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .join(' ');
}

/** A title as an export quotes it: on one line, in straight double quotes. */
export function quoted(title: string): string {
  return `"${oneLine(title)}"`;
}

// Written out rather than asked of `Intl`: ICU spells September "Sept" in en-GB from version 72, and
// an export has to read the same whichever Node wrote it.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * The day a version was released, as `21 Oct 2026`, in UTC. A value that is not a date comes out as
 * it was stored, so a bad record never stops an export.
 */
export function formatReleased(iso: string): string {
  const at = new Date(iso);
  // A date that can't be read has no month either.
  const month = MONTHS[at.getUTCMonth()];
  return month === undefined ? iso : `${at.getUTCDate()} ${month} ${at.getUTCFullYear()}`;
}
