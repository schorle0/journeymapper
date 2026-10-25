import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WorkspaceState } from '@journeymapper/model';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { App } from '../App';
import { createFakeStore } from '../shell/test-kit';
import type { FakeStore } from '../shell/test-kit';
import type { WorkspaceView } from '../state/workspace';
import { phoneCardId } from './PhoneView';
import { fakeWidth } from './test-media';
import type { FakeWidth } from './test-media';
import { IDS, PHONE_NOW, phoneUrl, phoneWorkspace } from './test-fixture';

// The blueprint on a phone in the working app (VISUAL-CONTRACT 7), with the fake store in place of
// the server: the shell shows the grid from 768 px and the phone's reading view below, both on one
// view state, so the URL, a reload and a wider window keep the place; the top bar's panels open
// over the phone view as sheets; and nothing on a phone edits the journey. jsdom does no layout,
// so every box is as wide as the window the test sets, and as tall as a phone.

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return {
    ...actual,
    fetchHistory: vi.fn(() => Promise.resolve({ ok: true, value: [] })),
    // No drawing is stored; with no worker in jsdom, scenes say they can't be drawn here.
    fetchRender: vi.fn(() => Promise.resolve({ ok: true, value: null })),
  };
});

const state = phoneWorkspace();

let browser: FakeWidth;
/** How wide every box measures: the window's width, as the test sets it. */
let boxWidth = 390;
let consoleError: MockInstance<typeof console.error>;

beforeEach(() => {
  browser = fakeWidth(390);
  boxWidth = 390;
  vi.stubGlobal('matchMedia', browser.matchMedia);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => {
    const box = { width: boxWidth, height: 800 };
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
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  const errors = consoleError.mock.calls.map((call) => String(call[0]));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
  document.title = 'journeymapper';
  expect(errors).toStrictEqual([]);
});

/** Lets promises settle and the renders after them run. */
async function flush(): Promise<void> {
  await act(async () => {
    for (let step = 0; step < 10; step += 1) {
      await Promise.resolve();
    }
  });
}

async function renderApp(
  url: string,
  options: { width?: number; view?: Partial<WorkspaceView>; state?: WorkspaceState } = {},
): Promise<{ store: FakeStore; user: ReturnType<typeof userEvent.setup> }> {
  setWidth(options.width ?? 390);
  window.history.replaceState(null, '', `/${url}`);
  const store = createFakeStore(options.state ?? state, options.view ?? {});
  const user = userEvent.setup();
  render(<App store={store} now={() => PHONE_NOW} />);
  await flush();
  return { store, user };
}

/** Makes the window this wide: the media queries answer, and boxes measure, at that width. */
function setWidth(width: number): void {
  boxWidth = width;
  browser.setWidth(width);
  window.dispatchEvent(new Event('resize'));
}

async function resize(width: number): Promise<void> {
  act(() => {
    setWidth(width);
  });
  await flush();
}

function stageTabs(): HTMLElement | null {
  return screen.queryByRole('tablist', { name: 'Stages' });
}

function canvas(): HTMLElement | null {
  return screen.queryByRole('region', { name: 'Blueprint canvas' });
}

function selectedTab(): string | null {
  return stageTabs()?.querySelector('[aria-selected="true"]')?.textContent ?? null;
}

function breadcrumbCurrent(): string {
  return (
    screen.getByRole('navigation', { name: 'Zoom levels' }).querySelector('[aria-current="page"]')
      ?.textContent ?? ''
  );
}

/** The current level's layer's camera, as the canvas places it. */
function layerTransform(): string {
  const layer = document.querySelector<HTMLElement>(
    '.jm-canvas__layer:not(.jm-canvas__layer--leaving)',
  );
  return layer?.style.transform ?? '';
}

describe('App on a phone: the switch at 768 px', () => {
  it('shows the phone view at 767 px and the grid at 768 px, on the same view', async () => {
    await renderApp(phoneUrl(2, { stage: IDS.support }), { width: 767 });
    expect(stageTabs()).not.toBeNull();
    expect(canvas()).toBeNull();
    expect(selectedTab()).toBe('Get support');
    expect(document.querySelector('.jm-app')).toHaveClass('jm-app--phone');

    await resize(768);
    expect(stageTabs()).toBeNull();
    expect(canvas()).not.toBeNull();
    expect(document.querySelector('.jm-app')).not.toHaveClass('jm-app--phone');
    expect(breadcrumbCurrent()).toBe('Get support');
    // The grid's own top bar and side panel are back.
    expect(screen.getByRole('button', { name: 'Undo' })).toBeVisible();
    expect(screen.getByRole('complementary', { name: 'Details' })).toBeVisible();

    await resize(767);
    expect(canvas()).toBeNull();
    expect(selectedTab()).toBe('Get support');
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(screen.queryByRole('complementary', { name: 'Details' })).toBeNull();
  });

  it('opens on the grid at 768 px and on the phone view at 320 px', async () => {
    await renderApp(phoneUrl(1), { width: 768 });
    expect(canvas()).not.toBeNull();
    cleanup();
    await renderApp(phoneUrl(1), { width: 320 });
    expect(canvas()).toBeNull();
    expect(selectedTab()).toBe('Access care');
  });
});

describe('App on a phone: the place in the URL', () => {
  it('moves the stage focus with a tab, so a reload and a wider window land on the same stage', async () => {
    const { user } = await renderApp(phoneUrl(1));
    // Opening at level 1 shows the first stage and leaves the URL as it was.
    expect(selectedTab()).toBe('Access care');
    expect(window.location.search).toBe(phoneUrl(1));

    await user.click(screen.getByRole('tab', { name: 'Get support' }));
    expect(window.location.search).toBe(phoneUrl(2, { stage: IDS.support }));
    // Choosing a stage is a step back to: a new history entry.
    expect(window.history.length).toBeGreaterThan(1);

    // A reload.
    cleanup();
    await renderApp(window.location.search);
    expect(selectedTab()).toBe('Get support');
    expect(window.location.search).toBe(phoneUrl(2, { stage: IDS.support }));

    // A wider window: the grid at level 2 of the same stage, fitted to its canvas as it would
    // open there.
    await resize(1000);
    expect(breadcrumbCurrent()).toBe('Get support');
    expect(window.location.search).toBe(phoneUrl(2, { stage: IDS.support }));
    const widened = layerTransform();
    cleanup();
    await renderApp(phoneUrl(2, { stage: IDS.support }), { width: 1000 });
    expect(layerTransform()).toBe(widened);
    expect(widened).not.toBe('');
  });

  it('opens a step’s sheet as level 3 of the step, from its card or a link, and closes to level 2', async () => {
    const { user } = await renderApp(phoneUrl(2, { stage: IDS.access }));
    await user.click(screen.getByRole('button', { name: /^Action: Visit the same day/ }));
    expect(window.location.search).toBe(phoneUrl(3, { stage: IDS.access, element: IDS.visit }));
    const sheet = screen.getByRole('dialog', { name: 'Visit the same day' });
    expect(within(sheet).getByText('Edit on a larger screen.')).toBeVisible();
    expect(within(sheet).getByRole('heading', { level: 2 })).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.search).toBe(phoneUrl(2, { stage: IDS.access }));
    expect(document.getElementById(phoneCardId(IDS.visit))).toHaveFocus();

    // A link to a step opens its sheet; a wider window shows its card expanded.
    cleanup();
    await renderApp(phoneUrl(3, { stage: IDS.access, element: IDS.urgent }));
    expect(screen.getByRole('dialog', { name: 'Decide how urgent it is' })).toBeVisible();
    await resize(1000);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(breadcrumbCurrent()).toBe('Decide how urgent it is');
  });
});

describe('App on a phone: the menu’s panels', () => {
  it('open over the view as full-width sheets, and close back to the menu', async () => {
    const { user } = await renderApp(phoneUrl(2, { stage: IDS.access }));
    const menu = screen.getByRole('button', { name: 'Menu' });

    for (const [item, name] of [
      [/^Suggestions/, 'Suggestions'],
      [/^Branches/, 'Branches'],
      [/^Decisions/, 'Decisions'],
      [/^Audit/, 'Audit'],
    ] as const) {
      await user.click(menu);
      await user.click(screen.getByRole('button', { name: item }));
      const sheet = screen.getByRole('dialog', { name });
      expect(sheet).toHaveClass('jm-panel-sheet');
      // The shell's own panel, with focus on its heading as beside the grid.
      expect(within(sheet).getByRole('complementary')).toBeVisible();
      expect(within(sheet).getAllByRole('heading', { level: 2 })[0]).toHaveFocus();
      expect(document.querySelector('.jm-phone__page')).toHaveAttribute('inert');
      // The menu's button says the panel is open no more once it has closed.
      await user.click(within(sheet).getByRole('button', { name: 'Close' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(menu).toHaveFocus();
      expect(document.querySelector('.jm-phone__page')).not.toHaveAttribute('inert');
    }
  });

  it('close on Esc too, even the panels that don’t close on it themselves', async () => {
    const { user } = await renderApp(phoneUrl(2, { stage: IDS.access }));
    const menu = screen.getByRole('button', { name: 'Menu' });
    await user.click(menu);
    await user.click(screen.getByRole('button', { name: /^Suggestions/ }));
    expect(screen.getByRole('dialog', { name: 'Suggestions' })).toBeVisible();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(menu).toHaveFocus();

    await user.click(menu);
    await user.click(screen.getByRole('button', { name: /^Audit/ }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(menu).toHaveFocus();
  });

  it('shows the counts the top bar shows, Audit’s among them', async () => {
    const { user } = await renderApp(phoneUrl(2, { stage: IDS.access }));
    await user.click(screen.getByRole('button', { name: 'Menu' }));
    // The fixture's journey has three findings of the first two tiers: an owner missing, a
    // decision with no evidence and a step at risk.
    expect(screen.getByRole('button', { name: /^Audit/ })).toHaveAccessibleName(
      'Audit, 3 to fix first',
    );
    expect(screen.getByRole('link', { name: 'Board' })).toHaveAttribute(
      'href',
      `/board?journey=${IDS.journey}`,
    );
  });
});

describe('App on a phone: reading, not editing', () => {
  it('leaves Ctrl + Z alone on a phone, and undoes on the grid', async () => {
    const view: Partial<WorkspaceView> = {
      undo: { [IDS.journey]: { canUndo: true, canRedo: true } },
    };
    const { store } = await renderApp(phoneUrl(2, { stage: IDS.access }), { view });
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: 'y', ctrlKey: true });
    await flush();
    expect(store.calls.undo).toStrictEqual([]);
    expect(store.calls.redo).toStrictEqual([]);

    await resize(1000);
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    await flush();
    expect(store.calls.undo).toStrictEqual([IDS.journey]);
  });

  it('has nothing to type in on the phone view', async () => {
    await renderApp(phoneUrl(2, { stage: IDS.access }));
    expect(screen.queryAllByRole('textbox')).toStrictEqual([]);
    expect(screen.queryAllByRole('combobox')).toStrictEqual([]);
  });
});
