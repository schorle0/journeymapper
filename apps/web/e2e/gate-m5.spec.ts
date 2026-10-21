import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { slug } from '@journeymapper/exports';
import type { Id } from '@journeymapper/model';
import type { Page } from '@playwright/test';

import {
  appPath,
  boxById,
  boxDistance,
  boxInside,
  cameraFromRoot,
  canvasBox,
  openApp,
  rectToScreen,
  waitForSettled,
} from './app.js';
import { versionOf } from './branches.js';
import {
  decideForm,
  decisionsButton,
  decisionsTab,
  openDecisions,
  openDecisionsTab,
  PHARMACY_PROPOSAL,
  proposalView,
  proposePharmacy,
  waitForDecisionsWaiting,
} from './decisions.js';
import {
  anchorError,
  announcer,
  crumbTexts,
  currentLayer,
  depthUrl,
  detailLayoutOf,
  detailPage,
  detailsPanel,
  expandedCardRect,
  expectedExports,
  filesByPath,
  getExports,
  level3Layout,
  pointAt,
  RECONCILE,
  readTree,
  rootBox,
  SHARED_RECORD,
  stepPath,
  TECHNICAL_PAGE,
  versionFolders,
  WHEEL_IN,
  WHEEL_OUT,
  wheelUntilLevel,
} from './depth.js';
import { expect, test } from './fixtures.js';
import type { TestServer } from './fixtures.js';
import { cardDomId } from './grid.js';
import { statusArea } from './review.js';

// The M5 gate, end to end (docs/DEPTH-CONTRACT.md 8):
//
// - "Zooming into an element opens its detail or child journey without leaving the zoom": from
//   level 3, Ctrl + wheel over the expanded card past the top of the range opens level 4 in the
//   same page, with level 3's keys in the URL, "Detail" at the end of the breadcrumb and read out.
//   The anchor rule holds across the change (APP-CONTRACT 7.3, B72): the world point under the
//   pointer, as a relative place inside the expanded card at level 3 (the model's level 3 layout),
//   lands on the same screen point inside the frame at level 4 (`DetailLayout.bounds`) within
//   0.5 px. Each camera is read from the level root's DOM box against the layout's bounds, and the
//   card's DOM box is held against its layout rect. Zooming out past the bottom comes back to
//   level 3 by the same rule, with the step selected and its card focused and on screen.
// - "Exports regenerate on every release": the server writes the seed's versions at start, one
//   folder per journey slug and version holding exactly `exportVersion`'s files; merging the
//   pharmacy proposal through the app writes version 2's folder too, the route serves the same
//   files, and the Versions tab lists them and downloads one under its contract name.

/** Writes a measurement to the test's output and its annotations. */
function report(text: string): void {
  console.log(text);
  test.info().annotations.push({ type: 'measurement', description: text });
}

/** The largest anchor error the gate allows, in CSS pixels. */
const ANCHOR_LIMIT = 0.5;

/** Opens level 3 on a step, with its card focused by a click on its header. */
async function openLevel3(page: Page, server: TestServer, title: string): Promise<Id> {
  const draft = await server.draft();
  const step = Object.values(draft.elements).find((element) => element.title === title);
  if (step === undefined) {
    throw new Error(`The seed has no step "${title}".`);
  }
  await openApp(page, stepPath(server, 3, step), 3);
  const card = page.locator(`[id="${cardDomId(step.id)}"]`);
  await expect(card).toHaveClass(/jm-card--expanded/);
  // A press on the card's header: the card is selected already, so focus goes to it.
  const header = await card.locator('.jm-card__header').boundingBox();
  if (header === null) {
    throw new Error('The expanded card has no header box.');
  }
  await page.mouse.click(
    Math.round(header.x + header.width * 0.8),
    Math.round(header.y + header.height / 2),
  );
  await expect(card).toBeFocused();
  return step.id;
}

for (const title of [SHARED_RECORD, RECONCILE]) {
  test(`Ctrl + wheel over "${title}" at level 3 opens its detail in the same zoom, anchored, and back out`, async ({
    page,
    server,
  }) => {
    const elementId = await openLevel3(page, server, title);
    const { state } = await server.state();
    const draft = state.journeys[server.journeyId]?.draft;
    const step = draft?.elements[elementId];
    if (draft === undefined || step === undefined) {
      throw new Error('The server has no frailty draft.');
    }
    const level3 = level3Layout(draft, step);
    const cardRect = expandedCardRect(level3, elementId);
    const detail = detailLayoutOf(state, server.journeyId, step);
    const cardId = cardDomId(elementId);

    // The page must not reload or navigate: the zoom stays in this document.
    await page.evaluate(() => {
      (window as unknown as { jmSameDocument?: boolean }).jmSameDocument = true;
    });

    // The camera read from the level's root puts the expanded card where its DOM box is.
    const opened = cameraFromRoot(await rootBox(page), level3.bounds);
    expect(
      boxDistance(await boxById(page, cardId), rectToScreen(opened, cardRect)),
      'the expanded card is at its layout rect',
    ).toBeLessThanOrEqual(1);

    // The pointer over the expanded card, off its centre, in whole pixels.
    const pointer = pointAt(await boxById(page, cardId), 0.3, 0.35);
    await page.mouse.move(pointer.x, pointer.y);
    const inward = await wheelUntilLevel(page, WHEEL_IN, 4);
    const camera3 = cameraFromRoot(inward.before, level3.bounds);
    const camera4 = cameraFromRoot(inward.after, detail.bounds);
    const error = anchorError(pointer, camera3, cardRect, camera4, detail.bounds);
    report(
      `"${title}", level 3 to 4 (expanded card to the frame): ${inward.steps} notches, ` +
        `scale ${camera3.scale.toFixed(4)} to ${camera4.scale.toFixed(4)}, anchor error ` +
        `x ${error.x.toFixed(4)} px, y ${error.y.toFixed(4)} px`,
    );
    expect(error.x).toBeLessThanOrEqual(ANCHOR_LIMIT);
    expect(error.y).toBeLessThanOrEqual(ANCHOR_LIMIT);

    // Level 4, in the same document: level 3's keys, the Detail crumb, read out.
    expect(
      await page.evaluate(() => (window as unknown as { jmSameDocument?: boolean }).jmSameDocument),
    ).toBe(true);
    await expect
      .poll(() => depthUrl(page))
      .toStrictEqual({
        level: 4,
        serviceId: server.serviceId,
        journeyId: server.journeyId,
        stageId: step.stageId,
        elementId,
      });
    expect(new URL(page.url()).search).toBe(
      `?level=4&service=${server.serviceId}&journey=${server.journeyId}` +
        `&stage=${step.stageId}&element=${elementId}`,
    );
    const crumbs = await crumbTexts(page);
    expect(crumbs.slice(-2)).toStrictEqual([title, 'Detail']);
    await expect(
      page.getByRole('navigation', { name: 'Zoom levels' }).locator('[aria-current="page"]'),
    ).toHaveText('Detail');
    await expect(announcer(page)).toHaveText('Detail');
    // The header stands for the step: it carries the element's id and takes the focus, and the
    // selection stays.
    const header = currentLayer(page).locator(`[id="${cardId}"]`);
    await expect(header).toHaveClass(/jm-detail-header/);
    await expect(header).toBeFocused();
    await expect(
      detailsPanel(page).getByRole('heading', { name: `Element: ${title}` }),
    ).toBeVisible();
    // The frame's parts are where the model's level 4 layout puts them, with the camera the
    // root shows.
    const frame = cameraFromRoot(await rootBox(page), detail.bounds);
    expect(
      boxDistance(await boxById(page, cardId), rectToScreen(frame, detail.header)),
      'the header is at its layout rect',
    ).toBeLessThanOrEqual(1);
    for (const { pageId, rect } of detail.pages) {
      expect(
        boxDistance(await boxById(page, `jm-detail-page-${pageId}`), rectToScreen(frame, rect)),
        `the page ${pageId} is at its layout rect`,
      ).toBeLessThanOrEqual(1);
    }

    if (title === SHARED_RECORD) {
      await expectTechnicalPage(page, detail.pages[0]?.pageId);
    } else {
      expect(detail.child, 'the frame draws the child journey').toBeDefined();
      await expect(
        currentLayer(page).getByRole('heading', {
          name: 'Blueprinted in detail: Medication reconciliation (demo)',
        }),
      ).toBeVisible();
    }

    // Back out past the bottom, over the same point: level 3 by the same rule, the step selected,
    // its card focused and on screen.
    const outward = await wheelUntilLevel(page, WHEEL_OUT, 3);
    const out4 = cameraFromRoot(outward.before, detail.bounds);
    const out3 = cameraFromRoot(outward.after, level3.bounds);
    const back = anchorError(pointer, out4, detail.bounds, out3, cardRect);
    report(
      `"${title}", level 4 to 3 (the frame to the expanded card): ${outward.steps} notches, ` +
        `scale ${out4.scale.toFixed(4)} to ${out3.scale.toFixed(4)}, anchor error ` +
        `x ${back.x.toFixed(4)} px, y ${back.y.toFixed(4)} px`,
    );
    expect(back.x).toBeLessThanOrEqual(ANCHOR_LIMIT);
    expect(back.y).toBeLessThanOrEqual(ANCHOR_LIMIT);
    await expect.poll(() => depthUrl(page).level).toBe(3);
    expect(depthUrl(page).elementId).toBe(elementId);
    const card = page.locator(`[id="${cardId}"]`);
    await expect(card).toHaveClass(/jm-card--expanded/);
    await expect(card).toBeFocused();
    await expect(
      detailsPanel(page).getByRole('heading', { name: `Element: ${title}` }),
    ).toBeVisible();
    expect(boxInside(await canvasBox(page), await boxById(page, cardId))).toBe(true);
    await expect(announcer(page)).toHaveText(`Element: ${title}`);
  });
}

/** The seed's technical page, as level 4 shows it. */
async function expectTechnicalPage(page: Page, pageId: Id | undefined): Promise<void> {
  if (pageId === undefined) {
    throw new Error('The shared care record step has no page in its layout.');
  }
  const article = detailPage(page, pageId);
  await expect(article).toHaveAccessibleName(TECHNICAL_PAGE.title);
  await expect(article.getByRole('heading', { name: TECHNICAL_PAGE.title })).toBeVisible();
  await expect(article.locator('.jm-detail-page__meta')).toHaveText(
    `${TECHNICAL_PAGE.kind} · ${TECHNICAL_PAGE.audience}`,
  );
  const text = article.getByRole('region', { name: `Text of ${TECHNICAL_PAGE.title}` });
  await expect(text.getByRole('list', { name: 'References' }).getByRole('listitem')).toHaveText(
    TECHNICAL_PAGE.references,
  );
  // The body, rendered from Markdown: a paragraph, then the list as a real list, item by item.
  const body = text.locator('.jm-markdown');
  await expect(body.locator(':scope > p')).toHaveText([TECHNICAL_PAGE.intro]);
  const list = body.locator(':scope > ul');
  await expect(list).toHaveCount(1);
  await expect(list.getByRole('listitem')).toHaveText(TECHNICAL_PAGE.list);
  await expect(text).not.toContainText('- ');
}

// --- Exports regenerate on every release ---------------------------------------------------------

test.describe('Exports regenerate on every release', () => {
  test.use({ exportsDir: true });

  test('the seed versions are written at start, and merging a proposal writes version 2 and serves it', async ({
    page,
    server,
    mcp,
  }) => {
    test.setTimeout(120_000);
    const dir = server.exportsDir;
    if (dir === null) {
      throw new Error('The server writes no exports.');
    }
    const start = await server.state();

    // At start: every seed version in its folder, each holding exactly exportVersion's files.
    const seedVersions = Object.values(start.state.versions);
    const expectedFolders = seedVersions
      .map((version) => `${slug(version.snapshot.journey.name)}/version-${version.number}`)
      .toSorted();
    expect(expectedFolders).toStrictEqual([
      'frailty-pathway-end-to-end-demo/version-1',
      'medication-reconciliation-demo/version-1',
      'medication-reconciliation-demo/version-2',
    ]);
    expect(versionFolders(dir)).toStrictEqual(expectedFolders);
    for (const version of seedVersions) {
      const folder = join(dir, slug(version.snapshot.journey.name), `version-${version.number}`);
      expect(readTree(folder), folder).toStrictEqual(
        filesByPath(expectedExports(start.state, version.id)),
      );
    }

    // Merge the pharmacy proposal into version 2 through the app, as the M4 gate does.
    await openApp(page, appPath(server, 1), 1);
    await expect(decisionsButton(page)).toHaveAccessibleName('Decisions, 1 waiting');
    const { proposed } = await proposePharmacy(await mcp.connect(), server.journeyId);
    await waitForDecisionsWaiting(page, 2, proposed.returnedAt, 'Gate M5');
    await openDecisions(page);
    await decisionsTab(page, 'Waiting')
      .getByRole('button')
      .filter({ hasText: PHARMACY_PROPOSAL.title })
      .click();
    await expect(
      proposalView(page).getByRole('heading', { level: 2, name: PHARMACY_PROPOSAL.title }),
    ).toBeVisible();
    // Nothing is written while the proposal is only open.
    expect(versionFolders(dir)).toStrictEqual(expectedFolders);
    const decide = decideForm(page);
    await expect(decide.outcome('Merge into version 2')).toBeChecked();
    await decide.why.fill('Three accounts agree. The map should say so.');
    await decide.form.getByRole('button', { name: 'Merge and release version 2' }).click();
    await page
      .getByRole('dialog', { name: 'Merge this proposal and release version 2?' })
      .getByRole('button', { name: 'Merge and release version 2' })
      .click();
    await expect(statusArea(page).getByText('Released version 2.', { exact: true })).toBeVisible();
    await waitForSettled(page, 1);

    // The new version's folder appears, holding exactly exportVersion's files for it.
    const after = await server.state();
    const version2 = versionOf(after.state, server.journeyId);
    expect(version2.number).toBe(2);
    const journeySlug = slug(version2.snapshot.journey.name);
    const folder2 = join(dir, journeySlug, 'version-2');
    const files2 = expectedExports(after.state, version2.id);
    await expect
      .poll(() => readTree(folder2), { message: 'version 2 is written', timeout: 5000 })
      .toStrictEqual(filesByPath(files2));
    expect(versionFolders(dir)).toStrictEqual(
      [...expectedFolders, `${journeySlug}/version-2`].toSorted(),
    );
    // The seed's folders are as they were.
    for (const version of seedVersions) {
      const folder = join(dir, slug(version.snapshot.journey.name), `version-${version.number}`);
      expect(readTree(folder), folder).toStrictEqual(
        filesByPath(expectedExports(start.state, version.id)),
      );
    }
    report(
      `Version 2 of "${version2.snapshot.journey.name}": ${files2.length} files in ${journeySlug}/version-2`,
    );

    // The route serves the same files, with the journey's slug.
    const served = await getExports(server, version2.id);
    expect(served).toStrictEqual({
      versionId: version2.id,
      journeyId: server.journeyId,
      number: 2,
      journeySlug,
      files: files2,
    });

    // The Versions tab: Exports under version 2 lists the files by title, and Download saves one.
    const versions = await openDecisionsTab(page, 'Versions');
    const item = versions.locator('li.jm-version-item').filter({ hasText: 'Version 2' });
    await expect(item).toHaveCount(1);
    await expect(item).toContainText(PHARMACY_PROPOSAL.title);
    const toggle = item.getByRole('button', { name: 'Exports', exact: true });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const listed = item.locator('.jm-version-exports__title');
    await expect(listed).toHaveText(files2.map((file) => file.title));
    const skill = files2.find((file) => file.kind === 'skill');
    if (skill === undefined) {
      throw new Error('Version 2 has no SKILL.md.');
    }
    const started = page.waitForEvent('download');
    await item.getByRole('button', { name: `Download ${skill.title}`, exact: true }).click();
    const download = await started;
    expect(download.suggestedFilename()).toBe(
      `${journeySlug}-version-2-${skill.path.replace(/\//g, '-')}`,
    );
    expect(await readFile(await download.path(), 'utf8')).toBe(skill.text);
    report(`Downloaded ${download.suggestedFilename()}`);
  });
});
