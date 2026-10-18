import { readFile } from 'node:fs/promises';

import { layoutGrid, LEVEL_METRICS } from '@journeymapper/model';
import type { Page } from '@playwright/test';

import { appPath, openApp } from './app.js';
import { expect, test } from './fixtures.js';

// Export (contract 10, B27): both files are made in the browser from the level 1 layout. The SVG
// must parse as SVG and hold every element's title; the PNG must be a PNG twice the grid's size.

/** The eight bytes every PNG file starts with. */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Clicks an export button and returns the downloaded file's name and bytes. */
async function download(page: Page, button: string): Promise<{ name: string; bytes: Buffer }> {
  const started = page.waitForEvent('download');
  await page.getByRole('button', { name: button }).click();
  const file = await started;
  const path = await file.path();
  return { name: file.suggestedFilename(), bytes: await readFile(path) };
}

test.describe('Export', () => {
  test('Export as SVG gives an SVG with every element title', async ({ page, server }) => {
    await openApp(page, appPath(server, 1), 1);
    const draft = await server.draft();
    const layout = layoutGrid(draft, { metrics: LEVEL_METRICS[1] });

    const { name, bytes } = await download(page, 'Export as SVG');
    expect(name).toBe('frailty-pathway-end-to-end-demo.svg');
    // Parsed by the browser's own XML parser, which reports a broken file as a parsererror.
    const parsed = await page.evaluate((text) => {
      const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
      const root = doc.documentElement;
      return {
        error: doc.getElementsByTagName('parsererror').length > 0,
        name: root.localName,
        namespace: root.namespaceURI,
        width: root.getAttribute('width'),
        height: root.getAttribute('height'),
        titles: Array.from(root.getElementsByTagName('title'), (title) => title.textContent),
      };
    }, bytes.toString('utf8'));

    expect(parsed.error).toBe(false);
    expect(parsed.name).toBe('svg');
    expect(parsed.namespace).toBe('http://www.w3.org/2000/svg');
    expect(Number(parsed.width)).toBe(layout.bounds.width);
    expect(Number(parsed.height)).toBe(layout.bounds.height);
    const titles = Object.values(draft.elements).map((element) => element.title);
    expect(titles.length).toBe(27);
    for (const title of titles) {
      expect(parsed.titles, `the SVG holds "${title}"`).toContain(title);
    }
  });

  test('Export as PNG gives a PNG twice the size of the grid', async ({ page, server }) => {
    await openApp(page, appPath(server, 1), 1);
    const layout = layoutGrid(await server.draft(), { metrics: LEVEL_METRICS[1] });

    const { name, bytes } = await download(page, 'Export as PNG');
    expect(name).toBe('frailty-pathway-end-to-end-demo.png');
    expect([...bytes.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
    // The first chunk is IHDR: length, type, then width and height as big-endian 32-bit numbers.
    expect(bytes.subarray(12, 16).toString('latin1')).toBe('IHDR');
    expect(bytes.readUInt32BE(16)).toBe(layout.bounds.width * 2);
    expect(bytes.readUInt32BE(20)).toBe(layout.bounds.height * 2);
  });
});
