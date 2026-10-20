import { applyAll, emptySnapshot, LOCAL_USER, previewSuggestion } from '@journeymapper/model';
import type { Command, Id, JourneySnapshot, Suggestion } from '@journeymapper/model';
import type { Locator, Page } from '@playwright/test';

import { expect, test } from './fixtures.js';
import type { McpSession, SuggestCall, ToolAnswer } from './mcp.js';

// Helpers for the Suggestions panel and review mode (docs/MCP-CONTRACT.md 8), and for what an
// accepted suggestion should give, worked out in the test with the model's own functions.

/** The longest a suggestion filed through MCP may take to show in the app (the M2 gate). */
export const LIVE_LIMIT_MS = 1000;

// --- The app's parts, by role and name ---------------------------------------------------------

/** The top bar's Suggestions button. Its name says how many are waiting: "Suggestions, 2 waiting". */
export function suggestionsButton(page: Page): Locator {
  return page.getByRole('button', { name: /^Suggestions(, \d+ waiting)?$/ });
}

/**
 * The badge on the Suggestions button, there only while something is waiting. Found inside the
 * button, since the Branches button beside it (BRANCH-CONTRACT 6.3) draws its badge the same way.
 */
export function suggestionsBadge(page: Page): Locator {
  return suggestionsButton(page).locator('.jm-suggestions-button__badge');
}

/** The inbox, in the side panel's place. */
export function inbox(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Suggestions', exact: true });
}

/** One suggestion's review, in the side panel's place. */
export function reviewPanel(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Review suggestion', exact: true });
}

/** The status area, where the app says what became of a suggestion. */
export function statusArea(page: Page): Locator {
  return page.locator('.jm-status');
}

/** The checkbox of one line in the review, by its summary line. */
export function lineBox(page: Page, summary: string): Locator {
  return reviewPanel(page).getByRole('checkbox', { name: summary, exact: true });
}

/** Whether each line of the open review is ticked, in order. */
export async function tickedLines(page: Page): Promise<boolean[]> {
  return reviewPanel(page)
    .getByRole('checkbox')
    .evaluateAll((boxes) => boxes.map((box) => (box as HTMLInputElement).checked));
}

/** The summary line each checkbox of the open review is labelled with, in order. */
export async function lineLabels(page: Page): Promise<string[]> {
  return reviewPanel(page)
    .getByRole('checkbox')
    .evaluateAll((boxes) =>
      boxes.map((box) => ((box as HTMLInputElement).labels?.[0]?.textContent ?? '').trim()),
    );
}

/** The ids of the element cards in the current level layer, sorted. */
export async function cardIdsOnCanvas(page: Page): Promise<string[]> {
  const ids = await page
    .locator('.jm-canvas__layer--current [data-entity="element"]')
    .evaluateAll((cards) => cards.map((card) => card.id));
  return ids.toSorted();
}

/** The ids of the element cards in the current level layer that carry the hover mark, sorted. */
export async function hoveredCardIds(page: Page): Promise<string[]> {
  const ids = await page
    .locator('.jm-canvas__layer--current [data-entity="element"][data-hovered="true"]')
    .evaluateAll((cards) => cards.map((card) => card.id));
  return ids.toSorted();
}

/** The `suggestion` key of the page's URL, or `null`. */
export function urlSuggestion(page: Page): string | null {
  return new URL(page.url()).searchParams.get('suggestion');
}

/**
 * Presses Tab until `target` has the focus, as a keyboard user would. Fails after `limit`
 * presses.
 */
export async function tabTo(page: Page, target: Locator, limit = 30): Promise<void> {
  for (let presses = 0; presses <= limit; presses += 1) {
    if (await target.evaluate((node) => node === document.activeElement)) {
      return;
    }
    if (presses < limit) {
      await page.keyboard.press('Tab');
    }
  }
  throw new Error(`Focus didn't reach ${target.toString()} in ${limit} presses of Tab.`);
}

// --- Filing through MCP ------------------------------------------------------------------------

/** A filed suggestion, as `suggest_changes` answered and the server holds it. */
export interface Filed {
  id: Id;
  answer: ToolAnswer;
  /** Each placeholder, with its `$`, and the id it got. */
  ids: Record<string, Id>;
  suggestion: Suggestion;
  /** `performance.now()` in the test process the moment the MCP call returned. */
  returnedAt: number;
}

/**
 * Files a suggestion through the MCP server's `suggest_changes`, which must succeed, and reads
 * it back from the server.
 */
export async function suggestThroughMcp(
  session: McpSession,
  call: SuggestCall,
  sourceText: string | undefined,
  read: (id: Id) => Promise<Suggestion>,
): Promise<Filed> {
  const answer = await session.call('suggest_changes', {
    ...call,
    ...(sourceText === undefined ? {} : { sourceText }),
  });
  const returnedAt = performance.now();
  expect(answer.isError, answer.text).toBe(false);
  const structured = answer.structured ?? {};
  const id = structured.suggestionId;
  const ids = structured.ids;
  if (typeof id !== 'string' || typeof ids !== 'object' || ids === null) {
    throw new Error(`suggest_changes answered without an id: ${answer.text}`);
  }
  return { id, answer, ids: ids as Record<string, Id>, suggestion: await read(id), returnedAt };
}

/** The id a placeholder got, from `suggest_changes`'s answer. */
export function idOf(filed: Filed, placeholder: string): Id {
  const id = filed.ids[placeholder];
  if (id === undefined) {
    throw new Error(`The suggestion gave no id to ${placeholder}.`);
  }
  return id;
}

/**
 * Waits until the Suggestions button shows `waiting` and returns how long that took from
 * `since` (a `performance.now()` in the test process). The wait polls the page, so this is an
 * upper bound. The time is logged and kept as a measurement of the test.
 */
export async function waitForWaiting(
  page: Page,
  waiting: number,
  since: number,
  what: string,
): Promise<number> {
  await expect(suggestionsBadge(page)).toHaveText(String(waiting), { timeout: 5000 });
  const elapsed = performance.now() - since;
  await expect(suggestionsButton(page)).toHaveAccessibleName(`Suggestions, ${waiting} waiting`);
  const text = `${what}: MCP call returned to badge in ${elapsed.toFixed(1)} ms`;
  console.log(text);
  test.info().annotations.push({ type: 'measurement', description: text });
  return elapsed;
}

/** Opens the inbox with the Suggestions button, unless it is open already. */
export async function openInbox(page: Page): Promise<void> {
  if (!(await inbox(page).isVisible())) {
    await suggestionsButton(page).click();
  }
  await expect(inbox(page)).toBeVisible();
}

/** The inbox's item for a suggestion, found by the text it shows (its title). */
export function inboxItem(page: Page, title: string): Locator {
  return inbox(page).getByRole('button').filter({ hasText: title });
}

// --- What accepting gives ----------------------------------------------------------------------

/** A value as it comes back through JSON, as the server's answers do. */
export function throughJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * The journey a suggestion is accepted on (MCP contract 4.2): the journey's draft as it was
 * (`draft`), or for a new journey an empty one with the suggestion's journey id, service and name
 * and a gap threshold of 3.
 */
export function acceptBase(suggestion: Suggestion, draft?: JourneySnapshot): JourneySnapshot {
  if (suggestion.target.kind === 'newJourney') {
    return emptySnapshot({
      id: suggestion.journeyId,
      serviceId: suggestion.target.serviceId,
      name: suggestion.target.name,
      stageIds: [],
      laneIds: [],
      gapThreshold: 3,
    });
  }
  if (draft === undefined) {
    throw new Error('A suggestion on a draft needs the draft it is accepted on.');
  }
  return draft;
}

/** The commands the preview applies for this selection, which must all apply. */
export function appliedCommands(
  base: JourneySnapshot,
  suggestion: Suggestion,
  selected: readonly boolean[],
): Command[] {
  const preview = previewSuggestion(base, suggestion.commands, selected, LOCAL_USER);
  expect(preview.failed, 'every ticked line applies').toEqual([]);
  return preview.lines.filter((line) => line.status === 'applied').map((line) => line.command);
}

/** `applyAll` of `commands` on `base`, which must succeed, as JSON would give it back. */
export function applied(base: JourneySnapshot, commands: Command[]): JourneySnapshot {
  const result = applyAll(base, commands, LOCAL_USER);
  if (!result.ok) {
    throw new Error(`applyAll failed at command ${result.index + 1}: ${result.error.message}`);
  }
  return throughJson(result.snapshot);
}
