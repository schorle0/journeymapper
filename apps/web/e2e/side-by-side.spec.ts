import type { Page } from '@playwright/test';

import { boxById } from './app.js';
import type { Box } from './app.js';
import {
  branchPath,
  cardsOnCanvas,
  duplicateIds,
  expectedMarks,
  idsByMark,
  overlayBannerText,
  seedBranch,
} from './branches.js';
import type { ExpectedMarks } from './branches.js';
import { expect, test } from './fixtures.js';
import type { TestServer } from './fixtures.js';
import { cardDomId } from './grid.js';

// Side by side (docs/BRANCH-CONTRACT.md 6.5, 8): the community nurse's branch, which adds,
// removes, changes and moves, opened with `compare=side`. Two read-only canvases, each in a region
// named after its heading, with no id on the page twice: version 1 on the left with what the
// branch removes, the branch on the right with what it adds. Below 900 px wide the panes stack.

const KEY = 'nurse';

/** The two panes' regions and their canvases, by the names the contract gives them. */
function panes(page: Page, role: string) {
  return {
    official: page.getByRole('region', { name: 'Version 1', exact: true }),
    branch: page.getByRole('region', { name: `${role}'s branch`, exact: true }),
    officialCanvas: page.getByRole('region', { name: 'Blueprint canvas, Version 1', exact: true }),
    branchCanvas: page.getByRole('region', {
      name: `Blueprint canvas, ${role}'s branch`,
      exact: true,
    }),
  };
}

/** Opens the nurse's branch side by side and waits until both panes show their marks. */
async function openSideBySide(
  page: Page,
  server: TestServer,
): Promise<{ role: string; expected: ExpectedMarks }> {
  const seed = seedBranch(KEY);
  const diff = seed.expectedDiff;
  const branchId = server.seed.branchIds[KEY];
  if (diff === undefined || branchId === undefined) {
    throw new Error('The seed has no nurse branch with an expectedDiff.');
  }
  const role = seed.branch.authorRole;
  const expected = expectedMarks(diff);
  // Two canvases, so not `openApp`, which waits for the one canvas's level to settle.
  await page.goto(branchPath(server, branchId, '&compare=side'));
  await expect(page.locator('.jm-live--open')).toBeVisible();
  await expect(page.getByText(overlayBannerText(role), { exact: true })).toBeVisible();
  const { officialCanvas, branchCanvas } = panes(page, role);
  await expect(officialCanvas).toBeVisible();
  await expect(branchCanvas).toBeVisible();
  await expect(page.getByRole('button', { name: 'Side by side', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(new URL(page.url()).searchParams.get('compare')).toBe('side');
  // Version 1 shows what the branch removes, and nothing it adds.
  await expect
    .poll(async () => idsByMark(await cardsOnCanvas(page, 'official-')).removed ?? [])
    .toStrictEqual(expected.removed.elements.map((id) => `official-${cardDomId(id)}`).toSorted());
  // The branch shows what it adds and moves, and nothing it removes.
  await expect
    .poll(async () => idsByMark(await cardsOnCanvas(page, 'branch-')).added ?? [])
    .toStrictEqual(expected.added.elements.map((id) => `branch-${cardDomId(id)}`).toSorted());
  return { role, expected };
}

async function paneBoxes(page: Page): Promise<{ official: Box; branch: Box }> {
  const [official, branch] = await page.locator('.jm-side-by-side__pane').evaluateAll((nodes) =>
    nodes.map((node) => {
      const rect = node.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    }),
  );
  if (official === undefined || branch === undefined) {
    throw new Error('Side by side shows fewer than two panes.');
  }
  return { official, branch };
}

test.describe('Side by side', () => {
  test('shows version 1 and the branch in two named regions, removed marks on the left and added on the right, with no id twice', async ({
    page,
    server,
  }) => {
    const { role, expected } = await openSideBySide(page, server);
    const { official, branch } = panes(page, role);
    await expect(official.getByRole('heading', { level: 2, name: 'Version 1' })).toBeVisible();
    await expect(branch.getByRole('heading', { level: 2, name: `${role}'s branch` })).toBeVisible();
    expect(await duplicateIds(page), 'no id is on the page twice').toEqual([]);

    const left = idsByMark(await cardsOnCanvas(page, 'official-'));
    const right = idsByMark(await cardsOnCanvas(page, 'branch-'));
    // Left: removed, never added, moved or a ghost.
    expect(left.removed).toStrictEqual(
      expected.removed.elements.map((id) => `official-${cardDomId(id)}`).toSorted(),
    );
    expect(left.added ?? []).toEqual([]);
    expect(left.moved ?? []).toEqual([]);
    expect(left.ghost ?? []).toEqual([]);
    // Right: added and moved, never removed or a ghost.
    expect(right.added).toStrictEqual(
      expected.added.elements.map((id) => `branch-${cardDomId(id)}`).toSorted(),
    );
    expect(right.moved).toStrictEqual(
      expected.moved.elements.map((id) => `branch-${cardDomId(id)}`).toSorted(),
    );
    expect(right.removed ?? []).toEqual([]);
    expect(right.ghost ?? []).toEqual([]);
    // The removed element isn't in the branch at all; the added one isn't in version 1.
    for (const id of expected.removed.elements) {
      await expect(page.locator(`[id="branch-${cardDomId(id)}"]`)).toHaveCount(0);
    }
    for (const id of expected.added.elements) {
      await expect(page.locator(`[id="official-${cardDomId(id)}"]`)).toHaveCount(0);
    }

    // Wide, the panes are next to each other: version 1 on the left.
    await expect(page.locator('.jm-side-by-side')).toHaveAttribute('data-layout', 'side-by-side');
    const boxes = await paneBoxes(page);
    expect(boxes.branch.x).toBeGreaterThanOrEqual(boxes.official.x + boxes.official.width - 1);
    expect(Math.abs(boxes.branch.y - boxes.official.y)).toBeLessThanOrEqual(1);
    // Each pane's first removed and added card is inside its own pane.
    const [removed] = expected.removed.elements;
    const [added] = expected.added.elements;
    if (removed !== undefined && added !== undefined) {
      const removedBox = await boxById(page, `official-${cardDomId(removed)}`);
      const addedBox = await boxById(page, `branch-${cardDomId(added)}`);
      expect(removedBox.x + removedBox.width / 2).toBeLessThan(boxes.branch.x);
      expect(addedBox.x + addedBox.width / 2).toBeGreaterThan(boxes.branch.x);
    }
  });

  test('stacks the panes at a narrow width, version 1 above the branch', async ({
    page,
    server,
  }) => {
    await page.setViewportSize({ width: 820, height: 1000 });
    const { role } = await openSideBySide(page, server);
    await expect(page.locator('.jm-side-by-side')).toHaveAttribute('data-layout', 'stacked');
    const boxes = await paneBoxes(page);
    expect(boxes.branch.y).toBeGreaterThanOrEqual(boxes.official.y + boxes.official.height - 1);
    expect(Math.abs(boxes.branch.x - boxes.official.x)).toBeLessThanOrEqual(1);
    const { officialCanvas, branchCanvas } = panes(page, role);
    await expect(officialCanvas).toBeVisible();
    await expect(branchCanvas).toBeVisible();
    expect(await duplicateIds(page), 'no id is on the page twice').toEqual([]);

    // Widening the window puts them side by side again.
    await page.setViewportSize({ width: 1600, height: 1000 });
    await expect(page.locator('.jm-side-by-side')).toHaveAttribute('data-layout', 'side-by-side');
  });
});
