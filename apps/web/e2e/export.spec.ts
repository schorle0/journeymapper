import { readFile } from 'node:fs/promises';

import { AxeBuilder } from '@axe-core/playwright';
import { layoutGrid, LEVEL_METRICS } from '@journeymapper/model';
import type { Page } from '@playwright/test';

import { appPath, openApp, waitForSettled } from './app.js';
import { expect, test } from './fixtures.js';

// Export (contract 10, B27, PACKAGING-CONTRACT 3.5 and 4.3, B82): the files are made in the
// browser from the level 1 layout. The SVG must parse as SVG and hold every element's title; the
// PNG must be a PNG twice the grid's size; the Mermaid file must be the diagram of the draft. All
// of them are chosen from the Export button's panel, which also has to fit the window at the
// widths people use (B82: with Mermaid and the backup beside SVG and PNG, the bar was too wide).

/** The eight bytes every PNG file starts with. */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The top bar's Export button. */
function exportButton(page: Page) {
  return page.getByRole('button', { name: 'Export', exact: true });
}

/** Opens the Export panel. */
async function openExport(page: Page): Promise<void> {
  await exportButton(page).click();
  await expect(exportButton(page)).toHaveAttribute('aria-expanded', 'true');
}

/** Opens the Export panel, chooses an item and returns the downloaded file's name and bytes. */
async function download(page: Page, item: string): Promise<{ name: string; bytes: Buffer }> {
  await openExport(page);
  const started = page.waitForEvent('download');
  await page.getByRole('button', { name: item, exact: true }).click();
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
    expect(titles.length).toBe(28);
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

  test('Export as Mermaid gives the diagram of the draft', async ({ page, server }) => {
    await openApp(page, appPath(server, 1), 1);
    const draft = await server.draft();

    const { name, bytes } = await download(page, 'Export as Mermaid');
    expect(name).toBe('frailty-pathway-end-to-end-demo.mmd');
    const text = bytes.toString('utf8');

    expect(text.startsWith(`%% ${draft.journey.name}, from journeymapper\nflowchart LR\n`)).toBe(
      true,
    );
    expect(text.endsWith('\n')).toBe(true);
    for (const stage of Object.values(draft.stages)) {
      expect(text, `the diagram holds the stage "${stage.name}"`).toContain(`["${stage.name}"]`);
    }
    // One node line for each of the 28 elements, e1 to e28, and no id from the model.
    const nodes = text.split('\n').filter((line) => /^\s+e\d+[[({/]/.test(line));
    expect(nodes).toHaveLength(28);
    expect(text).not.toContain(draft.journey.id);
    // Nothing went wrong on the way.
    await expect(page.locator('.jm-status')).toBeEmpty();
  });
});

test.describe('The Export menu', () => {
  test('is closed to begin with, and its panel has the four items in order at level 1', async ({
    page,
    server,
  }) => {
    await openApp(page, appPath(server, 1), 1);
    await expect(exportButton(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('button', { name: /^Export as|^Back up/ })).toHaveCount(0);

    await openExport(page);

    const panel = page.locator(`#${await exportButton(page).getAttribute('aria-controls')}`);
    await expect(panel.getByRole('button')).toHaveText([
      'Export as SVG',
      'Export as PNG',
      'Export as Mermaid',
      'Back up everything (JSON)',
    ]);
  });

  test('has only the backup item at level 0, where no journey is open', async ({
    page,
    server,
  }) => {
    await openApp(page, appPath(server, 0), 0);

    await openExport(page);

    const panel = page.locator(`#${await exportButton(page).getAttribute('aria-controls')}`);
    await expect(panel.getByRole('button')).toHaveText(['Back up everything (JSON)']);
  });

  test('closes with Esc, returning focus, and with a click outside', async ({ page, server }) => {
    await openApp(page, appPath(server, 1), 1);

    await openExport(page);
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Export as SVG' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(exportButton(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(exportButton(page)).toBeFocused();
    // Esc closed the panel and nothing else: still at level 1.
    await waitForSettled(page, 1);

    await openExport(page);
    await page.mouse.click(700, 500);
    await expect(exportButton(page)).toHaveAttribute('aria-expanded', 'false');
  });

  test('closes when Tab goes past the last item, and a chosen item returns focus to Export', async ({
    page,
    server,
  }) => {
    await openApp(page, appPath(server, 1), 1);
    await exportButton(page).focus();
    await page.keyboard.press('Enter');
    for (let step = 0; step < 4; step += 1) {
      await page.keyboard.press('Tab');
    }
    await expect(page.getByRole('button', { name: 'Back up everything (JSON)' })).toBeFocused();

    // Since M8 Export comes after the panels' buttons, and the seed's draft is as released, so
    // there is no main action after it: Tab closes the menu and moves on to My step, under the bar.
    await expect(page.locator('.jm-topbar__main')).toHaveCount(0);
    await page.keyboard.press('Tab');
    await expect(exportButton(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('link', { name: 'My step', exact: true })).toBeFocused();

    await exportButton(page).focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    const started = page.waitForEvent('download');
    await page.keyboard.press('Enter');
    await started;
    await expect(exportButton(page)).toBeFocused();
    await expect(exportButton(page)).toHaveAttribute('aria-expanded', 'false');
  });

  test('has no accessibility violations with its panel open', async ({ page, server }) => {
    await openApp(page, appPath(server, 1), 1);
    await openExport(page);

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();

    expect(
      results.violations.map((violation) => `${violation.id}: ${violation.help}`),
      'axe violations with the Export panel open',
    ).toEqual([]);
  });

  // B82: the bar once pushed the Board link past a 1280 px window. At level 1, with a journey
  // open, every button and link of the bar, and the open panel, must lie inside the window.
  for (const width of [1920, 1440, 1366, 1280, 1024]) {
    test(`fits the top bar and its open panel inside a ${width} px window`, async ({
      page,
      server,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await openApp(page, appPath(server, 1), 1);
      await openExport(page);

      const measured = await page.evaluate(() => {
        const edges = (selector: string) =>
          Array.from(document.querySelectorAll<HTMLElement>(selector), (node) => {
            const box = node.getBoundingClientRect();
            return {
              name: node.getAttribute('aria-label') ?? node.textContent.trim(),
              left: Math.round(box.left),
              right: Math.round(box.right),
            };
          });
        return {
          width: window.innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          bar: edges('.jm-topbar button, .jm-topbar a, .jm-topbar .jm-live'),
          barHeight: Math.round(
            document.querySelector('.jm-topbar')?.getBoundingClientRect().height ?? 0,
          ),
          panel: edges('.jm-export__panel'),
        };
      });
      const all = [...measured.bar, ...measured.panel];
      const rightmost = Math.max(...all.map((edge) => edge.right));
      const leftmost = Math.min(...all.map((edge) => edge.left));
      const text =
        `top bar at ${width} px: ${measured.bar.length} controls and the panel span ` +
        `${leftmost} to ${rightmost} px; the bar is ${measured.barHeight} px high; the page is ` +
        `${measured.scrollWidth} px wide`;
      console.log(text);
      test.info().annotations.push({ type: 'measurement', description: text });

      const cut = all.filter((edge) => edge.right > measured.width || edge.left < 0);
      expect(cut, `controls cut off by the window's edge at ${width} px`).toEqual([]);
      expect(measured.scrollWidth).toBeLessThanOrEqual(measured.width);
      // The last link and the live status are in the bar, and inside, so nothing is lost; so is
      // the Audit button with its badge (CONTEXT-CONTRACT 3.4): the demo's frailty journey has
      // findings to fix first.
      expect(measured.bar.map((edge) => edge.name)).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^Audit, \d+ to fix first$/),
          'Board',
          'Live',
        ]),
      );
    });
  }
});
