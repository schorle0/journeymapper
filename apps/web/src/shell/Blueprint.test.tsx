import type { LayoutEntity, WorkspaceState } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { App } from '../App';
import { fetchHistory } from '../api/client';
import { entityDomId } from '../canvas';
import { dressed, RECORD, STEPS, stepTitled } from '../canvas/levels/visual-fixture';
import { SEED_NOW, bareSeedWorkspace } from '../test/seed-state';
import { createFakeStore } from './test-kit';

// The redesigned grid in the working app (VISUAL-CONTRACT 5.2, 5.3, 5.5) on the frailty demo
// dressed with M8's fields, with the fake store in place of the server: choosing a touchpoint from
// its chip, and the canvas toolbar. jsdom does no layout, so the canvas area is given a size.

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return {
    ...actual,
    fetchHistory: vi.fn(() => Promise.resolve({ ok: true, value: [] })),
  };
});

const FRAILTY = seedId('journey.frailty');

/** The state without its pictures, which would ask a server the tests don't have. */
function withoutPictures(state: WorkspaceState): WorkspaceState {
  const journey = state.journeys[FRAILTY];
  if (journey === undefined) throw new Error('Expected the frailty journey.');
  const elements = Object.fromEntries(
    Object.entries(journey.draft.elements).map(([id, element]) => {
      const rest = { ...element };
      delete rest.picture;
      return [id, rest];
    }),
  );
  return {
    ...state,
    journeys: {
      ...state.journeys,
      [FRAILTY]: { ...journey, draft: { ...journey.draft, elements } },
    },
  };
}

const workspace = withoutPictures(dressed(bareSeedWorkspace(SEED_NOW), FRAILTY));
const SERVICE = Object.keys(workspace.services)[0] ?? '';
const step = (title: string) => stepTitled(workspace, FRAILTY, title);
const ACCESS_CARE = step(STEPS.firstCall).stageId;

const AREA = { width: 1000, height: 700 };

async function flush(): Promise<void> {
  await act(async () => {
    for (let count = 0; count < 10; count += 1) {
      await Promise.resolve();
    }
  });
}

async function renderApp(level: 1 | 2 = 1): Promise<ReturnType<typeof userEvent.setup>> {
  const parts = [`level=${level}`, `service=${SERVICE}`, `journey=${FRAILTY}`];
  if (level === 2) parts.push(`stage=${ACCESS_CARE}`);
  window.history.replaceState(null, '', `/?${parts.join('&')}`);
  const store = createFakeStore(workspace);
  const user = userEvent.setup();
  render(<App store={store} />);
  await flush();
  return user;
}

function current(): HTMLElement {
  const layer = document.querySelector<HTMLElement>('.jm-canvas__layer--current');
  if (layer === null) throw new Error('Expected the canvas’s current layer.');
  return layer;
}
function cardOf(title: string): HTMLElement | null {
  return document.getElementById(entityDomId({ kind: 'element', elementId: step(title).id }));
}
function chips(name: string): HTMLElement[] {
  return within(within(current()).getByRole('toolbar', { name: 'Touchpoints' })).getAllByRole(
    'button',
    { name },
  );
}
function details(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Details' });
}
function outlined(): string[] {
  return [...current().querySelectorAll('.jm-card--uses-touchpoint')].map((card) => card.id);
}
function breadcrumbCurrent(): string {
  return (
    screen.getByRole('navigation', { name: 'Zoom levels' }).querySelector('[aria-current="page"]')
      ?.textContent ?? ''
  );
}
function tools(): HTMLElement {
  return screen.getByRole('toolbar', { name: 'Canvas tools' });
}
async function chooseFromMenu(
  user: ReturnType<typeof userEvent.setup>,
  button: string | RegExp,
  item: string,
): Promise<void> {
  await user.click(within(tools()).getByRole('button', { name: button }));
  const choice = [
    ...screen.getByRole('menu').querySelectorAll<HTMLElement>('[role^="menuitem"]'),
  ].find((candidate) => candidate.querySelector('.jm-toolbar-menu__text')?.textContent === item);
  if (choice === undefined) throw new Error(`Expected the menu item ${item}.`);
  await user.click(choice);
  await flush();
}

const placing = [STEPS.firstCall, STEPS.record, STEPS.family];
// The panel's heading reads "Touchpoint: Shared care record"; jsdom's name drops the space at the
// end of its hidden prefix, which a browser keeps.
const TOUCHPOINT_HEADING = /^Touchpoint: ?Shared care record$/;
/** The step "Ask for help", selected from its face in the feeling row. */
const ask = step(STEPS.ask);
const ASK_STAGE = workspace.journeys[FRAILTY]?.draft.stages[ask.stageId]?.name ?? '';

/** Selects a step with a feeling by pressing its face in the feeling row. */
async function selectByFace(
  user: ReturnType<typeof userEvent.setup>,
  word: string,
  title: string,
): Promise<void> {
  const row = within(current()).getByRole('toolbar', { name: 'Feeling' });
  await user.click(within(row).getByRole('button', { name: `${word}, at ${title}` }));
  await flush();
  expect(cardOf(title)).toHaveAttribute('aria-current', 'true');
  expect(cardOf(title)).toHaveFocus();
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

describe('Shell: choosing a touchpoint (VISUAL-CONTRACT 5.2, 5.5)', () => {
  it('shows it in the side panel and outlines every step that places it', async () => {
    const user = await renderApp();
    expect(outlined()).toStrictEqual([]);

    await user.click(chips(RECORD.name)[0] as HTMLElement);

    expect(
      within(details()).getByRole('heading', { name: TOUCHPOINT_HEADING }),
    ).toBeInTheDocument();
    expect(outlined().toSorted()).toStrictEqual(
      placing.map((title) => cardOf(title)?.id).toSorted(),
    );
    expect(chips(RECORD.name).map((chip) => chip.getAttribute('aria-pressed'))).toStrictEqual([
      'true',
      'true',
    ]);
    expect(cardOf(STEPS.firstCall)).toHaveAccessibleName(/, uses Shared care record$/);
    // A choice is not a place: the URL doesn't change.
    expect(window.location.search).not.toContain(RECORD.id);
  });

  it('lets it go when its chip is pressed again', async () => {
    const user = await renderApp();
    await user.click(chips(RECORD.name)[0] as HTMLElement);

    await user.click(chips(RECORD.name)[1] as HTMLElement);

    expect(outlined()).toStrictEqual([]);
    expect(within(details()).queryByRole('heading', { name: TOUCHPOINT_HEADING })).toBeNull();
  });

  it('lets it go on Esc from its chip, and the canvas stays at its level', async () => {
    const user = await renderApp();
    await user.click(chips(RECORD.name)[0] as HTMLElement);
    expect(chips(RECORD.name)[0]).toHaveFocus();
    const level = breadcrumbCurrent();

    await user.keyboard('{Escape}');

    expect(outlined()).toStrictEqual([]);
    expect(breadcrumbCurrent()).toBe(level);
    expect(chips(RECORD.name)[0]).toHaveFocus();
  });

  it('lets it go on Esc from inside its panel, and gives the focus back to its chip', async () => {
    const user = await renderApp();
    await user.click(chips(RECORD.name)[1] as HTMLElement);
    const inPanel = within(details()).getAllByRole('button')[0];
    if (inPanel === undefined) throw new Error('Expected a button in the touchpoint’s panel.');
    act(() => {
      inPanel.focus();
    });

    await user.keyboard('{Escape}');
    await flush();

    expect(outlined()).toStrictEqual([]);
    expect(chips(RECORD.name)[0]).toHaveFocus();
  });

  it('lets it go when something else is selected', async () => {
    const user = await renderApp();
    await user.click(chips(RECORD.name)[0] as HTMLElement);

    await selectByFace(user, 'Content', STEPS.routines);

    expect(outlined()).toStrictEqual([]);
    expect(within(details()).getByRole('heading', { level: 2 })).toHaveTextContent(STEPS.routines);
  });

  it('leads to a step chosen in its panel, even the step selected when it was chosen', async () => {
    const user = await renderApp();
    const chooseInPanel = async (title: string): Promise<void> => {
      await user.click(within(details()).getByRole('button', { name: new RegExp(`^${title}`) }));
      await flush();
    };
    // The step becomes the selection from the panel; then its chip is chosen again, so choosing
    // the step again changes nothing the selection knows about. The touchpoint must go all the
    // same (VISUAL-CONTRACT 5.5).
    await user.click(chips(RECORD.name)[0] as HTMLElement);
    await chooseInPanel(STEPS.firstCall);
    expect(cardOf(STEPS.firstCall)).toHaveAttribute('aria-current', 'true');
    await user.click(chips(RECORD.name)[0] as HTMLElement);
    expect(
      within(details()).getByRole('heading', { name: TOUCHPOINT_HEADING }),
    ).toBeInTheDocument();

    await chooseInPanel(STEPS.firstCall);

    expect(within(details()).queryByRole('heading', { name: TOUCHPOINT_HEADING })).toBeNull();
    expect(within(details()).getByRole('heading', { level: 2 })).toHaveTextContent(STEPS.firstCall);
    expect(outlined()).toStrictEqual([]);
    expect(chips(RECORD.name).map((chip) => chip.getAttribute('aria-pressed'))).toStrictEqual([
      'false',
      'false',
    ]);
    expect(cardOf(STEPS.firstCall)).toHaveAttribute('aria-current', 'true');
  });

  it('leads to another step chosen in its panel', async () => {
    const user = await renderApp();
    await user.click(chips(RECORD.name)[0] as HTMLElement);

    await user.click(
      within(details()).getByRole('button', { name: new RegExp(`^${STEPS.family}`) }),
    );
    await flush();

    expect(within(details()).getByRole('heading', { level: 2 })).toHaveTextContent(STEPS.family);
    expect(outlined()).toStrictEqual([]);
    expect(cardOf(STEPS.family)).toHaveAttribute('aria-current', 'true');
  });

  it('takes the place of another panel', async () => {
    const user = await renderApp();
    await user.click(within(screen.getByRole('banner')).getByRole('button', { name: /^Audit/ }));
    expect(screen.getByRole('complementary', { name: 'Audit' })).toBeInTheDocument();

    await user.click(chips(RECORD.name)[0] as HTMLElement);

    expect(screen.queryByRole('complementary', { name: 'Audit' })).toBeNull();
    expect(
      within(details()).getByRole('heading', { name: TOUCHPOINT_HEADING }),
    ).toBeInTheDocument();
  });
});

describe('Shell: the canvas toolbar (VISUAL-CONTRACT 5.3)', () => {
  it('floats on the canvas, showing the level, the zoom and the filter', async () => {
    await renderApp();

    expect(tools().closest('main')).not.toBeNull();
    expect(within(tools()).getByRole('button', { name: 'Zoom level: Journey' })).toBeVisible();
    expect(within(tools()).getByRole('button', { name: 'Show: Everything' })).toBeVisible();
    expect(tools().querySelector('.jm-toolbar__zoom')).toHaveTextContent(/^Zoom: \d+%$/);
  });

  it('zooms in and out from its buttons', async () => {
    const user = await renderApp();
    const amount = () =>
      Number.parseInt(
        tools().querySelector('.jm-toolbar__zoom')?.textContent.replace('Zoom: ', '') ?? '',
        10,
      );
    const before = amount();

    await user.click(within(tools()).getByRole('button', { name: 'Zoom in' }));
    await flush();
    expect(amount()).toBeGreaterThan(before);

    await user.click(within(tools()).getByRole('button', { name: 'Zoom out' }));
    await user.click(within(tools()).getByRole('button', { name: 'Zoom out' }));
    await flush();
    expect(amount()).toBeLessThan(before);
  });

  it('shows today’s steps alone with the filter on Today, and everything again', async () => {
    const user = await renderApp();
    expect(cardOf(STEPS.medicines)).not.toBeNull();

    await chooseFromMenu(user, 'Show: Everything', 'Today');

    expect(within(tools()).getByRole('button', { name: 'Show: Today' })).toBeInTheDocument();
    for (const title of [STEPS.medicines, STEPS.rank, STEPS.transport]) {
      expect(cardOf(title)).toBeNull();
    }
    for (const title of [STEPS.equipment, STEPS.sameDay, STEPS.firstCall]) {
      expect(cardOf(title)).not.toBeNull();
    }

    await chooseFromMenu(user, 'Show: Today', 'Today and planned');
    expect(cardOf(STEPS.medicines)).not.toBeNull();
    expect(cardOf(STEPS.transport)).toBeNull();

    await chooseFromMenu(user, 'Show: Today and planned', 'Everything');
    expect(cardOf(STEPS.transport)).not.toBeNull();
  });

  it('goes to the selected step’s stage from the zoom level menu', async () => {
    const user = await renderApp();
    await selectByFace(user, 'Anxious', STEPS.ask);

    await chooseFromMenu(user, 'Zoom level: Journey', 'Stage');

    expect(breadcrumbCurrent()).toBe(ASK_STAGE);
    expect(within(tools()).getByRole('button', { name: 'Zoom level: Stage' })).toBeInTheDocument();
  });

  it('opens the new step’s input at the selection from Add › Step', async () => {
    const user = await renderApp();
    await selectByFace(user, 'Anxious', STEPS.ask);

    await chooseFromMenu(user, 'Add', 'Step');

    const input = document.querySelector('.jm-canvas-add__input');
    expect(input).not.toBeNull();
    expect(input).toHaveFocus();
  });

  it('opens the side panel’s form for a stage after the selection’s stage from Add › Stage', async () => {
    const user = await renderApp();
    await selectByFace(user, 'Anxious', STEPS.ask);

    await chooseFromMenu(user, 'Add', 'Stage');

    const selected: LayoutEntity = { kind: 'stage', stageId: ask.stageId };
    expect(document.getElementById(entityDomId(selected))).toHaveAttribute('aria-current', 'true');
    expect(within(details()).getByRole('textbox', { name: 'Stage name' })).toBeInTheDocument();
    expect(within(details()).getByRole('button', { name: 'Add stage after' })).toHaveAttribute(
      'type',
      'submit',
    );
  });

  it('opens the side panel’s form for a lane below the selection’s from Add › Lane', async () => {
    const user = await renderApp();
    await selectByFace(user, 'Anxious', STEPS.ask);

    await chooseFromMenu(user, 'Add', 'Lane');

    expect(within(details()).getByRole('textbox', { name: 'Lane name' })).toBeInTheDocument();
  });

  it('takes the selected step to the side panel’s form for a link', async () => {
    const user = await renderApp();
    await selectByFace(user, 'Anxious', STEPS.ask);

    await user.click(within(tools()).getByRole('button', { name: 'Link to another step' }));
    await flush();

    const form = within(details()).getByRole('form', { name: 'Add link' });
    expect(form.contains(document.activeElement)).toBe(true);
  });
});
