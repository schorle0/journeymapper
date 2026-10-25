import { applyAll, branchOverlay, officialVersion } from '@journeymapper/model';
import type { Branch, Id, Overlay, Version } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { App } from '../App.js';
import { fetchHistory } from '../api/client.js';
import { branchByRole, branchKitId, ownBranch } from '../branches/test-kit.js';
import { entityDomId } from '../canvas/index.js';
import { describeRemoval } from '../editing/removal.js';
import { buildJourneySvg, downloadBlob, loadFontCss } from '../export/index.js';
import type { WorkspaceView } from '../state/workspace.js';
import { draftOf, draftSuggestion, stageIdNamed } from '../suggestions/test-kit.js';
import { SEED_NOW, seedBranches, seedWorkspace } from '../test/seed-state.js';
import { createFakeStore } from './test-kit.js';
import type { FakeStore } from './test-kit.js';

// Branches in the working grid (BRANCH-CONTRACT 6.3 to 6.7) on the frailty demo and its seed
// branches, with the fake store in place of the server: the Branches button and panel, the
// overlay and side by side, adjusting the person's own branch, level 3's `Branches and gaps`, and
// the `branch`, `compare` and `mode` keys in the URL. jsdom does no layout, so the canvas area
// is given a size.
//
// The seed has three branches shared by other people (a GP, a community nurse and a home care
// worker) and one pending account by the local user. Tests that adjust add a draft of the local
// user's own.

vi.mock('../api/client.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client.js')>();
  return {
    ...actual,
    fetchHistory: vi.fn(() => Promise.resolve({ ok: true, value: [] })),
  };
});

vi.mock('../export/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../export/index.js')>();
  return {
    ...actual,
    buildJourneySvg: vi.fn(() => '<svg width="10" height="10"></svg>'),
    loadFontCss: vi.fn(() => Promise.resolve('@font-face{}')),
    svgToPng: vi.fn(() => Promise.resolve(new Blob(['png'], { type: 'image/png' }))),
    downloadBlob: vi.fn(),
  };
});

// --- The seed and the branches -------------------------------------------------------------------

const workspace = seedWorkspace(SEED_NOW);
const seeded = seedBranches(SEED_NOW);
const SERVICE = Object.keys(workspace.services)[0] ?? '';
const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');
const frailty = draftOf(workspace, FRAILTY);
const ACCESS_CARE = stageIdNamed(frailty, 'Access care');
const CARED_FOR = stageIdNamed(frailty, 'Cared for');
const RETURN_HOME = stageIdNamed(frailty, 'Return home');
const GATHER = stageIdNamed(draftOf(workspace, MEDICINES), 'Gather');
const FIRST_STAGE = frailty.journey.stageIds[0] ?? '';

function elementNamed(title: string): Id {
  const found = Object.values(frailty.elements).find((element) => element.title === title);
  if (found === undefined) throw new Error(`Expected the element "${title}".`);
  return found.id;
}
const URGENT = elementNamed('Decide how urgent it is');
const TRANSPORT = elementNamed('Book transport to the clinic');
const CHECK_MEDICINES = elementNamed('Check medicines at home');

function requireVersion(): Version {
  const found = officialVersion(workspace, FRAILTY);
  if (found === undefined) throw new Error('Expected version 1 of the frailty journey.');
  return found;
}
const version = requireVersion();

const gp = branchByRole(seeded, 'GP');
const nurse = branchByRole(seeded, 'Community nurse');
const careWorker = branchByRole(seeded, 'Home care worker');
const pending = branchByRole(seeded, 'Carer support worker');

/** The local user's own draft: it renames "Decide how urgent it is" and removes the transport. */
function ownDraft(overrides: Partial<Branch> = {}): Branch {
  const removal = describeRemoval(frailty, { kind: 'element', elementId: TRANSPORT });
  return ownBranch(
    workspace,
    FRAILTY,
    [
      { type: 'updateElement', elementId: URGENT, patch: { title: 'Decide how soon to visit' } },
      ...(removal?.commands ?? []),
    ],
    { id: branchKitId(5), ...overrides },
  );
}

/** A branch's overlay over version 1, as the model draws it. */
function overlayOf(branch: Branch): Overlay {
  const after = applyAll(version.snapshot, branch.commands, branch.author);
  if (!after.ok) throw new Error(after.error.message);
  return branchOverlay(version.snapshot, after.snapshot);
}

/** The query string for a level and focus, as `formatUrl` writes it, then the mode keys. */
function urlAt(
  level: 0 | 1 | 2 | 3,
  ids: {
    journey?: Id;
    stage?: Id;
    element?: Id;
    suggestion?: Id;
    branch?: Id;
    compare?: 'side';
    mode?: 'adjust';
  } = {},
): string {
  const parts = [`level=${level}`, `service=${SERVICE}`];
  if (level >= 1) parts.push(`journey=${ids.journey ?? FRAILTY}`);
  if (level >= 2) parts.push(`stage=${ids.stage ?? ACCESS_CARE}`);
  if (level >= 3) parts.push(`element=${ids.element ?? URGENT}`);
  if (ids.suggestion !== undefined) parts.push(`suggestion=${ids.suggestion}`);
  if (ids.branch !== undefined) parts.push(`branch=${ids.branch}`);
  if (ids.compare !== undefined) parts.push(`compare=${ids.compare}`);
  if (ids.mode !== undefined) parts.push(`mode=${ids.mode}`);
  return `?${parts.join('&')}`;
}

// --- Rendering ---------------------------------------------------------------------------------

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

function listOf(list: Branch[], rev = 1): WorkspaceView['branches'] {
  return { status: 'ready', rev, list };
}

async function renderApp(
  options: { url?: string; branches?: Branch[]; view?: Partial<WorkspaceView> } = {},
): Promise<{ store: FakeStore; user: ReturnType<typeof userEvent.setup> }> {
  window.history.replaceState(null, '', `/${options.url ?? urlAt(1)}`);
  const store = createFakeStore(workspace, {
    branches: listOf(options.branches ?? seeded),
    ...options.view,
  });
  const user = userEvent.setup();
  render(<App store={store} />);
  await flush();
  return { store, user };
}

function branchesButton(): HTMLElement {
  return screen.getByRole('button', { name: /^Branches/ });
}

function suggestionsButton(): HTMLElement {
  return screen.getByRole('button', { name: /^Suggestions/ });
}

function panel(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Branches' });
}

function queryPanel(): HTMLElement | null {
  return screen.queryByRole('complementary', { name: 'Branches' });
}

function details(): HTMLElement | null {
  return screen.queryByRole('complementary', { name: 'Details' });
}

function canvas(): HTMLElement {
  return screen.getByRole('region', { name: 'Blueprint canvas' });
}

function statusArea(): HTMLElement {
  const area = document.querySelector<HTMLElement>('.jm-status');
  if (area === null) throw new Error('Expected the status area.');
  return area;
}

function cardOf(elementId: Id): HTMLElement | null {
  return document.getElementById(entityDomId({ kind: 'element', elementId }));
}

function breadcrumbCurrent(): string {
  const current = screen
    .getByRole('navigation', { name: 'Zoom levels' })
    .querySelector('[aria-current="page"]');
  return current?.textContent ?? '';
}

/** The item of the Branches tab that starts with this role. */
function branchItem(role: string): HTMLElement {
  const found = within(panel())
    .getAllByRole('button')
    .find((button) => button.textContent.startsWith(role));
  if (found === undefined) throw new Error(`Expected a branch item for "${role}".`);
  return found;
}

/** Opens the Branches panel and the overlay of the branch written as `role`. */
async function openOverlay(user: ReturnType<typeof userEvent.setup>, role: string): Promise<void> {
  await user.click(branchesButton());
  await user.click(branchItem(role));
  await flush();
}

/** The mark the overlay gives an element: a ghost, else added, removed, moved, then changed. */
function expectedMark(overlay: Overlay, id: Id): string | null {
  const { marks } = overlay;
  if (marks.ghosts.has(id)) return 'ghost';
  if (marks.added.has(id)) return 'added';
  if (marks.removed.has(id)) return 'removed';
  if (marks.moved.has(id)) return 'moved';
  return marks.changed.has(id) ? 'changed' : null;
}

/** Every element card at level 1 and its mark, by id. */
function drawnMarks(): Record<Id, string | null> {
  const drawn: Record<Id, string | null> = {};
  for (const card of document.querySelectorAll<HTMLElement>('.jm-card')) {
    const id = card.id.replace(/^jm-element-/, '');
    drawn[id] = card.getAttribute('data-mark');
  }
  return drawn;
}

function pressUndoKeys(): void {
  fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
  fireEvent.keyDown(document.body, { key: 'y', ctrlKey: true });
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

// --- The Branches button and panel ---------------------------------------------------------------

describe('Shell: the Branches button', () => {
  it('names how many branches are shared and shows the count as a badge, with none at 0', async () => {
    const { store } = await renderApp();

    expect(branchesButton()).toHaveAccessibleName('Branches, 3 shared');
    expect(branchesButton()).toHaveTextContent(/^Branches 3$/);
    expect(branchesButton().querySelector('[aria-hidden="true"]')).toHaveTextContent('3');

    act(() => {
      store.set({ branches: listOf([pending, gp], 2) });
    });
    expect(branchesButton()).toHaveAccessibleName('Branches, 1 shared');

    act(() => {
      store.set({ branches: listOf([pending], 3) });
    });
    expect(branchesButton()).toHaveAccessibleName('Branches');
    expect(branchesButton()).toHaveTextContent(/^Branches$/);
  });

  it.each([0, 1, 2, 3] as const)(
    'is in the top bar at level %i, after Suggestions',
    async (level) => {
      await renderApp({ url: urlAt(level) });

      expect(screen.getByRole('banner')).toContainElement(branchesButton());
      expect(suggestionsButton().nextElementSibling).toBe(branchesButton());
    },
  );

  it('opens the panel in the side panel’s place with focus on its heading, and closes it', async () => {
    const { user } = await renderApp();
    const button = branchesButton();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).not.toHaveAttribute('aria-controls');

    await user.click(button);

    expect(button).toHaveAttribute('aria-expanded', 'true');
    const controlled = document.getElementById(button.getAttribute('aria-controls') ?? '');
    expect(controlled).toContainElement(panel());
    expect(details()).not.toBeInTheDocument();
    expect(screen.getByRole('main')).not.toContainElement(panel());
    // Focus moves into the panel, to its heading.
    expect(within(panel()).getByRole('heading', { level: 2 })).toHaveFocus();
    // Nothing is shown over the grid until a branch is opened.
    expect(canvas()).not.toHaveAttribute('data-readonly');

    await user.click(button);

    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(queryPanel()).not.toBeInTheDocument();
    expect(details()).toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it('closes on Escape inside the panel, and focus goes back to the button', async () => {
    const { user } = await renderApp();
    await user.click(branchesButton());
    expect(within(panel()).getByRole('heading', { level: 2 })).toHaveFocus();

    await user.tab();
    expect(screen.getByRole('tab', { name: 'Branches' })).toHaveFocus();
    await user.keyboard('{Escape}');

    expect(queryPanel()).not.toBeInTheDocument();
    expect(branchesButton()).toHaveFocus();
  });

  it('shares the side panel’s place with Suggestions: opening one closes the other', async () => {
    const { user } = await renderApp();

    await user.click(branchesButton());
    await user.click(suggestionsButton());
    expect(queryPanel()).not.toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Suggestions' })).toBeInTheDocument();
    expect(branchesButton()).toHaveAttribute('aria-expanded', 'false');

    await user.click(branchesButton());
    expect(panel()).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Suggestions' })).not.toBeInTheDocument();
    expect(suggestionsButton()).toHaveAttribute('aria-expanded', 'false');
  });

  it('links to My step in the top bar', async () => {
    await renderApp();
    const link = within(screen.getByRole('banner')).getByRole('link', { name: 'My step' });
    expect(link).toHaveAttribute('href', '/my-step');
  });
});

// --- The overlay -----------------------------------------------------------------------------------

describe('Shell: the overlay', () => {
  it('draws the branch over version 1, read-only, with display and marks from branchOverlay', async () => {
    const { user } = await renderApp({ url: urlAt(2, { journey: MEDICINES, stage: GATHER }) });

    await openOverlay(user, 'GP');

    expect(window.location.search).toBe(urlAt(1, { branch: gp.id }));
    expect(breadcrumbCurrent()).toBe(frailty.journey.name);
    expect(canvas()).toHaveAttribute('data-readonly', 'true');
    expect(screen.getByRole('grid')).toHaveAttribute('aria-readonly', 'true');
    // Every element of the overlay's display is drawn, each with the overlay's mark.
    const overlay = overlayOf(gp);
    const expected: Record<Id, string | null> = {};
    for (const id of Object.keys(overlay.display.elements)) {
      expected[id] = expectedMark(overlay, id);
    }
    expect(drawnMarks()).toStrictEqual(expected);
    // The GP removes the transport booking, which stays on the overlay, marked removed.
    expect(cardOf(TRANSPORT)).toHaveAttribute('data-mark', 'removed');
    expect(cardOf(TRANSPORT)).toHaveAccessibleName(/, removed$/);
    // The branch's own words.
    const added = [...overlay.marks.added].find((id) => overlay.display.elements[id] !== undefined);
    expect(cardOf(added ?? '')).toHaveAccessibleName(/, added in this branch$/);
  });

  it('draws a moved step at its new place and its ghost where it was', async () => {
    const { user } = await renderApp();

    await openOverlay(user, 'Community nurse');

    const overlay = overlayOf(nurse);
    expect(overlay.marks.ghosts.size).toBeGreaterThan(0);
    for (const [ghost, moved] of overlay.marks.ghosts) {
      expect(cardOf(ghost)).toHaveAttribute('data-mark', 'ghost');
      expect(cardOf(moved)).toHaveAttribute('data-mark', 'moved');
    }
  });

  it('shows the banner in main, named by its words, which take the focus', async () => {
    const { user } = await renderApp();

    await openOverlay(user, 'GP');

    const main = screen.getByRole('main');
    const banner = within(main).getByRole('region', {
      name: "Showing GP's branch over version 1.",
    });
    expect(within(banner).getByText("Showing GP's branch over version 1.")).toHaveFocus();
    const group = within(banner).getByRole('group', { name: 'Show the branch' });
    expect(within(group).getByRole('button', { name: 'Overlay' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(group).getByRole('button', { name: 'Side by side' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    const close = within(banner).getByRole('button', { name: 'Close' });
    expect(close.compareDocumentPosition(canvas()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Plain text with buttons: no alert.
    expect(within(main).queryByRole('alert')).not.toBeInTheDocument();
    // The panel stays beside it, marking the branch that is shown.
    expect(branchItem('GP')).toHaveAttribute('aria-current', 'true');
    expect(branchItem('Community nurse')).not.toHaveAttribute('aria-current');
  });

  it('turns undo and redo off, buttons and keys', async () => {
    const { store, user } = await renderApp({
      view: { undo: { [FRAILTY]: { canUndo: true, canRedo: true } } },
    });
    expect(screen.getByRole('button', { name: 'Undo' })).not.toHaveAttribute('aria-disabled');

    await openOverlay(user, 'GP');

    expect(screen.getByRole('button', { name: 'Undo' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: 'Redo' })).toHaveAttribute('aria-disabled', 'true');
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    pressUndoKeys();
    await flush();
    expect(store.calls.undo).toStrictEqual([]);
    expect(store.calls.redo).toStrictEqual([]);
    expect(store.calls.undoBranch).toStrictEqual([]);

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('button', { name: 'Undo' })).not.toHaveAttribute('aria-disabled');
  });

  it('fetches no history while a branch is shown', async () => {
    const { user } = await renderApp({ url: urlAt(1) });
    await openOverlay(user, 'GP');
    vi.mocked(fetchHistory).mockClear();

    // To level 3 on an element, through a gap.
    await user.click(screen.getByRole('tab', { name: 'Gaps' }));
    await user.click(within(panel()).getByRole('button', { name: /^Book transport/ }));
    await flush();

    expect(window.location.search).toBe(
      urlAt(3, { stage: ACCESS_CARE, element: TRANSPORT, branch: gp.id }),
    );
    expect(fetchHistory).not.toHaveBeenCalled();
  });

  it('exports the branch as it is, without the overlay’s ghosts and removed steps', async () => {
    const { user } = await renderApp();
    await openOverlay(user, 'Community nurse');

    await user.click(screen.getByRole('button', { name: 'Export' }));
    await user.click(screen.getByRole('button', { name: 'Export as SVG' }));
    await flush();

    expect(downloadBlob).toHaveBeenCalledTimes(1);
    const after = applyAll(version.snapshot, nurse.commands, nurse.author);
    expect(vi.mocked(buildJourneySvg).mock.calls[0]?.[0].snapshot).toStrictEqual(
      after.ok ? after.snapshot : null,
    );
  });

  it('closes back to the view the person had, with focus on the panel', async () => {
    const push = vi.spyOn(window.history, 'pushState');
    const start = urlAt(2, { journey: MEDICINES, stage: GATHER });
    const { user } = await renderApp({ url: start });

    await openOverlay(user, 'GP');
    await user.click(screen.getByRole('button', { name: 'Close' }));

    expect(window.location.search).toBe(start);
    expect(breadcrumbCurrent()).toBe('Gather');
    expect(canvas()).not.toHaveAttribute('data-readonly');
    expect(screen.queryByText(/^Showing /)).not.toBeInTheDocument();
    // The panel was open before, so it stays, and takes the focus the banner had.
    expect(within(panel()).getByRole('heading', { level: 2 })).toHaveFocus();
    expect(branchItem('GP')).not.toHaveAttribute('aria-current');
    expect(push).not.toHaveBeenCalled();
  });

  it('closes with the panel from the Branches button, keeping focus there', async () => {
    const start = urlAt(1, { journey: MEDICINES });
    const { user } = await renderApp({ url: start });

    await openOverlay(user, 'GP');
    await user.click(branchesButton());

    expect(window.location.search).toBe(start);
    expect(queryPanel()).not.toBeInTheDocument();
    expect(details()).toBeInTheDocument();
    expect(canvas()).not.toHaveAttribute('data-readonly');
    expect(branchesButton()).toHaveFocus();
  });

  it('opens another branch from the panel, and closes back to the view from before the first', async () => {
    const start = urlAt(2, { journey: MEDICINES, stage: GATHER });
    const { user } = await renderApp({ url: start });

    await openOverlay(user, 'GP');
    await user.click(branchItem('Home care worker'));
    await flush();

    expect(window.location.search).toBe(urlAt(1, { branch: careWorker.id }));
    expect(screen.getByText("Showing Home care worker's branch over version 1.")).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(window.location.search).toBe(start);
  });

  it('closes when the branch is discarded elsewhere, and says so', async () => {
    const draft = ownDraft();
    const start = urlAt(1, { journey: MEDICINES });
    const { store, user } = await renderApp({ url: start, branches: [draft, ...seeded] });
    await openOverlay(user, 'Duty nurse');
    expect(window.location.search).toBe(urlAt(1, { branch: draft.id }));

    // Another tab discarded it: it leaves the list.
    act(() => {
      store.set({ branches: listOf(seeded, 5) });
    });

    expect(screen.queryByText(/^Showing /)).not.toBeInTheDocument();
    expect(statusArea()).toHaveTextContent('This branch was discarded elsewhere.');
    expect(statusArea().querySelector('.jm-status__item--note')).not.toBeNull();
    expect(window.location.search).toBe(start);
    expect(canvas()).not.toHaveAttribute('data-readonly');
  });

  it('goes back to the view from before when the list arrives past a held-back view update', async () => {
    const draft = ownDraft();
    const start = urlAt(1, { journey: MEDICINES });
    const { store, user } = await renderApp({ url: start, branches: [draft, ...seeded] });
    await openOverlay(user, 'Duty nurse');
    expect(window.location.search).toBe(urlAt(1, { branch: draft.id }));

    await pastHeldBackUpdate(() => {
      store.set({ branches: listOf(seeded, 5) });
    });

    expect(statusArea()).toHaveTextContent('This branch was discarded elsewhere.');
    expect(window.location.search).toBe(start);
    expect(breadcrumbCurrent()).toBe(draftOf(workspace, MEDICINES).journey.name);
  });

  it('closes a review’s preview when a branch opens, and a branch when Suggestions opens', async () => {
    const draft = draftSuggestion(workspace, FRAILTY);
    const { user } = await renderApp({
      view: { suggestions: { status: 'ready', rev: 1, pending: [draft] } },
    });

    await user.click(suggestionsButton());
    await user.click(
      within(screen.getByRole('complementary', { name: 'Suggestions' })).getByRole('button', {
        name: /Frailty pathway/,
      }),
    );
    await flush();
    expect(window.location.search).toBe(urlAt(1, { suggestion: draft.id }));

    await openOverlay(user, 'GP');
    expect(window.location.search).toBe(urlAt(1, { branch: gp.id }));
    expect(screen.queryByText(/^Previewing Claude/)).not.toBeInTheDocument();

    await user.click(suggestionsButton());
    expect(window.location.search).toBe(urlAt(1));
    expect(screen.queryByText(/^Showing /)).not.toBeInTheDocument();
    expect(canvas()).not.toHaveAttribute('data-readonly');
  });
});

// --- Side by side ----------------------------------------------------------------------------------

describe('Shell: side by side', () => {
  it('shows version 1 and the branch in two named regions with no duplicate ids, and back', async () => {
    const { user } = await renderApp();
    await openOverlay(user, 'Community nurse');

    await user.click(screen.getByRole('button', { name: 'Side by side' }));

    expect(window.location.search).toBe(urlAt(1, { branch: nurse.id, compare: 'side' }));
    expect(screen.getByRole('button', { name: 'Side by side' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Side by side' })).toHaveFocus();
    const official = screen.getByRole('region', { name: 'Version 1' });
    const branch = screen.getByRole('region', { name: "Community nurse's branch" });
    expect(within(official).getByRole('heading', { level: 2 })).toHaveTextContent('Version 1');
    expect(within(branch).getByRole('heading', { level: 2 })).toHaveTextContent(
      "Community nurse's branch",
    );
    // Each canvas's own region has a name of its own (axe: landmark-unique).
    expect(
      within(official).getByRole('region', { name: 'Blueprint canvas, Version 1' }),
    ).toBeInTheDocument();
    expect(
      within(branch).getByRole('region', { name: "Blueprint canvas, Community nurse's branch" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Blueprint canvas' })).not.toBeInTheDocument();
    // No two elements share an id.
    const ids = [...document.querySelectorAll('[id]')].map((node) => node.id);
    expect(ids.length).toBeGreaterThan(50);
    expect(new Set(ids).size).toBe(ids.length);
    // The version's pane marks what the branch removes; the branch's pane what it moves.
    const overlay = overlayOf(nurse);
    const removed = [...overlay.marks.removed].find((id) => version.snapshot.elements[id]);
    expect(official.querySelector(`[data-mark="removed"]`)).not.toBeNull();
    expect(removed).toBeDefined();
    expect(branch.querySelector('[data-mark="moved"]')).not.toBeNull();
    expect(branch.querySelector('[data-mark="ghost"]')).toBeNull();
    expect(branch.querySelector('[data-mark="removed"]')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Overlay' }));

    expect(window.location.search).toBe(urlAt(1, { branch: nurse.id }));
    expect(canvas()).toHaveAttribute('data-readonly', 'true');
    expect(screen.queryByRole('region', { name: 'Version 1' })).not.toBeInTheDocument();
  });

  it('closes from side by side back to the view the person had', async () => {
    const start = urlAt(2, { journey: MEDICINES, stage: GATHER });
    const { user } = await renderApp({ url: start });
    await openOverlay(user, 'GP');
    await user.click(screen.getByRole('button', { name: 'Side by side' }));

    await user.click(screen.getByRole('button', { name: 'Close' }));

    expect(window.location.search).toBe(start);
    expect(screen.queryByRole('region', { name: 'Version 1' })).not.toBeInTheDocument();
    expect(canvas()).not.toHaveAttribute('data-readonly');
  });
});

// --- The Gaps tab ----------------------------------------------------------------------------------

describe('Shell: the Gaps tab', () => {
  it('shows a gap’s first branch over version 1 with its element at level 3, selected', async () => {
    const { user } = await renderApp({ url: urlAt(0) });
    await user.click(branchesButton());
    await user.click(screen.getByRole('tab', { name: 'Gaps' }));

    await user.click(within(panel()).getByRole('button', { name: /^Check medicines at home/ }));
    await flush();

    // The nurse wrote the earlier of the two branches that move it, from Cared for to its new
    // place, where the overlay draws it; its ghost stays in Cared for.
    const movedTo = overlayOf(nurse).display.elements[CHECK_MEDICINES]?.stageId;
    expect(movedTo).not.toBe(CARED_FOR);
    expect(window.location.search).toBe(
      urlAt(3, { stage: movedTo, element: CHECK_MEDICINES, branch: nurse.id }),
    );
    expect(cardOf(CHECK_MEDICINES)).toHaveAttribute('aria-current', 'true');
    expect(cardOf(CHECK_MEDICINES)).toHaveAttribute('data-mark', 'moved');
    expect(screen.getByText("Showing Community nurse's branch over version 1.")).toHaveFocus();
    // Still on the Gaps tab.
    expect(screen.getByRole('tab', { name: 'Gaps' })).toHaveAttribute('aria-selected', 'true');
  });

  it('shows an extra step’s stage at level 2, selected', async () => {
    const { user } = await renderApp();
    await user.click(branchesButton());
    await user.click(screen.getByRole('tab', { name: 'Gaps' }));

    await user.click(within(panel()).getByRole('button', { name: /Extra step in 3 branches/ }));
    await flush();

    expect(window.location.search).toBe(urlAt(2, { stage: RETURN_HOME, branch: gp.id }));
    expect(
      document.getElementById(entityDomId({ kind: 'stage', stageId: RETURN_HOME })),
    ).toHaveAttribute('aria-current', 'true');
  });
});

// --- Level 3's Branches and gaps -------------------------------------------------------------------

describe('Shell: level 3’s Branches and gaps', () => {
  function section(): HTMLElement | null {
    return screen.queryByRole('region', { name: 'Branches and gaps' });
  }

  it('lists the gaps on the element and the branches behind them', async () => {
    await renderApp({ url: urlAt(3, { element: TRANSPORT }) });

    const found = section();
    expect(found).not.toBeNull();
    expect(details()).toContainElement(found);
    expect(found).toHaveTextContent('Missing in 2 branches');
    expect(
      within(found ?? document.body)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toStrictEqual(["GP's branch", "Community nurse's branch"]);
  });

  it('says when a gap is ready for a proposal', async () => {
    const { store } = await renderApp({ url: urlAt(3, { element: TRANSPORT }) });
    // A third person removes the transport too.
    act(() => {
      store.set({
        branches: listOf(
          [...seeded, { ...nurse, id: branchKitId(30), authorRole: 'Volunteer driver' }],
          2,
        ),
      });
    });
    expect(section()).toHaveTextContent('Missing in 3 branches Ready for a proposal');
  });

  it('opens a branch over version 1 at this element, and closes back to it', async () => {
    const start = urlAt(3, { element: TRANSPORT });
    const { user } = await renderApp({ url: start });

    await user.click(screen.getByRole('button', { name: "Community nurse's branch" }));
    await flush();

    expect(window.location.search).toBe(urlAt(3, { element: TRANSPORT, branch: nurse.id }));
    expect(canvas()).toHaveAttribute('data-readonly', 'true');
    expect(cardOf(TRANSPORT)).toHaveAttribute('data-mark', 'removed');
    // The Branches panel stands beside the overlay.
    expect(branchItem('Community nurse')).toHaveAttribute('aria-current', 'true');

    await user.click(screen.getByRole('button', { name: 'Close' }));

    expect(window.location.search).toBe(start);
    // It wasn't open before, so the side panel comes back.
    expect(queryPanel()).not.toBeInTheDocument();
    expect(section()).not.toBeNull();
  });

  it('is left out on an element with no gaps, and below level 3', async () => {
    await renderApp({ url: urlAt(3, { element: URGENT }) });
    expect(within(details() ?? document.body).getByLabelText('Title')).toHaveValue(
      'Decide how urgent it is',
    );
    expect(section()).toBeNull();
    cleanup();

    // Zooming out of the transport keeps it selected at level 2: its panel shows, without them.
    await renderApp({ url: urlAt(3, { element: TRANSPORT }) });
    expect(section()).not.toBeNull();
    act(() => {
      cardOf(TRANSPORT)?.focus();
    });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(window.location.search).toBe(urlAt(2));
    expect(within(details() ?? document.body).getByLabelText('Title')).toHaveValue(
      'Book transport to the clinic',
    );
    expect(section()).toBeNull();
  });
});

// --- Adjusting -------------------------------------------------------------------------------------

describe('Shell: adjusting your branch', () => {
  const draft = ownDraft();
  const adjustAt = (level: 1 | 3 = 1) =>
    level === 1
      ? urlAt(1, { branch: draft.id, mode: 'adjust' })
      : urlAt(3, { element: URGENT, branch: draft.id, mode: 'adjust' });

  /** The draft as the fake store holds it now. */
  function stored(store: FakeStore): Branch | undefined {
    return store.get().branches.list.find((branch) => branch.id === draft.id);
  }

  it('opens from My step’s link: an editable canvas of the branch, with its marks and no ghosts', async () => {
    await renderApp({ url: adjustAt(), branches: [draft, ...seeded] });

    expect(window.location.search).toBe(adjustAt());
    const banner = screen.getByRole('region', {
      name: 'Adjusting your branch. Changes stay private until you share.',
    });
    expect(
      within(banner).getByText('Adjusting your branch. Changes stay private until you share.'),
    ).toHaveFocus();
    expect(within(banner).getByRole('button', { name: 'Save privately' })).toBeInTheDocument();
    expect(within(banner).getByRole('button', { name: 'Share' })).toBeInTheDocument();
    expect(within(banner).getByRole('button', { name: 'Done' })).toBeInTheDocument();
    expect(canvas()).not.toHaveAttribute('data-readonly');
    // The branch's state: the removed step is gone, the renamed one is marked changed.
    expect(cardOf(TRANSPORT)).toBeNull();
    expect(cardOf(URGENT)).toHaveAttribute('data-mark', 'changed');
    // The card's name starts with its type and title and ends with the mark's words; the owner,
    // status and findings come between (VISUAL-CONTRACT 5.2).
    expect(cardOf(URGENT)).toHaveAccessibleName(
      /^Decision: Decide how soon to visit, .*, changed in this branch$/,
    );
    expect(document.querySelector('[data-mark="ghost"], [data-mark="removed"]')).toBeNull();
    // The side panel shows the branch.
    expect(details()).toBeInTheDocument();
  });

  it('sends the side panel’s edits to the branch, not the draft', async () => {
    const { store, user } = await renderApp({ url: adjustAt(3), branches: [draft, ...seeded] });
    const title = within(details() ?? document.body).getByLabelText('Title');
    expect(title).toHaveValue('Decide how soon to visit');

    await user.clear(title);
    await user.type(title, 'Decide when to visit');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await flush();

    expect(store.calls.send).toStrictEqual([]);
    expect(store.calls.appendBranchCommands).toStrictEqual([
      {
        id: draft.id,
        commands: [
          { type: 'updateElement', elementId: URGENT, patch: { title: 'Decide when to visit' } },
        ],
      },
    ]);
    expect(stored(store)?.commands).toHaveLength(draft.commands.length + 1);
    expect(store.get().state).toBe(workspace);
    expect(cardOf(URGENT)).toHaveAccessibleName(
      'Decision: Decide when to visit, changed in this branch',
    );
  });

  it('deletes from the branch after asking', async () => {
    const { store, user } = await renderApp({ url: adjustAt(3), branches: [draft, ...seeded] });

    await user.click(screen.getByRole('button', { name: 'Delete element' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Delete/ }));
    await flush();

    expect(store.calls.send).toStrictEqual([]);
    expect(store.calls.appendBranchCommands).toHaveLength(1);
    expect(store.calls.appendBranchCommands[0]?.id).toBe(draft.id);
    expect(stored(store)?.commands.length).toBeGreaterThan(draft.commands.length);
    expect(cardOf(URGENT)).toBeNull();
    expect(store.get().state).toBe(workspace);
  });

  it('undoes the branch’s last change, with redo off', async () => {
    const { store, user } = await renderApp({
      url: adjustAt(),
      branches: [draft, ...seeded],
      view: { undo: { [FRAILTY]: { canUndo: true, canRedo: true } } },
    });
    const undo = screen.getByRole('button', { name: 'Undo' });
    const redo = screen.getByRole('button', { name: 'Redo' });
    expect(undo).not.toHaveAttribute('aria-disabled');
    expect(redo).toHaveAttribute('aria-disabled', 'true');

    await user.click(undo);
    await flush();

    expect(store.calls.undoBranch).toStrictEqual([draft.id]);
    expect(store.calls.undo).toStrictEqual([]);
    expect(stored(store)?.commands).toStrictEqual(draft.commands.slice(0, -1));
    // The transport is back in the branch.
    expect(cardOf(TRANSPORT)).not.toBeNull();

    // Ctrl + Z too; Ctrl + Y does nothing.
    act(() => {
      canvas().focus();
    });
    pressUndoKeys();
    await flush();
    expect(store.calls.undoBranch).toStrictEqual([draft.id, draft.id]);
    expect(store.calls.redo).toStrictEqual([]);
    expect(stored(store)?.commands).toStrictEqual([]);
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('saves a draft privately and goes on adjusting', async () => {
    const { store, user } = await renderApp({ url: adjustAt(), branches: [draft, ...seeded] });

    await user.click(screen.getByRole('button', { name: 'Save privately' }));
    await flush();

    expect(store.calls.saveBranch).toStrictEqual([draft.id]);
    expect(stored(store)?.status).toBe('private');
    expect(statusArea()).toHaveTextContent('Saved the branch privately.');
    expect(screen.queryByRole('button', { name: 'Save privately' })).not.toBeInTheDocument();
    expect(
      screen.getByText('Adjusting your branch. Changes stay private until you share.'),
    ).toBeInTheDocument();
    expect(window.location.search).toBe(adjustAt());
  });

  it('asks before sharing, and shares only on yes, then stops adjusting', async () => {
    const { store, user } = await renderApp({ url: adjustAt(), branches: [draft, ...seeded] });

    await user.click(screen.getByRole('button', { name: 'Share' }));
    let dialog = screen.getByRole('dialog', { name: 'Share this branch?' });
    expect(dialog).toHaveAccessibleDescription('It will show your role, not your name.');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(store.calls.shareBranch).toStrictEqual([]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Share' }));
    dialog = screen.getByRole('dialog', { name: 'Share this branch?' });
    await user.click(within(dialog).getByRole('button', { name: 'Share branch' }));
    await flush();

    expect(store.calls.shareBranch).toStrictEqual([draft.id]);
    expect(stored(store)?.status).toBe('shared');
    expect(statusArea()).toHaveTextContent('Shared the branch. It shows your role, not your name.');
    expect(statusArea()).not.toHaveTextContent('shared elsewhere');
    expect(screen.queryByText(/^Adjusting your branch/)).not.toBeInTheDocument();
    expect(window.location.search).toBe(urlAt(1));
    expect(branchesButton()).toHaveAccessibleName('Branches, 4 shared');
  });

  it('leaves on Done, back to the draft', async () => {
    const { user } = await renderApp({ url: adjustAt(), branches: [draft, ...seeded] });
    expect(cardOf(TRANSPORT)).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Done' }));

    expect(screen.queryByText(/^Adjusting your branch/)).not.toBeInTheDocument();
    expect(window.location.search).toBe(urlAt(1));
    expect(cardOf(TRANSPORT)).not.toBeNull();
    expect(cardOf(URGENT)).not.toHaveAttribute('data-mark');
    expect(canvas()).not.toHaveAttribute('data-readonly');
    // Focus was on Done, which went: it goes to the canvas.
    expect(canvas().contains(document.activeElement)).toBe(true);
  });

  it('stops when the branch is shared or discarded elsewhere, and says so', async () => {
    const { store } = await renderApp({ url: adjustAt(), branches: [draft, ...seeded] });

    act(() => {
      store.set({ branches: listOf([{ ...draft, status: 'shared' }, ...seeded], 4) });
    });
    expect(screen.queryByText(/^Adjusting your branch/)).not.toBeInTheDocument();
    expect(statusArea()).toHaveTextContent(
      'This branch was shared elsewhere, so it can no longer be adjusted.',
    );
    cleanup();

    const again = await renderApp({ url: adjustAt(), branches: [draft, ...seeded] });
    act(() => {
      again.store.set({ branches: listOf(seeded, 4) });
    });
    expect(screen.queryByText(/^Adjusting your branch/)).not.toBeInTheDocument();
    expect(statusArea()).toHaveTextContent('This branch was discarded elsewhere.');
  });

  it('shows the server’s refusal and stays when saving fails', async () => {
    const { store, user } = await renderApp({ url: adjustAt(), branches: [draft, ...seeded] });
    store.answerSaveBranch = () => ({
      ok: false,
      error: { status: 409, code: 'WRONG_STATUS', message: "A shared branch can't change." },
    });

    await user.click(screen.getByRole('button', { name: 'Save privately' }));
    await flush();

    expect(statusArea()).toHaveTextContent("A shared branch can't change.");
    expect(screen.getByRole('button', { name: 'Save privately' })).not.toHaveAttribute(
      'aria-disabled',
    );
  });
});

// --- Adjusting from the overlay --------------------------------------------------------------------

describe('Shell: adjusting your branch from its overlay', () => {
  const ADJUST_TEXT = 'Adjusting your branch. Changes stay private until you share.';

  function overlayBanner(role: string): HTMLElement {
    return screen.getByRole('region', { name: `Showing ${role}'s branch over version 1.` });
  }

  it.each([
    ['draft', ownDraft()],
    ['private', ownDraft({ status: 'private' })],
  ])(
    'offers Adjust on the overlay of your own %s branch, with its name',
    async (_status, branch) => {
      const { user } = await renderApp({ branches: [branch, ...seeded] });

      await openOverlay(user, 'Duty nurse');

      const adjust = within(overlayBanner('Duty nurse')).getByRole('button', { name: 'Adjust' });
      expect(adjust).toHaveAccessibleName('Adjust');
      // After the toggle, before Close.
      const close = within(overlayBanner('Duty nurse')).getByRole('button', { name: 'Close' });
      expect(adjust.nextElementSibling).toBe(close);
    },
  );

  it.each([
    ['someone else’s shared branch', 'GP', [] as Branch[]],
    ['your shared branch', 'Duty nurse', [ownDraft({ status: 'shared' })]],
    ['your pending account', 'Carer support worker', [] as Branch[]],
  ])('doesn’t offer Adjust on %s', async (_what, role, extra) => {
    const { user } = await renderApp({ branches: [...extra, ...seeded] });

    await openOverlay(user, role);

    expect(
      within(overlayBanner(role)).queryByRole('button', { name: 'Adjust' }),
    ).not.toBeInTheDocument();
    expect(
      within(overlayBanner(role))
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toStrictEqual(['Overlay', 'Side by side', 'Close']);
  });

  it('switches to adjusting, with mode=adjust as a new entry, and Back returns to the overlay', async () => {
    const draft = ownDraft();
    const start = urlAt(1, { journey: MEDICINES });
    const { store, user } = await renderApp({ url: start, branches: [draft, ...seeded] });
    await openOverlay(user, 'Duty nurse');
    expect(window.location.search).toBe(urlAt(1, { branch: draft.id }));
    expect(canvas()).toHaveAttribute('data-readonly', 'true');
    const push = vi.spyOn(window.history, 'pushState');

    await user.click(screen.getByRole('button', { name: 'Adjust' }));

    expect(window.location.search).toBe(urlAt(1, { branch: draft.id, mode: 'adjust' }));
    expect(push).toHaveBeenCalledTimes(1);
    const banner = screen.getByRole('region', { name: ADJUST_TEXT });
    expect(within(banner).getByText(ADJUST_TEXT)).toHaveFocus();
    expect(screen.queryByText(/^Showing /)).not.toBeInTheDocument();
    // The branch's own state, editable: the removed step is gone, and there are no ghosts.
    expect(canvas()).not.toHaveAttribute('data-readonly');
    expect(cardOf(TRANSPORT)).toBeNull();
    expect(screen.getByRole('button', { name: 'Undo' })).not.toHaveAttribute('aria-disabled');
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await flush();
    expect(store.calls.undoBranch).toStrictEqual([draft.id]);

    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(window.location.search).toBe(urlAt(1, { branch: draft.id }));
    });
    await flush();

    expect(overlayBanner('Duty nurse')).toBeInTheDocument();
    expect(screen.queryByText(ADJUST_TEXT)).not.toBeInTheDocument();
    expect(canvas()).toHaveAttribute('data-readonly', 'true');
    expect(window.location.search).toBe(urlAt(1, { branch: draft.id }));
    expect(push).toHaveBeenCalledTimes(1);

    // Closing the overlay still goes back to the view from before it.
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(window.location.search).toBe(start);
  });

  it('switches to adjusting from side by side, on one canvas', async () => {
    const draft = ownDraft({ status: 'private' });
    const { user } = await renderApp({ branches: [draft, ...seeded] });
    await openOverlay(user, 'Duty nurse');
    await user.click(screen.getByRole('button', { name: 'Side by side' }));
    expect(screen.getByRole('region', { name: 'Version 1' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Adjust' }));

    expect(window.location.search).toBe(urlAt(1, { branch: draft.id, mode: 'adjust' }));
    expect(screen.queryByRole('region', { name: 'Version 1' })).not.toBeInTheDocument();
    expect(canvas()).not.toHaveAttribute('data-readonly');
    expect(screen.getByText(ADJUST_TEXT)).toHaveFocus();
    // A private branch has nothing to save privately.
    expect(screen.queryByRole('button', { name: 'Save privately' })).not.toBeInTheDocument();
  });
});

// --- The URL ---------------------------------------------------------------------------------------

describe('Shell: branches in the URL', () => {
  it('opens the overlay the URL names once the branches have loaded', async () => {
    const { store } = await renderApp({
      url: urlAt(3, { stage: ACCESS_CARE, element: TRANSPORT, branch: gp.id }),
      view: { branches: { status: 'loading', rev: 0, list: [] } },
    });
    expect(screen.queryByText(/^Showing /)).not.toBeInTheDocument();

    act(() => {
      store.set({ branches: listOf(seeded) });
    });
    await flush();

    expect(screen.getByText("Showing GP's branch over version 1.")).toHaveFocus();
    expect(window.location.search).toBe(
      urlAt(3, { stage: ACCESS_CARE, element: TRANSPORT, branch: gp.id }),
    );
    expect(cardOf(TRANSPORT)).toHaveAttribute('data-mark', 'removed');
    expect(branchesButton()).toHaveAttribute('aria-expanded', 'true');
  });

  it('opens a bare link’s overlay at its journey when the list arrives past a held-back view update', async () => {
    const { store } = await renderApp({
      url: `?branch=${gp.id}`,
      view: { branches: { status: 'loading', rev: 0, list: [] } },
    });
    expect(breadcrumbCurrent()).toBe(workspace.services[SERVICE]?.name);

    await pastHeldBackUpdate(() => {
      store.set({ branches: listOf(seeded) });
    });

    expect(window.location.search).toBe(urlAt(1, { branch: gp.id }));
    expect(breadcrumbCurrent()).toBe(frailty.journey.name);
    expect(screen.getByText("Showing GP's branch over version 1.")).toHaveFocus();
  });

  it('opens side by side from `compare=side`', async () => {
    await renderApp({ url: urlAt(1, { branch: nurse.id, compare: 'side' }) });

    expect(window.location.search).toBe(urlAt(1, { branch: nurse.id, compare: 'side' }));
    expect(screen.getByRole('region', { name: 'Version 1' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: "Community nurse's branch" })).toBeInTheDocument();
  });

  it('opens at a step only the branch has', async () => {
    const overlay = overlayOf(gp);
    const added = [...overlay.marks.added].find((id) => overlay.display.elements[id] !== undefined);
    const element = overlay.display.elements[added ?? ''];
    if (added === undefined || element === undefined) throw new Error('Expected an added step.');
    const url = urlAt(3, { stage: element.stageId, element: added, branch: gp.id });

    await renderApp({ url });

    expect(window.location.search).toBe(url);
    expect(breadcrumbCurrent()).toBe(element.title);
    expect(cardOf(added)).toHaveAttribute('data-mark', 'added');
  });

  it('says so, and shows the plain grid, for a branch the person can’t see', async () => {
    await renderApp({ url: urlAt(1, { branch: branchKitId(77) }) });

    expect(screen.queryByText(/^Showing /)).not.toBeInTheDocument();
    expect(statusArea()).toHaveTextContent(
      "That branch can't be shown. It may have been discarded, or it isn't shared yet.",
    );
    expect(window.location.search).toBe(urlAt(1));
    expect(canvas()).not.toHaveAttribute('data-readonly');
  });

  it.each([
    ['someone else’s branch', gp],
    ['your pending account', pending],
  ])('falls back to the overlay for adjusting %s', async (_what, branch) => {
    await renderApp({ url: urlAt(1, { branch: branch.id, mode: 'adjust' }) });

    expect(screen.getByText(`Showing ${branch.authorRole}'s branch over version 1.`)).toHaveFocus();
    expect(statusArea()).toHaveTextContent(
      "Only your own draft or private branch can be adjusted, so it's shown as an overlay instead.",
    );
    expect(window.location.search).toBe(urlAt(1, { branch: branch.id }));
    expect(canvas()).toHaveAttribute('data-readonly', 'true');
  });

  it('lets a suggestion in the URL win over a branch', async () => {
    await renderApp({
      url: `${urlAt(1)}&suggestion=${branchKitId(88)}&branch=${gp.id}`,
    });

    expect(screen.queryByText(/^Showing /)).not.toBeInTheDocument();
    expect(window.location.search).toBe(urlAt(1));
  });

  it('pushes zoom steps within a branch, and Back past its opening closes it', async () => {
    const push = vi.spyOn(window.history, 'pushState');
    const { user } = await renderApp({ url: urlAt(1, { journey: MEDICINES }) });
    await openOverlay(user, 'GP');
    expect(push).not.toHaveBeenCalled();

    // A level change inside the overlay is a history entry, with the keys: an arrow selects the
    // first stage, and Enter zooms into it.
    act(() => {
      document.getElementById(entityDomId({ kind: 'stage', stageId: ACCESS_CARE }))?.focus();
    });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Enter' });
    expect(window.location.search).toBe(urlAt(2, { stage: FIRST_STAGE, branch: gp.id }));
    expect(push).toHaveBeenCalledTimes(1);

    // Back to the entry the overlay opened on: still showing it.
    act(() => {
      window.history.pushState(null, '', `/${urlAt(1, { branch: gp.id })}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.getByText("Showing GP's branch over version 1.")).toBeInTheDocument();
    expect(breadcrumbCurrent()).toBe(frailty.journey.name);

    // An entry that shows it side by side switches to side by side.
    act(() => {
      window.history.pushState(null, '', `/${urlAt(1, { branch: gp.id, compare: 'side' })}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.getByRole('region', { name: 'Version 1' })).toBeInTheDocument();
    expect(window.location.search).toBe(urlAt(1, { branch: gp.id, compare: 'side' }));

    // An entry without the key closes it, and the view goes where the entry says.
    act(() => {
      window.history.pushState(null, '', `/${urlAt(1, { journey: MEDICINES })}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.queryByText(/^Showing /)).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Version 1' })).not.toBeInTheDocument();
    expect(window.location.search).toBe(urlAt(1, { journey: MEDICINES }));
    expect(canvas()).not.toHaveAttribute('data-readonly');
  });

  it('drops the keys from an entry whose branch isn’t shown', async () => {
    await renderApp({ url: urlAt(1) });

    act(() => {
      window.history.pushState(null, '', `/${urlAt(1, { journey: MEDICINES, branch: gp.id })}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    expect(window.location.search).toBe(urlAt(1, { journey: MEDICINES }));
    expect(screen.queryByText(/^Showing /)).not.toBeInTheDocument();
  });
});
