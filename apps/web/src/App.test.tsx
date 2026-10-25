import { emptyWorkspace, layoutGrid, LEVEL_METRICS, routeConnectors } from '@journeymapper/model';
import type { Id, LayoutEntity, LogEntry, WorkspaceState } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { App } from './App';
import { fetchHistory } from './api/client';
import { entityDomId } from './canvas';
import { describeRemoval } from './editing/removal';
import { buildJourneySvg, downloadBlob, loadFontCss, svgToPng } from './export';
import { createFakeStore, failure } from './shell/test-kit';
import type { WorkspaceView } from './state/workspace';
import { SEED_NOW, seedWorkspace } from './test/seed-state';

// The shell on the frailty demo (docs/APP-CONTRACT.md 9.1, 7.5, 8 and 10), with a fake store in
// place of the server. jsdom does no layout, so the canvas area is given a size, and it loads
// no CSS. The history fetch and the export's browser work are mocked; everything else is real.

vi.mock('./api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api/client')>();
  return {
    ...actual,
    fetchHistory: vi.fn(() => Promise.resolve({ ok: true, value: [] })),
  };
});

vi.mock('./export', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./export')>();
  return {
    ...actual,
    buildJourneySvg: vi.fn(() => '<svg width="10" height="10"></svg>'),
    loadFontCss: vi.fn(() => Promise.resolve('@font-face{}')),
    svgToPng: vi.fn(() => Promise.resolve(new Blob(['png'], { type: 'image/png' }))),
    downloadBlob: vi.fn(),
  };
});

// --- The seed --------------------------------------------------------------------------------

const workspace = seedWorkspace();
const SERVICE = Object.keys(workspace.services)[0] ?? '';
const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');

function draftOf(journeyId: Id) {
  const journey = workspace.journeys[journeyId];
  if (journey === undefined) throw new Error(`Expected the journey ${journeyId}.`);
  return journey.draft;
}
const draft = draftOf(FRAILTY);
const serviceName = workspace.services[SERVICE]?.name ?? '';

function stageId(name: string, journeyId: Id = FRAILTY): Id {
  const found = Object.values(draftOf(journeyId).stages).find((stage) => stage.name === name);
  if (found === undefined) throw new Error(`Expected the stage ${name}.`);
  return found.id;
}
function elementId(title: string): Id {
  const found = Object.values(draft.elements).find((element) => element.title === title);
  if (found === undefined) throw new Error(`Expected the element ${title}.`);
  return found.id;
}

const ACCESS_CARE = stageId('Access care');
const URGENT = elementId('Decide how urgent it is');
const FIRST_CALL = elementId('Take the first call');

/** The query string for a level and focus, as `formatUrl` writes it. */
function urlAt(level: 0 | 1 | 2 | 3, ids: { journey?: Id; stage?: Id; element?: Id } = {}) {
  const journey = ids.journey ?? FRAILTY;
  const stage = ids.stage ?? ACCESS_CARE;
  const element = ids.element ?? URGENT;
  const parts = [`level=${level}`, `service=${SERVICE}`];
  if (level >= 1) parts.push(`journey=${journey}`);
  if (level >= 2) parts.push(`stage=${stage}`);
  if (level >= 3) parts.push(`element=${element}`);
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

async function renderApp(
  options: { url?: string; state?: WorkspaceState | null; view?: Partial<WorkspaceView> } = {},
) {
  window.history.replaceState(null, '', `/${options.url ?? ''}`);
  const store = createFakeStore(
    options.state === undefined ? workspace : options.state,
    options.view,
  );
  const result = render(<App store={store} />);
  // The history fetches the first render starts resolve inside act.
  await flush();
  return { ...result, store };
}

function node(entity: LayoutEntity): HTMLElement {
  const found = document.getElementById(entityDomId(entity));
  if (found === null) throw new Error(`Expected the node ${entityDomId(entity)}.`);
  return found;
}

/** Presses a key on whatever has focus. */
function press(
  key: string,
  modifiers: Partial<Record<'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey', boolean>> = {},
): void {
  fireEvent.keyDown(document.activeElement ?? document.body, { key, ...modifiers });
}

function focusOn(element: HTMLElement): void {
  act(() => {
    element.focus();
  });
}

/**
 * At level 1 or 2 with nothing selected: an arrow selects the first stage header, and right
 * moves to the next one, Access care (at level 2 the focus stage follows). Focus follows too.
 */
function selectAccessCare(): void {
  focusOn(node({ kind: 'stage', stageId: ACCESS_CARE }));
  press('ArrowDown');
  press('ArrowRight');
  expect(node({ kind: 'stage', stageId: ACCESS_CARE })).toHaveAttribute('aria-current', 'true');
}

/** At level 1 or 2: from nothing selected, Access care, then down its column to a card. */
function selectAccessCareCard(title: string): void {
  selectAccessCare();
  const target = node({ kind: 'element', elementId: elementId(title) });
  for (let step = 0; step < 20 && !target.hasAttribute('aria-current'); step += 1) {
    press('ArrowDown');
  }
  expect(node({ kind: 'element', elementId: elementId(title) })).toHaveAttribute(
    'aria-current',
    'true',
  );
}

function breadcrumb(): HTMLElement {
  return screen.getByRole('navigation', { name: 'Zoom levels' });
}

function statusArea(): HTMLElement {
  const area = document.querySelector<HTMLElement>('.jm-status');
  if (area === null) throw new Error('Expected the status area.');
  return area;
}

function announcer(): HTMLElement {
  const region = document.querySelector<HTMLElement>('[aria-live="polite"]');
  if (region === null) throw new Error('Expected the announcer.');
  return region;
}

function button(name: string): HTMLElement {
  return screen.getByRole('button', { name });
}

/** Opens the Export menu and chooses an item in it (PACKAGING-CONTRACT 3.5, B82). */
async function chooseExport(user: ReturnType<typeof userEvent.setup>, item: string): Promise<void> {
  await user.click(button('Export'));
  await user.click(button(item));
}

function makeEntry(seq: number): LogEntry {
  return {
    seq,
    at: SEED_NOW,
    actor: { kind: 'person', userId: '00000000000000000000000001' },
    journeyId: FRAILTY,
    kind: 'do',
    targetSeq: null,
    commands: [{ type: 'updateElement', elementId: URGENT, patch: { title: 'Triage' } }],
    inverse: [],
  };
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
  vi.mocked(svgToPng).mockImplementation(() =>
    Promise.resolve(new Blob(['png'], { type: 'image/png' })),
  );
  vi.mocked(downloadBlob).mockImplementation(() => undefined);
});
afterEach(() => {
  // Unmounted first, so whatever React reports while unmounting is caught too.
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

// --- The screens before the app ---------------------------------------------------------------

describe('App: before the workspace is there', () => {
  it('says "Loading…" until the first load, and starts and stops the store', async () => {
    const { store, unmount } = await renderApp({ state: null, view: { status: 'loading' } });

    const main = screen.getByRole('main');
    expect(within(main).getByRole('heading', { level: 1, name: 'journeymapper' })).toBeVisible();
    expect(within(main).getByRole('status')).toHaveTextContent('Loading…');
    expect(store.calls.start).toBe(1);

    unmount();
    expect(store.calls.stop).toBe(1);
  });

  it('says the server can’t be reached when the first load fails', async () => {
    await renderApp({ state: null, view: { status: 'error', live: 'connecting' } });

    expect(screen.getByRole('alert')).toHaveTextContent(
      "Can't reach the local server. Start it with pnpm start.",
    );
    expect(screen.getByText('pnpm start').tagName).toBe('CODE');
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('fetches again once the live stream opens after a failed first load', async () => {
    const { store } = await renderApp({
      state: null,
      view: { status: 'error', live: 'connecting' },
    });
    expect(store.calls.refresh).toBe(0);

    act(() => {
      store.set({ live: 'open' });
    });

    expect(store.calls.refresh).toBe(1);
  });

  it('says how to load the demo when there are no services', async () => {
    await renderApp({ state: emptyWorkspace() });

    expect(screen.getByRole('main')).toHaveTextContent(
      'No services yet. Run pnpm seed to load the demo.',
    );
  });

  it('shows the app once the first load arrives', async () => {
    const { store } = await renderApp({ state: null, view: { status: 'loading' } });

    act(() => {
      store.set({ status: 'ready', state: workspace });
    });

    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('main')).toContainElement(
      screen.getByRole('region', { name: 'Blueprint canvas' }),
    );
    expect(screen.getByRole('complementary', { name: 'Details' })).toBeInTheDocument();
  });
});

// --- The top bar ------------------------------------------------------------------------------

describe('App: the breadcrumb', () => {
  const journeyName = draft.journey.name;

  it.each([
    [0, [serviceName]],
    [1, [serviceName, journeyName]],
    [2, [serviceName, journeyName, 'Access care']],
    [3, [serviceName, journeyName, 'Access care', 'Decide how urgent it is']],
  ] as const)('at level %i names each level down to the current one', async (level, names) => {
    await renderApp({ url: urlAt(level) });

    const items = within(breadcrumb()).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toStrictEqual(names);
    // Every level above is a button; the current one is marked and is not.
    const buttons = within(breadcrumb()).queryAllByRole('button');
    expect(buttons.map((item) => item.textContent)).toStrictEqual(names.slice(0, -1));
    const current = breadcrumb().querySelector('[aria-current="page"]');
    expect(current).toHaveTextContent(names.at(-1) ?? '');
    expect(current?.tagName).not.toBe('BUTTON');
  });

  it('goes to a level when its button is pressed, fitted, and keeps focus on the breadcrumb', async () => {
    const user = userEvent.setup();
    await renderApp({ url: urlAt(3) });

    await user.click(within(breadcrumb()).getByRole('button', { name: journeyName }));

    expect(window.location.search).toBe(urlAt(1));
    const current = breadcrumb().querySelector('[aria-current="page"]');
    expect(current).toHaveTextContent(journeyName);
    expect(current).toHaveFocus();
    expect(document.title).toBe(`${journeyName} · journeymapper`);

    await user.click(within(breadcrumb()).getByRole('button', { name: serviceName }));

    expect(window.location.search).toBe(urlAt(0));
    expect(document.title).toBe('journeymapper');
    // At level 0 the journey just left is selected, so the side panel still shows it.
    expect(node({ kind: 'journey', journeyId: FRAILTY })).toHaveAttribute('aria-current', 'true');
  });
});

describe('App: undo and redo', () => {
  it('are unavailable at level 0 and ask for no undo state', async () => {
    const { store } = await renderApp({ url: urlAt(0) });

    expect(button('Undo')).toHaveAttribute('aria-disabled', 'true');
    expect(button('Redo')).toHaveAttribute('aria-disabled', 'true');
    expect(store.calls.loadUndoState).toStrictEqual([]);
  });

  it('follow the focus journey’s undo state, loaded when the focus journey changes', async () => {
    const user = userEvent.setup();
    const { store } = await renderApp({ url: urlAt(1) });

    expect(store.calls.loadUndoState).toStrictEqual([FRAILTY]);
    expect(button('Undo')).toHaveAttribute('aria-disabled', 'true');

    act(() => {
      store.set({ undo: { [FRAILTY]: { canUndo: true, canRedo: false } } });
    });
    expect(button('Undo')).not.toHaveAttribute('aria-disabled');
    expect(button('Redo')).toHaveAttribute('aria-disabled', 'true');

    await user.click(button('Redo'));
    expect(store.calls.redo).toStrictEqual([]);
    await user.click(button('Undo'));
    expect(store.calls.undo).toStrictEqual([FRAILTY]);
    // The fake's undo leaves something to redo.
    expect(button('Redo')).not.toHaveAttribute('aria-disabled');
    // Still focused: an unavailable button keeps the focus rather than dropping it.
    expect(button('Undo')).toHaveFocus();

    // Another journey in focus loads its own undo state.
    act(() => {
      window.history.pushState(null, '', `/${urlAt(1, { journey: MEDICINES })}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(store.calls.loadUndoState).toStrictEqual([FRAILTY, MEDICINES]);
  });

  it('answer Ctrl or Cmd + Z, Ctrl or Cmd + Shift + Z and Ctrl + Y outside text fields', async () => {
    const { store } = await renderApp({
      url: urlAt(3),
      view: { undo: { [FRAILTY]: { canUndo: true, canRedo: true } } },
    });

    /** Presses keys where focus is, with both undo and redo available each time. */
    async function pressEach(presses: Parameters<typeof press>[]): Promise<void> {
      for (const [key, modifiers] of presses) {
        act(() => {
          store.set({ undo: { [FRAILTY]: { canUndo: true, canRedo: true } } });
        });
        press(key, modifiers);
        await flush();
      }
    }

    // On the canvas.
    focusOn(node({ kind: 'element', elementId: URGENT }));
    await pressEach([['z', { ctrlKey: true }]]);
    expect(store.calls.undo).toStrictEqual([FRAILTY]);

    // On a button, which is no text field.
    focusOn(button('Redo'));
    await pressEach([
      ['Z', { ctrlKey: true, shiftKey: true }],
      ['y', { ctrlKey: true }],
      ['z', { metaKey: true }],
      ['Z', { metaKey: true, shiftKey: true }],
    ]);

    expect(store.calls.redo).toStrictEqual([FRAILTY, FRAILTY, FRAILTY]);
    expect(store.calls.undo).toStrictEqual([FRAILTY, FRAILTY]);
  });

  it('leave the keys to a text field that has focus', async () => {
    const { store } = await renderApp({
      url: urlAt(3),
      view: { undo: { [FRAILTY]: { canUndo: true, canRedo: true } } },
    });
    const form = screen.getByRole('form', { name: 'Edit element' });

    for (const field of [
      within(form).getByRole('textbox', { name: 'Title' }),
      within(form).getByRole('textbox', { name: 'Description' }),
      within(form).getByRole('combobox', { name: 'Type' }),
    ]) {
      focusOn(field);
      press('z', { ctrlKey: true });
      press('Z', { ctrlKey: true, shiftKey: true });
      press('y', { ctrlKey: true });
    }
    await flush();

    expect(store.calls.undo).toStrictEqual([]);
    expect(store.calls.redo).toStrictEqual([]);
  });

  it('show the server’s message when a redo fails, until it is dismissed', async () => {
    const user = userEvent.setup();
    const { store } = await renderApp({
      url: urlAt(1),
      view: { undo: { [FRAILTY]: { canUndo: false, canRedo: true } } },
    });
    store.answerRedo = () => failure('There is nothing to redo: the journey changed since.');

    await user.click(button('Redo'));

    const alert = statusArea();
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveTextContent('There is nothing to redo: the journey changed since.');

    await user.click(within(alert).getByRole('button', { name: 'Dismiss' }));
    expect(alert).toBeEmptyDOMElement();
  });
});

describe('App: the live status and the status area', () => {
  it('says "Live" while the stream is open and "Reconnecting…" otherwise', async () => {
    const { store } = await renderApp({ url: urlAt(1) });
    const banner = screen.getByRole('banner');

    expect(within(banner).getByRole('status')).toHaveTextContent('Live');

    act(() => {
      store.set({ live: 'connecting' });
    });
    expect(within(banner).getByRole('status')).toHaveTextContent('Reconnecting…');
  });

  it('shows the store’s last error only while the live stream is down', async () => {
    const user = userEvent.setup();
    const { store } = await renderApp({ url: urlAt(1) });
    const lastError = { status: 0, code: 'NETWORK', message: "Can't reach the local server." };

    act(() => {
      store.set({ lastError });
    });
    expect(statusArea()).toBeEmptyDOMElement();

    act(() => {
      store.set({ live: 'connecting' });
    });
    expect(statusArea()).toHaveTextContent("Can't reach the local server.");

    await user.click(within(statusArea()).getByRole('button', { name: 'Dismiss' }));
    expect(store.calls.clearError).toBe(1);
    expect(statusArea()).toBeEmptyDOMElement();
  });

  it('shows a rejected keyboard move from the canvas', async () => {
    // At level 3 the element is selected, so Alt + Down moves it.
    const { store } = await renderApp({ url: urlAt(3) });
    store.answerSend = () => failure('An agent task can only sit in the agent lane.');

    focusOn(node({ kind: 'element', elementId: URGENT }));
    press('ArrowDown', { altKey: true });
    await flush();

    expect(store.calls.send).toHaveLength(1);
    expect(store.calls.send[0]?.journeyId).toBe(FRAILTY);
    expect(statusArea()).toHaveTextContent('An agent task can only sit in the agent lane.');
  });
});

// --- Deleting ---------------------------------------------------------------------------------

describe('App: deleting', () => {
  const urgent: LayoutEntity = { kind: 'element', elementId: URGENT };
  const removal = describeRemoval(draft, urgent);
  if (removal === null) throw new Error('Expected a removal for the element.');

  function openDialog(): HTMLElement {
    focusOn(node(urgent));
    press('Delete');
    return screen.getByRole('dialog');
  }

  it('asks first, with the words from describeRemoval, focus on Cancel', async () => {
    const { store } = await renderApp({ url: urlAt(3) });

    const dialog = openDialog();

    expect(dialog).toHaveAccessibleName(removal.title);
    expect(dialog).toHaveAccessibleDescription(removal.message);
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(within(dialog).getByRole('button', { name: removal.confirmLabel })).toBeVisible();
    expect(store.calls.send).toStrictEqual([]);
  });

  it('sends the commands on confirm, closes, and focuses what is selected in its place', async () => {
    const user = userEvent.setup();
    const { store } = await renderApp({ url: urlAt(3) });
    const dialog = openDialog();

    await user.click(within(dialog).getByRole('button', { name: removal.confirmLabel }));
    await flush();

    expect(store.calls.send).toStrictEqual([{ journeyId: FRAILTY, commands: removal.commands }]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.getElementById(entityDomId(urgent))).toBeNull();
    // The element was the level 3 focus: reconcile goes to level 2 with its old cell selected.
    const element = draft.elements[URGENT];
    const cell: LayoutEntity = {
      kind: 'cell',
      stageId: element?.stageId ?? '',
      laneId: element?.laneId ?? '',
    };
    expect(node(cell)).toHaveFocus();
    expect(window.location.search).toBe(urlAt(2));
  });

  it('keeps the dialog open with the server’s message when the delete fails', async () => {
    const user = userEvent.setup();
    const { store } = await renderApp({ url: urlAt(3) });
    store.answerSend = () => failure('The element is used by a detail page.');
    const dialog = openDialog();

    await user.click(within(dialog).getByRole('button', { name: removal.confirmLabel }));
    await flush();

    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'The element is used by a detail page.',
    );
    expect(within(dialog).getByRole('button', { name: removal.confirmLabel })).toBeEnabled();
    expect(node(urgent)).toBeInTheDocument();
  });

  it('sends nothing on Cancel or Esc, and focus goes back', async () => {
    const user = userEvent.setup();
    const { store } = await renderApp({ url: urlAt(3) });

    await user.click(within(openDialog()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(node(urgent)).toHaveFocus();

    openDialog();
    press('Escape');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(store.calls.send).toStrictEqual([]);
  });

  it('asks from the side panel’s delete button too, and ignores undo keys meanwhile', async () => {
    const user = userEvent.setup();
    const { store } = await renderApp({
      url: urlAt(3),
      view: { undo: { [FRAILTY]: { canUndo: true, canRedo: false } } },
    });

    await user.click(
      within(screen.getByRole('complementary')).getByRole('button', {
        name: 'Delete element',
      }),
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAccessibleName(removal.title);

    press('z', { ctrlKey: true });
    await flush();
    expect(store.calls.undo).toStrictEqual([]);
  });
});

// --- Export -----------------------------------------------------------------------------------

describe('App: export', () => {
  it('offers no journey export at level 0, with the Export menu open', async () => {
    const user = userEvent.setup();
    await renderApp({ url: urlAt(0) });

    await user.click(button('Export'));

    expect(screen.queryByRole('button', { name: 'Export as SVG' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export as PNG' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Export as Mermaid' })).not.toBeInTheDocument();
  });

  it('saves the focus journey at level 1 metrics as SVG and PNG, loading the fonts once', async () => {
    const user = userEvent.setup();
    await renderApp({ url: urlAt(2) });

    await chooseExport(user, 'Export as SVG');
    await waitFor(() => {
      expect(downloadBlob).toHaveBeenCalledTimes(1);
    });
    const layout = layoutGrid(draft, { metrics: LEVEL_METRICS[1] });
    expect(buildJourneySvg).toHaveBeenCalledWith({
      snapshot: draft,
      layout,
      connectors: routeConnectors(layout, Object.values(draft.links)),
      fontCss: '@font-face{}',
      // Since M8 (VISUAL-CONTRACT 5.6): the pictures (the demo has none yet), and the records and
      // the clock for the stages' health and the cards' findings.
      pictures: new Map(),
      records: seedWorkspace().journeys[FRAILTY]?.records,
      now: expect.any(String) as unknown,
    });
    const [svgBlob, svgName] = vi.mocked(downloadBlob).mock.calls[0] ?? [];
    expect(svgName).toBe('frailty-pathway-end-to-end-demo.svg');
    expect(svgBlob?.type).toBe('image/svg+xml');
    expect(await svgBlob?.text()).toBe('<svg width="10" height="10"></svg>');

    await chooseExport(user, 'Export as PNG');
    await waitFor(() => {
      expect(downloadBlob).toHaveBeenCalledTimes(2);
    });
    expect(svgToPng).toHaveBeenCalledWith('<svg width="10" height="10"></svg>');
    const [pngBlob, pngName] = vi.mocked(downloadBlob).mock.calls[1] ?? [];
    expect(pngName).toBe('frailty-pathway-end-to-end-demo.png');
    expect(pngBlob?.type).toBe('image/png');
    expect(loadFontCss).toHaveBeenCalledTimes(1);
  });

  it('exports the other journey under its own name', async () => {
    const user = userEvent.setup();
    await renderApp({ url: urlAt(1, { journey: MEDICINES }) });

    await chooseExport(user, 'Export as SVG');
    await waitFor(() => {
      expect(downloadBlob).toHaveBeenCalledTimes(1);
    });

    expect(vi.mocked(buildJourneySvg).mock.calls[0]?.[0].snapshot).toBe(draftOf(MEDICINES));
    expect(vi.mocked(downloadBlob).mock.calls[0]?.[1]).toBe('medication-reconciliation-demo.svg');
  });

  it('shows a failure’s message, and loads the fonts again after a failed load', async () => {
    const user = userEvent.setup();
    await renderApp({ url: urlAt(1) });
    vi.mocked(svgToPng).mockRejectedValueOnce(
      new Error("The browser couldn't draw the SVG as an image, so no PNG was made."),
    );
    vi.mocked(loadFontCss).mockRejectedValueOnce(new Error('The fonts could not be loaded.'));

    await chooseExport(user, 'Export as PNG');
    await waitFor(() => {
      expect(statusArea()).toHaveTextContent('The fonts could not be loaded.');
    });
    await chooseExport(user, 'Export as PNG');
    await waitFor(() => {
      expect(statusArea()).toHaveTextContent(
        "The browser couldn't draw the SVG as an image, so no PNG was made.",
      );
    });

    expect(loadFontCss).toHaveBeenCalledTimes(2);
    expect(downloadBlob).not.toHaveBeenCalled();
  });
});

// --- The URL ----------------------------------------------------------------------------------

describe('App: the URL', () => {
  it('opens on the URL’s level and focus, correcting it in place when part of it is gone', async () => {
    const push = vi.spyOn(window.history, 'pushState');
    const missing = '01M3TC5H00ZZZZZZZZZZZZZZZZ';
    await renderApp({ url: urlAt(3, { element: missing }) });

    expect(window.location.search).toBe(urlAt(2));
    expect(push).not.toHaveBeenCalled();
    expect(breadcrumb().querySelector('[aria-current="page"]')).toHaveTextContent('Access care');
  });

  it('pushes an entry when the level changes and leaves it alone when only the selection does', async () => {
    const push = vi.spyOn(window.history, 'pushState');
    const replace = vi.spyOn(window.history, 'replaceState');
    await renderApp({ url: urlAt(1) });
    replace.mockClear();

    // Arrows move the selection: same level and focus, same URL.
    selectAccessCare();
    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();

    // Enter zooms into the stage: a new entry.
    press('Enter');
    expect(push).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe(urlAt(2));
    expect(replace).not.toHaveBeenCalled();
  });

  it('goes to the entry’s level and focus on Back, without pushing', async () => {
    const push = vi.spyOn(window.history, 'pushState');
    await renderApp({ url: urlAt(1) });

    selectAccessCare();
    press('Enter');
    expect(window.location.search).toBe(urlAt(2));
    push.mockClear();

    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(window.location.search).toBe(urlAt(1));
    });
    await waitFor(() => {
      expect(breadcrumb().querySelector('[aria-current="page"]')).toHaveTextContent(
        draft.journey.name,
      );
    });
    expect(push).not.toHaveBeenCalled();
  });
});

// --- The announcer ----------------------------------------------------------------------------

describe('App: the announcer', () => {
  it('says nothing on opening, then names each new level', async () => {
    const user = userEvent.setup();
    await renderApp({ url: urlAt(1) });

    expect(announcer()).toHaveTextContent(/^$/);
    expect(announcer()).toHaveAttribute('aria-live', 'polite');

    selectAccessCare();
    press('Enter');
    expect(announcer()).toHaveTextContent('Stage: Access care');

    // Down from the stage header selects the first card, "Ask for help"; down again the next.
    press('ArrowDown');
    press('ArrowDown');
    press('Enter');
    expect(announcer()).toHaveTextContent('Element: Take the first call');

    await user.click(within(breadcrumb()).getByRole('button', { name: draft.journey.name }));
    expect(announcer()).toHaveTextContent(`Journey: ${draft.journey.name}`);

    await user.click(within(breadcrumb()).getByRole('button', { name: serviceName }));
    expect(announcer()).toHaveTextContent(`Service: ${serviceName}`);
  });
});

// --- The side panel, editing and history --------------------------------------------------------

describe('App: the side panel', () => {
  it('sends an element edit to the panel’s journey, and the card shows it', async () => {
    const user = userEvent.setup();
    const { store } = await renderApp({ url: urlAt(3) });
    const form = screen.getByRole('form', { name: 'Edit element' });
    const title = within(form).getByRole('textbox', { name: 'Title' });

    await user.clear(title);
    await user.type(title, 'Triage the call');
    await user.click(within(form).getByRole('button', { name: 'Save changes' }));
    await flush();

    expect(store.calls.send).toStrictEqual([
      {
        journeyId: FRAILTY,
        commands: [
          { type: 'updateElement', elementId: URGENT, patch: { title: 'Triage the call' } },
        ],
      },
    ]);
    expect(node({ kind: 'element', elementId: URGENT })).toHaveTextContent('Triage the call');
    expect(breadcrumb()).toHaveTextContent('Triage the call');
  });

  it('sends to the journey in focus, whichever it is', async () => {
    const user = userEvent.setup();
    const gather = stageId('Gather', MEDICINES);
    const { store } = await renderApp({ url: urlAt(2, { journey: MEDICINES, stage: gather }) });

    // With nothing selected, an arrow selects the first stage header, which the panel edits.
    focusOn(node({ kind: 'stage', stageId: gather }));
    press('ArrowDown');
    const form = within(screen.getByRole('complementary')).getByRole('form', {
      name: 'Edit stage',
    });
    const name = within(form).getByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'Gather the lists');
    await user.click(within(form).getByRole('button', { name: 'Save changes' }));
    await flush();

    expect(store.calls.send.map((call) => call.journeyId)).toStrictEqual([MEDICINES]);
  });

  it('shows the journey selected at level 0, where there is no journey in focus', async () => {
    await renderApp({ url: urlAt(0) });
    const panel = screen.getByRole('complementary', { name: 'Details' });
    expect(within(panel).getByRole('heading', { level: 2 })).toHaveTextContent('Details');

    // Up and down move between journey rows; nothing selected starts at the first.
    focusOn(node({ kind: 'journey', journeyId: FRAILTY }));
    press('ArrowDown');
    press('ArrowDown');

    expect(node({ kind: 'journey', journeyId: MEDICINES })).toHaveAttribute('aria-current', 'true');
    expect(within(panel).getByRole('heading', { level: 2 })).toHaveTextContent(
      draftOf(MEDICINES).journey.name,
    );
  });

  it('focuses the title field when Enter edits the level 3 element', async () => {
    await renderApp({ url: urlAt(3) });

    focusOn(node({ kind: 'element', elementId: URGENT }));
    press('Enter');

    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveFocus();
  });
});

describe('App: history', () => {
  it('fetches the selected element’s history once when it is also the level 3 element', async () => {
    vi.mocked(fetchHistory).mockResolvedValue({ ok: true, value: [makeEntry(7)] });
    await renderApp({ url: urlAt(3) });
    await flush();

    expect(fetchHistory).toHaveBeenCalledTimes(1);
    expect(fetchHistory).toHaveBeenCalledWith(FRAILTY, URGENT);
    // Both the panel and the expanded card show the one entry.
    const card = screen.getByRole('region', { name: 'Details of Decide how urgent it is' });
    expect(within(card).getByRole('heading', { name: 'History' })).toBeInTheDocument();
    expect(within(card).getByText('Edited')).toBeInTheDocument();
    expect(within(screen.getByRole('complementary')).getByText('Edited')).toBeInTheDocument();
  });

  it('keeps the level 3 element’s history when the selection moves off it and back', async () => {
    const askForHelp = elementId('Ask for help');
    await renderApp({ url: urlAt(3, { element: askForHelp }) });
    expect(vi.mocked(fetchHistory).mock.calls).toStrictEqual([[FRAILTY, askForHelp]]);

    // The card is first in its cell, so up selects the stage header; down comes back.
    focusOn(node({ kind: 'element', elementId: askForHelp }));
    press('ArrowUp');
    await flush();
    expect(node({ kind: 'stage', stageId: ACCESS_CARE })).toHaveAttribute('aria-current', 'true');
    expect(
      within(screen.getByRole('complementary')).getByRole('heading', { level: 2 }),
    ).toHaveTextContent('Stage: Access care');
    press('ArrowDown');
    await flush();
    expect(node({ kind: 'element', elementId: askForHelp })).toHaveAttribute(
      'aria-current',
      'true',
    );

    expect(vi.mocked(fetchHistory).mock.calls).toStrictEqual([[FRAILTY, askForHelp]]);
  });

  it('doesn’t fetch again when Enter zooms into the selected card', async () => {
    await renderApp({ url: urlAt(2) });
    selectAccessCareCard('Take the first call');
    await flush();
    const before = vi.mocked(fetchHistory).mock.calls.length;
    expect(vi.mocked(fetchHistory).mock.calls.at(-1)).toStrictEqual([FRAILTY, FIRST_CALL]);

    press('Enter');
    await flush();

    expect(window.location.search).toBe(urlAt(3, { element: FIRST_CALL }));
    expect(fetchHistory).toHaveBeenCalledTimes(before);
  });

  it('fetches for a newly selected element at once, and again shortly after the seq moves', async () => {
    const { store } = await renderApp({ url: urlAt(1) });
    await flush();
    expect(fetchHistory).not.toHaveBeenCalled();

    selectAccessCare();
    await flush();
    expect(fetchHistory).not.toHaveBeenCalled();
    // Down from the stage header selects its first card, "Ask for help", then the next.
    press('ArrowDown');
    await flush();
    expect(fetchHistory).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetchHistory).mock.calls[0]).toStrictEqual([
      FRAILTY,
      elementId('Ask for help'),
    ]);
    press('ArrowDown');
    await flush();
    expect(fetchHistory).toHaveBeenCalledTimes(2);
    expect(vi.mocked(fetchHistory).mock.calls[1]).toStrictEqual([FRAILTY, FIRST_CALL]);

    // A change to the workspace fetches again, but not at once.
    act(() => {
      store.set({ seq: store.get().seq + 1 });
    });
    act(() => {
      store.set({ seq: store.get().seq + 1 });
    });
    expect(fetchHistory).toHaveBeenCalledTimes(2);
    await waitFor(() => {
      expect(fetchHistory).toHaveBeenCalledTimes(3);
    });
    expect(vi.mocked(fetchHistory).mock.calls[2]).toStrictEqual([FRAILTY, FIRST_CALL]);
    await flush();
  });
});

// --- The two pages (BRANCH-CONTRACT 6.7) -------------------------------------------------------

describe('App: the grid and My step', () => {
  /** The app opened on a path, with the store it was given. */
  async function openAt(path: string) {
    window.history.replaceState(null, '', path);
    const store = createFakeStore(workspace);
    const result = render(<App store={store} now={() => SEED_NOW} />);
    await flush();
    return { ...result, store };
  }

  function myStepHeading(): HTMLElement | null {
    return screen.queryByRole('heading', { level: 1, name: 'My step' });
  }

  it('shows My step at /my-step, with or without a trailing slash, and starts the store', async () => {
    for (const path of ['/my-step', '/my-step/']) {
      const { store, unmount } = await openAt(path);
      expect(myStepHeading()).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'Blueprint canvas' })).not.toBeInTheDocument();
      // My step's own top bar links back to the grid.
      expect(screen.getByRole('link', { name: 'Working grid' })).toHaveAttribute(
        'href',
        expect.stringMatching(/^\/(\?|$)/),
      );
      expect(store.calls.start).toBe(1);
      unmount();
      expect(store.calls.stop).toBe(1);
    }
  });

  it('shows the grid at / and at any other path', async () => {
    for (const path of [`/${urlAt(1)}`, '/elsewhere', '/my-steps']) {
      const { unmount } = await openAt(path);
      expect(screen.getByRole('region', { name: 'Blueprint canvas' })).toBeInTheDocument();
      expect(myStepHeading()).not.toBeInTheDocument();
      unmount();
    }
  });

  it('goes to My step from the grid’s link in place, and back to the grid with Back', async () => {
    const { store } = await openAt(`/${urlAt(2)}`);
    const user = userEvent.setup();
    const link = within(screen.getByRole('banner')).getByRole('link', { name: 'My step' });
    expect(link).toHaveAttribute('href', '/my-step');

    await user.click(link);
    await flush();

    expect(window.location.pathname).toBe('/my-step');
    expect(myStepHeading()).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Blueprint canvas' })).not.toBeInTheDocument();
    // The same store, still running: nothing was loaded again.
    expect(store.calls.start).toBe(1);
    expect(store.calls.stop).toBe(0);

    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(window.location.pathname).toBe('/');
    });
    await flush();

    expect(screen.getByRole('region', { name: 'Blueprint canvas' })).toBeInTheDocument();
    expect(myStepHeading()).not.toBeInTheDocument();
    // The grid opens where it was, from its URL.
    expect(window.location.search).toBe(urlAt(2));
  });

  it('leaves a modified click to the browser', async () => {
    await openAt(`/${urlAt(1)}`);
    const link = within(screen.getByRole('banner')).getByRole('link', { name: 'My step' });

    // A click with Ctrl (a new tab) isn't the app's to handle: the page stays. (jsdom can't open
    // the tab, so the browser's own default is stopped once the app has had its turn.)
    const stopNavigation = (event: Event) => {
      event.preventDefault();
    };
    window.addEventListener('click', stopNavigation);
    fireEvent.click(link, { ctrlKey: true });
    window.removeEventListener('click', stopNavigation);

    expect(window.location.pathname).toBe('/');
    expect(myStepHeading()).not.toBeInTheDocument();
  });
});

// --- The board (DECISION-CONTRACT 6.8, 6.9) ----------------------------------------------------

describe('App: the board', () => {
  const NOW = '2026-10-20T12:00:00.000Z';
  const medicines = draftOf(MEDICINES);
  const narrative = {
    journeyId: MEDICINES,
    text: 'The checklist is now part of the official map.',
    author: { kind: 'assistant' as const, client: 'claude-code' },
    writtenAt: NOW,
  };

  /** The app opened on a path, with a flow holding the medicines journey's board summary. */
  async function openAt(path: string, view: Partial<WorkspaceView> = {}) {
    window.history.replaceState(null, '', path);
    const store = createFakeStore(workspace, {
      flow: {
        status: 'ready',
        rev: 1,
        proposals: [],
        decisions: [],
        investigations: [],
        narratives: [narrative],
        gapLabels: [],
      },
      ...view,
    });
    const result = render(<App store={store} now={() => NOW} />);
    await flush();
    return { ...result, store, user: userEvent.setup() };
  }

  function boardHeading(): HTMLElement | null {
    return screen.queryByRole('heading', { level: 1, name: /Board$/ });
  }

  it('shows the board of the journey the URL names, from the store’s workspace and flow', async () => {
    for (const path of [`/board?journey=${MEDICINES}`, `/board/?journey=${MEDICINES}`]) {
      const { store, unmount } = await openAt(path);
      expect(boardHeading()).toHaveTextContent(`${medicines.journey.name} Board`);
      expect(screen.getByText(narrative.text)).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'Blueprint canvas' })).not.toBeInTheDocument();
      expect(document.title).toBe('Board · journeymapper');
      expect(store.calls.start).toBe(1);
      unmount();
    }
  });

  it('shows the first journey without one, or for one that isn’t there', async () => {
    const { unmount } = await openAt('/board');
    expect(boardHeading()).toHaveTextContent(`${draft.journey.name} Board`);
    unmount();
    await openAt('/board?journey=01M3TC5H00ZZZZZZZZZZZZZZZZ');
    expect(boardHeading()).toHaveTextContent(`${draft.journey.name} Board`);
  });

  it('says it is loading, can’t reach the server or has nothing to show, as the grid does', async () => {
    const loading = await openAt('/board', { state: null, status: 'loading' });
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    loading.unmount();

    const failed = await openAt('/board', { state: null, status: 'error', live: 'connecting' });
    expect(screen.getByRole('alert')).toHaveTextContent("Can't reach the local server.");
    failed.unmount();

    await openAt('/board', { state: emptyWorkspace() });
    expect(screen.getByRole('main')).toHaveTextContent('No services yet.');
  });

  it('puts the journey the select picks in the URL in place', async () => {
    const { user } = await openAt(`/board?journey=${FRAILTY}`);
    const push = vi.spyOn(window.history, 'pushState');
    const replace = vi.spyOn(window.history, 'replaceState');

    await user.selectOptions(screen.getByRole('combobox', { name: 'Journey' }), MEDICINES);

    expect(window.location.pathname).toBe('/board');
    expect(window.location.search).toBe(`?journey=${MEDICINES}`);
    expect(push).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledTimes(1);
    expect(boardHeading()).toHaveTextContent(`${medicines.journey.name} Board`);
  });

  it('removes the summary through the store, after asking', async () => {
    const { store, user } = await openAt(`/board?journey=${MEDICINES}`);

    await user.click(screen.getByRole('button', { name: 'Remove summary' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove summary' }),
    );
    await flush();

    expect(store.calls.clearNarrative).toStrictEqual([MEDICINES]);
    expect(
      screen.getByText('No summary yet. Ask Claude to write the board summary.'),
    ).toBeInTheDocument();
  });

  it('is linked from the grid’s top bar, for the focus journey, and goes there in place', async () => {
    window.history.replaceState(null, '', `/${urlAt(0)}`);
    const store = createFakeStore(workspace);
    render(<App store={store} now={() => NOW} />);
    await flush();
    const user = userEvent.setup();
    const link = () => within(screen.getByRole('banner')).getByRole('link', { name: 'Board' });
    expect(link()).toHaveAttribute('href', '/board');

    act(() => {
      window.history.pushState(null, '', `/${urlAt(1, { journey: MEDICINES })}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(link()).toHaveAttribute('href', `/board?journey=${MEDICINES}`);

    await user.click(link());
    await flush();

    expect(window.location.pathname).toBe('/board');
    expect(window.location.search).toBe(`?journey=${MEDICINES}`);
    expect(boardHeading()).toHaveTextContent(`${medicines.journey.name} Board`);
    // The same store, still running.
    expect(store.calls.start).toBe(1);
    expect(store.calls.stop).toBe(0);

    // And back to the grid with Working grid, in place, at the journey's level 1.
    await user.click(screen.getByRole('link', { name: 'Working grid' }));
    await flush();

    expect(window.location.pathname).toBe('/');
    expect(screen.getByRole('region', { name: 'Blueprint canvas' })).toBeInTheDocument();
    expect(window.location.search).toBe(urlAt(1, { journey: MEDICINES }));
    expect(store.calls.start).toBe(1);
  });

  it('follows Back from the grid to the board', async () => {
    const { user } = await openAt(`/board?journey=${MEDICINES}`);
    await user.click(screen.getByRole('link', { name: 'Working grid' }));
    await flush();
    expect(screen.getByRole('region', { name: 'Blueprint canvas' })).toBeInTheDocument();

    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(window.location.pathname).toBe('/board');
    });
    await flush();

    expect(boardHeading()).toHaveTextContent(`${medicines.journey.name} Board`);
  });
});
