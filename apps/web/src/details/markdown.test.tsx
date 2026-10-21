import { seedId } from '@journeymapper/seed';
import { render, screen, within } from '@testing-library/react';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { seedWorkspace } from '../test/seed-state';
import { Markdown, parseInline, parseMarkdown } from './markdown';
import type { Block, Inline } from './markdown';

// The Markdown subset (docs/DEPTH-CONTRACT.md 6.2, B71). The parser is tested on its own, without
// the DOM, then the renderer on what a page can and can't put into the document.

const text = (value: string): Inline => ({ type: 'text', text: value });
const strong = (...children: Inline[]): Inline => ({ type: 'strong', children });
const em = (...children: Inline[]): Inline => ({ type: 'em', children });
const code = (value: string): Inline => ({ type: 'code', text: value });
const link = (href: string, ...children: Inline[]): Inline => ({ type: 'link', href, children });

const paragraph = (...children: Inline[]): Block => ({ type: 'paragraph', children });
const heading = (depth: 1 | 2 | 3, ...children: Inline[]): Block => ({
  type: 'heading',
  depth,
  children,
});
const bullets = (...items: Inline[][]): Block => ({ type: 'list', ordered: false, items });
const numbers = (start: number, ...items: Inline[][]): Block => ({
  type: 'list',
  ordered: true,
  start,
  items,
});

/** A page of one paragraph of plain text, for the cases that only care about the words. */
const plain = (value: string): Block => paragraph(text(value));

// --- Blocks ------------------------------------------------------------------------------------

describe('parseMarkdown: paragraphs', () => {
  it('reads nothing from an empty or blank page', () => {
    expect(parseMarkdown('')).toStrictEqual([]);
    expect(parseMarkdown('  \n\t\n \r\n')).toStrictEqual([]);
  });

  it('joins the lines of a paragraph with a space and trims them', () => {
    expect(parseMarkdown('First line\n  second line  \nthird')).toStrictEqual([
      plain('First line second line third'),
    ]);
  });

  it('starts a new paragraph at each blank line, whatever the line endings', () => {
    const expected = [plain('One'), plain('Two'), plain('Three')];

    expect(parseMarkdown('One\n\nTwo\n\n\n\nThree')).toStrictEqual(expected);
    expect(parseMarkdown('One\r\n\r\nTwo\r\rThree')).toStrictEqual(expected);
    expect(parseMarkdown('\n\nOne\n \nTwo\n\t\nThree\n\n')).toStrictEqual(expected);
  });
});

describe('parseMarkdown: headings', () => {
  it('reads # as depth 1, ## as depth 2 and ### as depth 3, with inline marks in them', () => {
    expect(parseMarkdown('# One\n\n## Two\n\n###   Three **bold**  ')).toStrictEqual([
      heading(1, text('One')),
      heading(2, text('Two')),
      heading(3, text('Three '), strong(text('bold'))),
    ]);
  });

  it('leaves four #, a # with no space and a lone # as text', () => {
    expect(parseMarkdown('#### Four')).toStrictEqual([plain('#### Four')]);
    expect(parseMarkdown('#tag')).toStrictEqual([plain('#tag')]);
    expect(parseMarkdown('#')).toStrictEqual([plain('#')]);
    expect(parseMarkdown('#   ')).toStrictEqual([plain('#')]);
    expect(parseMarkdown('Item # 4\n')).toStrictEqual([plain('Item # 4')]);
  });

  it('only reads a heading that starts the line', () => {
    expect(parseMarkdown(' # Not a heading')).toStrictEqual([plain('# Not a heading')]);
  });

  it('ends a paragraph at a heading, and the next line starts a new paragraph', () => {
    expect(parseMarkdown('Intro\n## Part\nBody\nmore')).toStrictEqual([
      plain('Intro'),
      heading(2, text('Part')),
      plain('Body more'),
    ]);
  });

  it('ends a list at a heading', () => {
    expect(parseMarkdown('- a\n# Title\n- b')).toStrictEqual([
      bullets([text('a')]),
      heading(1, text('Title')),
      bullets([text('b')]),
    ]);
  });
});

describe('parseMarkdown: lists', () => {
  it('reads - and * items as one bulleted list', () => {
    expect(parseMarkdown('- one\n* two\n-   three  ')).toStrictEqual([
      bullets([text('one')], [text('two')], [text('three')]),
    ]);
  });

  it('reads numbered items as an ordered list that keeps its first number', () => {
    expect(parseMarkdown('1. one\n2. two\n3. three')).toStrictEqual([
      numbers(1, [text('one')], [text('two')], [text('three')]),
    ]);
    expect(parseMarkdown('4. four\n1. five\n9. six')).toStrictEqual([
      numbers(4, [text('four')], [text('five')], [text('six')]),
    ]);
    expect(parseMarkdown('0. zero')).toStrictEqual([numbers(0, [text('zero')])]);
  });

  it('puts inline marks in items', () => {
    expect(parseMarkdown('- **a** and `b`\n1. *c*')).toStrictEqual([
      bullets([strong(text('a')), text(' and '), code('b')]),
      numbers(1, [em(text('c'))]),
    ]);
  });

  it('needs a space and some text after the marker', () => {
    expect(parseMarkdown('-5 degrees')).toStrictEqual([plain('-5 degrees')]);
    expect(parseMarkdown('1.5 litres')).toStrictEqual([plain('1.5 litres')]);
    expect(parseMarkdown('- ')).toStrictEqual([plain('-')]);
    expect(parseMarkdown('-')).toStrictEqual([plain('-')]);
    expect(parseMarkdown('**bold** line')).toStrictEqual([
      paragraph(strong(text('bold')), text(' line')),
    ]);
    expect(parseMarkdown('1234567890. ten digits')).toStrictEqual([
      plain('1234567890. ten digits'),
    ]);
  });

  it('only reads an item that starts the line', () => {
    expect(parseMarkdown(' - indented')).toStrictEqual([plain('- indented')]);
  });

  it('joins continuation lines to the item they follow', () => {
    expect(parseMarkdown('- first\n  continues\n  and again\n- second')).toStrictEqual([
      bullets([text('first continues and again')], [text('second')]),
    ]);
    expect(parseMarkdown('1. first\n\tcontinues\n2. second')).toStrictEqual([
      numbers(1, [text('first continues')], [text('second')]),
    ]);
  });

  it('treats an unindented line straight after an item as a continuation too', () => {
    expect(parseMarkdown('- first\ncontinues\n- second')).toStrictEqual([
      bullets([text('first continues')], [text('second')]),
    ]);
  });

  it('treats an indented marker as text of the item, not a nested list', () => {
    expect(parseMarkdown('- parent\n  - child\n- next')).toStrictEqual([
      bullets([text('parent - child')], [text('next')]),
    ]);
  });

  it('goes on across blank lines, and an indented line after one joins the item', () => {
    expect(parseMarkdown('- a\n\n- b\n\n  more b\n\n- c')).toStrictEqual([
      bullets([text('a')], [text('b more b')], [text('c')]),
    ]);
  });

  it('ends the list at an unindented line after a blank line, which starts a paragraph', () => {
    expect(parseMarkdown('- a\n\nAfter\nthe list')).toStrictEqual([
      bullets([text('a')]),
      plain('After the list'),
    ]);
  });

  it('starts a new list when the kind changes', () => {
    expect(parseMarkdown('- a\n1. b\n- c')).toStrictEqual([
      bullets([text('a')]),
      numbers(1, [text('b')]),
      bullets([text('c')]),
    ]);
  });

  it('lets a list follow a paragraph with no blank line between them', () => {
    expect(parseMarkdown('Steps:\n- a\n- b')).toStrictEqual([
      plain('Steps:'),
      bullets([text('a')], [text('b')]),
    ]);
    expect(parseMarkdown('Steps:\n1. a\n2. b')).toStrictEqual([
      plain('Steps:'),
      numbers(1, [text('a')], [text('b')]),
    ]);
  });

  it('only lets a list that starts at 1 interrupt a paragraph', () => {
    expect(parseMarkdown('It started in\n2020. Then it grew.')).toStrictEqual([
      plain('It started in 2020. Then it grew.'),
    ]);
    // After a blank line there is no paragraph to interrupt.
    expect(parseMarkdown('It started.\n\n2020. Then it grew.')).toStrictEqual([
      plain('It started.'),
      numbers(2020, [text('Then it grew.')]),
    ]);
  });
});

describe('parseMarkdown: what is not in the subset stays text', () => {
  const asText: [string, string][] = [
    ['an HTML tag', '<div class="x">hello</div>'],
    ['a script', '<script>alert(1)</script>'],
    ['an event handler', '<img src=x onerror=alert(1)>'],
    ['an HTML comment', '<!-- note -->'],
    ['an entity', 'fish &amp; chips &lt;b&gt;'],
    ['a table row', '| a | b |'],
    ['a block quote', '> quoted'],
    ['a rule', '---'],
    ['a rule of stars', '***'],
    ['an underlined heading', '===='],
    ['a task item', '[ ] not done'],
    ['a footnote', 'text[^1]'],
    ['a reference link', '[label][1]'],
    ['a bare address', 'https://example.com/page'],
    ['a backslash', 'a \\* b'],
    ['a long run of stars', '**** x ****'],
    ['a double underscore', '__not bold__'],
    ['a double-backtick span', '``code``'],
    ['a code fence opening line', '```js'],
  ];

  it.each(asText)('%s', (_name, line) => {
    const blocks = parseMarkdown(line);

    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.type).toBe('paragraph');
    // Whatever marks it holds, no character of it is lost.
    expect(JSON.stringify(blocks)).not.toMatch(/"type":"(link|heading|list)"/);
  });

  it('keeps the characters of a table, a quote and a fence in paragraphs, line by line', () => {
    const table = '| a | b |\n|---|---|\n| 1 | 2 |';
    expect(parseMarkdown(table)).toStrictEqual([plain('| a | b | |---|---| | 1 | 2 |')]);
    expect(parseMarkdown('> one\n> two')).toStrictEqual([plain('> one > two')]);
    expect(parseMarkdown('```js\nconst a = 1;\n```')).toStrictEqual([
      plain('```js const a = 1; ```'),
    ]);
  });

  it('reads no HTML out of a page', () => {
    const blocks = parseMarkdown('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>');
    expect(blocks).toStrictEqual([
      plain('<script>alert(1)</script>'),
      plain('<img src=x onerror=alert(1)>'),
    ]);
  });
});

// --- Inline marks ------------------------------------------------------------------------------

describe('parseInline: marks', () => {
  it('reads plain text as one text node, and nothing as nothing', () => {
    expect(parseInline('just words, 100% plain')).toStrictEqual([text('just words, 100% plain')]);
    expect(parseInline('')).toStrictEqual([]);
  });

  it('reads **strong**', () => {
    expect(parseInline('a **b** c')).toStrictEqual([text('a '), strong(text('b')), text(' c')]);
  });

  it('reads *emphasis* and _emphasis_', () => {
    expect(parseInline('a *b* c')).toStrictEqual([text('a '), em(text('b')), text(' c')]);
    expect(parseInline('a _b_ c')).toStrictEqual([text('a '), em(text('b')), text(' c')]);
  });

  it('reads `code`, and reads nothing inside it', () => {
    expect(parseInline('run `pnpm check` now')).toStrictEqual([
      text('run '),
      code('pnpm check'),
      text(' now'),
    ]);
    expect(parseInline('`**x** *y* [a](https://b) <i>`')).toStrictEqual([
      code('**x** *y* [a](https://b) <i>'),
    ]);
    expect(parseInline('`a  b`')).toStrictEqual([code('a  b')]);
  });

  it('reads only a single _ or one to three * as a mark', () => {
    expect(parseInline('__not bold__')).toStrictEqual([text('__not bold__')]);
    expect(parseInline('___x___')).toStrictEqual([text('___x___')]);
    expect(parseInline('**** x ****')).toStrictEqual([text('**** x ****')]);
    expect(parseInline('****x****')).toStrictEqual([text('****x****')]);
  });

  it('reads a span of backticks only when a single backtick opens and closes it', () => {
    expect(parseInline('``code``')).toStrictEqual([text('``code``')]);
    expect(parseInline('```js\nx\n```')).toStrictEqual([text('```js\nx\n```')]);
    // A longer run inside the span is part of it.
    expect(parseInline('`a``b`')).toStrictEqual([code('a``b')]);
    expect(parseInline('`a```b` c`')).toStrictEqual([code('a```b'), text(' c`')]);
  });

  it('lets a mark start inside a word with * but not with _', () => {
    expect(parseInline('a*b*c')).toStrictEqual([text('a'), em(text('b')), text('c')]);
    expect(parseInline('snake_case_name')).toStrictEqual([text('snake_case_name')]);
    expect(parseInline('_a_b')).toStrictEqual([text('_a_b')]);
    expect(parseInline('a_b_ c')).toStrictEqual([text('a_b_ c')]);
    expect(parseInline('a _b_c')).toStrictEqual([text('a _b_c')]);
  });

  it('keeps the case a mark is written in', () => {
    expect(parseInline('**Bold** and *Mixed CASE*')).toStrictEqual([
      strong(text('Bold')),
      text(' and '),
      em(text('Mixed CASE')),
    ]);
  });
});

describe('parseInline: nesting', () => {
  it('puts emphasis inside strong', () => {
    expect(parseInline('**bold *and italic* bold**')).toStrictEqual([
      strong(text('bold '), em(text('and italic')), text(' bold')),
    ]);
  });

  it('puts strong inside emphasis', () => {
    expect(parseInline('*italic **and bold** italic*')).toStrictEqual([
      em(text('italic '), strong(text('and bold')), text(' italic')),
    ]);
    expect(parseInline('_italic **and bold** italic_')).toStrictEqual([
      em(text('italic '), strong(text('and bold')), text(' italic')),
    ]);
  });

  it('reads *** as emphasis around strong', () => {
    expect(parseInline('***both***')).toStrictEqual([em(strong(text('both')))]);
  });

  it('closes both marks at once with ***', () => {
    expect(parseInline('**bold *and italic***')).toStrictEqual([
      strong(text('bold '), em(text('and italic'))),
    ]);
    expect(parseInline('*italic **and bold***')).toStrictEqual([
      em(text('italic '), strong(text('and bold'))),
    ]);
  });

  it('closes one at a time when the stars are split', () => {
    expect(parseInline('***a** b*')).toStrictEqual([em(strong(text('a')), text(' b'))]);
    expect(parseInline('***a* b**')).toStrictEqual([strong(em(text('a')), text(' b'))]);
  });

  it('puts code and links inside marks', () => {
    expect(parseInline('**run `x`**')).toStrictEqual([strong(text('run '), code('x'))]);
    expect(parseInline('*see [docs](https://a.b)*')).toStrictEqual([
      em(text('see '), link('https://a.b', text('docs'))),
    ]);
  });

  it('puts marks inside a link label, but no link inside a link', () => {
    expect(parseInline('[**bold** and `code`](https://a.b)')).toStrictEqual([
      link('https://a.b', strong(text('bold')), text(' and '), code('code')),
    ]);
    // A label holds no `[`, so a link can't be nested: the inner one is the link.
    expect(parseInline('[a [b](https://c.d)](https://e.f)')).toStrictEqual([
      text('[a '),
      link('https://c.d', text('b')),
      text('](https://e.f)'),
    ]);
  });

  it('closes the nearest mark of its own kind and gives up the ones opened since', () => {
    expect(parseInline('*a _b* c_')).toStrictEqual([em(text('a _b')), text(' c_')]);
  });

  it('does not nest deeper than the limit, and shows the marks beyond it as text', () => {
    const depth = 40;
    const src = '*a _'.repeat(depth / 2) + 'x' + '_ a*'.repeat(depth / 2);
    let deepest = 0;
    const measure = (nodes: Inline[], level: number): void => {
      for (const node of nodes) {
        if (node.type === 'em' || node.type === 'strong') {
          deepest = Math.max(deepest, level + 1);
          measure(node.children, level + 1);
        }
      }
    };
    measure(parseInline(src), 0);

    // Each of the six runs allowed open makes at most two elements.
    expect(deepest).toBeLessThanOrEqual(12);
    expect(deepest).toBeGreaterThan(1);
  });
});

describe('parseInline: marks with no partner stay as text', () => {
  const unmatched: [string, string][] = [
    ['an opening **', '**bold'],
    ['a closing **', 'bold**'],
    ['an opening *', '*italic'],
    ['a closing *', 'italic*'],
    ['stars between spaces', 'a * b * c'],
    ['a star by itself', '*'],
    ['a star before a space', '* a*'],
    ['stars before a space', '** a**'],
    ['two stars by themselves', '**'],
    ['an opening _', '_italic'],
    ['an _ between spaces', 'a _ b _ c'],
    ['an opening backtick', 'a `b'],
    ['a lone backtick between runs', 'a ``b` c``'],
    ['an unfinished link', '[label](https://a.b'],
    ['a label with no address', '[label]'],
    ['a label and a space', '[label] (https://a.b)'],
    ['an empty address', '[label]()'],
    ['an address with a space', '[label](https://a.b c)'],
    ['an address with a title', '[label](https://a.b "title")'],
    ['an address with brackets two deep', '[label](https://a.b/c(d(e)))'],
    ['an empty label', '[](https://a.b)'],
    ['a label of spaces', '[  ](https://a.b)'],
    ['a stray ]', 'a ] b'],
    ['a stray !', 'wow! really'],
  ];

  it.each(unmatched)('%s', (_name, src) => {
    const joined = JSON.stringify(parseInline(src));
    // The marks are still in the text, and no mark was made from them.
    expect(src.replaceAll(/\s/g, '')).toBe(textOf(parseInline(src)).replaceAll(/\s/g, ''));
    expect(joined).not.toContain('"link"');
  });

  it('shows an unmatched mark as the characters it was', () => {
    expect(parseInline('**bold')).toStrictEqual([text('**bold')]);
    expect(parseInline('say *hello')).toStrictEqual([text('say *hello')]);
    expect(parseInline('a * b * c')).toStrictEqual([text('a * b * c')]);
    expect(parseInline('a `b')).toStrictEqual([text('a `b')]);
    expect(parseInline('[label](https://a.b')).toStrictEqual([text('[label](https://a.b')]);
  });

  it('uses a closing run as far as it goes and shows the rest as text', () => {
    expect(parseInline('**a*')).toStrictEqual([text('*'), em(text('a'))]);
    expect(parseInline('*a**')).toStrictEqual([em(text('a')), text('*')]);
    expect(parseInline('**a***')).toStrictEqual([strong(text('a')), text('*')]);
    expect(parseInline('***a*')).toStrictEqual([text('**'), em(text('a'))]);
  });

  it('keeps the marks that do have a partner when another does not', () => {
    expect(parseInline('**a** and *b')).toStrictEqual([strong(text('a')), text(' and *b')]);
    expect(parseInline('*a `b` c')).toStrictEqual([text('*a '), code('b'), text(' c')]);
  });
});

describe('parseInline: links', () => {
  it('makes a link of a label and an http or https address', () => {
    expect(parseInline('[a](http://example.com)')).toStrictEqual([
      link('http://example.com', text('a')),
    ]);
    expect(parseInline('see [the register](https://example.com/a?b=c#d) now')).toStrictEqual([
      text('see '),
      link('https://example.com/a?b=c#d', text('the register')),
      text(' now'),
    ]);
  });

  it('allows brackets in an address when they come in pairs, one level deep', () => {
    expect(parseInline('[w](https://en.wikipedia.org/wiki/Foo_(bar))')).toStrictEqual([
      link('https://en.wikipedia.org/wiki/Foo_(bar)', text('w')),
    ]);
    expect(parseInline('[w](https://a.b/(c)/(d))')).toStrictEqual([
      link('https://a.b/(c)/(d)', text('w')),
    ]);
  });

  it('keeps the address as written', () => {
    expect(parseInline('[a](https://example.com/a_b*c`d)')).toStrictEqual([
      link('https://example.com/a_b*c`d', text('a')),
    ]);
  });

  const notWeb: [string, string][] = [
    ['javascript:', 'javascript:alert(1)'],
    ['JavaScript with a capital', 'JavaScript:alert`1`'],
    ['data:', 'data:text/html,<script>alert(1)</script>'],
    ['vbscript:', 'vbscript:msgbox'],
    ['mailto:', 'mailto:someone@example.com'],
    ['file:', 'file:///etc/passwd'],
    ['ftp:', 'ftp://example.com/a'],
    ['a relative path', '/settings'],
    ['a bare path', 'page.html'],
    ['an anchor', '#section'],
    ['a protocol-relative address', '//example.com/a'],
    ['http with no slashes', 'http:example.com'],
    ['a scheme in capitals', 'HTTPS://example.com'],
    ['a space before the scheme', '%20https://example.com'],
    ['a look-alike scheme', 'httpx://example.com'],
    ['a scheme later in the address', 'x-https://example.com'],
  ];

  it.each(notWeb)('does not link %s', (_name, address) => {
    const nodes = parseInline(`[label](${address})`);

    // The label, then the address in brackets, as text: no link to follow.
    expect(nodes).toStrictEqual([text(`label (${address})`)]);
  });

  it('does not link an address whose scheme is split by a mark', () => {
    expect(JSON.stringify(parseInline('[a](java*script*:alert(1))'))).not.toContain('"link"');
    expect(JSON.stringify(parseInline('[a](jav&#x61;script:alert(1))'))).not.toContain('"link"');
  });

  it('keeps the marks of a label that is not a link', () => {
    expect(parseInline('[**docs**](javascript:x)')).toStrictEqual([
      strong(text('docs')),
      text(' (javascript:x)'),
    ]);
  });

  it('leaves an image as the text it is', () => {
    expect(parseInline('![alt](https://example.com/a.png)')).toStrictEqual([
      text('![alt](https://example.com/a.png)'),
    ]);
    expect(parseInline('![a *b*](javascript:x) after')).toStrictEqual([
      text('![a *b*](javascript:x) after'),
    ]);
    expect(parseInline('![](https://example.com/a.png)')).toStrictEqual([
      text('![](https://example.com/a.png)'),
    ]);
    expect(parseInline('Look ![x](https://a.b/c.png) and [y](https://a.b)')).toStrictEqual([
      text('Look ![x](https://a.b/c.png) and '),
      link('https://a.b', text('y')),
    ]);
  });

  it('links two in a row', () => {
    expect(parseInline('[a](https://a.b)[c](https://c.d)')).toStrictEqual([
      link('https://a.b', text('a')),
      link('https://c.d', text('c')),
    ]);
  });
});

describe('parsing: hostile input finishes quickly and does not throw', () => {
  const repeated: [string, string][] = [
    ['unmatched stars', '*a '.repeat(40_000)],
    ['unmatched strong', '**a '.repeat(40_000)],
    ['mixed openers and closers', '*a _b '.repeat(20_000) + 'a_ c* '.repeat(20_000)],
    ['openers of one kind and closers of another', '*a '.repeat(30_000) + 'a_ '.repeat(30_000)],
    ['open brackets', '['.repeat(100_000)],
    ['unfinished links', '[a]('.repeat(40_000)],
    ['links', '[a](https://b.c)'.repeat(8_000)],
    ['backticks', '`a``b'.repeat(30_000)],
    ['lone backticks', '` '.repeat(50_000)],
    ['images', '![a'.repeat(40_000)],
    ['pairs of brackets in an address', '[a]((x)(x)'.repeat(30_000)],
    ['unfinished pairs in an address', '[a](x(x(x'.repeat(30_000)],
    ['an address that never ends', '[a](' + '(x)'.repeat(200_000)],
    ['headings', '# a\n'.repeat(100_000)],
    ['list items', '- a\n'.repeat(100_000)],
    ['one long word', 'a'.repeat(1_000_000)],
  ];

  it.each(repeated)('%s', (_name, src) => {
    const started = performance.now();
    const nodes = parseInline(src);
    const blocks = parseMarkdown(src);

    expect(nodes.length).toBeGreaterThan(0);
    expect(blocks.length).toBeGreaterThan(0);
    // Generous: these take well under a tenth of this. A quadratic parse takes minutes.
    expect(performance.now() - started).toBeLessThan(4_000);
  });
});

/** The text a run of inline nodes shows, with the marks it was made from left out. */
function textOf(nodes: readonly Inline[]): string {
  return nodes
    .map((node) =>
      node.type === 'text' || node.type === 'code' ? node.text : textOf(node.children),
    )
    .join('');
}

// --- The seed's page ---------------------------------------------------------------------------

const frailty = (() => {
  const journey = seedWorkspace().journeys[seedId('journey.frailty')];
  if (journey === undefined) {
    throw new Error('Expected the seed workspace to hold the frailty journey.');
  }
  return journey;
})();

function seedPage(title: string) {
  const page = Object.values(frailty.draft.detailPages).find((item) => item.title === title);
  if (page === undefined) {
    throw new Error(`Expected the frailty journey to hold the detail page "${title}".`);
  }
  return page;
}

describe("the demo's detail page", () => {
  const page = seedPage('How the shared care record connects');

  it('is a paragraph and a bulleted list', () => {
    expect(parseMarkdown(page.body)).toStrictEqual([
      plain(
        'The shared care record gives whoever answers the call one view of notes from the surgery, the community nurses and the hospital.',
      ),
      bullets(
        [text('Call handlers can read the record but not change it.')],
        [text('Each service sends its updates every night.')],
        [text('Every time someone opens a record, it is logged against their name.')],
      ),
    ]);
  });

  it('renders as a paragraph and a list of three items, with nothing else in it', () => {
    const { container } = render(<Markdown text={page.body} headingLevel={4} />);

    const root = container.firstElementChild;
    expect(root).toHaveClass('jm-markdown');
    expect(Array.from(root?.children ?? []).map((child) => child.tagName)).toStrictEqual([
      'P',
      'UL',
    ]);
    expect(container.querySelector('p')).toHaveTextContent(
      'The shared care record gives whoever answers the call one view of notes from the surgery, the community nurses and the hospital.',
    );
    const items = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toStrictEqual([
      'Call handlers can read the record but not change it.',
      'Each service sends its updates every night.',
      'Every time someone opens a record, it is logged against their name.',
    ]);
  });
});

// --- Rendering ---------------------------------------------------------------------------------

function renderMarkdown(source: string, headingLevel = 3): HTMLElement {
  return render(<Markdown text={source} headingLevel={headingLevel} />).container;
}

describe('Markdown: structure', () => {
  it('renders nothing for an empty or blank body', () => {
    expect(renderMarkdown('')).toBeEmptyDOMElement();
    expect(renderMarkdown(' \n\n\t')).toBeEmptyDOMElement();
  });

  it('renders paragraphs, lists and inline marks as elements', () => {
    const container = renderMarkdown(
      'A **bold**, *italic*, _also italic_ and `code` word.\n\n- one\n- two\n\n1. first\n2. second',
    );

    const paragraph = container.querySelector('p');
    expect(paragraph?.innerHTML).toBe(
      'A <strong>bold</strong>, <em>italic</em>, <em>also italic</em> and <code class="jm-markdown__code">code</code> word.',
    );
    const [bulleted, numbered] = Array.from(container.querySelectorAll('ul, ol'));
    expect(bulleted?.tagName).toBe('UL');
    expect(Array.from(bulleted?.children ?? []).map((item) => item.textContent)).toStrictEqual([
      'one',
      'two',
    ]);
    expect(numbered?.tagName).toBe('OL');
    expect(numbered).toHaveAttribute('start', '1');
    expect(Array.from(numbered?.children ?? []).map((item) => item.textContent)).toStrictEqual([
      'first',
      'second',
    ]);
  });

  it('starts an ordered list at the first number it was written with', () => {
    const container = renderMarkdown('3. c\n4. d');

    expect(container.querySelector('ol')).toHaveAttribute('start', '3');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('puts the marks of a nested pair in the right order', () => {
    const container = renderMarkdown('**a *b* `c`** [d **e**](https://x.y)');

    expect(container.querySelector('p')?.innerHTML).toBe(
      '<strong>a <em>b</em> <code class="jm-markdown__code">c</code></strong> ' +
        '<a class="jm-markdown__link" href="https://x.y" target="_blank" rel="noopener noreferrer">d <strong>e</strong></a>',
    );
  });

  it('draws deeply nested marks without throwing', () => {
    const deep = '*a _b '.repeat(3_000) + 'b_ a* '.repeat(3_000);
    const container = renderMarkdown(deep);

    // Marks past the limit of six open at once are text, so the document is never deeper.
    expect(container.querySelector('em em em em em em')).not.toBeNull();
    expect(container.querySelector('em em em em em em em')).toBeNull();
  });

  it('shows the page again when the text changes', () => {
    const { container, rerender } = render(<Markdown text="First" headingLevel={3} />);
    expect(container).toHaveTextContent('First');

    rerender(<Markdown text="Second" headingLevel={3} />);

    expect(container).toHaveTextContent('Second');
    expect(container).not.toHaveTextContent('First');
  });
});

describe('Markdown: heading levels', () => {
  const body = '# One\n\n## Two\n\n### Three';
  const tags = (container: HTMLElement): string[] =>
    Array.from(container.querySelectorAll('h1, h2, h3, h4, h5, h6')).map((h) => h.tagName);

  it('draws # at the level it is given and each extra # one level lower', () => {
    expect(tags(renderMarkdown(body, 3))).toStrictEqual(['H3', 'H4', 'H5']);
  });

  it('works from any level', () => {
    expect(tags(renderMarkdown(body, 1))).toStrictEqual(['H1', 'H2', 'H3']);
    expect(tags(renderMarkdown(body, 2))).toStrictEqual(['H2', 'H3', 'H4']);
    expect(tags(renderMarkdown(body, 4))).toStrictEqual(['H4', 'H5', 'H6']);
  });

  it('never goes below h6', () => {
    expect(tags(renderMarkdown(body, 5))).toStrictEqual(['H5', 'H6', 'H6']);
    expect(tags(renderMarkdown(body, 6))).toStrictEqual(['H6', 'H6', 'H6']);
    expect(tags(renderMarkdown(body, 9))).toStrictEqual(['H6', 'H6', 'H6']);
  });

  it('keeps a level that makes no sense inside h1 to h6', () => {
    expect(tags(renderMarkdown(body, 0))).toStrictEqual(['H1', 'H2', 'H3']);
    expect(tags(renderMarkdown(body, -4))).toStrictEqual(['H1', 'H2', 'H3']);
    expect(tags(renderMarkdown(body, 2.9))).toStrictEqual(['H2', 'H3', 'H4']);
    expect(tags(renderMarkdown(body, Number.NaN))).toStrictEqual(['H1', 'H2', 'H3']);
    expect(tags(renderMarkdown(body, Number.POSITIVE_INFINITY))).toStrictEqual(['H6', 'H6', 'H6']);
  });

  it('sizes a heading by its #, not its element, so a capped level still reads as lower', () => {
    const container = renderMarkdown(body, 6);

    expect(
      Array.from(container.querySelectorAll('h6')).map((heading) => heading.className),
    ).toStrictEqual([
      'jm-markdown__heading jm-markdown__heading--1',
      'jm-markdown__heading jm-markdown__heading--2',
      'jm-markdown__heading jm-markdown__heading--3',
    ]);
  });

  it('shows the heading text with its marks, and four # as a paragraph', () => {
    const container = renderMarkdown('## The *shared* record\n\n#### Four');

    expect(container.querySelector('h4')?.innerHTML).toBe('The <em>shared</em> record');
    expect(container.querySelector('p')).toHaveTextContent('#### Four');
  });
});

// --- Safety ------------------------------------------------------------------------------------

describe('Markdown: links', () => {
  it('opens an http or https link in a new tab, without the opener or the referrer', () => {
    renderMarkdown(
      '[the register](https://example.com/register) and [old](http://example.com/old)',
    );

    const [secure, plainHttp] = screen.getAllByRole('link');
    expect(secure).toHaveTextContent('the register');
    expect(secure).toHaveAttribute('href', 'https://example.com/register');
    expect(secure).toHaveAttribute('target', '_blank');
    expect(secure).toHaveAttribute('rel', 'noopener noreferrer');
    expect(plainHttp).toHaveAttribute('href', 'http://example.com/old');
    expect(plainHttp).toHaveAttribute('target', '_blank');
    expect(plainHttp).toHaveAttribute('rel', 'noopener noreferrer');
  });

  const notLinks: [string, string][] = [
    ['javascript:', '[click](javascript:alert(1))'],
    ['javascript: without brackets', '[click](javascript:void0)'],
    ['data:', '[click](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)'],
    ['vbscript:', '[click](vbscript:msgbox)'],
    ['a relative path', '[click](/api/journeys)'],
    ['a protocol-relative address', '[click](//evil.example/x)'],
    ['mailto:', '[click](mailto:a@b.c)'],
    ['an image', '![click](https://example.com/x.png)'],
    ['an image with javascript:', '![click](javascript:alert(1))'],
  ];

  it.each(notLinks)('does not make a link of %s', (_name, source) => {
    const container = renderMarkdown(source);

    expect(container.querySelector('a')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('shows the label and then the address in brackets when it is not a link', () => {
    const container = renderMarkdown('[click here](javascript:alert(1)) and [docs](data:x)');

    expect(container.querySelector('p')).toHaveTextContent(
      'click here (javascript:alert(1)) and docs (data:x)',
    );
  });

  it('shows an image as the text it was written as', () => {
    const container = renderMarkdown('![a chart](https://example.com/chart.png)');

    expect(container.querySelector('p')).toHaveTextContent(
      '![a chart](https://example.com/chart.png)',
    );
  });
});

describe('Markdown: nothing in a page is HTML', () => {
  it('shows a script tag as text and puts no script in the document', () => {
    const container = renderMarkdown('<script>alert(1)</script>');

    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('p')).toHaveTextContent('<script>alert(1)</script>');
    // The angle brackets were escaped, not parsed.
    expect(container.innerHTML).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(container.innerHTML).not.toContain('<script');
  });

  it('shows an image tag with an event handler as text and puts no image in the document', () => {
    const container = renderMarkdown('<img src=x onerror=alert(1)>');

    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('p')).toHaveTextContent('<img src=x onerror=alert(1)>');
    expect(container.innerHTML).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(container.querySelector('[onerror]')).toBeNull();
  });

  it('shows tags in every position as text, including inside marks, headings and items', () => {
    const container = renderMarkdown(
      '# <b>x</b>\n\n**<iframe src="https://e.x"></iframe>** and `<style>*{display:none}</style>`\n\n- <a href="javascript:alert(1)">go</a>\n- <svg onload=alert(1)>',
    );

    for (const tag of ['b', 'iframe', 'style', 'svg']) {
      expect(container.querySelector(tag)).toBeNull();
    }
    expect(container.querySelector('a')).toBeNull();
    expect(container.querySelector('h3')).toHaveTextContent('<b>x</b>');
    expect(container.querySelector('strong')).toHaveTextContent(
      '<iframe src="https://e.x"></iframe>',
    );
    expect(container.querySelector('code')).toHaveTextContent('<style>*{display:none}</style>');
    expect(Array.from(container.querySelectorAll('li')).map((li) => li.textContent)).toStrictEqual([
      '<a href="javascript:alert(1)">go</a>',
      '<svg onload=alert(1)>',
    ]);
  });

  it('shows entities as written rather than decoding them', () => {
    const container = renderMarkdown('&lt;script&gt; &amp; &#60;img&#62;');

    expect(container.querySelector('p')).toHaveTextContent('&lt;script&gt; &amp; &#60;img&#62;');
  });

  it('shows a table, a quote and a fence as text in paragraphs', () => {
    const container = renderMarkdown(
      '| a | b |\n|---|---|\n| 1 | 2 |\n\n> quoted\n\n```js\nalert(1)\n```',
    );

    expect(container.querySelector('table, blockquote, pre')).toBeNull();
    expect(Array.from(container.querySelectorAll('p')).map((p) => p.textContent)).toStrictEqual([
      '| a | b | |---|---| | 1 | 2 |',
      '> quoted',
      '```js alert(1) ```',
    ]);
  });

  it('makes no style attribute, event handler or element of its own from a page', () => {
    const container = renderMarkdown(
      '<div style="position:fixed;inset:0">overlay</div> <p style="x">y</p> <span onclick="x()">z</span>',
    );

    expect(container.querySelector('[style]')).toBeNull();
    expect(container.querySelector('[onclick]')).toBeNull();
    expect(container.querySelector('span')).toBeNull();
    // Only the wrapper is a div.
    expect(container.querySelectorAll('div')).toHaveLength(1);
  });
});

// --- Properties --------------------------------------------------------------------------------

const RUNS = 300;

/** What the renderer may make, and the attributes each may carry. Nothing else is ever drawn. */
const ALLOWED: Record<string, readonly string[]> = {
  div: ['class'],
  h1: ['class'],
  h2: ['class'],
  h3: ['class'],
  h4: ['class'],
  h5: ['class'],
  h6: ['class'],
  p: ['class'],
  ul: ['class'],
  ol: ['class', 'start'],
  li: ['class'],
  strong: [],
  em: [],
  code: ['class'],
  a: ['class', 'href', 'target', 'rel'],
};

/** Pieces of a page chosen to meet each other: marks, markers, tags and addresses. */
const MARKS = [
  '*',
  '**',
  '***',
  '****',
  '_',
  '__',
  '`',
  '``',
  '```',
  '[',
  ']',
  '(',
  ')',
  '![',
  '](',
  '#',
  '## ',
  '### ',
  '#### ',
  '- ',
  '* ',
  '1. ',
  '2. ',
  '10. ',
  '> ',
  '\n',
  '\n\n',
  '\r\n',
  '  ',
  '\t ',
  ' ',
];
const WORDS = [
  'a',
  'b',
  'xy',
  'Word',
  '<b>',
  '</b>',
  '<script>',
  '&amp;',
  '<img src=x onerror=y>',
  '|',
];
const ADDRESSES = [
  'http://',
  'https://',
  'javascript:',
  'data:',
  'mailto:',
  '//',
  'x.y',
  '[a](http://x.y)',
  '[a](javascript:alert(1))',
  '[b](data:text/html,x)',
  '![i](http://x.y/z.png)',
  '[**b**](https://q.r)',
  '[a](HTTP://x.y)',
  '[a]( http://x.y)',
  '[a](//x.y)',
  '[](http://x.y)',
];

const soup = (pieces: readonly string[]): fc.Arbitrary<string> =>
  fc.array(fc.constantFrom(...pieces), { maxLength: 40 }).map((parts) => parts.join(''));

describe('Markdown: properties', () => {
  it('parses any string without throwing', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 300 }), (source) => {
        parseMarkdown(source);
        parseInline(source);
      }),
      { numRuns: 1_000 },
    );
  });

  it('parses any mix of marks, tags and addresses without throwing', () => {
    fc.assert(
      fc.property(soup([...MARKS, ...WORDS, ...ADDRESSES]), (source) => {
        parseMarkdown(source);
      }),
      { numRuns: 1_000 },
    );
  });

  it('renders any string without throwing, whatever the heading level', () => {
    fc.assert(
      fc.property(
        fc.string({ unit: 'binary', maxLength: 200 }),
        fc.integer({ min: -2, max: 9 }),
        (source, headingLevel) => {
          const { unmount } = render(<Markdown text={source} headingLevel={headingLevel} />);
          unmount();
        },
      ),
      { numRuns: RUNS },
    );
  });

  it('keeps every character that is not a marker, in order', () => {
    // A marker is anything a block or a mark can use up: `*_` and backtick, brackets, `#`, `-`,
    // the digits and dot of a numbered item. Spaces and line breaks only separate. No address in
    // these pages starts `http`, so no link keeps its address out of the text.
    const MARKERS = /[\s*_`[\]()#\-.0-9]/g;
    fc.assert(
      fc.property(soup([...MARKS, ...WORDS]), (source) => {
        const { container, unmount } = render(<Markdown text={source} headingLevel={3} />);
        const shown = container.textContent.replaceAll(MARKERS, '');
        unmount();

        expect(shown).toBe(source.replaceAll(MARKERS, ''));
      }),
      { numRuns: RUNS },
    );
  });

  it('only ever makes the elements and attributes of the subset, and only web links', () => {
    fc.assert(
      fc.property(soup([...MARKS, ...WORDS, ...ADDRESSES]), (source) => {
        const { container, unmount } = render(<Markdown text={source} headingLevel={3} />);
        try {
          for (const element of container.querySelectorAll('*')) {
            const attributes = ALLOWED[element.localName];
            expect(attributes, element.localName).toBeDefined();
            for (const attribute of element.attributes) {
              expect(attributes, `${element.localName} ${attribute.name}`).toContain(
                attribute.name,
              );
            }
            if (element.localName === 'a') {
              expect(element.getAttribute('href')).toMatch(/^https?:\/\/\S+$/);
              expect(element.getAttribute('target')).toBe('_blank');
              expect(element.getAttribute('rel')).toBe('noopener noreferrer');
            }
          }
        } finally {
          unmount();
        }
      }),
      { numRuns: RUNS },
    );
  });

  it('draws the same page from the same text', () => {
    fc.assert(
      fc.property(soup([...MARKS, ...WORDS, ...ADDRESSES]), (source) => {
        expect(parseMarkdown(source)).toStrictEqual(parseMarkdown(source));
      }),
      { numRuns: 200 },
    );
  });
});
