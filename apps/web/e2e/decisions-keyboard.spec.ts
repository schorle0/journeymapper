import { appPath, openApp } from './app.js';
import { SEED_PLAN, tabUntil } from './branches.js';
import {
  decideForm,
  decisionsButton,
  decisionsOn,
  decisionsPanel,
  decisionsTab,
  getProposal,
  proposalView,
  waitingItem,
} from './decisions.js';
import { expect, test } from './fixtures.js';
import { statusArea } from './review.js';

// A keyboard-only decision (docs/DECISION-CONTRACT.md 6.2, 6.3, 8): once the page has loaded, no
// mouse at all. Tab reaches the Decisions button and Enter opens the panel with focus on its
// heading; Tab reaches the seed's waiting proposal and Enter opens it with focus on its title;
// Tab reaches the decide form's outcomes, an arrow key picks Decline, Tab reaches the reason and it
// is typed; Tab reaches the button, now Decline proposal, and Enter sends it. The panel goes back
// to Waiting with focus on its heading, and the server has the decline.

/** The seed's open proposal, Claude's, on the frailty pathway. */
const OPEN_PROPOSAL = SEED_PLAN.flow.openProposal;

/** The reason, typed key by key. */
const TYPED_REASON = 'One trial on one ward is not enough to change the step yet.';

test('a keyboard-only run from the Decisions button to declining a proposal with a reason', async ({
  page,
  server,
}) => {
  test.setTimeout(90_000);
  const id = server.seed.flow.proposalIds.open;
  const before = await server.state();
  await openApp(page, appPath(server, 1), 1);

  // Tab to the Decisions button, Enter: the panel, with focus on its heading.
  const button = decisionsButton(page);
  await tabUntil(page, button);
  await expect(button).toHaveAccessibleName('Decisions, 1 waiting');
  await page.keyboard.press('Enter');
  const panel = decisionsPanel(page);
  await expect(panel).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(panel.getByRole('heading', { level: 2, name: 'Decisions' })).toBeFocused();

  // Tab to the waiting proposal, Enter: the proposal, with focus on its title.
  await tabUntil(page, waitingItem(page, OPEN_PROPOSAL.title));
  await page.keyboard.press('Enter');
  const view = proposalView(page);
  await expect(view.getByRole('heading', { level: 2, name: OPEN_PROPOSAL.title })).toBeFocused();

  // Tab into the outcomes, which lands on the ticked one, Merge; the arrow picks Decline.
  const decide = decideForm(page);
  await tabUntil(page, decide.outcome('Merge into version 2'), { limit: 60 });
  await page.keyboard.press('ArrowDown');
  await expect(decide.outcome('Decline')).toBeFocused();
  await expect(decide.outcome('Decline')).toBeChecked();
  await expect(decide.note).toHaveCount(0);

  // Tab to the reason and type it.
  await page.keyboard.press('Tab');
  await expect(decide.why).toBeFocused();
  await page.keyboard.type(TYPED_REASON);

  // Tab to the button, which says what it does, Enter.
  const send = decide.form.getByRole('button', { name: 'Decline proposal', exact: true });
  await tabUntil(page, send);
  await page.keyboard.press('Enter');

  // Declined: the status says so, and the panel is back on Waiting with focus on its heading.
  await expect(statusArea(page).getByText('Declined the proposal.', { exact: true })).toBeVisible();
  await expect(view).toHaveCount(0);
  await expect(decisionsTab(page, 'Waiting')).toBeVisible();
  await expect(panel.getByRole('heading', { level: 2, name: 'Decisions' })).toBeFocused();
  await expect(button).toHaveAccessibleName('Decisions');
  expect((await getProposal(server, id)).status).toBe('decided');
  const decisions = await decisionsOn(server, id);
  expect(decisions).toHaveLength(1);
  expect(decisions[0]).toMatchObject({ outcome: 'decline', rationale: TYPED_REASON });
  expect(await server.state(), 'declining changes neither draft nor version').toStrictEqual(before);
});
