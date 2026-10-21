import { appPath, elementByTitle, openApp } from './app.js';
import { expectNoViolations } from './branches.js';
import { openDecisionsTab, seedJourneyId } from './decisions.js';
import {
  currentLayer,
  expectedExports,
  openAt,
  RECONCILE,
  SHARED_RECORD,
  stepPath,
  TECHNICAL_PAGE,
} from './depth.js';
import { expect, test } from './fixtures.js';

// Accessibility of M5 (docs/DEPTH-CONTRACT.md 6, 8): axe with the WCAG 2.0, 2.1 and 2.2 A and AA
// rules, none turned off, as the other axe tests run it, finds nothing at level 4, on a step's
// detail page and on a step's child journey, nor on the Versions tab with a version's Exports
// open and its files listed. Each view is checked once it has settled.

test.describe('Accessibility of level 4', () => {
  test('level 4 with a detail page', async ({ page, server }) => {
    const step = elementByTitle(await server.draft(), SHARED_RECORD);
    await openAt(page, stepPath(server, 4, step), 4);
    await expect(
      currentLayer(page).getByRole('article', { name: TECHNICAL_PAGE.title }),
    ).toBeVisible();
    await expectNoViolations(page, 'level 4, the shared care record and its technical page');
  });

  test('level 4 with a child journey', async ({ page, server }) => {
    const step = elementByTitle(await server.draft(), RECONCILE);
    await openAt(page, stepPath(server, 4, step), 4);
    await expect(
      currentLayer(page).getByRole('button', { name: 'Open this journey', exact: true }),
    ).toBeVisible();
    await expectNoViolations(page, 'level 4, the medicines list and its child journey');
  });
});

test.describe('Accessibility of exports', () => {
  test("the Versions tab, with a version's Exports open", async ({ page, server }) => {
    const journeyId = seedJourneyId(server, 'medicines');
    await openApp(page, appPath(server, 1, { journeyId }), 1);
    const versions = await openDecisionsTab(page, 'Versions');
    const latest = versions.getByRole('listitem').filter({ hasText: 'Version 2' }).first();
    const toggle = latest.getByRole('button', { name: 'Exports', exact: true });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const { state } = await server.state();
    const version = Object.values(state.versions).find(
      (candidate) => candidate.journeyId === journeyId && candidate.number === 2,
    );
    if (version === undefined) {
      throw new Error('The medicines journey has no version 2.');
    }
    const files = expectedExports(state, version.id);
    await expect(latest.getByRole('button', { name: /^Download / })).toHaveCount(files.length);
    await expectNoViolations(page, "the Versions tab with version 2's Exports open");
  });
});
