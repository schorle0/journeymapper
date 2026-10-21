import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { backupFilename, downloadBlob, exportFilename } from './download';

// jsdom has no object URLs and doesn't follow links, so both are replaced for each test.

const createObjectURL = vi.fn<(blob: Blob) => string>();
const revokeObjectURL = vi.fn<(url: string) => void>();

interface ClickedLink {
  href: string;
  download: string;
  inDocument: boolean;
  hidden: boolean;
}

let clicked: ClickedLink[];
let clickSpy: MockInstance<() => void>;

beforeEach(() => {
  clicked = [];
  createObjectURL.mockReset().mockReturnValue('blob:http://localhost:3000/the-file');
  revokeObjectURL.mockReset();
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
  clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    // Record the link as it is at the moment of the click, which is what the browser sees.
    clicked.push({
      href: this.href,
      download: this.download,
      inDocument: this.isConnected,
      hidden: this.hidden === true,
    });
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(URL, 'createObjectURL');
  Reflect.deleteProperty(URL, 'revokeObjectURL');
  document.body.replaceChildren();
});

describe('downloadBlob', () => {
  const blob = new Blob(['<svg/>'], { type: 'image/svg+xml' });

  it('makes an object URL from the blob', () => {
    downloadBlob(blob, 'journey.svg');
    expect(createObjectURL).toHaveBeenCalledExactlyOnceWith(blob);
  });

  it('clicks one link to that URL, named for the file, while it is in the page and out of sight', () => {
    downloadBlob(blob, 'frailty-pathway-demo.svg');
    expect(clicked).toStrictEqual([
      {
        href: 'blob:http://localhost:3000/the-file',
        download: 'frailty-pathway-demo.svg',
        inDocument: true,
        hidden: true,
      },
    ]);
  });

  it('takes the link out of the page again', () => {
    downloadBlob(blob, 'journey.svg');
    expect(document.querySelectorAll('a')).toHaveLength(0);
    expect(document.body.childElementCount).toBe(0);
  });

  it('revokes the object URL after the click', () => {
    downloadBlob(blob, 'journey.svg');
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:http://localhost:3000/the-file');
    const click = clickSpy.mock.invocationCallOrder[0] ?? 0;
    expect(revokeObjectURL.mock.invocationCallOrder[0]).toBeGreaterThan(click);
  });

  it('leaves the rest of the page as it was', () => {
    const existing = document.createElement('main');
    document.body.append(existing);
    downloadBlob(blob, 'journey.png');
    expect([...document.body.children]).toStrictEqual([existing]);
  });

  it('can be called again for another file', () => {
    createObjectURL.mockReturnValueOnce('blob:one').mockReturnValueOnce('blob:two');
    downloadBlob(blob, 'one.svg');
    downloadBlob(blob, 'two.png');
    expect(clicked.map((link) => link.download)).toStrictEqual(['one.svg', 'two.png']);
    expect(revokeObjectURL.mock.calls).toStrictEqual([['blob:one'], ['blob:two']]);
  });
});

describe('exportFilename', () => {
  it('names the demo journey as the contract does', () => {
    expect(exportFilename('Frailty pathway (demo)', 'svg')).toBe('frailty-pathway-demo.svg');
    expect(exportFilename('Frailty pathway (demo)', 'png')).toBe('frailty-pathway-demo.png');
  });

  it('names the Mermaid diagram with the .mmd extension, as it names the others', () => {
    expect(exportFilename('Frailty pathway (demo)', 'mmd')).toBe('frailty-pathway-demo.mmd');
    expect(exportFilename('Hjemmepleje på Ærø', 'mmd')).toBe('hjemmepleje-pa-aero.mmd');
    expect(exportFilename('', 'mmd')).toBe('journey.mmd');
  });

  it('lowercases and keeps letters and digits', () => {
    expect(exportFilename('Ward 7B Discharge', 'svg')).toBe('ward-7b-discharge.svg');
    expect(exportFilename('2026', 'png')).toBe('2026.png');
    expect(exportFilename('Hjemmepleje på Ærø', 'svg')).toBe('hjemmepleje-pa-aero.svg');
    expect(exportFilename('Café Straße Łódź Søndergård', 'png')).toBe(
      'cafe-strasse-lodz-sondergard.png',
    );
  });

  it('turns every run of other characters into a single hyphen', () => {
    expect(exportFilename('a  b', 'svg')).toBe('a-b.svg');
    expect(exportFilename('a - b', 'svg')).toBe('a-b.svg');
    expect(exportFilename('a / b \\ c: d?!', 'svg')).toBe('a-b-c-d.svg');
    expect(exportFilename('a___b...c', 'svg')).toBe('a-b-c.svg');
    expect(exportFilename('Tom & Jerry\'s "plan"', 'svg')).toBe('tom-jerry-s-plan.svg');
  });

  it('has no hyphen at the start or the end', () => {
    expect(exportFilename('  (Draft)  ', 'svg')).toBe('draft.svg');
    expect(exportFilename('---x---', 'svg')).toBe('x.svg');
    expect(exportFilename('!!Hello!!', 'png')).toBe('hello.png');
  });

  it('falls back to "journey" when nothing usable is left', () => {
    expect(exportFilename('', 'svg')).toBe('journey.svg');
    expect(exportFilename('   ', 'png')).toBe('journey.png');
    expect(exportFilename('()!?', 'svg')).toBe('journey.svg');
    expect(exportFilename('日本語', 'png')).toBe('journey.png');
    expect(exportFilename('😀', 'svg')).toBe('journey.svg');
  });

  it('cannot produce a path or a hidden file, whatever the name', () => {
    expect(exportFilename('../../etc/passwd', 'svg')).toBe('etc-passwd.svg');
    expect(exportFilename('.hidden', 'svg')).toBe('hidden.svg');
    expect(exportFilename('C:\\Windows\\system32', 'png')).toBe('c-windows-system32.png');
  });

  it('is the same for the same name, and always ends in the extension', () => {
    expect(exportFilename('Same name', 'svg')).toBe(exportFilename('Same name', 'svg'));
    for (const name of ['A', 'Z z', '', '!!!']) {
      expect(exportFilename(name, 'svg')).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*\.svg$/);
      expect(exportFilename(name, 'mmd')).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*\.mmd$/);
    }
  });
});

describe('backupFilename', () => {
  it('names the backup by the date the server wrote it, as the contract does', () => {
    expect(backupFilename('2026-10-21T14:03:22.123Z')).toBe('journeymapper-backup-2026-10-21.json');
    expect(backupFilename('2024-02-29T00:00:00.000Z')).toBe('journeymapper-backup-2024-02-29.json');
  });

  it('takes the date from the text it is given, never from the clock', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2031-01-02T03:04:05.000Z'));
      expect(backupFilename('2026-10-21T14:03:22.123Z')).toBe(
        'journeymapper-backup-2026-10-21.json',
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives the date in UTC, on either side of midnight', () => {
    expect(backupFilename('2026-10-21T23:59:59.999Z')).toBe('journeymapper-backup-2026-10-21.json');
    expect(backupFilename('2026-10-22T00:00:00.000Z')).toBe('journeymapper-backup-2026-10-22.json');
    // 01:30 on the 22nd at +02:00 is 23:30 on the 21st in UTC.
    expect(backupFilename('2026-10-22T01:30:00+02:00')).toBe(
      'journeymapper-backup-2026-10-21.json',
    );
    // 23:30 on the 21st at -03:00 is 02:30 on the 22nd in UTC.
    expect(backupFilename('2026-10-21T23:30:00-03:00')).toBe(
      'journeymapper-backup-2026-10-22.json',
    );
  });

  it('always ends in .json and has a plain date in it', () => {
    for (const at of [
      '2026-01-01T00:00:00.000Z',
      '2026-12-31T23:59:59.999Z',
      '1999-07-04T12:00:00Z',
    ]) {
      expect(backupFilename(at)).toMatch(/^journeymapper-backup-\d{4}-\d{2}-\d{2}\.json$/);
    }
  });

  it('throws for text that is not a date, which the client rules out before the app gets here', () => {
    expect(() => backupFilename('not a date')).toThrow(RangeError);
    expect(() => backupFilename('')).toThrow(RangeError);
  });
});
