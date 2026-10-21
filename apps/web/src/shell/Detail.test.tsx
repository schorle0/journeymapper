import type { Id } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { App } from '../App';
import { fetchHistory } from '../api/client';
import { entityDomId } from '../canvas';
import { SEED_NOW, seedWorkspace } from '../test/seed-state';
import { createFakeStore } from './test-kit';

// Level 4 in the working app (DEPTH-CONTRACT 6.1 and 6.2) on the frailty demo, with the fake store
// in place of the server: what the shell says and shows as a step's detail opens and closes. The
// announcer reads the Detail crumb, the breadcrumb ends with it, the page title keeps the journey's
// name, and the URL says level 4 with level 3's keys. jsdom does no layout, so the canvas area is
// given a size.

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return {
    ...actual,
    fetchHistory: vi.fn(() => Promise.resolve({ ok: true, value: [] })),
  };
});

const workspace = seedWorkspace(SEED_NOW);
const SERVICE = Object.keys(workspace.services)[0] ?? '';
const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');
const frailtyDraft = workspace.journeys[FRAILTY]?.draft;
const medicinesDraft = workspace.journeys[MEDICINES]?.draft;
if (frailtyDraft === undefined || medicinesDraft === undefined) {
  throw new Error('Expected both journeys.');
}
const frailty = frailtyDraft;
const FRAILTY_NAME = frailtyDraft.journey.name;
const MEDICINES_NAME = medicinesDraft.journey.name;

function step(title: string): { id: Id; stageId: Id } {
  const found = Object.values(frailty.elements).find((element) => element.title === title);
  if (found === undefined) throw new Error(`Expected the step ${title}.`);
  return { id: found.id, stageId: found.stageId };
}
const RECORD = step('Open the shared care record');
const RECONCILE = step('Reconcile the medicines list');

/** The query string of level 3 or 4 for a step, as `formatUrl` writes it. */
function urlAt(level: 3 | 4, target: { id: Id; stageId: Id }): string {
  return (
    `?level=${level}&service=${SERVICE}&journey=${FRAILTY}` +
    `&stage=${target.stageId}&element=${target.id}`
  );
}

/** The size jsdom gives the canvas area and the canvas, which otherwise measure 0 by 0. */
const AREA = { width: 1000, height: 700 };

async function flush(): Promise<void> {
  await act(async () => {
    for (let count = 0; count < 10; count += 1) {
      await Promise.resolve();
    }
  });
}

async function renderApp(url: string) {
  window.history.replaceState(null, '', `/${url}`);
  const store = createFakeStore(workspace);
  const result = render(<App store={store} />);
  await flush();
  return result;
}

function announcer(): HTMLElement {
  const region = document.querySelector<HTMLElement>('[aria-live="polite"]');
  if (region === null) throw new Error('Expected the announcer.');
  return region;
}

/** The breadcrumb's steps, the current one last. */
function crumbs(): string[] {
  return within(screen.getByRole('navigation', { name: 'Zoom levels' }))
    .getAllByRole('listitem')
    .map((crumb) => crumb.textContent);
}

function currentCrumb(): Element | null {
  return screen
    .getByRole('navigation', { name: 'Zoom levels' })
    .querySelector('[aria-current="page"]');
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

describe('Shell at level 4', () => {
  it('announces "Detail" when Open detail opens a step’s detail, and the step when Esc leaves it', async () => {
    const user = userEvent.setup();
    await renderApp(urlAt(3, RECORD));
    expect(announcer()).toHaveTextContent(/^$/);

    await user.click(screen.getByRole('button', { name: 'Open detail: 1 page' }));

    expect(announcer()).toHaveTextContent(/^Detail$/);
    expect(window.location.search).toBe(urlAt(4, RECORD));
    expect(crumbs().at(-1)).toBe('Detail');
    expect(crumbs().at(-2)).toBe('Open the shared care record');
    expect(currentCrumb()).toHaveTextContent('Detail');
    // The page title keeps the journey's name at level 4.
    expect(document.title).toBe(`${FRAILTY_NAME} · journeymapper`);
    expect(
      screen.getByRole('article', { name: 'How the shared care record connects' }),
    ).toBeInTheDocument();

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    expect(announcer()).toHaveTextContent('Element: Open the shared care record');
    expect(window.location.search).toBe(urlAt(3, RECORD));
    expect(crumbs().at(-1)).toBe('Open the shared care record');
  });

  it('opens at level 4 from its URL, and the breadcrumb goes back to the step', async () => {
    const user = userEvent.setup();
    await renderApp(urlAt(4, RECONCILE));

    expect(crumbs().at(-1)).toBe('Detail');
    expect(
      screen.getByRole('heading', { name: `Blueprinted in detail: ${MEDICINES_NAME}` }),
    ).toBeInTheDocument();

    await user.click(
      within(screen.getByRole('navigation')).getByRole('button', {
        name: 'Reconcile the medicines list',
      }),
    );

    expect(announcer()).toHaveTextContent('Element: Reconcile the medicines list');
    expect(
      document.getElementById(entityDomId({ kind: 'element', elementId: RECONCILE.id })),
    ).toHaveClass('jm-card--expanded');
  });

  it('goes to the child journey with Open this journey, and says so', async () => {
    const user = userEvent.setup();
    await renderApp(urlAt(4, RECONCILE));

    await user.click(screen.getByRole('button', { name: 'Open this journey' }));

    expect(announcer()).toHaveTextContent(`Journey: ${MEDICINES_NAME}`);
    expect(window.location.search).toBe(`?level=1&service=${SERVICE}&journey=${MEDICINES}`);
    expect(document.title).toBe(`${MEDICINES_NAME} · journeymapper`);
  });
});
