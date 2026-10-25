import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { applyToWorkspace, LOCAL_USER } from '@journeymapper/model';
import type { Id, WorkspaceState } from '@journeymapper/model';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { fakePictures } from '../panel/visual-test-kit';
import { PictureServicesProvider } from '../pictures';
import { focusCrumbs } from '../shell/crumbs';
import { NO_HISTORY } from '../shell/use-element-history';
import { goTo, initialView, parseUrl } from '../view';
import type { Focus, Level, ViewState } from '../view';
import { cardName } from './StepCard';
import { PHONE_STAGE_ID, phoneCardId, phoneTabId, PhoneView } from './PhoneView';
import type { PhoneViewProps } from './PhoneView';
import { homeCare, IDS, PHONE_NOW, phoneUrl, phoneWorkspace } from './test-fixture';

// The blueprint on a phone (VISUAL-CONTRACT 7), on the fixture: the stage tabs, the stage's
// header, its lanes and lines, each kind of card, the chips, a step's sheet, the menu, and the
// journeys at level 0. The view is held as the shell holds it, and changed with `goTo`.

const state = phoneWorkspace();
const draft = homeCare(state).draft;

/** Each move the view was asked to make. */
let moves: { level: Level; focus: Partial<Focus> }[] = [];

interface HarnessProps {
  url: string;
  state?: WorkspaceState;
  covered?: boolean;
  menu?: Partial<PhoneViewProps['menu']>;
}

/** The phone view on a view of its own, as the shell gives it one. */
function Harness({ url, state: shown = state, covered = false, menu = {} }: HarnessProps) {
  const [view, setView] = useState<ViewState>(() =>
    initialView(shown, parseUrl(url), { width: 390, height: 844 }),
  );
  const main = useRef<HTMLElement>(null);
  const [services] = useState(() => fakePictures().services);
  return (
    <PictureServicesProvider services={services}>
      <p data-testid="level">{`${view.level} ${view.focus.stageId ?? '-'} ${view.focus.elementId ?? '-'}`}</p>
      <PhoneView
        state={shown}
        view={view}
        now={PHONE_NOW}
        crumbs={focusCrumbs(shown, view)}
        onGo={(level) => {
          setView((current) => goTo(current, shown, level, {}));
        }}
        onGoTo={(level, focus) => {
          moves.push({ level, focus });
          setView((current) => goTo(current, shown, level, focus));
        }}
        menu={{
          suggestions: { waiting: 2, open: false, panelId: 'suggestions', onToggle: vi.fn() },
          branches: { shared: 3, open: false, panelId: 'branches', onToggle: vi.fn() },
          decisions: { waiting: 1, open: false, panelId: 'decisions', onToggle: vi.fn() },
          audit: { first: 2, open: false, panelId: 'audit', onToggle: vi.fn() },
          exportMenu: {
            canExport: true,
            exporting: false,
            onExport: vi.fn(),
            backingUp: false,
            onBackup: vi.fn(),
          },
          boardHref: `/board?journey=${IDS.journey}`,
          ...menu,
        }}
        history={NO_HISTORY}
        covered={covered}
        mainRef={main}
      />
    </PictureServicesProvider>
  );
}

function renderAt(url: string, props: Omit<HarnessProps, 'url'> = {}) {
  moves = [];
  const user = userEvent.setup();
  const view = render(<Harness url={url} {...props} />);
  return { user, ...view };
}

/** "level stage element", as the harness shows it. */
function where(): string {
  return screen.getByTestId('level').textContent;
}

function tabs(): HTMLElement[] {
  return within(screen.getByRole('tablist', { name: 'Stages' })).getAllByRole('tab');
}

function tab(name: string): HTMLElement {
  return screen.getByRole('tab', { name });
}

function stagePanel(): HTMLElement {
  return screen.getByRole('tabpanel');
}

function card(id: Id): HTMLElement {
  const button = document.getElementById(phoneCardId(id));
  const item = button?.closest('li');
  if (item === null || item === undefined) throw new Error(`Expected the card of ${id}.`);
  return item;
}

function step(id: Id) {
  const element = draft.elements[id];
  if (element === undefined) throw new Error(`Expected the step ${id}.`);
  return element;
}

afterEach(() => {
  vi.restoreAllMocks();
});

// --- The tabs --------------------------------------------------------------------------------

describe('PhoneView: the stage tabs', () => {
  it('are a tab list of the stages in journey order, the chosen one controlling the stage', () => {
    renderAt(phoneUrl(2, { stage: IDS.support }));
    expect(tabs().map((item) => item.textContent)).toStrictEqual([
      'Access care',
      'Get support',
      'Return home',
    ]);
    expect(tabs().map((item) => item.getAttribute('aria-selected'))).toStrictEqual([
      'false',
      'true',
      'false',
    ]);
    // One tab stop: the chosen tab.
    expect(tabs().map((item) => item.tabIndex)).toStrictEqual([-1, 0, -1]);
    for (const item of tabs()) {
      expect(item).toHaveAttribute('aria-controls', PHONE_STAGE_ID);
    }
    expect(stagePanel()).toHaveAttribute('id', PHONE_STAGE_ID);
    expect(stagePanel()).toHaveAttribute('aria-labelledby', phoneTabId(IDS.support));
    expect(stagePanel()).toHaveAccessibleName('Get support');
  });

  it('move the stage focus to level 2 of the stage chosen', async () => {
    const { user } = renderAt(phoneUrl(1));
    // Level 1 shows the first stage, and doesn't move the view by itself.
    expect(tab('Access care')).toHaveAttribute('aria-selected', 'true');
    expect(where()).toBe('1 - -');
    expect(moves).toStrictEqual([]);

    await user.click(tab('Return home'));
    expect(moves).toStrictEqual([
      { level: 2, focus: { journeyId: IDS.journey, stageId: IDS.home } },
    ]);
    expect(where()).toBe(`2 ${IDS.home} -`);
    expect(tab('Return home')).toHaveAttribute('aria-selected', 'true');
    expect(within(stagePanel()).getByRole('heading', { level: 2 })).toHaveTextContent(
      'Return home',
    );
  });

  it('move with the arrow keys, Home and End, wrapping round, focus going with the choice', async () => {
    const { user } = renderAt(phoneUrl(2, { stage: IDS.access }));
    tab('Access care').focus();

    await user.keyboard('{ArrowRight}');
    expect(tab('Get support')).toHaveFocus();
    expect(tab('Get support')).toHaveAttribute('aria-selected', 'true');
    expect(where()).toBe(`2 ${IDS.support} -`);

    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(tab('Access care')).toHaveFocus();
    expect(where()).toBe(`2 ${IDS.access} -`);

    await user.keyboard('{ArrowLeft}');
    expect(tab('Return home')).toHaveFocus();
    expect(where()).toBe(`2 ${IDS.home} -`);

    await user.keyboard('{Home}');
    expect(tab('Access care')).toHaveFocus();
    await user.keyboard('{End}');
    expect(tab('Return home')).toHaveFocus();
    expect(tab('Return home')).toHaveAttribute('tabindex', '0');

    // Other keys are left alone.
    const before = moves.length;
    await user.keyboard('{ArrowDown}a');
    expect(moves).toHaveLength(before);
  });
});

// --- The stage -------------------------------------------------------------------------------

describe('PhoneView: the stage', () => {
  it('has its name, its health as a dot and a word, and its intended outcome', () => {
    renderAt(phoneUrl(2, { stage: IDS.access }));
    const panel = stagePanel();
    expect(within(panel).getByRole('heading', { level: 2, name: 'Access care' })).toBeVisible();
    const health = panel.querySelector('.jm-phone-stage__health');
    expect(health).toHaveTextContent('Off target');
    expect(health).toHaveClass('jm-phone-stage__health--off-target');
    expect(within(panel).getByText('Help comes quickly, from the right person.')).toHaveClass(
      'jm-phone-stage__intended',
    );
  });

  it('says On target and No data, and when there is no intended outcome', async () => {
    const { user } = renderAt(phoneUrl(2, { stage: IDS.support }));
    expect(stagePanel().querySelector('.jm-phone-stage__health')).toHaveTextContent('On target');
    expect(within(stagePanel()).getByText('No intended outcome yet')).toHaveClass(
      'jm-phone-stage__intended--empty',
    );
    await user.click(tab('Return home'));
    expect(stagePanel().querySelector('.jm-phone-stage__health')).toHaveTextContent('No data');
    expect(stagePanel().querySelector('.jm-phone-stage__health')).toHaveClass(
      'jm-phone-stage__health--unknown',
    );
  });
});

// --- The lanes and the lines -----------------------------------------------------------------

describe('PhoneView: the lanes', () => {
  it('stack in journey order, with the four lines between them as labelled hairlines', () => {
    renderAt(phoneUrl(2, { stage: IDS.access }));
    const rows = Array.from(
      stagePanel().querySelectorAll('.jm-phone-lane__name, .jm-phone-line__label'),
      (node) => node.textContent,
    );
    expect(rows).toStrictEqual([
      'Person · Grace',
      'Line of interaction',
      'Frontstage',
      'Touchpoints',
      'Line of visibility',
      'Backstage',
      'Line of internal interaction',
      'Support',
      'Line of automation',
      'Agent · Triage agent',
    ]);
    // Each line is drawn its own way.
    const lines = Array.from(stagePanel().querySelectorAll('.jm-phone-line'), (node) =>
      Array.from(node.classList).find((name) => name.startsWith('jm-phone-line--')),
    );
    expect(lines).toStrictEqual([
      'jm-phone-line--interaction',
      'jm-phone-line--visibility',
      'jm-phone-line--internal',
      'jm-phone-line--automation',
    ]);
    // The lanes are headings, in order.
    expect(
      within(stagePanel())
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toStrictEqual([
      'Person · Grace',
      'Frontstage',
      'Touchpoints',
      'Backstage',
      'Support',
      'Agent · Triage agent',
    ]);
  });

  it('show their steps in slot order, and say when a lane has none in the stage', async () => {
    const { user } = renderAt(phoneUrl(2, { stage: IDS.access }));
    const backstage = within(stagePanel())
      .getByRole('heading', { name: 'Backstage' })
      .closest('.jm-phone-lane');
    expect(
      Array.from(
        backstage?.querySelectorAll('.jm-phone-card__title') ?? [],
        (node) => node.textContent,
      ),
    ).toStrictEqual(['Decide how urgent it is', 'Visit the same day', 'Rank the review list']);

    await user.click(tab('Get support'));
    expect(within(stagePanel()).getAllByText('No steps in this stage.')).toHaveLength(4);
    expect(stagePanel().querySelectorAll('.jm-phone-card')).toHaveLength(1);
  });
});

// --- The cards -------------------------------------------------------------------------------

describe('PhoneView: the cards', () => {
  it('show a person’s step with its frame, face and word, and no owner', () => {
    renderAt(phoneUrl(2, { stage: IDS.access }));
    const ask = card(IDS.ask);
    expect(ask).toHaveClass('jm-phone-card--person');
    const frame = ask.querySelector('.jm-phone-card__frame .jm-picture');
    expect(frame).toHaveAttribute('data-framing', 'frame');
    expect(frame).toHaveAttribute('aria-hidden', 'true');
    expect(ask.querySelector('.jm-phone-card__thumb')).toBeNull();
    const face = ask.querySelector('svg.jm-face');
    expect(face).toHaveAttribute('data-score', '-2');
    expect(face).toHaveClass('jm-face--filled', 'jm-face--low');
    expect(ask.querySelector('.jm-phone-card__feeling')).toHaveTextContent('Anxious');
    expect(ask.querySelector('.jm-phone-card__feeling')).toHaveClass('jm-phone-card__feeling--low');
    expect(ask.querySelector('.jm-phone-card__owner')).toBeNull();
    expect(screen.getByRole('button', { name: 'Action: Ask for help, Anxious' })).toBe(
      document.getElementById(phoneCardId(IDS.ask)),
    );

    // An assumed feeling is a hollow face, and says so.
    const routines = card(IDS.routines);
    expect(routines.querySelector('svg.jm-face')).not.toHaveClass('jm-face--filled');
    expect(routines.querySelector('.jm-phone-card__feeling')).not.toHaveClass(
      'jm-phone-card__feeling--low',
    );
    expect(
      screen.getByRole('button', { name: 'Action: Keep up daily routines, Content, assumed' }),
    ).toBeVisible();
  });

  it('show another step with its thumbnail and owner', () => {
    renderAt(phoneUrl(2, { stage: IDS.access }));
    const call = card(IDS.call);
    expect(call).toHaveClass('jm-phone-card--step');
    const thumb = call.querySelector('.jm-phone-card__thumb .jm-picture');
    expect(thumb).toHaveAttribute('data-framing', 'thumb');
    expect(thumb).toHaveAttribute('aria-hidden', 'true');
    expect(call.querySelector('.jm-phone-card__frame')).toBeNull();
    expect(call.querySelector('.jm-face')).toBeNull();
    expect(call.querySelector('.jm-phone-card__owner')).toHaveTextContent('Call handler');
    expect(
      screen.getByRole('button', { name: 'Touchpoint: Take the first call, Call handler' }),
    ).toBe(document.getElementById(phoneCardId(IDS.call)));
    // A step without a picture has no thumbnail; one without an owner says so.
    expect(card(IDS.visit).querySelector('.jm-phone-card__thumb')).toBeNull();
    expect(card(IDS.equipment).querySelector('.jm-phone-card__owner')).toHaveTextContent(
      'No owner',
    );
    expect(card(IDS.equipment).querySelector('.jm-phone-card__owner')).toHaveClass(
      'jm-phone-card__owner--none',
    );
  });

  it('show each status as the grid does, and the findings as a red dot and a count', () => {
    renderAt(phoneUrl(2, { stage: IDS.access }));
    const status = (id: Id) => card(id).querySelector('.jm-phone-card__status');
    const findings = (id: Id) => card(id).querySelector('.jm-phone-card__findings');

    // Live: nothing.
    expect(status(IDS.call)).toBeNull();
    expect(card(IDS.call)).not.toHaveClass('jm-phone-card--dashed');
    // Planned and proposed: a dashed outline and the word, with the date after Planned.
    expect(card(IDS.number)).toHaveClass('jm-phone-card--dashed', 'jm-phone-card--status-planned');
    expect(status(IDS.number)).toHaveTextContent('Planned · Q1 2027');
    expect(card(IDS.rank)).toHaveClass('jm-phone-card--dashed');
    expect(status(IDS.rank)).toHaveTextContent('Proposed');
    // Built: the word.
    expect(card(IDS.equipment)).not.toHaveClass('jm-phone-card--dashed');
    expect(status(IDS.equipment)).toHaveTextContent('Built');
    expect(status(IDS.equipment)).not.toHaveClass('jm-phone-card__status--fix');
    // At risk: the word in red.
    expect(status(IDS.visit)).toHaveTextContent('At risk');
    expect(status(IDS.visit)).toHaveClass('jm-phone-card__status--fix');
    // Retired: faded and struck through.
    expect(card(IDS.transport)).toHaveClass('jm-phone-card--status-retired');
    expect(status(IDS.transport)).toHaveTextContent('Retired');

    // The findings: the audit's count for each step, none where there are none.
    expect(findings(IDS.urgent)).toHaveTextContent('2');
    expect(findings(IDS.visit)).toHaveTextContent('1');
    expect(findings(IDS.equipment)).toHaveTextContent('1');
    expect(findings(IDS.call)).toBeNull();
    expect(findings(IDS.ask)).toBeNull();
    expect(card(IDS.urgent).querySelector('.jm-phone-card__dot')).not.toBeNull();
    // The marks are drawn; the names say them.
    expect(card(IDS.visit).querySelector('.jm-phone-card__marks')).toHaveAttribute(
      'aria-hidden',
      'true',
    );
    for (const [id, count, name] of [
      [IDS.urgent, 2, 'Decision: Decide how urgent it is, Duty nurse, 2 findings'],
      [IDS.visit, 1, 'Action: Visit the same day, Rapid response nurse, At risk, 1 finding'],
      [
        IDS.number,
        0,
        'Touchpoint: One number to ring, day and night, Frailty lead, Planned · Q1 2027',
      ],
      [IDS.rank, 0, 'Action: Rank the review list, Duty nurse, Proposed'],
      [IDS.equipment, 1, 'Action: Fit equipment at home, No owner, Built, 1 finding'],
      [IDS.transport, 0, 'Action: Book transport to the clinic, Transport desk, Retired'],
    ] as const) {
      const button = document.getElementById(phoneCardId(id));
      expect(button).toHaveAccessibleName(name);
      // Named by its label, built from the words: a browser joins the button's flex items with
      // spaces of its own, which would put one before each comma.
      expect(button).toHaveAttribute('aria-label', name);
      expect(button?.querySelector('.jm-visually-hidden')).toBeNull();
      expect(cardName(step(id), draft, count)).toBe(name);
    }
  });

  it('show a person’s step’s status and findings too', () => {
    const result = applyToWorkspace(
      state,
      IDS.journey,
      [{ type: 'updateElement', elementId: IDS.ask, patch: { status: 'atRisk' } }],
      LOCAL_USER,
    );
    if (!result.ok) throw new Error(result.error.message);
    const changed = result.state;
    renderAt(phoneUrl(2, { stage: IDS.access }), { state: changed });
    expect(card(IDS.ask).querySelector('.jm-phone-card__status')).toHaveTextContent('At risk');
    expect(card(IDS.ask).querySelector('.jm-phone-card__findings')).toHaveTextContent('1');
    expect(document.getElementById(phoneCardId(IDS.ask))).toHaveAccessibleName(
      'Action: Ask for help, Anxious, At risk, 1 finding',
    );
  });
});

// --- The chips -------------------------------------------------------------------------------

describe('PhoneView: the touchpoints', () => {
  it('show as chips, in registry order, where the grid’s touchpoint row goes', async () => {
    const { user } = renderAt(phoneUrl(2, { stage: IDS.access }));
    const list = screen.getByRole('list', { name: 'Touchpoints in Access care' });
    const chips = Array.from(list.querySelectorAll('.jm-touchpoint-chip'));
    expect(chips.map((chip) => chip.textContent)).toStrictEqual([
      'GP phone line',
      'Shared care record',
    ]);
    expect(chips.map((chip) => chip.getAttribute('data-touchpoint-id'))).toStrictEqual([
      IDS.phoneLine,
      IDS.record,
    ]);
    expect(chips.map((chip) => chip.getAttribute('title'))).toStrictEqual(['Channel', 'System']);
    // Not one is a control on a phone.
    expect(within(list).queryAllByRole('button')).toStrictEqual([]);
    // A stage with one has its one chip.
    await user.click(tab('Get support'));
    const one = screen.getByRole('list', { name: 'Touchpoints in Get support' });
    expect(
      Array.from(one.querySelectorAll('.jm-touchpoint-chip'), (chip) => chip.textContent),
    ).toStrictEqual(['Home']);
    // A stage none of whose steps places one has none.
    await user.click(tab('Return home'));
    expect(screen.queryByRole('list', { name: /^Touchpoints in/ })).toBeNull();
    expect(within(stagePanel()).queryByText('Touchpoints')).toBeNull();
  });
});

// --- A step's sheet --------------------------------------------------------------------------

describe('PhoneView: a step’s sheet', () => {
  it('opens from its card as level 3 of the step, read-only, with the line to edit elsewhere', async () => {
    const { user } = renderAt(phoneUrl(2, { stage: IDS.access }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Action: Ask for help/ }));
    expect(moves.at(-1)).toStrictEqual({
      level: 3,
      focus: { journeyId: IDS.journey, stageId: IDS.access, elementId: IDS.ask },
    });
    expect(where()).toBe(`3 ${IDS.access} ${IDS.ask}`);

    const sheet = screen.getByRole('dialog', { name: 'Ask for help' });
    expect(sheet).toHaveAttribute('aria-modal', 'true');
    expect(within(sheet).getByText('Edit on a larger screen.')).toBeVisible();
    // The panel's sections, read-only: nothing to type in or choose, and no button but Close.
    expect(within(sheet).getByRole('heading', { level: 2 })).toHaveTextContent('Ask for help');
    for (const name of [
      'Picture',
      'Feeling',
      'Status',
      'Touchpoints',
      'Description',
      'Freshness',
      'Outcomes',
      'History',
    ]) {
      expect(within(sheet).getByRole('heading', { level: 3, name })).toBeVisible();
    }
    expect(within(sheet).getByText('Grace on the phone.')).toBeVisible();
    expect(within(sheet).getByText('Anxious, very bad (-2)')).toBeVisible();
    expect(within(sheet).getByText('Live')).toBeVisible();
    expect(within(sheet).getByText('She rings the surgery after it has closed.')).toBeVisible();
    expect(within(sheet).queryAllByRole('textbox')).toStrictEqual([]);
    expect(within(sheet).queryAllByRole('combobox')).toStrictEqual([]);
    expect(within(sheet).queryAllByRole('radio')).toStrictEqual([]);
    expect(within(sheet).queryAllByRole('checkbox')).toStrictEqual([]);
    expect(
      within(sheet)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toStrictEqual(['Close']);
    // It places no touchpoints.
    expect(within(sheet).getByText('No touchpoints yet.')).toBeVisible();
  });

  it('takes focus to its title, holds the page still behind it, and gives focus back on Esc', async () => {
    const { user } = renderAt(phoneUrl(2, { stage: IDS.access }));
    await user.click(screen.getByRole('button', { name: /^Decision: Decide how urgent/ }));
    const sheet = screen.getByRole('dialog', { name: 'Decide how urgent it is' });
    expect(within(sheet).getByRole('heading', { level: 2 })).toHaveFocus();
    const page = document.querySelector('.jm-phone__page');
    expect(page).toHaveAttribute('inert');
    expect(document.querySelector('.jm-phone__main')).toHaveClass('jm-phone__main--still');

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(moves.at(-1)).toStrictEqual({ level: 2, focus: {} });
    expect(where()).toBe(`2 ${IDS.access} -`);
    expect(document.getElementById(phoneCardId(IDS.urgent))).toHaveFocus();
    expect(page).not.toHaveAttribute('inert');
    expect(document.querySelector('.jm-phone__main')).not.toHaveClass('jm-phone__main--still');
  });

  it('closes with its Close button and with a tap on the page behind', async () => {
    const { user } = renderAt(phoneUrl(2, { stage: IDS.access }));
    await user.click(screen.getByRole('button', { name: /^Action: Visit the same day/ }));
    await user.click(
      within(screen.getByRole('dialog', { name: 'Visit the same day' })).getByRole('button', {
        name: 'Close',
      }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.getElementById(phoneCardId(IDS.visit))).toHaveFocus();

    await user.click(screen.getByRole('button', { name: /^Action: Visit the same day/ }));
    const backdrop = document.querySelector('.jm-step-sheet__backdrop');
    if (backdrop === null) throw new Error('Expected the backdrop.');
    fireEvent.click(backdrop);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is open when the view opens on a step, as a link or a reload does', () => {
    renderAt(phoneUrl(3, { stage: IDS.access, element: IDS.call }));
    const sheet = screen.getByRole('dialog', { name: 'Take the first call' });
    expect(within(sheet).getByRole('heading', { level: 2 })).toHaveFocus();
    // A person lane's Feeling section is the person's alone.
    expect(within(sheet).queryByRole('heading', { level: 3, name: 'Feeling' })).toBeNull();
    const placed = within(sheet).getByRole('list', { name: 'Touchpoints this step uses' });
    expect(
      within(placed)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toStrictEqual(['Shared care record', 'GP phone line']);
    // Its stage's tab is the chosen one, behind it.
    expect(tab('Access care')).toHaveAttribute('aria-selected', 'true');
  });
});

// --- The top bar and the menu ----------------------------------------------------------------

describe('PhoneView: the top bar', () => {
  it('has the breadcrumb down to the journey', async () => {
    const { user } = renderAt(phoneUrl(2, { stage: IDS.support }));
    const crumbs = screen.getByRole('navigation', { name: 'Zoom levels' });
    expect(
      within(crumbs)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toStrictEqual(['Care at home', 'Home care']);
    expect(within(crumbs).getByText('Home care')).toHaveAttribute('aria-current', 'page');
    await user.click(within(crumbs).getByRole('button', { name: 'Care at home' }));
    expect(where()).toBe('0 - -');
  });

  it('has a menu with the panels and their counts, Export, My step and Board', async () => {
    const onToggle = vi.fn();
    const { user } = renderAt(phoneUrl(2), {
      menu: { decisions: { waiting: 1, open: false, panelId: 'decisions', onToggle } },
    });
    const button = screen.getByRole('button', { name: 'Menu' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).not.toHaveAttribute('aria-controls');

    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    const panel = screen.getByRole('group', { name: 'Panels, export and pages' });
    expect(button).toHaveAttribute('aria-controls', panel.id);
    expect(
      within(panel)
        .getAllByRole('button')
        .map((item) => item.getAttribute('aria-label') ?? item.textContent),
    ).toStrictEqual([
      'Suggestions, 2 waiting',
      'Branches, 3 shared',
      'Decisions, 1 waiting',
      'Audit, 2 to fix first',
      'Export',
    ]);
    // The counts show; Audit's is red.
    const badge = (name: RegExp) =>
      within(panel).getByRole('button', { name }).querySelector('.jm-suggestions-button__badge');
    expect(badge(/^Suggestions/)).toHaveTextContent('2');
    expect(badge(/^Branches/)).toHaveTextContent('3');
    expect(badge(/^Decisions/)).toHaveTextContent('1');
    expect(badge(/^Audit/)).toHaveTextContent('2');
    expect(badge(/^Audit/)).toHaveClass('jm-suggestions-button__badge--fix');
    expect(badge(/^Decisions/)).not.toHaveClass('jm-suggestions-button__badge--fix');
    // My step and Board go where the top bar's links go.
    expect(within(panel).getByRole('link', { name: 'My step' })).toHaveAttribute(
      'href',
      '/my-step',
    );
    expect(within(panel).getByRole('link', { name: 'Board' })).toHaveAttribute(
      'href',
      `/board?journey=${IDS.journey}`,
    );
    // Export opens its own items.
    await user.click(within(panel).getByRole('button', { name: 'Export' }));
    expect(
      within(panel)
        .getAllByRole('button')
        .map((item) => item.textContent)
        .slice(5),
    ).toStrictEqual([
      'Export as SVG',
      'Export as PNG',
      'Export as Mermaid',
      'Back up everything (JSON)',
    ]);

    // A panel's button closes the menu and opens the panel.
    await user.click(within(panel).getByRole('button', { name: 'Decisions, 1 waiting' }));
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('group', { name: 'Panels, export and pages' })).toBeNull();
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('closes the menu on Esc, with focus back on its button, and on a press outside', async () => {
    const { user } = renderAt(phoneUrl(2));
    const button = screen.getByRole('button', { name: 'Menu' });
    await user.click(button);
    await user.tab();
    expect(screen.getByRole('button', { name: 'Suggestions, 2 waiting' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('group')).toBeNull();
    expect(button).toHaveFocus();

    // A press outside that takes no focus, such as on the page's background.
    await user.click(button);
    expect(screen.getByRole('group')).toBeVisible();
    fireEvent.pointerDown(within(stagePanel()).getByRole('heading', { level: 2 }));
    expect(screen.queryByRole('group')).toBeNull();
    expect(button).toHaveFocus();
    // Focus moving out, as Tab past the last item does, closes it too.
    await user.click(button);
    act(() => {
      stagePanel().focus();
    });
    expect(screen.queryByRole('group')).toBeNull();
  });

  it('gives focus to the menu button when a panel it opened closes and takes focus with it', () => {
    const { rerender } = renderAt(phoneUrl(2), { covered: true });
    expect(document.querySelector('.jm-phone__page')).toHaveAttribute('inert');
    act(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    rerender(<Harness url={phoneUrl(2)} covered={false} />);
    expect(screen.getByRole('button', { name: 'Menu' })).toHaveFocus();
    expect(document.querySelector('.jm-phone__page')).not.toHaveAttribute('inert');
  });
});

// --- Level 0 ---------------------------------------------------------------------------------

describe('PhoneView: at level 0', () => {
  it('lists the service’s journeys, and one chosen opens at its first stage', async () => {
    const { user } = renderAt(phoneUrl(0));
    expect(screen.queryByRole('tablist')).toBeNull();
    const journeys = screen.getByRole('region', { name: 'Journeys' });
    expect(
      within(journeys)
        .getAllByRole('button')
        .map((item) => item.textContent),
    ).toStrictEqual(['Home care', 'Medicines at home']);
    await user.click(within(journeys).getByRole('button', { name: 'Home care' }));
    expect(moves).toStrictEqual([{ level: 1, focus: { journeyId: IDS.journey } }]);
    expect(tab('Access care')).toHaveAttribute('aria-selected', 'true');
  });

  it('says when a journey has no stages', async () => {
    const { user } = renderAt(phoneUrl(0));
    await user.click(screen.getByRole('button', { name: 'Medicines at home' }));
    expect(screen.getByText('This journey has no stages yet.')).toBeVisible();
    expect(screen.queryByRole('tablist')).toBeNull();
  });
});
