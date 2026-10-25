import { applyAll, LOCAL_USER } from '@journeymapper/model';
import type { Id, LayoutEntity, Suggestion, WorkspaceState } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { App } from '../App';
import { fetchHistory } from '../api/client';
import { entityDomId } from '../canvas';
import { describeRemoval } from '../editing/removal';
import { buildJourneySvg, downloadBlob, loadFontCss } from '../export';
import type { WorkspaceView } from '../state/workspace';
import {
  draftOf,
  draftSuggestion,
  kitId,
  newJourneySuggestion,
  NEW,
  stageIdNamed,
} from '../suggestions/test-kit';
import { SEED_NOW, seedWorkspace } from '../test/seed-state';
import { createFakeStore, refused } from './test-kit';
import type { FakeStore } from './test-kit';

// Suggestions in the working app (MCP contract 8.5) on the frailty demo, with the fake store in
// place of the server: the Suggestions button, the inbox in the side panel's place, review mode
// on a read-only canvas with marks, accepting and rejecting, a suggestion handled elsewhere, and
// the `suggestion` key in the URL. jsdom does no layout, so the canvas area is given a size.
//
// The draft suggestion has seven lines for the frailty journey (see suggestions/test-kit.ts):
//
//   0 addStage 'Review'   1 addLane 'Review team'   2 addElement 'Check the plan' (0, 1)
//   3 addElement 'Call the family' (0)   4 linkElements (2, 3)   5 renameStage   6 addOutcome (0)

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return {
    ...actual,
    fetchHistory: vi.fn(() => Promise.resolve({ ok: true, value: [] })),
  };
});

vi.mock('../export', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../export')>();
  return {
    ...actual,
    buildJourneySvg: vi.fn(() => '<svg width="10" height="10"></svg>'),
    loadFontCss: vi.fn(() => Promise.resolve('@font-face{}')),
    svgToPng: vi.fn(() => Promise.resolve(new Blob(['png'], { type: 'image/png' }))),
    downloadBlob: vi.fn(),
  };
});

// --- The seed and the suggestions --------------------------------------------------------------

const workspace = seedWorkspace(SEED_NOW);
const SERVICE = Object.keys(workspace.services)[0] ?? '';
const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');
const frailty = draftOf(workspace, FRAILTY);
const GATHER = stageIdNamed(draftOf(workspace, MEDICINES), 'Gather');
const ACCESS_CARE = stageIdNamed(frailty, 'Access care');
const URGENT = Object.values(frailty.elements).find(
  (element) => element.title === 'Decide how urgent it is',
)?.id;
if (URGENT === undefined) throw new Error('Expected the element "Decide how urgent it is".');

const draft = draftSuggestion(workspace, FRAILTY);
const fresh = newJourneySuggestion(SERVICE);

/** The query string for a level and focus, as `formatUrl` writes it. */
function urlAt(
  level: 0 | 1 | 2 | 3,
  ids: { journey?: Id; stage?: Id; element?: Id; suggestion?: Id } = {},
): string {
  const parts = [`level=${level}`, `service=${SERVICE}`];
  if (level >= 1) parts.push(`journey=${ids.journey ?? FRAILTY}`);
  if (level >= 2) parts.push(`stage=${ids.stage ?? ACCESS_CARE}`);
  if (level >= 3) parts.push(`element=${ids.element ?? URGENT ?? ''}`);
  if (ids.suggestion !== undefined) parts.push(`suggestion=${ids.suggestion}`);
  return `?${parts.join('&')}`;
}

// --- Rendering --------------------------------------------------------------------------------

/** The size jsdom gives the canvas area and the canvas, which otherwise measure 0 by 0. */
const AREA = { width: 1000, height: 700 };

/** Lets promises settle and the renders after them run. */
async function flush(): Promise<void> {
  await act(async () => {
    for (let step = 0; step < 10; step += 1) {
      await Promise.resolve();
    }
  });
}

/**
 * Makes a change to the store just as the canvas measures itself again at the same size: the race
 * M4-21 fixed. React sees that measuring wouldn't change the view and keeps the update queued at
 * the resize's priority without rendering it, so the store's update, at a higher one, renders
 * past it, and the view is worked out again from before that render once React takes it. A
 * change to the view made while rendering was lost there.
 */
async function pastHeldBackUpdate(change: () => void): Promise<void> {
  // React only holds an update back once nothing of the shell's is left to render, so the canvas
  // measures once to settle it, then again as the store's update comes.
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
  act(() => {
    window.dispatchEvent(new Event('resize'));
    change();
  });
  await flush();
}

/** The suggestions view with these waiting. */
function waiting(pending: Suggestion[], rev = 1): WorkspaceView['suggestions'] {
  return { status: 'ready', rev, pending };
}

async function renderApp(
  options: {
    url?: string;
    pending?: Suggestion[];
    state?: WorkspaceState;
    view?: Partial<WorkspaceView>;
  } = {},
): Promise<{ store: FakeStore; user: ReturnType<typeof userEvent.setup> }> {
  window.history.replaceState(null, '', `/${options.url ?? urlAt(0)}`);
  const store = createFakeStore(options.state ?? workspace, {
    suggestions: waiting(options.pending ?? [draft, fresh]),
    ...options.view,
  });
  const user = userEvent.setup();
  render(<App store={store} />);
  await flush();
  return { store, user };
}

function suggestionsButton(): HTMLElement {
  return screen.getByRole('button', { name: /^Suggestions/ });
}

function inbox(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Suggestions' });
}

function reviewPanel(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Review suggestion' });
}

function details(): HTMLElement | null {
  return screen.queryByRole('complementary', { name: 'Details' });
}

function canvas(): HTMLElement {
  return screen.getByRole('region', { name: 'Blueprint canvas' });
}

function breadcrumbCurrent(): string {
  const current = screen
    .getByRole('navigation', { name: 'Zoom levels' })
    .querySelector('[aria-current="page"]');
  return current?.textContent ?? '';
}

function statusArea(): HTMLElement {
  const area = document.querySelector<HTMLElement>('.jm-status');
  if (area === null) throw new Error('Expected the status area.');
  return area;
}

function checkboxes(): HTMLInputElement[] {
  return within(reviewPanel()).getAllByRole<HTMLInputElement>('checkbox');
}

function checkbox(index: number): HTMLInputElement {
  const box = checkboxes()[index];
  if (box === undefined) throw new Error(`Expected a checkbox at ${index}.`);
  return box;
}

function cardOf(elementId: Id): HTMLElement | null {
  return document.getElementById(entityDomId({ kind: 'element', elementId }));
}

/** Presses a key on whatever has focus. */
function press(key: string): void {
  fireEvent.keyDown(document.activeElement ?? document.body, { key });
}

function isCurrent(entity: LayoutEntity): boolean {
  return document.getElementById(entityDomId(entity))?.getAttribute('aria-current') === 'true';
}

/**
 * At level 1 with nothing selected, from the keyboard: an arrow selects the first stage header,
 * right moves along the stage headers to `stageId`, and then, with `elementId`, down its column to
 * that card. Focus follows the selection.
 */
function selectFromKeyboard(stageId: Id, elementId?: Id): void {
  const first = frailty.journey.stageIds[0] ?? '';
  act(() => {
    document.getElementById(entityDomId({ kind: 'stage', stageId: first }))?.focus();
  });
  press('ArrowDown');
  const stage: LayoutEntity = { kind: 'stage', stageId };
  for (let step = 0; step < 10 && !isCurrent(stage); step += 1) {
    press('ArrowRight');
  }
  expect(isCurrent(stage)).toBe(true);
  if (elementId === undefined) {
    return;
  }
  const card: LayoutEntity = { kind: 'element', elementId };
  for (let step = 0; step < 20 && !isCurrent(card); step += 1) {
    press('ArrowDown');
  }
  expect(isCurrent(card)).toBe(true);
}

/** Opens the inbox with the Suggestions button, then the review of the item named `title`. */
async function openReview(user: ReturnType<typeof userEvent.setup>, title: RegExp): Promise<void> {
  await user.click(suggestionsButton());
  await user.click(within(inbox()).getByRole('button', { name: title }));
  await flush();
}

/** The frailty draft with exactly these lines of the draft suggestion applied. */
function frailtyWith(lines: number[]) {
  const result = applyAll(
    frailty,
    lines.map((line) => {
      const command = draft.commands[line];
      if (command === undefined) throw new Error(`Expected line ${line}.`);
      return command;
    }),
    LOCAL_USER,
  );
  if (!result.ok) throw new Error(result.error.message);
  return result.snapshot;
}

let consoleError: MockInstance<typeof console.error>;
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const sized = this.classList.contains('jm-canvas') || this.classList.contains('jm-app__main');
    const box = sized ? AREA : { width: 0, height: 0 };
    return {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      width: box.width,
      height: box.height,
      right: box.width,
      bottom: box.height,
      toJSON: () => box,
    };
  });
  // Reduced motion ends each level change at once, so no fade timer outlives a test.
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.mocked(fetchHistory).mockImplementation(() => Promise.resolve({ ok: true, value: [] }));
  vi.mocked(buildJourneySvg).mockImplementation(() => '<svg width="10" height="10"></svg>');
  vi.mocked(loadFontCss).mockImplementation(() => Promise.resolve('@font-face{}'));
  vi.mocked(downloadBlob).mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  // React reports updates outside act, bad props and keys through console.error.
  const errors = consoleError.mock.calls.map((call) => String(call[0]));
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
  document.title = 'journeymapper';
  expect(errors).toStrictEqual([]);
});

// --- The Suggestions button -------------------------------------------------------------------

describe('Shell: the Suggestions button', () => {
  it('names how many are waiting and shows the count as a badge, with none at 0', async () => {
    const { store } = await renderApp({ pending: [draft, fresh] });

    expect(suggestionsButton()).toHaveAccessibleName('Suggestions, 2 waiting');
    // The visible text, "Suggestions 2", is held by the name, word for word (WCAG 2.5.3).
    expect(suggestionsButton()).toHaveTextContent(/^Suggestions 2$/);
    expect(suggestionsButton().querySelector('[aria-hidden="true"]')).toHaveTextContent('2');

    act(() => {
      store.set({ suggestions: waiting([draft], 2) });
    });
    expect(suggestionsButton()).toHaveAccessibleName('Suggestions, 1 waiting');

    act(() => {
      store.set({ suggestions: waiting([], 3) });
    });
    expect(suggestionsButton()).toHaveAccessibleName('Suggestions');
    expect(suggestionsButton()).toHaveTextContent(/^Suggestions$/);
  });

  it('says nothing is waiting while the suggestions load', async () => {
    await renderApp({ view: { suggestions: { status: 'loading', rev: 0, pending: [] } } });

    expect(suggestionsButton()).toHaveAccessibleName('Suggestions');
  });

  it.each([0, 1, 2, 3] as const)(
    'is in the top bar at level %i, first of the panels’ buttons',
    async (level) => {
      await renderApp({ url: urlAt(level) });

      const banner = screen.getByRole('banner');
      expect(banner).toContainElement(suggestionsButton());
      // Round 4's order (VISUAL-CONTRACT 5.3): the four panels, Suggestions first, after undo
      // and redo and before Export, at every level.
      const names = within(banner)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label') ?? button.textContent);
      const at = names.findIndex((name) => name.startsWith('Suggestions'));
      expect(names[at - 1]).toBe('Redo');
      expect(names.slice(at + 1, at + 5).map((name) => name.split(',')[0])).toStrictEqual([
        'Branches',
        'Decisions',
        'Audit',
        'Export',
      ]);
    },
  );

  it('opens the inbox in the side panel’s place and closes it again, keeping focus', async () => {
    const { user } = await renderApp({ url: urlAt(1) });
    const button = suggestionsButton();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).not.toHaveAttribute('aria-controls');
    expect(details()).toBeInTheDocument();

    await user.click(button);

    expect(button).toHaveAttribute('aria-expanded', 'true');
    const controlled = document.getElementById(button.getAttribute('aria-controls') ?? '');
    expect(controlled).toContainElement(inbox());
    expect(details()).not.toBeInTheDocument();
    // A landmark of its own beside main, as the side panel is, not inside it.
    expect(screen.getByRole('main')).not.toContainElement(inbox());
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(within(inbox()).getAllByRole('button')).toHaveLength(2);
    expect(button).toHaveFocus();
    // Nothing is previewed until a suggestion is opened.
    expect(canvas()).not.toHaveAttribute('data-readonly');

    await user.click(button);

    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('complementary', { name: 'Suggestions' })).not.toBeInTheDocument();
    expect(details()).toBeInTheDocument();
    expect(button).toHaveFocus();
  });
});

// --- Reviewing ------------------------------------------------------------------------------------

describe('Shell: reviewing a suggestion', () => {
  it('goes to the suggestion’s journey at level 1 and shows the preview, read only, with marks', async () => {
    const { user } = await renderApp({ url: urlAt(2, { journey: MEDICINES, stage: GATHER }) });

    await openReview(user, /Frailty pathway/);

    expect(within(reviewPanel()).getByRole('heading', { level: 2 })).toHaveFocus();
    expect(window.location.search).toBe(urlAt(1, { suggestion: draft.id }));
    expect(breadcrumbCurrent()).toBe(frailty.journey.name);
    expect(canvas()).toHaveAttribute('data-readonly', 'true');
    expect(screen.getByRole('grid')).toHaveAttribute('aria-readonly', 'true');
    // The preview's new cards are on the canvas, marked as added.
    expect(cardOf(NEW.checkPlan)).toHaveAttribute('data-mark', 'added');
    expect(cardOf(NEW.callFamily)).toHaveAttribute('data-mark', 'added');
    expect(
      document.getElementById(entityDomId({ kind: 'stage', stageId: NEW.stage })),
    ).toHaveAttribute('data-mark', 'added');
  });

  it('shows the banner in main, before the canvas, with Close preview', async () => {
    const { user } = await renderApp();

    await openReview(user, /Frailty pathway/);

    const main = screen.getByRole('main');
    const text = within(main).getByText(
      "Previewing Claude's suggestion. Nothing changes until you accept it.",
    );
    const close = within(main).getByRole('button', { name: 'Close preview' });
    expect(text.compareDocumentPosition(canvas()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(close.compareDocumentPosition(canvas()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Plain text with a button: no alert.
    expect(within(main).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('draws the preview again as lines are ticked and unticked', async () => {
    const { user } = await renderApp();
    await openReview(user, /Frailty pathway/);
    expect(cardOf(NEW.checkPlan)).toBeInTheDocument();

    // Unticking "Check the plan" unticks the link that needs it, and its card goes.
    await user.click(checkbox(2));

    expect(checkboxes().map((box) => box.checked)).toStrictEqual([
      true,
      true,
      false,
      true,
      false,
      true,
      true,
    ]);
    expect(cardOf(NEW.checkPlan)).toBeNull();
    expect(cardOf(NEW.callFamily)).toHaveAttribute('data-mark', 'added');
    expect(document.querySelectorAll('path.jm-connector[data-mark="added"]')).toHaveLength(0);
    // Still the journey at level 1: the view isn't thrown out as the preview changes.
    expect(window.location.search).toBe(urlAt(1, { suggestion: draft.id }));

    await user.click(checkbox(2));

    expect(cardOf(NEW.checkPlan)).toHaveAttribute('data-mark', 'added');
    expect(within(reviewPanel()).getByRole('button', { name: 'Accept 6 lines' })).toBeEnabled();
  });

  it('keeps the view on the journey when every line is unticked', async () => {
    const { user } = await renderApp();
    await openReview(user, /Frailty pathway/);

    await user.click(within(reviewPanel()).getByRole('button', { name: 'Select none' }));

    expect(cardOf(NEW.checkPlan)).toBeNull();
    expect(breadcrumbCurrent()).toBe(frailty.journey.name);
    expect(window.location.search).toBe(urlAt(1, { suggestion: draft.id }));
  });

  it('marks the items of the line under the pointer', async () => {
    const { user } = await renderApp();
    await openReview(user, /Frailty pathway/);
    expect(cardOf(NEW.callFamily)).not.toHaveAttribute('data-hovered');

    await user.hover(checkbox(3));

    expect(cardOf(NEW.callFamily)).toHaveAttribute('data-hovered', 'true');
    expect(cardOf(NEW.checkPlan)).not.toHaveAttribute('data-hovered');

    await user.unhover(checkbox(3));

    expect(cardOf(NEW.callFamily)).not.toHaveAttribute('data-hovered');
  });

  it('turns undo and redo off, buttons and keys, while reviewing', async () => {
    const { store, user } = await renderApp({
      url: urlAt(1),
      view: { undo: { [FRAILTY]: { canUndo: true, canRedo: true } } },
    });
    expect(screen.getByRole('button', { name: 'Undo' })).not.toHaveAttribute('aria-disabled');

    await openReview(user, /Frailty pathway/);

    expect(screen.getByRole('button', { name: 'Undo' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: 'Redo' })).toHaveAttribute('aria-disabled', 'true');
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: 'y', ctrlKey: true });
    await flush();
    expect(store.calls.undo).toStrictEqual([]);
    expect(store.calls.redo).toStrictEqual([]);

    await user.click(screen.getByRole('button', { name: 'Close preview' }));

    expect(screen.getByRole('button', { name: 'Undo' })).not.toHaveAttribute('aria-disabled');
  });

  it('exports what the canvas shows: the preview', async () => {
    const { user } = await renderApp();
    await openReview(user, /Frailty pathway/);

    await user.click(screen.getByRole('button', { name: 'Export' }));
    await user.click(screen.getByRole('button', { name: 'Export as SVG' }));
    await flush();

    expect(downloadBlob).toHaveBeenCalledTimes(1);
    const snapshot = vi.mocked(buildJourneySvg).mock.calls[0]?.[0].snapshot;
    expect(snapshot?.elements[NEW.checkPlan]?.title).toBe('Check the plan');
  });

  it('fetches no history for what the preview shows', async () => {
    const { user } = await renderApp();
    await openReview(user, /Frailty pathway/);
    vi.mocked(fetchHistory).mockClear();

    // A card that is only in the preview, selected and then opened at level 3.
    selectFromKeyboard(NEW.stage, NEW.callFamily);
    await flush();
    press('Enter');
    await flush();

    expect(window.location.search).toBe(
      urlAt(3, { stage: NEW.stage, element: NEW.callFamily, suggestion: draft.id }),
    );
    expect(fetchHistory).not.toHaveBeenCalled();
  });
});

describe('Shell: closing a review', () => {
  it('goes back to the inbox and the view the person had, without a history entry', async () => {
    const push = vi.spyOn(window.history, 'pushState');
    const start = urlAt(2, { journey: MEDICINES, stage: GATHER });
    const { user } = await renderApp({ url: start });

    await openReview(user, /Frailty pathway/);
    expect(window.location.search).toBe(urlAt(1, { suggestion: draft.id }));

    await user.click(screen.getByRole('button', { name: 'Close preview' }));

    expect(window.location.search).toBe(start);
    expect(breadcrumbCurrent()).toBe('Gather');
    expect(inbox()).toBeInTheDocument();
    expect(within(inbox()).getByRole('heading', { level: 2 })).toHaveFocus();
    expect(canvas()).not.toHaveAttribute('data-readonly');
    expect(screen.queryByText(/Previewing Claude's suggestion/)).not.toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it('does the same from the review’s back button', async () => {
    const { user } = await renderApp({ url: urlAt(3) });

    await openReview(user, /Frailty pathway/);
    await user.click(within(reviewPanel()).getByRole('button', { name: 'Back to suggestions' }));

    expect(window.location.search).toBe(urlAt(3));
    expect(inbox()).toBeInTheDocument();
  });

  it('closes the review and the inbox from the Suggestions button', async () => {
    const { user } = await renderApp({ url: urlAt(1, { journey: MEDICINES }) });

    await openReview(user, /Frailty pathway/);
    await user.click(suggestionsButton());

    expect(window.location.search).toBe(urlAt(1, { journey: MEDICINES }));
    expect(details()).toBeInTheDocument();
    expect(suggestionsButton()).toHaveFocus();
  });

  it('reconciles the view it goes back to when what it showed has gone meanwhile', async () => {
    const { store, user } = await renderApp({ url: urlAt(3) });
    await openReview(user, /Frailty pathway/);

    // Another tab deletes the element the person was looking at.
    const removal = describeRemoval(frailty, { kind: 'element', elementId: URGENT });
    act(() => {
      void store.answerSend(FRAILTY, removal?.commands ?? []);
    });
    expect(store.get().state?.journeys[FRAILTY]?.draft.elements[URGENT]).toBeUndefined();
    await user.click(screen.getByRole('button', { name: 'Close preview' }));

    expect(window.location.search).toBe(urlAt(2));
    const element = frailty.elements[URGENT];
    const cell: LayoutEntity = {
      kind: 'cell',
      stageId: element?.stageId ?? '',
      laneId: element?.laneId ?? '',
    };
    expect(document.getElementById(entityDomId(cell))).toHaveAttribute('aria-current', 'true');
  });
});

describe('Shell: accepting', () => {
  it('applies exactly the ticked lines and lands on the journey at level 1', async () => {
    const { store, user } = await renderApp({
      url: urlAt(2, { journey: MEDICINES, stage: GATHER }),
    });
    await openReview(user, /Frailty pathway/);

    // Line 5 (the rename) and line 6 (the outcome) are left out; nothing needs them.
    await user.click(checkbox(5));
    await user.click(checkbox(6));
    await user.click(within(reviewPanel()).getByRole('button', { name: 'Accept 5 lines' }));
    await flush();

    expect(store.calls.acceptSuggestion).toStrictEqual([{ id: draft.id, lines: [0, 1, 2, 3, 4] }]);
    expect(store.get().state?.journeys[FRAILTY]?.draft).toStrictEqual(frailtyWith([0, 1, 2, 3, 4]));
    expect(statusArea()).toHaveTextContent('Accepted 5 of 7 lines.');
    expect(statusArea().querySelector('.jm-status__item--note')).not.toBeNull();
    // The review and the inbox close, and the journey shows at level 1, no longer a preview.
    expect(window.location.search).toBe(urlAt(1));
    expect(breadcrumbCurrent()).toBe(frailty.journey.name);
    expect(
      screen.queryByRole('complementary', { name: 'Review suggestion' }),
    ).not.toBeInTheDocument();
    expect(details()).toBeInTheDocument();
    expect(canvas()).not.toHaveAttribute('data-readonly');
    expect(cardOf(NEW.checkPlan)).not.toHaveAttribute('data-mark');
    expect(suggestionsButton()).toHaveAccessibleName('Suggestions, 1 waiting');
    expect(suggestionsButton()).toHaveFocus();
  });

  it('says when every line was accepted', async () => {
    const { store, user } = await renderApp({ url: urlAt(0) });
    await openReview(user, /Frailty pathway/);

    await user.click(within(reviewPanel()).getByRole('button', { name: 'Accept 7 lines' }));
    await flush();

    expect(store.calls.acceptSuggestion).toStrictEqual([
      { id: draft.id, lines: [0, 1, 2, 3, 4, 5, 6] },
    ]);
    expect(store.get().state?.journeys[FRAILTY]?.draft).toStrictEqual(
      frailtyWith([0, 1, 2, 3, 4, 5, 6]),
    );
    expect(statusArea()).toHaveTextContent('Accepted all 7 lines.');
    expect(window.location.search).toBe(urlAt(1));
  });

  it('shows the server’s message in the review when the accept fails, and keeps the preview', async () => {
    const { store, user } = await renderApp();
    store.answerAccept = () =>
      refused(
        "Line 3 ('Add 'Check the plan' in Review team, Review') can't be applied now: the stage is gone.",
      );
    await openReview(user, /Frailty pathway/);

    await user.click(within(reviewPanel()).getByRole('button', { name: 'Accept 7 lines' }));
    await flush();

    expect(within(reviewPanel()).getByRole('alert')).toHaveTextContent(
      "can't be applied now: the stage is gone.",
    );
    expect(window.location.search).toBe(urlAt(1, { suggestion: draft.id }));
    expect(canvas()).toHaveAttribute('data-readonly', 'true');
    expect(cardOf(NEW.checkPlan)).toHaveAttribute('data-mark', 'added');
    expect(store.get().state).toBe(workspace);
    expect(statusArea()).toBeEmptyDOMElement();
  });

  it('accepts a new journey: previewed where it would go, and real once accepted', async () => {
    const { store, user } = await renderApp({ url: urlAt(1, { journey: MEDICINES }) });

    await openReview(user, /New journey: Leaving hospital/);

    expect(window.location.search).toBe(urlAt(1, { journey: NEW.journey, suggestion: fresh.id }));
    expect(breadcrumbCurrent()).toBe('Leaving hospital');
    expect(cardOf(NEW.checkPlan)).toHaveAttribute('data-mark', 'added');
    expect(store.get().state?.journeys[NEW.journey]).toBeUndefined();

    // At level 0 the new journey's row is in the service, marked as added.
    await user.click(
      within(screen.getByRole('navigation', { name: 'Zoom levels' })).getByRole('button', {
        name: workspace.services[SERVICE]?.name ?? '',
      }),
    );
    expect(window.location.search).toBe(`?level=0&service=${SERVICE}&suggestion=${fresh.id}`);
    expect(
      document
        .getElementById(entityDomId({ kind: 'journey', journeyId: NEW.journey }))
        ?.closest('[data-mark]'),
    ).toHaveAttribute('data-mark', 'added');

    await user.click(within(reviewPanel()).getByRole('button', { name: 'Accept 3 lines' }));
    await flush();

    const journey = store.get().state?.journeys[NEW.journey]?.draft;
    expect(journey?.journey.name).toBe('Leaving hospital');
    expect(Object.keys(journey?.elements ?? {})).toStrictEqual([NEW.checkPlan]);
    expect(store.get().state?.services[SERVICE]?.journeyIds).toContain(NEW.journey);
    expect(statusArea()).toHaveTextContent('Accepted all 3 lines.');
    expect(window.location.search).toBe(urlAt(1, { journey: NEW.journey }));
    expect(breadcrumbCurrent()).toBe('Leaving hospital');
    expect(canvas()).not.toHaveAttribute('data-readonly');
    expect(cardOf(NEW.checkPlan)).toBeInTheDocument();
  });
});

describe('Shell: rejecting', () => {
  it('goes back to the inbox and the view the person had, and says so', async () => {
    const start = urlAt(2, { journey: MEDICINES, stage: GATHER });
    const { store, user } = await renderApp({ url: start });
    await openReview(user, /Frailty pathway/);

    await user.click(within(reviewPanel()).getByRole('button', { name: 'Reject suggestion' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Reject suggestion' }),
    );
    await flush();

    expect(store.calls.rejectSuggestion).toStrictEqual([draft.id]);
    expect(store.get().state).toBe(workspace);
    expect(statusArea()).toHaveTextContent('Rejected the suggestion.');
    expect(window.location.search).toBe(start);
    expect(within(inbox()).getAllByRole('button')).toHaveLength(1);
    expect(within(inbox()).getByRole('heading', { level: 2 })).toHaveFocus();
    expect(suggestionsButton()).toHaveAccessibleName('Suggestions, 1 waiting');
  });

  it('shows the server’s message in the review when the reject fails', async () => {
    const { store, user } = await renderApp();
    store.answerReject = () => refused('The server is busy. Try again.');
    await openReview(user, /Frailty pathway/);

    await user.click(within(reviewPanel()).getByRole('button', { name: 'Reject suggestion' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Reject suggestion' }),
    );
    await flush();

    expect(within(reviewPanel()).getByRole('alert')).toHaveTextContent(
      'The server is busy. Try again.',
    );
    expect(window.location.search).toBe(urlAt(1, { suggestion: draft.id }));
    expect(statusArea()).toBeEmptyDOMElement();
  });
});

describe('Shell: a suggestion handled elsewhere', () => {
  it('closes its review, goes back to the inbox and the view the person had, and says so', async () => {
    const start = urlAt(1, { journey: MEDICINES });
    const { store, user } = await renderApp({ url: start, pending: [draft, fresh] });
    await openReview(user, /Frailty pathway/);
    act(() => {
      canvas().focus();
    });

    // Another tab accepted it: it leaves the list.
    act(() => {
      store.set({ suggestions: waiting([fresh], 5) });
    });

    expect(
      screen.queryByRole('complementary', { name: 'Review suggestion' }),
    ).not.toBeInTheDocument();
    expect(inbox()).toBeInTheDocument();
    expect(statusArea()).toHaveTextContent('This suggestion was handled elsewhere.');
    expect(window.location.search).toBe(start);
    // Focus wasn't in the panel, so it stays where the person had it.
    expect(within(inbox()).getByRole('heading', { level: 2 })).not.toHaveFocus();
  });

  it('goes back to the view the person had when the list arrives past a held-back view update', async () => {
    const start = urlAt(1, { journey: MEDICINES });
    const { store, user } = await renderApp({ url: start, pending: [draft, fresh] });
    await openReview(user, /Frailty pathway/);
    expect(window.location.search).toBe(urlAt(1, { suggestion: draft.id }));

    await pastHeldBackUpdate(() => {
      store.set({ suggestions: waiting([fresh], 5) });
    });

    expect(inbox()).toBeInTheDocument();
    expect(statusArea()).toHaveTextContent('This suggestion was handled elsewhere.');
    expect(window.location.search).toBe(start);
    expect(breadcrumbCurrent()).toBe(draftOf(workspace, MEDICINES).journey.name);
  });

  it('isn’t said for a suggestion this tab accepted or rejected', async () => {
    const { user } = await renderApp({ pending: [draft, fresh] });
    await openReview(user, /Frailty pathway/);

    await user.click(within(reviewPanel()).getByRole('button', { name: 'Accept 7 lines' }));
    await flush();
    expect(statusArea()).toHaveTextContent('Accepted all 7 lines.');
    expect(statusArea()).not.toHaveTextContent('handled elsewhere');

    await openReview(user, /New journey: Leaving hospital/);
    await user.click(within(reviewPanel()).getByRole('button', { name: 'Reject suggestion' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Reject suggestion' }),
    );
    await flush();
    expect(statusArea()).toHaveTextContent('Rejected the suggestion.');
    expect(statusArea()).not.toHaveTextContent('handled elsewhere');
  });
});

// --- The URL ----------------------------------------------------------------------------------

describe('Shell: the suggestion in the URL', () => {
  it('writes the key after the level keys while a review is open, and removes it on close', async () => {
    const replace = vi.spyOn(window.history, 'replaceState');
    const push = vi.spyOn(window.history, 'pushState');
    const { user } = await renderApp({ url: urlAt(0) });
    replace.mockClear();

    await openReview(user, /Frailty pathway/);
    expect(window.location.search).toBe(urlAt(1, { suggestion: draft.id }));

    // A zoom step inside the review is a history entry, with the key.
    selectFromKeyboard(NEW.stage);
    press('Enter');
    expect(window.location.search).toBe(urlAt(2, { stage: NEW.stage, suggestion: draft.id }));
    expect(push).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Close preview' }));
    expect(window.location.search).toBe(urlAt(0));
    // Opening and closing rewrote the entry in place.
    expect(push).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledTimes(2);
  });

  it('opens the review the URL names once the suggestions have loaded', async () => {
    const { store } = await renderApp({
      url: `?suggestion=${draft.id}`,
      view: { suggestions: { status: 'loading', rev: 0, pending: [] } },
    });
    expect(
      screen.queryByRole('complementary', { name: 'Review suggestion' }),
    ).not.toBeInTheDocument();

    act(() => {
      store.set({ suggestions: waiting([draft, fresh]) });
    });
    await flush();

    expect(within(reviewPanel()).getByRole('heading', { level: 2 })).toHaveTextContent(
      frailty.journey.name,
    );
    expect(within(reviewPanel()).getByRole('heading', { level: 2 })).toHaveFocus();
    expect(suggestionsButton()).toHaveAttribute('aria-expanded', 'true');
    expect(window.location.search).toBe(urlAt(1, { suggestion: draft.id }));
    expect(canvas()).toHaveAttribute('data-readonly', 'true');
  });

  it('opens a bare link’s review at its journey when the list arrives past a held-back view update', async () => {
    const { store } = await renderApp({
      url: `?suggestion=${draft.id}`,
      view: { suggestions: { status: 'loading', rev: 0, pending: [] } },
    });
    expect(breadcrumbCurrent()).toBe(workspace.services[SERVICE]?.name);

    await pastHeldBackUpdate(() => {
      store.set({ suggestions: waiting([draft, fresh]) });
    });

    expect(window.location.search).toBe(urlAt(1, { suggestion: draft.id }));
    expect(breadcrumbCurrent()).toBe(frailty.journey.name);
    expect(reviewPanel()).toBeInTheDocument();
    expect(canvas()).toHaveAttribute('data-readonly', 'true');
  });

  it('opens a review straight away when the suggestions are already there', async () => {
    await renderApp({ url: `${urlAt(2)}&suggestion=${fresh.id}` });

    expect(window.location.search).toBe(urlAt(1, { journey: NEW.journey, suggestion: fresh.id }));
    expect(within(reviewPanel()).getByRole('heading', { level: 2 })).toHaveTextContent(
      'New journey: Leaving hospital',
    );
  });

  it('opens the inbox and says so for a suggestion that is no longer waiting', async () => {
    await renderApp({ url: `${urlAt(1)}&suggestion=${kitId(99)}` });

    expect(inbox()).toBeInTheDocument();
    expect(
      screen.queryByRole('complementary', { name: 'Review suggestion' }),
    ).not.toBeInTheDocument();
    expect(statusArea()).toHaveTextContent('That suggestion has already been handled.');
    expect(window.location.search).toBe(urlAt(1));
  });

  it('keeps the review open on Back within it, and closes it on Back past where it opened', async () => {
    const { user } = await renderApp({ url: urlAt(0) });
    await openReview(user, /Frailty pathway/);
    selectFromKeyboard(NEW.stage);
    press('Enter');
    expect(window.location.search).toBe(urlAt(2, { stage: NEW.stage, suggestion: draft.id }));

    // Back to the entry the review opened on: still reviewing, at level 1.
    act(() => {
      window.history.pushState(null, '', `/${urlAt(1, { suggestion: draft.id })}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(reviewPanel()).toBeInTheDocument();
    expect(breadcrumbCurrent()).toBe(frailty.journey.name);
    expect(canvas()).toHaveAttribute('data-readonly', 'true');

    // An entry without the key closes the review, and the view goes where the entry says.
    act(() => {
      window.history.pushState(null, '', `/${urlAt(1, { journey: MEDICINES })}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(
      screen.queryByRole('complementary', { name: 'Review suggestion' }),
    ).not.toBeInTheDocument();
    expect(inbox()).toBeInTheDocument();
    expect(canvas()).not.toHaveAttribute('data-readonly');
    expect(window.location.search).toBe(urlAt(1, { journey: MEDICINES }));
    expect(breadcrumbCurrent()).toBe(draftOf(workspace, MEDICINES).journey.name);
  });

  it('drops the key from an entry whose review isn’t open', async () => {
    await renderApp({ url: urlAt(1), pending: [] });

    act(() => {
      window.history.pushState(
        null,
        '',
        `/${urlAt(1, { journey: MEDICINES, suggestion: draft.id })}`,
      );
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    expect(window.location.search).toBe(urlAt(1, { journey: MEDICINES }));
    expect(
      screen.queryByRole('complementary', { name: 'Review suggestion' }),
    ).not.toBeInTheDocument();
  });
});
