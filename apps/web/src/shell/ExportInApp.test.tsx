import { journeyMermaid } from '@journeymapper/exports';
import { applyToWorkspace, LOCAL_USER, officialVersion } from '@journeymapper/model';
import type { Id, JourneySnapshot, WorkspaceState } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { App } from '../App';
import { fetchBackup, fetchHistory } from '../api/client';
import type { ApiResult, Backup } from '../api/types';
import { buildJourneySvg, downloadBlob, loadFontCss, svgToPng } from '../export';
import { SEED_NOW, seedWorkspace } from '../test/seed-state';
import { createFakeStore } from './test-kit';

// The top bar's Export menu in the app (PACKAGING-CONTRACT 3.5 and 4.3, B82): one `Export` button
// that opens a panel with the four items in order, `Export as Mermaid` saving the focus journey's
// draft as text, and `Back up everything (JSON)` fetching the whole database from the server and
// saving it, in the panel with no journey open too. The server's call, the SVG and PNG work and
// the download are faked; the Mermaid text, the file names and the menu are real. The disclosure's
// own behaviour is in ExportMenu.test.tsx; the SVG and the PNG have their own tests in
// App.test.tsx.

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return {
    ...actual,
    fetchHistory: vi.fn(() => Promise.resolve({ ok: true, value: [] })),
    fetchBackup: vi.fn(),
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

// The package's own function is watched, and called through, so a test can make it fail once and
// can tell what it was given. What a file should hold is worked out with the real one.
vi.mock('@journeymapper/exports', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@journeymapper/exports')>();
  return { ...actual, journeyMermaid: vi.fn(actual.journeyMermaid) };
});
const { journeyMermaid: realJourneyMermaid } =
  await vi.importActual<typeof import('@journeymapper/exports')>('@journeymapper/exports');

// --- The seed and the backup --------------------------------------------------------------------

const workspace = seedWorkspace(SEED_NOW);
const SERVICE = Object.keys(workspace.services)[0] ?? '';
const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');

function draftOf(state: WorkspaceState, journeyId: Id): JourneySnapshot {
  const journey = state.journeys[journeyId];
  if (journey === undefined) throw new Error(`Expected the journey ${journeyId}.`);
  return journey.draft;
}

function stageIdNamed(snapshot: JourneySnapshot, name: string): Id {
  const found = Object.values(snapshot.stages).find((stage) => stage.name === name);
  if (found === undefined) throw new Error(`Expected the stage ${name}.`);
  return found.id;
}

/** The frailty journey with its draft changed after version 1 was released, so the two differ. */
function withEditedDraft(): { state: WorkspaceState; official: JourneySnapshot } {
  const renamed = applyToWorkspace(
    workspace,
    FRAILTY,
    [
      {
        type: 'renameStage',
        stageId: stageIdNamed(draftOf(workspace, FRAILTY), 'Access care'),
        name: 'Arrival',
      },
    ],
    LOCAL_USER,
  );
  if (!renamed.ok) throw new Error(renamed.error.message);
  const official = officialVersion(renamed.state, FRAILTY)?.snapshot;
  if (official === undefined) throw new Error('Expected the frailty journey to have a version.');
  return { state: renamed.state, official };
}

/** A date that no clock reading will ever equal, so a name from the clock can't pass. */
const WRITTEN_AT = '2024-02-29T23:59:59.000Z';
const BACKUP: Backup = {
  format: 'journeymapper-backup',
  formatVersion: 2,
  schemaVersion: 7,
  exportedAt: WRITTEN_AT,
  tables: {
    meta: [{ key: 'schema_version', value: '7' }],
    command_log: [
      {
        seq: 1,
        journey_id: FRAILTY,
        actor: { kind: 'person', userId: 'local' },
        commands: [{ type: 'renameStage', stageId: 'S1', name: 'Arrival' }],
        inverse: null,
      },
    ],
    services: [],
    // M8: each image's bytes in base64.
    pictures: [
      {
        id: '0123456789abcdef'.repeat(4),
        mime: 'image/png',
        bytes: 'iVBORw0KGgoBAgP/',
        created_at: '2026-10-25T09:00:00.000Z',
      },
    ],
  },
};
const BACKUP_NAME = 'journeymapper-backup-2024-02-29.json';
const BACKUP_TEXT = `${JSON.stringify(BACKUP, null, 2)}\n`;
const NETWORK_MESSAGE = "Can't reach the local server. Start it with pnpm start.";
const BAD_RESPONSE_MESSAGE = "The local server sent a response the app can't read.";

function backedUp(backup: Backup = BACKUP): ApiResult<Backup> {
  return { ok: true, value: backup };
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const SVG = 'Export as SVG';
const PNG = 'Export as PNG';
const MERMAID = 'Export as Mermaid';
const BACKUP_ITEM = 'Back up everything (JSON)';
const ALL_ITEMS = [SVG, PNG, MERMAID, BACKUP_ITEM];

// --- Rendering ----------------------------------------------------------------------------------

/** The size jsdom gives the canvas area and the canvas, which otherwise measure 0 by 0. */
const AREA = { width: 1000, height: 700 };

/** The query string for a level and the focus journey, as `formatUrl` writes it. */
function urlAt(level: 0 | 1 | 2 | 3, journey: Id = FRAILTY): string {
  const parts = [`level=${level}`, `service=${SERVICE}`];
  if (level >= 1) parts.push(`journey=${journey}`);
  if (level >= 2) {
    parts.push(`stage=${stageIdNamed(draftOf(workspace, journey), 'Access care')}`);
  }
  if (level >= 3) {
    const element = Object.values(draftOf(workspace, journey).elements)[0];
    parts.push(`element=${element?.id ?? ''}`);
  }
  return `?${parts.join('&')}`;
}

/** Lets promises settle and the renders after them run. */
async function flush(): Promise<void> {
  await act(async () => {
    for (let step = 0; step < 10; step += 1) {
      await Promise.resolve();
    }
  });
}

async function renderApp(options: { url: string; state?: WorkspaceState }) {
  window.history.replaceState(null, '', `/${options.url}`);
  const store = createFakeStore(options.state ?? workspace);
  const user = userEvent.setup();
  render(<App store={store} />);
  await flush();
  return { user, store };
}

function menuButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Export' });
}

/** The panel the Export button controls, while it is open. */
function panel(): HTMLElement {
  const found = document.getElementById(menuButton().getAttribute('aria-controls') ?? '');
  if (found === null) throw new Error('Expected the Export menu to be open.');
  return found;
}

/** Opens the Export menu, unless it is open already. */
async function openMenu(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  if (menuButton().getAttribute('aria-expanded') !== 'true') {
    await user.click(menuButton());
  }
}

/** An item of the open panel. */
function item(name: string): HTMLElement {
  return within(panel()).getByRole('button', { name });
}

/** Chooses an item: opens the Export menu if it is closed, then clicks the item. */
async function choose(user: ReturnType<typeof userEvent.setup>, name: string): Promise<void> {
  await openMenu(user);
  await user.click(item(name));
}

/** The buttons of the open panel, in order, by their text. */
function menuItems(): string[] {
  return within(panel())
    .getAllByRole('button')
    .map((button) => button.textContent);
}

function statusArea(): HTMLElement {
  const area = document.querySelector<HTMLElement>('.jm-status');
  if (area === null) throw new Error('Expected the status area.');
  return area;
}

function focusOn(element: HTMLElement): void {
  act(() => {
    element.focus();
  });
}

/** The file the nth call of `downloadBlob` saved: its name, its type and its text. */
async function saved(nth = 0): Promise<{ name: string; type: string; text: string }> {
  const [blob, name] = vi.mocked(downloadBlob).mock.calls[nth] ?? [];
  if (blob === undefined || name === undefined) throw new Error(`Expected download ${nth + 1}.`);
  return { name, type: blob.type, text: await blob.text() };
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
  vi.mocked(fetchBackup).mockImplementation(() => Promise.resolve(backedUp()));
  vi.mocked(buildJourneySvg).mockImplementation(() => '<svg width="10" height="10"></svg>');
  vi.mocked(loadFontCss).mockImplementation(() => Promise.resolve('@font-face{}'));
  vi.mocked(svgToPng).mockImplementation(() =>
    Promise.resolve(new Blob(['png'], { type: 'image/png' })),
  );
  vi.mocked(downloadBlob).mockImplementation(() => undefined);
  vi.mocked(journeyMermaid).mockImplementation(realJourneyMermaid);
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

// --- The menu -----------------------------------------------------------------------------------

describe('The Export menu in the app: what it offers', () => {
  it.each([0, 1, 2, 3] as const)(
    'is one button in the top bar at level %i, closed to begin with, just after Audit',
    async (level) => {
      await renderApp({ url: urlAt(level) });

      expect(menuButton()).toHaveAttribute('aria-expanded', 'false');
      expect(menuButton()).not.toHaveAttribute('aria-controls');
      // Round 4's order (VISUAL-CONTRACT 5.3): undo and redo, the four panels, then Export.
      const names = within(screen.getByRole('banner'))
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label') ?? button.textContent);
      const at = names.indexOf('Export');
      expect(names[at - 1]).toMatch(/^Audit/);
      // The breadcrumb's buttons come first, then undo and redo.
      const undo = names.indexOf('Undo');
      expect(names.slice(undo, undo + 3)).toStrictEqual(['Undo', 'Redo', names[undo + 2]]);
      expect(names[undo + 2]).toMatch(/^Suggestions/);
      // Nothing of the menu but its button is in the bar until it is opened.
      for (const name of ALL_ITEMS) {
        expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
      }
    },
  );

  it.each([1, 2, 3] as const)(
    'has the four items, in order, with a journey open at level %i',
    async (level) => {
      const { user } = await renderApp({ url: urlAt(level) });

      await openMenu(user);

      expect(menuItems()).toStrictEqual(ALL_ITEMS);
      for (const name of ALL_ITEMS) {
        expect(item(name)).toHaveAccessibleName(name);
        expect(item(name)).not.toHaveAttribute('aria-disabled');
      }
    },
  );

  it('has only the backup item when no journey is open, with the journey’s items gone', async () => {
    const { user } = await renderApp({ url: urlAt(0) });

    await openMenu(user);

    expect(menuItems()).toStrictEqual([BACKUP_ITEM]);
    expect(screen.queryByRole('button', { name: SVG })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: PNG })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: MERMAID })).not.toBeInTheDocument();
  });

  it('gains and loses the journey’s items as a journey is opened and left', async () => {
    const { user } = await renderApp({ url: urlAt(1) });
    await openMenu(user);
    expect(menuItems()).toStrictEqual(ALL_ITEMS);
    await user.keyboard('{Escape}');

    await user.click(
      within(screen.getByRole('navigation', { name: 'Zoom levels' })).getAllByRole('button')[0] ??
        document.body,
    );
    await flush();
    await openMenu(user);

    expect(window.location.search).toContain('level=0');
    expect(menuItems()).toStrictEqual([BACKUP_ITEM]);
  });
});

// --- Export as Mermaid --------------------------------------------------------------------------

describe('Export as Mermaid', () => {
  it('saves the Mermaid diagram of the focus journey’s draft, named for the journey', async () => {
    const { user } = await renderApp({ url: urlAt(2) });

    await choose(user, MERMAID);
    await flush();

    expect(downloadBlob).toHaveBeenCalledTimes(1);
    expect(await saved()).toStrictEqual({
      name: 'frailty-pathway-end-to-end-demo.mmd',
      type: 'text/vnd.mermaid;charset=utf-8',
      text: realJourneyMermaid(draftOf(workspace, FRAILTY)),
    });
  });

  it('gives the diagram the first line and the flowchart of the contract, with no id in it', async () => {
    const { user } = await renderApp({ url: urlAt(1) });

    await choose(user, MERMAID);
    await flush();

    const { text } = await saved();
    const name = draftOf(workspace, FRAILTY).journey.name;
    expect(text.startsWith(`%% ${name}, from journeymapper\nflowchart LR\n`)).toBe(true);
    expect(text.endsWith('\n')).toBe(true);
    expect(text).not.toContain(FRAILTY);
  });

  it('draws the journey in focus: the other journey gives its own name and diagram', async () => {
    const { user } = await renderApp({ url: urlAt(1, MEDICINES) });

    await choose(user, MERMAID);
    await flush();

    const file = await saved();
    expect(file.name).toBe('medication-reconciliation-demo.mmd');
    expect(file.text).toBe(realJourneyMermaid(draftOf(workspace, MEDICINES)));
    expect(file.text).not.toBe(realJourneyMermaid(draftOf(workspace, FRAILTY)));
  });

  it('draws the draft, not the official version, when they differ', async () => {
    const { state, official } = withEditedDraft();
    const draft = draftOf(state, FRAILTY);
    // The edit shows in the diagram, so the test can tell the two apart.
    expect(realJourneyMermaid(draft)).not.toBe(realJourneyMermaid(official));
    expect(realJourneyMermaid(draft)).toContain('"Arrival"');
    expect(realJourneyMermaid(official)).not.toContain('"Arrival"');
    const { user } = await renderApp({ url: urlAt(1), state });

    await choose(user, MERMAID);
    await flush();

    expect(vi.mocked(journeyMermaid)).toHaveBeenCalledExactlyOnceWith(draft);
    expect((await saved()).text).toBe(realJourneyMermaid(draft));
  });

  it('needs neither the fonts nor a drawing, and asks the server for nothing', async () => {
    const { user } = await renderApp({ url: urlAt(1) });

    await choose(user, MERMAID);
    await flush();

    expect(loadFontCss).not.toHaveBeenCalled();
    expect(buildJourneySvg).not.toHaveBeenCalled();
    expect(svgToPng).not.toHaveBeenCalled();
    expect(fetchBackup).not.toHaveBeenCalled();
  });

  it('shows a failure in the status area, saves nothing, and works again next time', async () => {
    const { user } = await renderApp({ url: urlAt(1) });
    vi.mocked(journeyMermaid).mockImplementationOnce(() => {
      throw new Error('The diagram could not be written.');
    });

    await choose(user, MERMAID);
    await flush();

    expect(statusArea()).toHaveTextContent('The diagram could not be written.');
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(menuButton()).toHaveFocus();

    await choose(user, MERMAID);
    await flush();

    expect(downloadBlob).toHaveBeenCalledTimes(1);
  });

  it('shows the browser’s failure to save in the status area too', async () => {
    const { user } = await renderApp({ url: urlAt(1) });
    vi.mocked(downloadBlob).mockImplementationOnce(() => {
      throw new Error('The browser would not save the file.');
    });

    await choose(user, MERMAID);
    await flush();

    expect(statusArea()).toHaveTextContent('The browser would not save the file.');
  });

  it('waits with the other journey exports while one is being made', async () => {
    const png = deferred<Blob>();
    vi.mocked(svgToPng).mockReturnValueOnce(png.promise);
    const { user } = await renderApp({ url: urlAt(1) });

    await choose(user, PNG);
    await flush();
    await openMenu(user);
    for (const name of [SVG, PNG, MERMAID]) {
      expect(item(name)).toHaveAttribute('aria-disabled', 'true');
    }
    expect(item(BACKUP_ITEM)).not.toHaveAttribute('aria-disabled');
    await user.click(item(MERMAID));
    await flush();
    expect(downloadBlob).not.toHaveBeenCalled();

    await act(async () => {
      png.resolve(new Blob(['png'], { type: 'image/png' }));
      await png.promise;
    });
    await flush();
    expect(downloadBlob).toHaveBeenCalledTimes(1);
    expect(item(MERMAID)).not.toHaveAttribute('aria-disabled');

    await choose(user, MERMAID);
    await flush();
    expect(downloadBlob).toHaveBeenCalledTimes(2);
    expect((await saved(1)).name).toBe('frailty-pathway-end-to-end-demo.mmd');
  });
});

// --- Back up everything -------------------------------------------------------------------------

describe('Back up everything (JSON)', () => {
  it.each([0, 1, 3] as const)(
    'fetches the backup and saves it as pretty JSON under the date it was written, at level %i',
    async (level) => {
      const { user } = await renderApp({ url: urlAt(level) });

      await choose(user, BACKUP_ITEM);
      await flush();

      expect(fetchBackup).toHaveBeenCalledExactlyOnceWith();
      expect(downloadBlob).toHaveBeenCalledTimes(1);
      const file = await saved();
      expect(file).toStrictEqual({
        name: BACKUP_NAME,
        type: 'application/json;charset=utf-8',
        text: BACKUP_TEXT,
      });
      // Two-space indentation and a final newline, and the same document once read back.
      expect(file.text).toMatch(/^\{\n {2}"format": "journeymapper-backup",\n/);
      expect(file.text.endsWith('}\n')).toBe(true);
      expect(JSON.parse(file.text)).toStrictEqual(BACKUP);
    },
  );

  it('names the file from the backup’s own date in UTC, not from the clock', async () => {
    vi.mocked(fetchBackup).mockResolvedValueOnce(
      backedUp({ ...BACKUP, exportedAt: '2026-10-22T01:30:00+02:00' }),
    );
    const { user } = await renderApp({ url: urlAt(0) });

    await choose(user, BACKUP_ITEM);
    await flush();

    expect((await saved()).name).toBe('journeymapper-backup-2026-10-21.json');
  });

  it('makes no other request, and no file but the backup', async () => {
    const { user } = await renderApp({ url: urlAt(1) });

    await choose(user, BACKUP_ITEM);
    await flush();

    expect(downloadBlob).toHaveBeenCalledTimes(1);
    expect(journeyMermaid).not.toHaveBeenCalled();
    expect(buildJourneySvg).not.toHaveBeenCalled();
    expect(loadFontCss).not.toHaveBeenCalled();
  });

  it('can’t be pressed twice while it is being fetched, and works again afterwards', async () => {
    const answer = deferred<ApiResult<Backup>>();
    vi.mocked(fetchBackup).mockReturnValueOnce(answer.promise);
    const { user } = await renderApp({ url: urlAt(1) });

    await choose(user, BACKUP_ITEM);
    await flush();

    // The panel has closed. Opened again, the item is unavailable the way the other top bar
    // buttons are: marked, and still focusable. Pressing it does nothing.
    await openMenu(user);
    expect(item(BACKUP_ITEM)).toHaveAttribute('aria-disabled', 'true');
    await user.click(item(BACKUP_ITEM));
    await user.dblClick(item(BACKUP_ITEM));
    focusOn(item(BACKUP_ITEM));
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    await flush();
    expect(fetchBackup).toHaveBeenCalledTimes(1);
    expect(downloadBlob).not.toHaveBeenCalled();

    await act(async () => {
      answer.resolve(backedUp());
      await answer.promise;
    });
    await flush();

    expect(downloadBlob).toHaveBeenCalledTimes(1);
    expect(item(BACKUP_ITEM)).not.toHaveAttribute('aria-disabled');
    await user.click(item(BACKUP_ITEM));
    await flush();
    expect(fetchBackup).toHaveBeenCalledTimes(2);
    expect(downloadBlob).toHaveBeenCalledTimes(2);
  });

  it('can be pressed again after a failure, and the next success saves the file', async () => {
    vi.mocked(fetchBackup).mockResolvedValueOnce({
      ok: false,
      error: { status: 0, code: 'NETWORK', message: NETWORK_MESSAGE },
    });
    const { user } = await renderApp({ url: urlAt(1) });

    await choose(user, BACKUP_ITEM);
    await flush();
    expect(downloadBlob).not.toHaveBeenCalled();
    await openMenu(user);
    expect(item(BACKUP_ITEM)).not.toHaveAttribute('aria-disabled');

    await user.click(item(BACKUP_ITEM));
    await flush();

    expect(fetchBackup).toHaveBeenCalledTimes(2);
    expect(downloadBlob).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['no answer', { status: 0, code: 'NETWORK', message: NETWORK_MESSAGE }],
    [
      'an answer it can’t read',
      { status: 200, code: 'BAD_RESPONSE', message: BAD_RESPONSE_MESSAGE },
    ],
    ['a server error', { status: 500, code: 'INTERNAL', message: 'The backup could not be read.' }],
  ])('shows the message in the status area and saves nothing, on %s', async (_what, error) => {
    vi.mocked(fetchBackup).mockResolvedValueOnce({ ok: false, error });
    const { user } = await renderApp({ url: urlAt(0) });

    await choose(user, BACKUP_ITEM);
    await flush();

    expect(statusArea()).toHaveTextContent(error.message);
    expect(within(statusArea()).getAllByRole('button', { name: 'Dismiss' })).toHaveLength(1);
    expect(downloadBlob).not.toHaveBeenCalled();
  });

  it('shows a failure of the call itself, and one to save, in the status area', async () => {
    vi.mocked(fetchBackup).mockRejectedValueOnce(new Error('The call fell over.'));
    const { user } = await renderApp({ url: urlAt(0) });

    await choose(user, BACKUP_ITEM);
    await flush();

    expect(statusArea()).toHaveTextContent('The call fell over.');
    expect(downloadBlob).not.toHaveBeenCalled();

    vi.mocked(downloadBlob).mockImplementationOnce(() => {
      throw new Error('The browser would not save the file.');
    });
    await choose(user, BACKUP_ITEM);
    await flush();

    expect(statusArea()).toHaveTextContent('The browser would not save the file.');
  });

  it('is not held up by a journey export in progress, nor does it hold one up', async () => {
    const png = deferred<Blob>();
    vi.mocked(svgToPng).mockReturnValueOnce(png.promise);
    const answer = deferred<ApiResult<Backup>>();
    vi.mocked(fetchBackup).mockReturnValueOnce(answer.promise);
    const { user } = await renderApp({ url: urlAt(1) });

    await choose(user, PNG);
    await flush();
    await openMenu(user);
    expect(item(BACKUP_ITEM)).not.toHaveAttribute('aria-disabled');
    await user.click(item(BACKUP_ITEM));
    await flush();
    await openMenu(user);
    expect(item(SVG)).toHaveAttribute('aria-disabled', 'true');
    expect(item(BACKUP_ITEM)).toHaveAttribute('aria-disabled', 'true');

    await act(async () => {
      answer.resolve(backedUp());
      png.resolve(new Blob(['png'], { type: 'image/png' }));
      await Promise.all([answer.promise, png.promise]);
    });
    await flush();

    expect(downloadBlob).toHaveBeenCalledTimes(2);
    expect(vi.mocked(downloadBlob).mock.calls.map((call) => call[1])).toStrictEqual(
      expect.arrayContaining([BACKUP_NAME, 'frailty-pathway-end-to-end-demo.png']),
    );
  });
});

// --- The keyboard -------------------------------------------------------------------------------

describe('The Export menu in the app: the keyboard', () => {
  it('opens with Enter, reaches the four items by Tab in order, and Tab past the last closes it', async () => {
    const { user } = await renderApp({ url: urlAt(1) });
    focusOn(menuButton());

    await user.keyboard('{Enter}');
    expect(menuButton()).toHaveAttribute('aria-expanded', 'true');
    expect(menuButton()).toHaveFocus();
    await user.tab();
    expect(item(SVG)).toHaveFocus();
    await user.tab();
    expect(item(PNG)).toHaveFocus();
    await user.tab();
    expect(item(MERMAID)).toHaveFocus();
    await user.tab();
    expect(item(BACKUP_ITEM)).toHaveFocus();
    await user.tab({ shift: true });
    expect(item(MERMAID)).toHaveFocus();
    await user.tab();
    await user.tab();

    // Past the last item: the panel has closed, and focus is on the next control in the bar, the
    // main action or, when the draft matches the official version, the second row's first link.
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: BACKUP_ITEM })).not.toBeInTheDocument();
    const next = document.activeElement;
    expect(screen.getByRole('banner')).toContainElement(next as HTMLElement);
    expect(menuButton().compareDocumentPosition(next as Node)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it('reaches the Export button by Tab with no journey open, after the four panels', async () => {
    const { user } = await renderApp({ url: urlAt(0) });
    focusOn(screen.getByRole('button', { name: /^Audit/ }));

    await user.tab();

    expect(menuButton()).toHaveFocus();
  });

  it('exports as Mermaid with Enter and with Space, and focus returns to Export', async () => {
    const { user } = await renderApp({ url: urlAt(1) });
    focusOn(menuButton());

    await user.keyboard('{Enter}');
    await user.tab();
    await user.tab();
    await user.tab();
    expect(item(MERMAID)).toHaveFocus();
    await user.keyboard('{Enter}');
    await flush();
    expect(downloadBlob).toHaveBeenCalledTimes(1);
    expect(menuButton()).toHaveFocus();
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false');

    await user.keyboard(' ');
    await user.tab();
    await user.tab();
    await user.tab();
    expect(item(MERMAID)).toHaveFocus();
    await user.keyboard(' ');
    await flush();
    expect(downloadBlob).toHaveBeenCalledTimes(2);
    expect(menuButton()).toHaveFocus();
    expect((await saved(1)).name).toBe('frailty-pathway-end-to-end-demo.mmd');
  });

  it('backs up with Enter and with Space, and focus returns to Export, also while it waits', async () => {
    const answer = deferred<ApiResult<Backup>>();
    vi.mocked(fetchBackup).mockReturnValueOnce(answer.promise);
    const { user } = await renderApp({ url: urlAt(0) });
    focusOn(menuButton());

    await user.keyboard('{Enter}');
    await user.tab();
    expect(item(BACKUP_ITEM)).toHaveFocus();
    await user.keyboard('{Enter}');
    await flush();
    expect(fetchBackup).toHaveBeenCalledTimes(1);
    expect(menuButton()).toHaveFocus();

    await act(async () => {
      answer.resolve(backedUp());
      await answer.promise;
    });
    await flush();
    expect(downloadBlob).toHaveBeenCalledTimes(1);
    expect(menuButton()).toHaveFocus();

    await user.keyboard(' ');
    await user.tab();
    await user.keyboard(' ');
    await flush();
    expect(fetchBackup).toHaveBeenCalledTimes(2);
    expect(downloadBlob).toHaveBeenCalledTimes(2);
    expect(menuButton()).toHaveFocus();
  });

  it('keeps focus on Export after a failure, with the message in the status area', async () => {
    vi.mocked(fetchBackup).mockResolvedValueOnce({
      ok: false,
      error: { status: 0, code: 'NETWORK', message: NETWORK_MESSAGE },
    });
    const { user } = await renderApp({ url: urlAt(0) });
    focusOn(menuButton());

    await user.keyboard('{Enter}');
    await user.tab();
    await user.keyboard('{Enter}');
    await flush();

    expect(statusArea()).toHaveTextContent(NETWORK_MESSAGE);
    expect(menuButton()).toHaveFocus();
  });

  it('closes on Esc without zooming out, whatever the level', async () => {
    const { user } = await renderApp({ url: urlAt(2) });
    focusOn(menuButton());
    await user.keyboard('{Enter}');

    await user.keyboard('{Escape}');
    await flush();

    expect(menuButton()).toHaveAttribute('aria-expanded', 'false');
    expect(menuButton()).toHaveFocus();
    expect(window.location.search).toContain('level=2');
  });
});
