import type { Id } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';

import { appPath, openApp, urlView, waitForSettled } from './app.js';
import {
  branchesButton,
  branchesPanel,
  expectedGaps,
  getGaps,
  overlayBannerText,
  versionOf,
} from './branches.js';
import { expect, test } from './fixtures.js';

// The Branches panel and its gaps (docs/BRANCH-CONTRACT.md 2.6, 6.3, 8). The seed's three shared
// branches make the seven gaps the plan lists by hand, in the order the gap rules sort them: the
// pharmacy call all three add comes first, and it is the only one to reach the journey's
// threshold of three. The Gaps tab lists them grouped by stage, in version 1's stage order, so the
// extra step heads its own stage, Return home, with "Ready for a proposal". Selecting it shows the
// first branch behind it at that stage. Since M4 each gap also offers `Open an investigation`.

/** What a gap's kind says in the panel (BRANCH-CONTRACT 6.3). */
const KIND_WORDS = {
  missing: 'Missing',
  moved: 'Moved',
  differs: 'Done differently',
  extra: 'Extra step',
} as const;

/** The title the extra step goes by: the first branch's, the GP's, who wrote first. */
const EXTRA_TITLE = 'Call the pharmacy about medicines';

test('the Gaps tab lists the seed’s seven gaps by stage, the extra step first with Ready for a proposal', async ({
  page,
  server,
}) => {
  const { state } = await server.state();
  const version = versionOf(state, server.journeyId);
  const branchIdOf = (key: string): Id => {
    const id = server.seed.branchIds[key];
    if (id === undefined) {
      throw new Error(`The seed has no branch "${key}".`);
    }
    return id;
  };
  const roleOf = (key: string): string =>
    ({ nurse: 'Community nurse', 'home-care-worker': 'Home care worker', gp: 'GP' })[key] ?? key;

  // The plan's gaps, written by hand: what the server should say, and what the panel shows.
  const expected = expectedGaps().map((gap) => {
    const elementId = gap.elementKey === undefined ? null : seedId(gap.elementKey);
    const title =
      elementId === null ? EXTRA_TITLE : (version.snapshot.elements[elementId]?.title ?? '?');
    const count = gap.branchKeys.length;
    return {
      view: {
        kind: gap.kind,
        stageId: seedId(gap.stageKey),
        elementId,
        branchIds: gap.branchKeys.map(branchIdOf),
        title,
      },
      text:
        `${title} ${KIND_WORDS[gap.kind]} in ${count} ${count === 1 ? 'branch' : 'branches'} ` +
        gap.branchKeys.map(roleOf).join(', ') +
        (count >= 3 ? ' Ready for a proposal' : ''),
    };
  });
  expect(expected).toHaveLength(7);

  // The server's gaps, in the rules' order: exactly the plan's, the extra step first.
  const { versionId, gaps } = await getGaps(server);
  expect(versionId).toBe(version.id);
  expect(
    gaps.map((view) => ({
      kind: view.gap.kind,
      stageId: view.gap.stageId,
      elementId: view.gap.elementId ?? null,
      branchIds: view.gap.branchIds,
      title: view.title,
    })),
  ).toStrictEqual(expected.map((gap) => gap.view));
  expect(gaps.map((view) => view.reachedThreshold)).toStrictEqual(
    expected.map((_gap, index) => index === 0),
  );

  // The panel, from the top bar's Branches button.
  await openApp(page, appPath(server, 1), 1);
  const button = branchesButton(page);
  await expect(button).toHaveAccessibleName('Branches, 3 shared');
  await button.click();
  const panel = branchesPanel(page);
  await expect(panel).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'true');

  // The Branches tab: the local user's waiting account, and the three shared by others.
  const branchesTab = panel.getByRole('tab', { name: 'Branches' });
  await expect(branchesTab).toHaveAttribute('aria-selected', 'true');
  const branchesList = panel.getByRole('tabpanel', { name: 'Branches' });
  await expect(branchesList.getByRole('button', { name: /^Carer support worker/ })).toContainText(
    'Waiting for Claude',
  );
  for (const key of ['gp', 'nurse', 'home-care-worker']) {
    await expect(
      branchesList.getByRole('button', { name: new RegExp(`^${roleOf(key)} `) }),
    ).toHaveCount(1);
  }

  // The Gaps tab: by stage, in version 1's order, each stage's gaps in the rules' order.
  await panel.getByRole('tab', { name: 'Gaps' }).click();
  const gapsList = panel.getByRole('tabpanel', { name: 'Gaps' });
  await expect(gapsList).toBeVisible();
  await expect(branchesList).toBeHidden();
  const stageOrder = version.snapshot.journey.stageIds;
  const grouped = stageOrder.flatMap((stageId) =>
    expected.filter((gap) => gap.view.stageId === stageId),
  );
  const stageNames = stageOrder
    .filter((stageId) => expected.some((gap) => gap.view.stageId === stageId))
    .map((stageId) => version.snapshot.stages[stageId]?.name ?? '?');
  await expect(gapsList.getByRole('heading', { level: 4 })).toHaveText(stageNames);
  // Since M4 each gap also has its own `Open an investigation` button (DECISION-CONTRACT 6.5),
  // one per gap, below the button that shows it.
  const investigate = gapsList.getByRole('button', { name: 'Open an investigation', exact: true });
  await expect(investigate).toHaveCount(expected.length);
  const items = gapsList.getByRole('button').filter({ hasNotText: /^Open an investigation$/ });
  await expect(items).toHaveText(grouped.map((gap) => gap.text));
  await expect(gapsList.getByText('Ready for a proposal', { exact: true })).toHaveCount(1);
  // Return home starts with the extra step, which is ready for a proposal.
  const returnHome = gapsList
    .locator('.jm-branches__stage')
    .filter({ has: page.getByRole('heading', { level: 4, name: 'Return home' }) });
  await expect(returnHome.getByRole('button').first()).toHaveText(expected[0]?.text ?? '');

  // Selecting the extra step shows the GP's branch at Return home, level 2.
  await returnHome.getByRole('button').first().click();
  await expect(page.getByText(overlayBannerText('GP'), { exact: true })).toBeVisible();
  await waitForSettled(page, 2);
  expect(urlView(page)).toMatchObject({ level: 2, stageId: seedId('stage.return-home') });
  expect(new URL(page.url()).searchParams.get('branch')).toBe(branchIdOf('gp'));
});
