import { useMemo } from 'react';
import type { ReactNode } from 'react';

import './markdown.css';

// Detail pages are Markdown (docs/DEPTH-CONTRACT.md 6.2, B71). This is our own reader of a small
// subset. Parsing is pure and builds a typed tree; the renderer turns the tree into React elements.
// Nothing here builds an HTML string or sets innerHTML, so a page can't add an element, an
// attribute or a style of its own. HTML tags, images, tables, quotes and code fences are not in
// the subset: they come out as the text they are. Where the subset is silent, the reading follows
// CommonMark as far as the subset goes.

// --- The tree ----------------------------------------------------------------------------------

/** Inline content: text, and the marks that wrap it. */
export type Inline =
  | { type: 'text'; text: string }
  | { type: 'strong'; children: Inline[] }
  | { type: 'em'; children: Inline[] }
  /** Its text is never read for marks. */
  | { type: 'code'; text: string }
  /** Only ever an `http://` or `https://` address. */
  | { type: 'link'; href: string; children: Inline[] };

/** How many `#` a heading started with. */
export type HeadingDepth = 1 | 2 | 3;

/** A block of the page. List items hold the inline content of one item each. */
export type Block =
  | { type: 'heading'; depth: HeadingDepth; children: Inline[] }
  | { type: 'paragraph'; children: Inline[] }
  | { type: 'list'; ordered: false; items: Inline[][] }
  | { type: 'list'; ordered: true; start: number; items: Inline[][] };

// --- Inline parsing ----------------------------------------------------------------------------

/**
 * How many runs of `*` or `_` may be open at once. A run beyond this stays text, so a page can't
 * nest elements deeper than the renderer and React can follow (each run makes at most two). It
 * also keeps every search for a mark to close short, so a long run of unmatched marks costs time
 * in step with its length.
 */
const MAX_NESTING = 6;

/** The characters that can start something inline. Everything between them is plain text. */
const NEXT_MARK = /[`*_[!]/g;
/**
 * `[label](address)`: no brackets in the label, no spaces in the address, and its own brackets
 * only as pairs one level deep, as in `https://example.com/a_(b)`. Every part starts with a
 * different character, so a failed match is not retried and a long input can't make it slow.
 */
const LINK = /\[([^[\]]*)\]\(((?:[^\s()]|\([^\s()]*\))+)\)/uy;
const SPACE = /\s/u;
const WORD = /[\p{L}\p{N}]/u;

function isSpace(char: string | undefined): boolean {
  return char !== undefined && SPACE.test(char);
}

function isWord(char: string | undefined): boolean {
  return char !== undefined && WORD.test(char);
}

/**
 * Whether an address may be a link: `http://` and `https://` only, as written. A source's link
 * follows the same rule (CONTEXT-CONTRACT 2.7).
 */
export function isWebAddress(address: string): boolean {
  return address.startsWith('http://') || address.startsWith('https://');
}

/** Adds text to a list, joining it to the text before it. */
function pushText(list: Inline[], text: string): void {
  const last = list.at(-1);
  if (last?.type === 'text') {
    last.text += text;
  } else if (text !== '') {
    list.push({ type: 'text', text });
  }
}

function pushNode(list: Inline[], node: Inline): void {
  if (node.type === 'text') {
    pushText(list, node.text);
  } else {
    list.push(node);
  }
}

/** A run of marks that is open: waiting for its closing run, and holding what it has met since. */
interface OpenMark {
  char: '*' | '_';
  /** How many of its characters are still open: 1 is emphasis, 2 strong, 3 both. */
  size: number;
  children: Inline[];
}

/** The `[label](address)` that starts at `start`, with the index just after it. */
function linkAt(
  src: string,
  start: number,
): { label: string; address: string; end: number } | null {
  LINK.lastIndex = start;
  const found = LINK.exec(src);
  const label = found?.[1];
  const address = found?.[2];
  // A label of only spaces would be a link with no name for a screen reader to read.
  if (label === undefined || address === undefined || label.trim() === '') {
    return null;
  }
  return { label, address, end: LINK.lastIndex };
}

/** Where the lone backtick at `start` is closed by another lone backtick, or -1. */
function codeEnd(src: string, start: number): number {
  let at = src.indexOf('`', start + 1);
  while (at !== -1) {
    let end = at;
    while (src[end] === '`') {
      end += 1;
    }
    if (end - at === 1) {
      return at;
    }
    at = src.indexOf('`', end);
  }
  return -1;
}

/**
 * The inline marks in a run of text: `**strong**`, `*emphasis*`, `_emphasis_`, `` `code` `` and
 * `[label](https://address)`. A mark with no partner stays as text, and so does a link whose
 * address is not `http://` or `https://`, which is shown as the label and the address in
 * brackets. Read left to right in one pass with a short stack of open marks and no backtracking,
 * so no input makes it slow. Never throws.
 */
export function parseInline(src: string): Inline[] {
  const root: Inline[] = [];
  const open: OpenMark[] = [];
  const here = (): Inline[] => open.at(-1)?.children ?? root;

  // Closes what it can of the innermost open run of this character, using up to `room` of the
  // characters of the closing run: a closing `*` takes one off an opening `***`, leaving `**`
  // open. Runs opened since never closed, so they are text again. Returns the characters used.
  const close = (char: '*' | '_', room: number): number => {
    const index = open.findLastIndex((mark) => mark.char === char);
    const mark = open[index];
    if (mark === undefined) {
      return 0;
    }
    const children = mark.children;
    for (const later of open.splice(index + 1)) {
      pushText(children, later.char.repeat(later.size));
      for (const node of later.children) {
        pushNode(children, node);
      }
    }
    const used = Math.min(mark.size, room);
    const inner: Inline = { type: used === 1 ? 'em' : 'strong', children };
    const node: Inline = used === 3 ? { type: 'em', children: [inner] } : inner;
    mark.size -= used;
    if (mark.size === 0) {
      open.pop();
      here().push(node);
    } else {
      mark.children = [node];
    }
    return used;
  };

  // Over the limit, nothing opens.
  const start = (char: '*' | '_', size: number): boolean => {
    if (open.length >= MAX_NESTING) {
      return false;
    }
    open.push({ char, size, children: [] });
    return true;
  };

  let i = 0;
  while (i < src.length) {
    NEXT_MARK.lastIndex = i;
    const next = NEXT_MARK.exec(src)?.index ?? src.length;
    pushText(here(), src.slice(i, next));
    i = next;
    if (i >= src.length) {
      break;
    }

    const char = src.charAt(i);
    if (char === '`') {
      let end = i;
      while (src[end] === '`') {
        end += 1;
      }
      const closing = end - i === 1 ? codeEnd(src, i) : -1;
      if (closing === -1) {
        // A run of two or more is not a code span here, so a fence stays as written.
        pushText(here(), src.slice(i, end));
        i = end;
      } else {
        here().push({ type: 'code', text: src.slice(i + 1, closing) });
        i = closing + 1;
      }
    } else if (char === '*' || char === '_') {
      let end = i;
      while (src[end] === char) {
        end += 1;
      }
      const count = end - i;
      const before = src[i - 1];
      const after = src[end];
      if (char === '_' ? count !== 1 : count > 3) {
        pushText(here(), src.slice(i, end));
      } else {
        // A mark opens before something and closes after something, never beside a space. An
        // underscore inside a word is just an underscore.
        const canOpen = after !== undefined && !isSpace(after) && !(char === '_' && isWord(before));
        const canClose =
          before !== undefined && !isSpace(before) && !(char === '_' && isWord(after));
        let left = count;
        while (canClose && left > 0) {
          const used = close(char, left);
          if (used === 0) {
            break;
          }
          left -= used;
        }
        if (left > 0 && !(canOpen && start(char, left))) {
          pushText(here(), char.repeat(left));
        }
      }
      i = end;
    } else {
      // `[`, or `!` before one: an image is not in the subset, so it stays as written.
      const image = char === '!' && src[i + 1] === '[';
      const link = linkAt(src, image ? i + 1 : i);
      if (link === null) {
        pushText(here(), char);
        i += 1;
      } else if (image) {
        pushText(here(), src.slice(i, link.end));
        i = link.end;
      } else {
        // The label can't hold `[`, so it can't hold a link either.
        const label = parseInline(link.label);
        if (isWebAddress(link.address)) {
          here().push({ type: 'link', href: link.address, children: label });
        } else {
          // Not a web address: no link, so the address is shown rather than followed.
          for (const node of label) {
            pushNode(here(), node);
          }
          pushText(here(), ` (${link.address})`);
        }
        i = link.end;
      }
    }
  }

  // Marks still open never closed: they are the text they were.
  for (const mark of open.splice(0)) {
    pushText(root, mark.char.repeat(mark.size));
    for (const node of mark.children) {
      pushNode(root, node);
    }
  }
  return root;
}

// --- Block parsing -----------------------------------------------------------------------------

const LINE_BREAK = /\r\n|\r|\n/;
/** One to three `#`, a space, then the heading. The marker must start the line. */
const HEADING = /^(#{1,3})[ \t]+(\S.*)$/s;
/** `-` or `*`, or up to nine digits and `.`, then a space and the item. Starts the line too. */
const ITEM = /^(?:([-*])|(\d{1,9})\.)[ \t]+(\S.*)$/s;

/** A list that is still being read, one item per entry, one line per entry of an item. */
interface OpenList {
  ordered: boolean;
  start: number;
  items: string[][];
}

/** The text of the lines of one paragraph or item, as one line. */
function joinLines(lines: readonly string[]): Inline[] {
  return parseInline(lines.join(' '));
}

/**
 * The blocks of a page: headings (`#` to `###`), paragraphs, `-` or `*` lists and `1.` lists.
 * Blank lines separate blocks. A heading line, or a list item, also starts a new block when no
 * blank line comes before it, except that only `1.` starts a numbered list in the middle of a
 * paragraph, so a line that happens to begin `2020.` stays in its paragraph. Markers must start
 * the line. Lines of a paragraph join with a space. Any other line after an item, indented or
 * not, continues the item, except an unindented one after a blank line, which starts a paragraph.
 * A list goes on across blank lines. Everything else is paragraph text as written. Never throws.
 */
export function parseMarkdown(text: string): Block[] {
  const blocks: Block[] = [];
  const state: { paragraph: string[]; list: OpenList | null; afterBlank: boolean } = {
    paragraph: [],
    list: null,
    afterBlank: false,
  };

  const endParagraph = (): void => {
    if (state.paragraph.length > 0) {
      blocks.push({ type: 'paragraph', children: joinLines(state.paragraph) });
      state.paragraph = [];
    }
  };
  const endList = (): void => {
    const list = state.list;
    if (list !== null) {
      const items = list.items.map(joinLines);
      blocks.push(
        list.ordered
          ? { type: 'list', ordered: true, start: list.start, items }
          : { type: 'list', ordered: false, items },
      );
      state.list = null;
    }
  };

  for (const line of text.split(LINE_BREAK)) {
    if (line.trim() === '') {
      endParagraph();
      state.afterBlank = true;
      continue;
    }
    const indented = line.startsWith(' ') || line.startsWith('\t');
    const heading = indented ? null : HEADING.exec(line);
    const item = indented ? null : ITEM.exec(line);

    const hashes = heading?.[1];
    const title = heading?.[2];
    if (hashes !== undefined && title !== undefined) {
      endParagraph();
      endList();
      const depth = hashes.length === 1 ? 1 : hashes.length === 2 ? 2 : 3;
      blocks.push({ type: 'heading', depth, children: parseInline(title.trim()) });
      state.afterBlank = false;
      continue;
    }

    const bullet = item?.[1];
    const digits = item?.[2];
    const itemText = item?.[3];
    const ordered = digits !== undefined;
    const startsItem =
      itemText !== undefined &&
      (state.paragraph.length === 0 || bullet !== undefined || Number(digits) === 1);
    if (itemText !== undefined && startsItem) {
      if (state.list?.ordered === ordered) {
        state.list.items.push([itemText.trim()]);
      } else {
        endParagraph();
        endList();
        state.list = { ordered, start: Number(digits ?? 0), items: [[itemText.trim()]] };
      }
    } else if (state.list !== null && (indented || !state.afterBlank)) {
      state.list.items.at(-1)?.push(line.trim());
    } else {
      endList();
      state.paragraph.push(line.trim());
    }
    state.afterBlank = false;
  }
  endParagraph();
  endList();
  return blocks;
}

// --- Rendering ---------------------------------------------------------------------------------

const HEADING_TAGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const;

/** The element for a heading: the page's level for `#`, one more for each extra `#`, to `h6`. */
function headingTag(headingLevel: number, depth: HeadingDepth): (typeof HEADING_TAGS)[number] {
  // A level that isn't a number is treated as 1 rather than drawing an element that doesn't exist.
  const first = Math.max(1, Math.trunc(headingLevel) || 1);
  return HEADING_TAGS[Math.min(6, first + depth - 1) - 1] ?? 'h6';
}

function renderInline(nodes: readonly Inline[]): ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.type) {
      case 'text':
        return node.text;
      case 'strong':
        return <strong key={index}>{renderInline(node.children)}</strong>;
      case 'em':
        return <em key={index}>{renderInline(node.children)}</em>;
      case 'code':
        return (
          <code key={index} className="jm-markdown__code">
            {node.text}
          </code>
        );
      case 'link':
        return (
          <a
            key={index}
            className="jm-markdown__link"
            href={node.href}
            target="_blank"
            rel="noopener noreferrer"
          >
            {renderInline(node.children)}
          </a>
        );
    }
  });
}

function renderBlock(block: Block, index: number, headingLevel: number): ReactNode {
  switch (block.type) {
    case 'heading': {
      const Tag = headingTag(headingLevel, block.depth);
      return (
        <Tag key={index} className={`jm-markdown__heading jm-markdown__heading--${block.depth}`}>
          {renderInline(block.children)}
        </Tag>
      );
    }
    case 'paragraph':
      return (
        <p key={index} className="jm-markdown__paragraph">
          {renderInline(block.children)}
        </p>
      );
    case 'list': {
      const items = block.items.map((item, at) => (
        <li key={at} className="jm-markdown__item">
          {renderInline(item)}
        </li>
      ));
      return block.ordered ? (
        <ol key={index} className="jm-markdown__list" start={block.start}>
          {items}
        </ol>
      ) : (
        <ul key={index} className="jm-markdown__list">
          {items}
        </ul>
      );
    }
  }
}

export interface MarkdownProps {
  /** The page body, as Markdown. */
  text: string;
  /**
   * The heading level a single `#` is drawn at: the level below the heading the page sits under.
   * `##` and `###` follow one and two levels lower, and nothing goes below `h6`.
   */
  headingLevel: number;
}

/**
 * A detail page's body (DEPTH-CONTRACT 6.2, B71): headings `#` to `###`, paragraphs, `-` and `1.`
 * lists, `**bold**`, `*italic*`, `` `code` `` and `[label](url)`, which is a link only for
 * `http://` and `https://` addresses (opened in a new tab). Everything else, HTML included, is
 * shown as the text it is. It makes elements directly, never HTML, so a page can't run code or
 * restyle the app. An empty body renders nothing: the page around it decides what to say.
 */
export function Markdown({ text, headingLevel }: MarkdownProps) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  if (blocks.length === 0) {
    return null;
  }
  return (
    <div className="jm-markdown">
      {blocks.map((block, index) => renderBlock(block, index, headingLevel))}
    </div>
  );
}
