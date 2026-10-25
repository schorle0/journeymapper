import { Buffer } from 'node:buffer';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { RENDERS_PATH, parseArguments, planFiles, runSeedRenders } from './seed-renders.mjs';

// `pnpm seed:renders` without a browser (docs/VISUAL-CONTRACT.md 8, B96): which files it keeps,
// draws and removes, and what it writes, with a stand-in for the drawer. Drawing in Chromium itself
// is checked by hand, and the drawings' keys against the seed by `seed/src/renders.test.ts`.

const key = (letter) => letter.repeat(64);
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const fakePng = (text) => Buffer.concat([PNG_MAGIC, Buffer.from(text)]);

const render = (letter, framing = 'frame') => ({
  key: key(letter),
  framing,
  step: `Step ${letter}`,
  input: { framing },
});

describe('planFiles', () => {
  it('draws every key that has no file', () => {
    expect(planFiles([key('a'), key('b')], [])).toEqual({
      keep: [],
      draw: [key('a'), key('b')],
      remove: [],
    });
  });

  it('keeps the file of a key that is still needed', () => {
    expect(planFiles([key('a'), key('b')], [`${key('a')}.png`])).toEqual({
      keep: [key('a')],
      draw: [key('b')],
      remove: [],
    });
  });

  it('removes the file of a key nobody needs, in name order', () => {
    expect(
      planFiles([key('a')], [`${key('d')}.png`, `${key('a')}.png`, `${key('c')}.png`]).remove,
    ).toEqual([`${key('c')}.png`, `${key('d')}.png`]);
  });

  it('draws everything again when forced, and still removes the stale files', () => {
    expect(planFiles([key('a')], [`${key('a')}.png`, `${key('b')}.png`], true)).toEqual({
      keep: [],
      draw: [key('a')],
      remove: [`${key('b')}.png`],
    });
  });

  it('leaves alone every name that is not <render key>.png', () => {
    const names = [
      'README.md',
      '.gitkeep',
      'short.png',
      `${key('A')}.png`,
      `${key('a')}.jpg`,
      `${key('a')}.png.tmp`,
    ];
    expect(planFiles([key('b')], names)).toEqual({ keep: [], draw: [key('b')], remove: [] });
  });
});

describe('parseArguments', () => {
  it('has no options set by default', () => {
    expect(parseArguments([])).toEqual({ force: false });
  });

  it('reads --force', () => {
    expect(parseArguments(['--force'])).toEqual({ force: true });
  });

  it('refuses anything else, naming it', () => {
    expect(() => parseArguments(['--all'])).toThrow(
      'Unknown option: --all. The only option is --force.',
    );
  });
});

describe('runSeedRenders', () => {
  let root;
  let dir;
  let lines;
  let opened;
  let closed;
  let drawn;

  const log = (line) => lines.push(line);
  const openDrawer = () => {
    opened += 1;
    return Promise.resolve({
      draw: (wanted) => {
        drawn.push(wanted.key);
        return Promise.resolve(fakePng(`drawn ${wanted.step}`));
      },
      close: () => {
        closed += 1;
        return Promise.resolve();
      },
    });
  };
  const run = (options) => runSeedRenders({ root, log, openDrawer, ...options });
  const files = () => readdirSync(dir).toSorted();

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'seed-renders-'));
    dir = join(root, RENDERS_PATH);
    lines = [];
    opened = 0;
    closed = 0;
    drawn = [];
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('draws every drawing the seed needs into the folder, which it makes', async () => {
    const result = await run({ needed: [render('a'), render('b', 'thumb')] });
    expect(files()).toEqual([`${key('a')}.png`, `${key('b')}.png`]);
    expect(readFileSync(join(dir, `${key('a')}.png`))).toEqual(fakePng('drawn Step a'));
    expect(drawn).toEqual([key('a'), key('b')]);
    expect(result).toMatchObject({ drawn: [key('a'), key('b')], kept: [], removed: [], files: 2 });
    expect(opened).toBe(1);
    expect(closed).toBe(1);
  });

  it('draws nothing, and does not open the browser, when every drawing is there', async () => {
    const needed = [render('a'), render('b')];
    await run({ needed });
    opened = 0;
    drawn = [];
    const again = await run({ needed });
    expect(opened).toBe(0);
    expect(drawn).toEqual([]);
    expect(again).toMatchObject({ drawn: [], kept: [key('a'), key('b')], removed: [] });
  });

  it('draws only the keys that have no file yet', async () => {
    await run({ needed: [render('a')] });
    drawn = [];
    await run({ needed: [render('a'), render('c')] });
    expect(drawn).toEqual([key('c')]);
    expect(files()).toEqual([`${key('a')}.png`, `${key('c')}.png`]);
  });

  it('removes the drawings no key needs any more, and says so', async () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${key('f')}.png`), fakePng('old'));
    await run({ needed: [render('a')] });
    expect(files()).toEqual([`${key('a')}.png`]);
    expect(
      lines.some((line) => line.includes('Removed') && line.includes(key('f').slice(0, 8))),
    ).toBe(true);
  });

  it('draws everything again with force', async () => {
    const needed = [render('a'), render('b')];
    await run({ needed });
    drawn = [];
    await run({ needed, force: true });
    expect(drawn).toEqual([key('a'), key('b')]);
  });

  it('never touches a file that is not <render key>.png', async () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'README.md'), 'notes');
    await run({ needed: [render('a')] });
    expect(readFileSync(join(dir, 'README.md'), 'utf8')).toBe('notes');
  });

  it('says what it did: each drawing, and the folder’s total', async () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${key('a')}.png`), fakePng('kept'));
    await run({ needed: [render('a'), render('b', 'thumb')] });
    expect(lines[0]).toBe("The demo's pictures need 2 drawings.");
    expect(
      lines.some(
        (line) => line.startsWith('  Kept') && line.includes('frame') && line.includes('Step a'),
      ),
    ).toBe(true);
    expect(
      lines.some(
        (line) => line.startsWith('  Drew') && line.includes('thumb') && line.includes('Step b'),
      ),
    ).toBe(true);
    expect(lines.at(-1)).toMatch(
      /^seed\/renders holds 2 drawings \(\d+ KB\): 1 drawn, 1 kept, 0 removed\.$/,
    );
  });

  it('refuses a drawing that is not a PNG, writes nothing for it, keeps what was there and closes the browser', async () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${key('f')}.png`), fakePng('old'));
    const badDrawer = () =>
      Promise.resolve({
        draw: () => Promise.resolve(Buffer.from('not a picture')),
        close: () => {
          closed += 1;
          return Promise.resolve();
        },
      });
    await expect(run({ needed: [render('a')], openDrawer: badDrawer })).rejects.toThrow(
      'The drawing for "Step a" (frame) isn\'t a PNG.',
    );
    expect(files()).toEqual([`${key('f')}.png`]);
    expect(closed).toBe(1);
  });

  it('refuses two drawings with one key', async () => {
    await expect(run({ needed: [render('a'), render('a', 'thumb')] })).rejects.toThrow(
      'Two of the seed’s drawings have the same render key.',
    );
    expect(existsSync(dir)).toBe(false);
  });
});
