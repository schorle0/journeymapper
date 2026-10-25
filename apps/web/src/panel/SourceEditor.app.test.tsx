import { applyAll, encodeUlid, LOCAL_USER } from '@journeymapper/model';
import type { Command, Id, Source, WorkspaceState } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { App } from '../App';
import { fetchHistory } from '../api/client';
import type { ApiResult, WriteResponse } from '../api/types';
import { entityDomId } from '../canvas';
import { createFakeStore, failure } from '../shell/test-kit';
import type { FakeStore } from '../shell/test-kit';
import { suggestionOf } from '../suggestions/test-kit';
import { SEED_NOW, seedWorkspace } from '../test/seed-state';
import { journeyOf, removeSourcesCommands, withCommands } from './test-kit';

// A step's sources in the working app (CONTEXT-CONTRACT 2.7), on the frailty demo with the fake
// store in place of the server: the panel's actions go through the shell's own store path as one
// command each, Ctrl+Z and Ctrl+Shift+Z undo and redo them as the server's log does, the level 3
// card lists the sources read-only, and a suggestion's preview, which is read-only, offers no way
// to change them. The seed gives "Decide if they are ready to go home" a source of its own, so the
// tests take it off first and add the two they use. jsdom does no layout, so the canvas area is
// given a size.

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return {
    ...actual,
    fetchHistory: vi.fn(() => Promise.resolve({ ok: true, value: [] })),
  };
});

const seeded = seedWorkspace(SEED_NOW);
const SERVICE = Object.keys(seeded.services)[0] ?? '';
const FRAILTY = seedId('journey.frailty');
const READY = seedId('element.decide-if-they-are-ready-to-go-home');
const readyElement = journeyOf(seeded, FRAILTY).draft.elements[READY];
if (readyElement === undefined) throw new Error('Expected "Decide if they are ready to go home".');
const READY_TITLE = readyElement.title;
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

function sourceId(n: number): Id {
  const random = new Uint8Array(10);
  random[9] = n;
  return encodeUlid(7_000, random);
}

const policy: Source = {
  id: sourceId(1),
  label: 'Discharge policy',
  url: 'https://example.org/sharepoint/discharge-policy',
  system: 'SharePoint',
  freshness: { verifiedAt: '2026-10-07T09:00:00.000Z', verifiedBy: LOCAL_USER },
};
const agreement: Source = {
  id: sourceId(2),
  label: 'Information-sharing agreement',
  url: 'Shared care record > Governance > Agreement v3',
  freshness: {
    verifiedAt: '2026-05-01T12:00:00.000Z',
    verifiedBy: { kind: 'assistant', client: 'claude-code' },
  },
};
const sourced = withCommands(seeded, FRAILTY, [
  ...removeSourcesCommands(journeyOf(seeded, FRAILTY).draft, READY),
  { type: 'addSource', elementId: READY, source: policy },
  { type: 'addSource', elementId: READY, source: agreement },
]);

/** Level 3 on "Decide if they are ready to go home", as `formatUrl` writes it. */
const LEVEL_3 =
  `?level=3&service=${SERVICE}&journey=${FRAILTY}` +
  `&stage=${readyElement.stageId}&element=${READY}`;

// --- Rendering ---------------------------------------------------------------------------------

const AREA = { width: 1000, height: 700 };

async function flush(): Promise<void> {
  await act(async () => {
    for (let step = 0; step < 10; step += 1) {
      await Promise.resolve();
    }
  });
}

/**
 * Gives the fake store the server's undo and redo for the journey's writes: each send records the
 * inverse the model gives, undo applies the last one and redo applies the commands again.
 */
function withHistory(store: FakeStore): void {
  type Entry = { commands: Command[]; inverse: Command[] };
  const done: Entry[] = [];
  const undone: Entry[] = [];

  /** Applies the commands to the journey's draft: the inverse, or the model's refusal. */
  function applied(journeyId: Id, commands: Command[]): Command[] | ApiResult<WriteResponse> {
    const state = store.get().state;
    const result =
      state === null ? null : applyAll(journeyOf(state, journeyId).draft, commands, LOCAL_USER);
    if (state === null || result === null) {
      return failure('There is no workspace.');
    }
    if (!result.ok) {
      return failure(result.error.message, result.error.code);
    }
    store.set({ state: withCommands(state, journeyId, commands) });
    return result.inverse;
  }

  /** Moves the seq on and keeps the journey's undo state, from the stacks as they are now. */
  function written(journeyId: Id, kind: WriteResponse['kind']): ApiResult<WriteResponse> {
    const seq = store.get().seq + 1;
    const undo = { canUndo: done.length > 0, canRedo: undone.length > 0 };
    store.set({ seq, undo: { ...store.get().undo, [journeyId]: undo } });
    return { ok: true, value: { seq, journeyId, kind, events: [], undo } };
  }

  store.answerSend = (journeyId, commands) => {
    if (journeyId === null) return failure('Only journey writes here.');
    const blueprint = commands as Command[];
    const inverse = applied(journeyId, blueprint);
    if (!Array.isArray(inverse)) return inverse;
    done.push({ commands: blueprint, inverse });
    undone.length = 0;
    return written(journeyId, 'do');
  };
  store.answerUndo = (journeyId) => {
    const entry = done.at(-1);
    if (entry === undefined || journeyId === null) return failure('There is nothing to undo.');
    const inverse = applied(journeyId, entry.inverse);
    if (!Array.isArray(inverse)) return inverse;
    undone.push(entry);
    done.pop();
    return written(journeyId, 'undo');
  };
  store.answerRedo = (journeyId) => {
    const entry = undone.at(-1);
    if (entry === undefined || journeyId === null) return failure('There is nothing to redo.');
    const inverse = applied(journeyId, entry.commands);
    if (!Array.isArray(inverse)) return inverse;
    done.push(entry);
    undone.pop();
    return written(journeyId, 'redo');
  };
}

async function renderApp(
  url: string,
  state: WorkspaceState = sourced,
  view: Parameters<typeof createFakeStore>[1] = {},
) {
  window.history.replaceState(null, '', `/${url}`);
  const store = createFakeStore(state, view);
  withHistory(store);
  const user = userEvent.setup();
  render(<App store={store} now={() => SEED_NOW} />);
  await flush();
  return { store, user };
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
});
afterEach(() => {
  cleanup();
  const errors = consoleError.mock.calls.map((call) => String(call[0]));
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
  document.title = 'journeymapper';
  expect(errors).toStrictEqual([]);
});

// --- Queries -----------------------------------------------------------------------------------

const details = () => screen.getByRole('complementary', { name: 'Details' });
const panelSources = () => within(details()).getByRole('region', { name: 'Sources' });
const panelNames = () =>
  Array.from(panelSources().querySelectorAll('.jm-source__name')).map((name) => name.textContent);
/** The level 3 card's body, where the canvas draws the element's details. */
const cardBody = () => screen.getByRole('region', { name: `Details of ${READY_TITLE}` });
const cardNames = () =>
  Array.from(cardBody().querySelectorAll('.jm-source__name')).map((name) => name.textContent);

function press(key: string, modifiers: { ctrlKey?: boolean; shiftKey?: boolean } = {}): void {
  fireEvent.keyDown(document.activeElement ?? document.body, { key, ...modifiers });
}

// --- The store path, undo and redo ------------------------------------------------------------

describe('Sources in the app: the store path, undo and redo', () => {
  it('shows the sources in the panel and, read-only, on the level 3 card', async () => {
    await renderApp(LEVEL_3);

    expect(panelNames()).toStrictEqual([
      'Discharge policy',
      'Information-sharing agreement Shared care record > Governance > Agreement v3',
    ]);
    expect(cardNames()).toStrictEqual(panelNames());
    expect(within(cardBody()).getByText('Not verified for 90 days')).toBeInTheDocument();
    expect(within(cardBody()).getByRole('link', { name: 'Discharge policy' })).toHaveAttribute(
      'href',
      policy.url,
    );
    expect(
      within(cardBody()).queryByRole('button', { name: /source|checked|Edit|Remove/ }),
    ).toBeNull();
  });

  it('adds a source as one command to the journey, and Ctrl+Z and Ctrl+Shift+Z undo and redo it', async () => {
    const { store, user } = await renderApp(LEVEL_3);

    await user.click(within(details()).getByRole('button', { name: 'Add source' }));
    await user.type(within(details()).getByRole('textbox', { name: 'Label' }), 'Ward checklist');
    await user.click(
      within(within(details()).getByRole('form', { name: 'Add source' })).getByRole('button', {
        name: 'Add source',
      }),
    );
    await flush();

    // A fresh id from the shell's own `newId`.
    const sent = store.calls.send[0]?.commands[0];
    const newId = sent?.type === 'addSource' ? sent.source.id : '';
    expect(newId).toMatch(ULID);
    expect(store.calls.send).toStrictEqual([
      {
        journeyId: FRAILTY,
        commands: [
          {
            type: 'addSource',
            elementId: READY,
            source: {
              id: newId,
              label: 'Ward checklist',
              freshness: { verifiedAt: SEED_NOW, verifiedBy: LOCAL_USER },
            },
          },
        ],
      },
    ]);
    expect(panelNames().at(-1)).toBe('Ward checklist');
    expect(cardNames().at(-1)).toBe('Ward checklist');
    const add = within(details()).getByRole('button', { name: 'Add source' });
    expect(add).toHaveFocus();

    // Undo, from the button the focus is on (no text field).
    press('z', { ctrlKey: true });
    await flush();
    expect(store.calls.undo).toStrictEqual([FRAILTY]);
    expect(panelNames()).toHaveLength(2);
    expect(cardNames()).toHaveLength(2);

    press('Z', { ctrlKey: true, shiftKey: true });
    await flush();
    expect(store.calls.redo).toStrictEqual([FRAILTY]);
    expect(panelNames().at(-1)).toBe('Ward checklist');
  });

  it('checks, edits and removes through the store, each undone by the top bar’s Undo', async () => {
    const { store, user } = await renderApp(LEVEL_3);
    const undo = () => screen.getByRole('button', { name: 'Undo' });

    await user.click(
      within(details()).getByRole('button', {
        name: 'Mark as checked: Information-sharing agreement',
      }),
    );
    await flush();
    expect(within(panelSources()).queryByText('Not verified for 90 days')).toBeNull();
    await user.click(undo());
    await flush();
    expect(within(panelSources()).getByText('Not verified for 90 days')).toBeInTheDocument();

    await user.click(within(details()).getByRole('button', { name: 'More for Discharge policy' }));
    await user.click(within(details()).getByRole('menuitem', { name: 'Edit: Discharge policy' }));
    const label = within(details()).getByRole('textbox', { name: 'Label' });
    await user.clear(label);
    await user.type(label, 'Discharge policy v4{Enter}');
    await flush();
    expect(panelNames()[0]).toBe('Discharge policy v4');
    await user.click(undo());
    await flush();
    expect(panelNames()[0]).toBe('Discharge policy');

    await user.click(within(details()).getByRole('button', { name: 'More for Discharge policy' }));
    await user.click(within(details()).getByRole('menuitem', { name: 'Remove: Discharge policy' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove source' }),
    );
    await flush();
    expect(panelNames()).toHaveLength(1);
    await user.click(undo());
    await flush();
    expect(panelNames()[0]).toBe('Discharge policy');

    // One command per action, each to the journey, in the order done.
    expect(
      store.calls.send.map(({ journeyId, commands }) => [
        journeyId,
        commands.map((command) => command.type),
      ]),
    ).toStrictEqual([
      [FRAILTY, ['updateSource']],
      [FRAILTY, ['updateSource']],
      [FRAILTY, ['removeSource']],
    ]);
    expect(store.calls.undo).toStrictEqual([FRAILTY, FRAILTY, FRAILTY]);
  });
});

// --- Read-only: a suggestion's preview ----------------------------------------------------------

describe('Sources in the app: a read-only preview', () => {
  const ward: Source = {
    id: sourceId(3),
    label: 'Ward checklist',
    freshness: { verifiedAt: SEED_NOW, verifiedBy: { kind: 'assistant', client: 'claude-code' } },
  };
  const suggestion = suggestionOf(
    journeyOf(sourced, FRAILTY).draft,
    [{ type: 'addSource', elementId: READY, source: ward }],
    { id: sourceId(4), journeyId: FRAILTY, target: { kind: 'draft' } },
  );

  it('offers no way to change a source, and the card lists them read-only', async () => {
    const { user } = await renderApp(LEVEL_3, sourced, {
      suggestions: { status: 'ready', rev: 1, pending: [suggestion] },
    });
    // Before the preview, the panel offers the actions.
    expect(within(details()).getByRole('button', { name: 'Add source' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Suggestions/ }));
    await user.click(
      within(screen.getByRole('complementary', { name: 'Suggestions' })).getByRole('button', {
        name: /Frailty pathway/,
      }),
    );
    await flush();
    const canvas = screen.getByRole('region', { name: 'Blueprint canvas' });
    expect(canvas).toHaveAttribute('data-readonly', 'true');

    // Into the step in the preview: Enter on its card zooms in, level by level.
    const card = () => document.getElementById(entityDomId({ kind: 'element', elementId: READY }));
    for (let level = 0; level < 2 && !card()?.classList.contains('jm-card--expanded'); level += 1) {
      act(() => {
        card()?.focus();
      });
      press('Enter');
      await flush();
    }
    expect(card()).toHaveClass('jm-card--expanded');

    // The preview's card lists the suggested source with the others, and nothing to press.
    expect(cardNames()).toStrictEqual([
      'Discharge policy',
      'Information-sharing agreement Shared care record > Governance > Agreement v3',
      'Ward checklist',
    ]);
    expect(within(cardBody()).queryAllByRole('button')).toHaveLength(0);
    expect(within(cardBody()).queryByRole('textbox')).toBeNull();
    // Nowhere on the page is there a way to change a source.
    expect(screen.queryByRole('complementary', { name: 'Details' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add source' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^(Mark as checked: |More for )/ })).toBeNull();
  });
});
