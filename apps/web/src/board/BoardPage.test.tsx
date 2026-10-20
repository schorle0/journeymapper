import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { boardData, emptyWorkspace, LOCAL_USER, officialVersion } from '@journeymapper/model';
import type {
  BoardNarrative,
  Branch,
  Decision,
  GapLabel,
  Id,
  Investigation,
  JourneySnapshot,
  Metric,
  Outcome,
  Proposal,
  Version,
  WorkspaceState,
} from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import type { ActionResult, FlowData } from '../decisions/types.js';
import { SEED_NOW, seedBranches, seedWorkspace } from '../test/seed-state.js';
import { parseUrl } from '../view/url.js';
import { BoardPage } from './BoardPage.js';
import type { BoardPageProps } from './BoardPage.js';

// The board page (DECISION-CONTRACT 6.8) on the frailty demo, with the decision flow made by hand:
// every section and word, the empty states, which journey shows, the links into the grid, removing
// the summary, and the print rules as far as jsdom can tell. jsdom does no layout and no print, so
// the stylesheet is read as text here, and one A4 page is checked in a real Chromium outside the
// suite. Dates are noon UTC, and read the same in every time zone from UTC-11 to UTC+11.

// --- The stylesheet, as written ---------------------------------------------------------------

/**
 * Jsdom applies no CSS, and Vitest empties imported CSS, so the tests read the files as written.
 * Vitest runs from the repo's root or from apps/web.
 */
function readSource(path: string): string {
  const file = [`apps/web/src/${path}`, `src/${path}`]
    .map((candidate) => resolve(process.cwd(), candidate))
    .find((candidate) => existsSync(candidate));
  if (file === undefined) {
    throw new Error(`Expected to find ${path} from ${process.cwd()}.`);
  }
  return readFileSync(file, 'utf8');
}
/** Without its comments, so a comment never reads as part of a selector. */
const css = readSource('board/Board.css').replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = readSource('styles/tokens.css');

// --- The seed ----------------------------------------------------------------------------------

const NOW = '2026-10-20T12:00:00.000Z';
const workspace = seedWorkspace(SEED_NOW);
const seedShared = seedBranches(SEED_NOW);
const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');

function officialOrThrow(state: WorkspaceState, journeyId: Id): Version {
  const found = officialVersion(state, journeyId);
  if (found === undefined) throw new Error('Expected the seed to release version 1.');
  return found;
}
const frailtyVersion = officialOrThrow(workspace, FRAILTY);
const v1 = frailtyVersion.snapshot;
const FRAILTY_NAME = v1.journey.name;
const MEDICINES_NAME = officialOrThrow(workspace, MEDICINES).snapshot.journey.name;
const SERVICE = v1.journey.serviceId;

function stageNamed(snapshot: JourneySnapshot, name: string): Id {
  const stage = Object.values(snapshot.stages).find((item) => item.name === name);
  if (stage === undefined) throw new Error(`Expected a stage named "${name}".`);
  return stage.id;
}
function elementTitled(snapshot: JourneySnapshot, title: string): Id {
  const element = Object.values(snapshot.elements).find((item) => item.title === title);
  if (element === undefined) throw new Error(`Expected an element titled "${title}".`);
  return element.id;
}
const RETURN_HOME = stageNamed(v1, 'Return home');
const ACCESS_CARE = stageNamed(v1, 'Access care');
const CARED_FOR = stageNamed(v1, 'Cared for');
const BOOK_TRANSPORT = elementTitled(v1, 'Book transport to the clinic');
const CHECK_MEDICINES = elementTitled(v1, 'Check medicines at home');

// --- The decision flow, by hand ----------------------------------------------------------------

const EMPTY_FLOW: FlowData = {
  proposals: [],
  decisions: [],
  investigations: [],
  narratives: [],
  gapLabels: [],
};

const EMPTY_IMPACT = {
  stagesTouched: [],
  elementsTouched: [],
  rolesTouched: [],
  agentsTouched: [],
  outcomesTouched: [],
  lintAfter: [],
  conflicts: [],
};

function proposal(key: string, patch: Partial<Proposal> = {}): Proposal {
  return {
    id: seedId(`test.proposal.${key}`),
    journeyId: FRAILTY,
    baseVersionId: frailtyVersion.id,
    title: `Proposal ${key}`,
    source: { kind: 'assistant' },
    commands: [],
    rationale: 'Because the branches say so.',
    evidenceIds: [],
    impact: EMPTY_IMPACT,
    status: 'open',
    createdAt: '2026-10-17T12:00:00.000Z',
    ...patch,
  };
}

function investigation(key: string, patch: Partial<Investigation> = {}): Investigation {
  return {
    id: seedId(`test.investigation.${key}`),
    journeyId: FRAILTY,
    hypothesis: `Hypothesis ${key}`,
    ownerRole: 'Pharmacist',
    status: 'open',
    openedAt: '2026-10-10T12:00:00.000Z',
    ...patch,
  };
}

function decision(key: string, proposalId: Id, patch: Partial<Decision> = {}): Decision {
  return {
    id: seedId(`test.decision.${key}`),
    proposalId,
    outcome: 'decline',
    rationale: 'Not now.',
    decidedBy: [LOCAL_USER.userId],
    loop: 'single',
    decidedAt: '2026-10-18T12:00:00.000Z',
    ...patch,
  };
}

function narrative(patch: Partial<BoardNarrative> = {}): BoardNarrative {
  return {
    journeyId: FRAILTY,
    text: 'The pathway holds up where people are known to the community team.',
    author: { kind: 'assistant', client: 'claude-code' },
    writtenAt: NOW,
    ...patch,
  };
}

/** The ids of the gaps the seed's shared branches make, in the board's order. */
function seedGaps() {
  const result = boardData({
    state: workspace,
    journeyId: FRAILTY,
    branches: seedShared,
    proposals: [],
    decisions: [],
    investigations: [],
    narrative: null,
    labels: [],
  });
  if (!result.ok) throw new Error(result.error.message);
  return result.board.gaps;
}
function gapTitled(title: string) {
  const found = seedGaps().find((view) => view.title === title);
  if (found === undefined) throw new Error(`Expected a gap titled "${title}".`);
  return found;
}

// --- The workspace, changed -------------------------------------------------------------------

interface TestMetric {
  level: Outcome['level'];
  metric: Metric;
}

function metric(key: string, patch: Partial<Metric> = {}): Metric {
  return {
    id: seedId(`test.metric.${key}`),
    name: `Metric ${key}`,
    unit: 'days',
    source: 'manual',
    synthetic: false,
    series: [{ at: '2026-10-01T00:00:00.000Z', value: 4 }],
    threshold: { op: '<', value: 3 },
    ...patch,
  };
}

/** The workspace with exactly these metrics on the frailty journey's outcomes, official and draft alike. */
function withMetrics(metrics: readonly TestMetric[]): WorkspaceState {
  const stageId = RETURN_HOME;
  const outcomes: Record<Id, Outcome> = {};
  metrics.forEach(({ level, metric: item }, index) => {
    const id = seedId(`test.outcome.${index}`);
    outcomes[id] = { id, stageId, level, statement: `Outcome ${index}`, metricIds: [item.id] };
  });
  const journey = workspace.journeys[FRAILTY];
  if (journey === undefined) throw new Error('Expected the frailty journey.');
  return {
    ...workspace,
    journeys: {
      ...workspace.journeys,
      [FRAILTY]: {
        draft: { ...journey.draft, outcomes },
        records: {
          ...journey.records,
          metrics: Object.fromEntries(metrics.map(({ metric: item }) => [item.id, item])),
        },
      },
    },
    versions: {
      ...workspace.versions,
      [frailtyVersion.id]: { ...frailtyVersion, snapshot: { ...v1, outcomes } },
    },
  };
}

/** The workspace with no version released at all: the draft is the blueprint. */
function withoutVersions(): WorkspaceState {
  return { ...workspace, versions: {} };
}

// --- Rendering ---------------------------------------------------------------------------------

interface Rendered {
  props: BoardPageProps;
  onSelectJourney: Mock<(id: Id) => void>;
  onRemoveSummary: Mock<(id: Id) => Promise<ActionResult>>;
  rerender: (patch: Partial<BoardPageProps>) => void;
}

function renderBoard(patch: Partial<BoardPageProps> = {}): Rendered {
  const onSelectJourney = vi.fn<(id: Id) => void>();
  const onRemoveSummary = vi.fn<(id: Id) => Promise<ActionResult>>(() =>
    Promise.resolve({ ok: true }),
  );
  const props: BoardPageProps = {
    state: workspace,
    branches: seedShared,
    flow: EMPTY_FLOW,
    status: 'ready',
    journeyId: FRAILTY,
    now: NOW,
    onSelectJourney,
    onRemoveSummary,
    ...patch,
  };
  const view = render(<BoardPage {...props} />);
  return {
    props,
    onSelectJourney,
    onRemoveSummary,
    rerender: (next) => {
      view.rerender(<BoardPage {...props} {...next} />);
    },
  };
}

function section(name: string): HTMLElement {
  return screen.getByRole('region', { name });
}

/** The items of a list section, as the text of each. */
function itemsIn(name: string): string[] {
  return within(section(name))
    .getAllByRole('listitem')
    .map((item) => item.textContent);
}

function hrefOf(name: string | RegExp): string | null {
  return screen.getByRole('link', { name }).getAttribute('href');
}

/**
 * Clicks a link and says whether the page stopped the browser following it. Jsdom can't follow a
 * link ("not implemented"), so a listener on the document, which hears the click after the page
 * has, reads what the page did and then stops it.
 */
function clickPrevented(link: HTMLElement, init?: MouseEventInit): boolean {
  let prevented = false;
  const listener = (event: Event): void => {
    prevented = event.defaultPrevented;
    event.preventDefault();
  };
  document.addEventListener('click', listener, { once: true });
  fireEvent.click(link, init);
  return prevented;
}

afterEach(() => {
  vi.restoreAllMocks();
});

// -----------------------------------------------------------------------------------------------

describe('the heading', () => {
  it("names the journey and the page, with the official version and today's date", () => {
    renderBoard();
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent(`${FRAILTY_NAME} Board`);
    expect(screen.getByText('Version 1, released 17 Oct 2026')).toBeInTheDocument();
    const date = screen.getByText('20 Oct 2026');
    expect(date.tagName).toBe('TIME');
    expect(date).toHaveAttribute('datetime', NOW);
  });

  it("says so when there's no official version, and shows the draft's metrics and no gaps", () => {
    renderBoard({ state: withoutVersions() });
    expect(screen.getByText('No official version yet')).toBeInTheDocument();
    expect(screen.queryByText(/^Version \d/)).not.toBeInTheDocument();
    // The draft is the blueprint: its metrics show, and with nothing official there is nothing to
    // measure gaps against.
    expect(within(section('For people')).getAllByRole('listitem')).toHaveLength(1);
    expect(within(section('Top gaps')).getByText('None')).toBeInTheDocument();
  });

  it('shows the later version when a journey has one', () => {
    const second: Version = {
      ...frailtyVersion,
      id: seedId('test.version.2'),
      number: 2,
      releasedAt: '2026-10-19T12:00:00.000Z',
    };
    renderBoard({
      state: { ...workspace, versions: { ...workspace.versions, [second.id]: second } },
    });
    expect(screen.getByText('Version 2, released 19 Oct 2026')).toBeInTheDocument();
  });

  it("puts the page's name in the tab's title, and puts the old title back", () => {
    document.title = 'before';
    const { unmount } = render(
      <BoardPage
        state={workspace}
        branches={[]}
        flow={EMPTY_FLOW}
        status="ready"
        journeyId={FRAILTY}
        now={NOW}
        onSelectJourney={vi.fn()}
        onRemoveSummary={vi.fn()}
      />,
    );
    expect(document.title).toBe('Board · journeymapper');
    unmount();
    expect(document.title).toBe('before');
  });

  it('has the page title as its only level one heading and labels every section', () => {
    renderBoard();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    for (const name of [
      'Summary',
      'For people',
      'For the business',
      'Top gaps',
      'Open investigations',
      'Decisions waiting',
      'Last decisions',
    ]) {
      expect(section(name)).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 2, name })).toBeInTheDocument();
    }
  });
});

describe('which journey shows', () => {
  it('shows the journey the URL names', () => {
    renderBoard({ journeyId: MEDICINES });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(MEDICINES_NAME);
  });

  it('falls back to the first journey of the first service when there is no id or an unknown one', () => {
    for (const journeyId of [null, seedId('journey.nowhere')]) {
      const { unmount } = render(
        <BoardPage
          state={workspace}
          branches={[]}
          flow={EMPTY_FLOW}
          status="ready"
          journeyId={journeyId}
          now={NOW}
          onSelectJourney={vi.fn()}
          onRemoveSummary={vi.fn()}
        />,
      );
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(FRAILTY_NAME);
      unmount();
    }
  });

  it("falls back by the service's own journey order, and by service name first", () => {
    const service = Object.values(workspace.services)[0];
    if (service === undefined) throw new Error('Expected the seed service.');
    const reversed = {
      ...workspace,
      services: { [service.id]: { ...service, journeyIds: [MEDICINES, FRAILTY] } },
    };
    renderBoard({ state: reversed, journeyId: null });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(MEDICINES_NAME);
  });

  it('walks the services by name, not by id', () => {
    const service = Object.values(workspace.services)[0];
    if (service === undefined) throw new Error('Expected the seed service.');
    const state: WorkspaceState = {
      ...workspace,
      services: {
        // Its id sorts after the seed service's, its name before.
        zzz: {
          id: 'zzz',
          name: 'A service that sorts first',
          audience: '',
          journeyIds: [MEDICINES],
        },
        [service.id]: { ...service, name: 'The frailty service', journeyIds: [FRAILTY] },
      },
    };
    renderBoard({ state, journeyId: null });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(MEDICINES_NAME);
  });

  it('skips journeys the workspace no longer has, and says so when there are none', () => {
    const service = Object.values(workspace.services)[0];
    if (service === undefined) throw new Error('Expected the seed service.');
    const gone = {
      ...workspace,
      services: { [service.id]: { ...service, journeyIds: ['gone', MEDICINES] } },
    };
    const { unmount } = render(
      <BoardPage
        state={gone}
        branches={[]}
        flow={EMPTY_FLOW}
        status="ready"
        journeyId={null}
        now={NOW}
        onSelectJourney={vi.fn()}
        onRemoveSummary={vi.fn()}
      />,
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(MEDICINES_NAME);
    unmount();

    renderBoard({ state: emptyWorkspace(), journeyId: null });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Board');
    expect(
      screen.getByText('No journeys yet. Map one on the working grid first.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Journey')).not.toBeInTheDocument();
  });
});

describe('the controls', () => {
  it('links back to the working grid at the journey, level 1', () => {
    renderBoard();
    expect(hrefOf('Working grid')).toBe(`/?level=1&service=${SERVICE}&journey=${FRAILTY}`);
  });

  it('links to the grid as it opens when there is no journey', () => {
    renderBoard({ state: emptyWorkspace(), journeyId: null });
    expect(hrefOf('Working grid')).toBe('/');
  });

  it('has a Journey select when the service has more than one journey, on the shown one', async () => {
    const user = userEvent.setup();
    const { onSelectJourney } = renderBoard({ journeyId: MEDICINES });
    const select = screen.getByLabelText('Journey');
    expect(select).toHaveValue(MEDICINES);
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual([FRAILTY_NAME, MEDICINES_NAME]);
    await user.selectOptions(select, FRAILTY);
    expect(onSelectJourney).toHaveBeenCalledExactlyOnceWith(FRAILTY);
  });

  it('has no select when the service has one journey', () => {
    const service = Object.values(workspace.services)[0];
    if (service === undefined) throw new Error('Expected the seed service.');
    renderBoard({
      state: { ...workspace, services: { [service.id]: { ...service, journeyIds: [FRAILTY] } } },
    });
    expect(screen.queryByLabelText('Journey')).not.toBeInTheDocument();
  });

  it("selects the journey the page shows when the URL asked for one that isn't there", () => {
    renderBoard({ journeyId: seedId('journey.nowhere') });
    expect(screen.getByLabelText('Journey')).toHaveValue(FRAILTY);
  });
});

describe('loading and failing', () => {
  it('says it is loading, with the heading and nothing that depends on the flow', () => {
    renderBoard({ status: 'loading' });
    expect(screen.getByRole('status')).toHaveTextContent('Loading the board…');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(FRAILTY_NAME);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('says it failed, as an alert, and shows none of the lists as empty', () => {
    renderBoard({ status: 'error' });
    expect(screen.getByRole('alert')).toHaveTextContent(
      "The board can't be loaded right now. It loads again once the server answers.",
    );
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    expect(screen.queryByText('None')).not.toBeInTheDocument();
  });
});

describe('the summary', () => {
  it('shows it with who wrote it and when', () => {
    renderBoard({ flow: { ...EMPTY_FLOW, narratives: [narrative()] } });
    const summary = section('Summary');
    expect(
      within(summary).getByText(
        'The pathway holds up where people are known to the community team.',
      ),
    ).toBeInTheDocument();
    expect(
      within(summary).getByText('Written by Claude (claude-code), 20 Oct 2026'),
    ).toBeInTheDocument();
    expect(within(summary).getByRole('button', { name: 'Remove summary' })).toBeEnabled();
  });

  it('says who wrote it in the words the app uses for people', () => {
    renderBoard({
      flow: {
        ...EMPTY_FLOW,
        narratives: [narrative({ author: { kind: 'person', userId: LOCAL_USER.userId } })],
      },
    });
    expect(screen.getByText('Written by you, 20 Oct 2026')).toBeInTheDocument();
  });

  it("shows only the shown journey's summary", () => {
    renderBoard({
      journeyId: MEDICINES,
      flow: { ...EMPTY_FLOW, narratives: [narrative()] },
    });
    expect(
      within(section('Summary')).getByText(
        'No summary yet. Ask Claude to write the board summary.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove summary' })).not.toBeInTheDocument();
  });

  it('says there is none yet', () => {
    renderBoard();
    expect(
      within(section('Summary')).getByText(
        'No summary yet. Ask Claude to write the board summary.',
      ),
    ).toBeInTheDocument();
  });

  describe('Remove summary', () => {
    function withSummary(extra: Partial<BoardPageProps> = {}): Rendered {
      return renderBoard({ flow: { ...EMPTY_FLOW, narratives: [narrative()] }, ...extra });
    }

    it('asks first, in the contract’s words, and removes nothing until it is confirmed', async () => {
      const user = userEvent.setup();
      const { onRemoveSummary } = withSummary();
      await user.click(screen.getByRole('button', { name: 'Remove summary' }));
      const dialog = screen.getByRole('dialog');
      expect(dialog).toHaveTextContent('Remove the board summary? Claude can write a new one.');
      expect(onRemoveSummary).not.toHaveBeenCalled();
    });

    it('does nothing on Cancel, and puts focus back on the button', async () => {
      const user = userEvent.setup();
      const { onRemoveSummary } = withSummary();
      const button = screen.getByRole('button', { name: 'Remove summary' });
      await user.click(button);
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(onRemoveSummary).not.toHaveBeenCalled();
      expect(button).toHaveFocus();
    });

    it('removes the journey’s summary on confirm, and moves focus to the section', async () => {
      const user = userEvent.setup();
      const { onRemoveSummary } = withSummary();
      await user.click(screen.getByRole('button', { name: 'Remove summary' }));
      await user.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove summary' }),
      );
      expect(onRemoveSummary).toHaveBeenCalledExactlyOnceWith(FRAILTY);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 2, name: 'Summary' })).toHaveFocus();
      });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('waits for the server: the button is disabled and says so while it works', async () => {
      const user = userEvent.setup();
      let finish: (result: ActionResult) => void = () => undefined;
      const pending = new Promise<ActionResult>((done) => {
        finish = done;
      });
      const { onRemoveSummary } = withSummary();
      onRemoveSummary.mockReturnValueOnce(pending);
      await user.click(screen.getByRole('button', { name: 'Remove summary' }));
      await user.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove summary' }),
      );
      expect(screen.getByRole('button', { name: 'Removing…' })).toBeDisabled();
      await act(async () => {
        finish({ ok: true });
        await pending;
      });
      expect(screen.getByRole('button', { name: 'Remove summary' })).toBeEnabled();
    });

    it('shows the server’s message as it is, in an alert, and keeps the summary', async () => {
      const user = userEvent.setup();
      const { onRemoveSummary } = withSummary();
      onRemoveSummary.mockResolvedValueOnce({
        ok: false,
        message: 'The summary could not be removed. Try again.',
      });
      await user.click(screen.getByRole('button', { name: 'Remove summary' }));
      await user.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove summary' }),
      );
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('The summary could not be removed. Try again.');
      expect(alert.textContent).toBe('The summary could not be removed. Try again.');
      expect(screen.getByText(/^The pathway holds up/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Remove summary' })).toBeEnabled();
    });

    it('clears the error when another journey is shown', async () => {
      const user = userEvent.setup();
      const { onRemoveSummary, rerender } = withSummary();
      onRemoveSummary.mockResolvedValueOnce({ ok: false, message: 'Nope.' });
      await user.click(screen.getByRole('button', { name: 'Remove summary' }));
      await user.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove summary' }),
      );
      expect(await screen.findByRole('alert')).toBeInTheDocument();
      rerender({ journeyId: MEDICINES });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });
});

describe('metrics and traffic lights', () => {
  const people: TestMetric[] = [
    {
      level: 'person',
      metric: metric('days', {
        name: 'Days to the first visit',
        synthetic: true,
        series: [
          { at: '2026-09-01T00:00:00.000Z', value: 2 },
          { at: '2026-10-01T00:00:00.000Z', value: 4 },
        ],
      }),
    },
    {
      level: 'person',
      metric: metric('safe', {
        name: 'People who feel safe at home',
        unit: '%',
        series: [{ at: '2026-10-01T00:00:00.000Z', value: 91 }],
        threshold: { op: '>', value: 85 },
      }),
    },
    {
      level: 'person',
      metric: metric('calls', {
        name: 'Calls about the same worry',
        unit: 'calls',
        series: [],
        threshold: { op: '<', value: 5 },
      }),
    },
  ];
  const business: TestMetric[] = [
    {
      level: 'business',
      metric: metric('cost', {
        name: 'Cost per person',
        unit: 'pounds',
        series: [{ at: '2026-10-01T00:00:00.000Z', value: 880.5 }],
        threshold: { op: '<', value: 900 },
      }),
    },
  ];

  function metricItem(listName: string, metricName: string): HTMLElement {
    const item = within(section(listName))
      .getAllByRole('listitem')
      .find((candidate) => candidate.textContent.includes(metricName));
    if (item === undefined) throw new Error(`Expected "${metricName}" under ${listName}.`);
    return item;
  }

  it('shows each metric with its name, latest value, target and traffic light', () => {
    renderBoard({ state: withMetrics([...people, ...business]) });
    expect(within(section('For people')).getAllByRole('listitem')).toHaveLength(3);
    expect(within(section('For the business')).getAllByRole('listitem')).toHaveLength(1);

    const days = metricItem('For people', 'Days to the first visit');
    expect(days).toHaveTextContent('4 days');
    expect(days).toHaveTextContent('Target: below 3 days');
    expect(days).toHaveTextContent('Off target');
    expect(days).toHaveTextContent('Synthetic demo data');

    const safe = metricItem('For people', 'People who feel safe at home');
    expect(safe).toHaveTextContent('91 %');
    expect(safe).toHaveTextContent('Target: above 85 %');
    expect(safe).toHaveTextContent('On target');

    const cost = metricItem('For the business', 'Cost per person');
    expect(cost).toHaveTextContent('880.5 pounds');
    expect(cost).toHaveTextContent('Target: below 900 pounds');
    expect(cost).toHaveTextContent('On target');
  });

  it('says "No data" for a metric with no data, and shows no value', () => {
    renderBoard({ state: withMetrics(people) });
    const calls = metricItem('For people', 'Calls about the same worry');
    expect(calls).toHaveTextContent('No data');
    expect(calls).toHaveTextContent('Target: below 5 calls');
    expect(calls.querySelector('.jm-board-metric__value')).toBeNull();
  });

  it('says "No target set" for a metric with no target, and "No data" with it', () => {
    const noTarget: Metric = {
      id: seedId('test.metric.none'),
      name: 'Home visits',
      unit: 'visits',
      source: 'manual',
      synthetic: false,
      series: [{ at: '2026-10-01T00:00:00.000Z', value: 4 }],
    };
    renderBoard({ state: withMetrics([{ level: 'person', metric: noTarget }]) });
    const item = metricItem('For people', 'Home visits');
    expect(item).toHaveTextContent('4 visits');
    expect(item).toHaveTextContent('No target set');
    expect(item).toHaveTextContent('No data');
  });

  it('shows "Synthetic demo data" only for synthetic metrics', () => {
    renderBoard({ state: withMetrics([...people, ...business]) });
    expect(screen.getAllByText('Synthetic demo data')).toHaveLength(1);
  });

  it('gives each traffic light a colour class, an icon and a word, the three different', () => {
    renderBoard({ state: withMetrics(people) });
    const shapes = new Set<string>();
    for (const [name, status, word] of [
      ['Days to the first visit', 'off-target', 'Off target'],
      ['People who feel safe at home', 'on-target', 'On target'],
      ['Calls about the same worry', 'unknown', 'No data'],
    ] as const) {
      const light = metricItem('For people', name).querySelector('.jm-health');
      expect(light).toHaveClass(`jm-health--${status}`);
      expect(light).toHaveTextContent(word);
      const icon = light?.querySelector('svg.jm-health__icon');
      expect(icon).toHaveAttribute('aria-hidden', 'true');
      shapes.add(icon?.innerHTML ?? '');
    }
    expect(shapes.size).toBe(3);
  });

  it('says so when there are no metrics for people or for the business', () => {
    renderBoard({ journeyId: MEDICINES });
    expect(within(section('For people')).getByText('No person metrics yet.')).toBeInTheDocument();
    expect(
      within(section('For the business')).getByText('No business metrics yet.'),
    ).toBeInTheDocument();
  });

  it('shows the seed’s own metrics for the frailty journey', () => {
    renderBoard();
    expect(within(section('For people')).getAllByRole('listitem')).toHaveLength(1);
    expect(within(section('For the business')).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getAllByText('Synthetic demo data').length).toBeGreaterThan(0);
  });
});

describe('top gaps', () => {
  it('lists the top five with their kind, stage and roles, and says how many more there are', () => {
    renderBoard();
    const gaps = section('Top gaps');
    expect(within(gaps).getAllByRole('listitem')).toHaveLength(5);
    expect(
      within(gaps)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([
      'Call the pharmacy about medicines',
      'Book transport to the clinic',
      'Check medicines at home',
      'Visit at home each week',
      'Reconcile the medicines list',
    ]);
    expect(itemsIn('Top gaps')).toEqual([
      'Call the pharmacy about medicinesExtra step in 3 branches · Return home · GP, Community nurse, Home care worker',
      'Book transport to the clinicMissing in 2 branches · Access care · GP, Community nurse',
      'Check medicines at homeMoved in 2 branches · Cared for · Community nurse, Home care worker',
      'Visit at home each weekDone differently in 1 branch · Cared for · Community nurse',
      'Reconcile the medicines listDone differently in 1 branch · Cared for · GP',
    ]);
    expect(within(gaps).getByText('2 more')).toBeInTheDocument();
  });

  describe('the count of gaps the list leaves out', () => {
    /** A shared branch that removes one more step, making one more gap. */
    function oneMoreGap(): Branch {
      const template = seedShared.find((branch) => branch.status === 'shared');
      if (template === undefined) throw new Error('Expected a shared branch in the seed.');
      return {
        ...template,
        id: seedId('test.branch.one-more'),
        commands: [
          {
            type: 'removeElement',
            elementId: elementTitled(v1, 'Pass the plan to the community team'),
          },
        ],
      };
    }

    it('says "3 more" when the board has eight gaps and lists five', () => {
      renderBoard({ branches: [...seedShared, oneMoreGap()] });
      expect(within(section('Top gaps')).getAllByRole('listitem')).toHaveLength(5);
      expect(within(section('Top gaps')).getByText('3 more')).toBeInTheDocument();
    });

    it('says nothing when five gaps are all there is', () => {
      const first = seedShared[0];
      if (first === undefined) throw new Error('Expected a branch in the seed.');
      renderBoard({ branches: [first, oneMoreGap()] });
      expect(within(section('Top gaps')).getAllByRole('listitem')).toHaveLength(5);
      expect(within(section('Top gaps')).queryByText(/more$/)).not.toBeInTheDocument();
    });

    it('says None, and nothing more, when there are no gaps', () => {
      renderBoard({ branches: [] });
      expect(within(section('Top gaps')).getByText('None')).toBeInTheDocument();
      expect(within(section('Top gaps')).queryByText(/more$/)).not.toBeInTheDocument();
    });
  });

  it('marks a gap that is in a proposal, and only that one', () => {
    const target = gapTitled('Book transport to the clinic');
    const branchId = target.gap.branchIds[0];
    if (branchId === undefined) throw new Error('Expected a branch behind the gap.');
    renderBoard({
      flow: {
        ...EMPTY_FLOW,
        proposals: [proposal('p1', { source: { kind: 'branches', branchIds: [branchId] } })],
      },
    });
    const marked = within(section('Top gaps'))
      .getAllByRole('listitem')
      .filter((item) => item.textContent.includes('In a proposal'));
    // Every gap that branch is behind, and no other.
    const expected = seedGaps()
      .filter((view) => view.gap.branchIds.includes(branchId))
      .map((view) => view.title);
    expect(expected).toContain('Book transport to the clinic');
    expect(expected.length).toBeLessThan(5);
    expect(marked.map((item) => item.querySelector('a')?.textContent)).toEqual(expected);
    expect(screen.getAllByText('In a proposal')).toHaveLength(expected.length);
  });

  it("shows a gap's label when it has one", () => {
    const target = gapTitled('Check medicines at home');
    const label: GapLabel = {
      gapId: target.gap.id,
      journeyId: FRAILTY,
      label: 'Medicines check',
      author: { kind: 'assistant', client: 'claude-code' },
      labelledAt: NOW,
    };
    renderBoard({ flow: { ...EMPTY_FLOW, gapLabels: [label] } });
    const items = within(section('Top gaps'))
      .getAllByRole('listitem')
      .filter((item) => item.textContent.includes('Medicines check'));
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent('Check medicines at home');
    expect(screen.getByText('Medicines check')).toBeInTheDocument();
  });

  it('shows no tag for a gap with no proposal and no label', () => {
    renderBoard();
    expect(screen.queryByText('In a proposal')).not.toBeInTheDocument();
    expect(section('Top gaps').querySelector('.jm-board-tag')).toBeNull();
  });
});

describe('open investigations', () => {
  it('lists open and reporting ones with their owner, due date and status, soonest due first', () => {
    renderBoard({
      flow: {
        ...EMPTY_FLOW,
        investigations: [
          investigation('late', { dueAt: '2026-11-20T12:00:00.000Z', status: 'reporting' }),
          investigation('soon', { dueAt: '2026-11-03T12:00:00.000Z', ownerRole: 'GP' }),
          investigation('none'),
          investigation('closed', { status: 'closed', dueAt: '2026-10-25T12:00:00.000Z' }),
          investigation('elsewhere', { journeyId: MEDICINES, dueAt: '2026-10-25T12:00:00.000Z' }),
        ],
      },
    });
    expect(itemsIn('Open investigations')).toEqual([
      'Hypothesis soonOwner: GP · Due 3 Nov 2026 · Open',
      'Hypothesis lateOwner: Pharmacist · Due 20 Nov 2026 · Reporting',
      'Hypothesis noneOwner: Pharmacist · No due date · Open',
    ]);
  });

  it('says Overdue from the day after the due day, and not on it', () => {
    renderBoard({
      flow: {
        ...EMPTY_FLOW,
        investigations: [
          investigation('yesterday', { dueAt: '2026-10-19T12:00:00.000Z' }),
          investigation('today', { dueAt: '2026-10-20T08:00:00.000Z' }),
          investigation('tomorrow', { dueAt: '2026-10-21T12:00:00.000Z' }),
        ],
      },
    });
    expect(itemsIn('Open investigations')).toEqual([
      'Hypothesis yesterdayOwner: Pharmacist · Overdue · Due 19 Oct 2026 · Open',
      'Hypothesis todayOwner: Pharmacist · Due 20 Oct 2026 · Open',
      'Hypothesis tomorrowOwner: Pharmacist · Due 21 Oct 2026 · Open',
    ]);
    expect(screen.getAllByText('Overdue')).toHaveLength(1);
  });

  it('says None when there are none', () => {
    renderBoard();
    expect(within(section('Open investigations')).getByText('None')).toBeInTheDocument();
  });
});

describe('decisions waiting', () => {
  it('lists open proposals with where they came from, their age and whether they are being investigated', () => {
    const investigating = proposal('inv', {
      source: { kind: 'person', userId: LOCAL_USER.userId },
      createdAt: '2026-10-19T12:00:00.000Z',
    });
    const open = investigation('for-inv', { id: seedId('test.investigation.opened') });
    renderBoard({
      flow: {
        ...EMPTY_FLOW,
        proposals: [
          proposal('branches', {
            source: { kind: 'branches', branchIds: ['a', 'b', 'c'] },
            createdAt: '2026-10-17T12:00:00.000Z',
          }),
          proposal('claude', { createdAt: '2026-10-20T08:00:00.000Z' }),
          investigating,
          proposal('decided', { status: 'decided' }),
          proposal('elsewhere', { journeyId: MEDICINES }),
        ],
        decisions: [
          decision('inv', investigating.id, { outcome: 'investigate', investigationId: open.id }),
        ],
        investigations: [open],
      },
    });
    expect(itemsIn('Decisions waiting')).toEqual([
      'Proposal branchesFrom 3 branches · 3 days ago',
      'Proposal invFrom you · yesterday · Investigating',
      'Proposal claudeDrafted by Claude · today',
    ]);
  });

  it('says None when nothing waits', () => {
    renderBoard();
    expect(within(section('Decisions waiting')).getByText('None')).toBeInTheDocument();
  });

  it('does not say Investigating once the investigation is closed', () => {
    const waiting = proposal('inv');
    const closed = investigation('closed', { status: 'closed' });
    renderBoard({
      flow: {
        ...EMPTY_FLOW,
        proposals: [waiting],
        decisions: [
          decision('inv', waiting.id, { outcome: 'investigate', investigationId: closed.id }),
        ],
        investigations: [closed],
      },
    });
    expect(screen.queryByText('Investigating')).not.toBeInTheDocument();
  });
});

describe('last decisions', () => {
  function decided(key: string, patch: Partial<Decision>, title = `Decided ${key}`) {
    const item = proposal(key, { title, status: 'decided' });
    return { proposal: item, decision: decision(key, item.id, patch) };
  }

  it('lists decisions newest first with their outcome, title, date and version', () => {
    const merged = decided('merged', {
      outcome: 'merge',
      decidedAt: '2026-10-19T12:00:00.000Z',
      versionId: seedId('test.version.3'),
    });
    const declined = decided('declined', {
      outcome: 'decline',
      decidedAt: '2026-10-18T12:00:00.000Z',
    });
    const investigated = decided('investigated', {
      outcome: 'investigate',
      decidedAt: '2026-10-17T12:00:00.000Z',
    });
    const third: Version = { ...frailtyVersion, id: seedId('test.version.3'), number: 3 };
    renderBoard({
      state: { ...workspace, versions: { ...workspace.versions, [third.id]: third } },
      flow: {
        ...EMPTY_FLOW,
        proposals: [investigated.proposal, declined.proposal, merged.proposal],
        decisions: [investigated.decision, declined.decision, merged.decision],
      },
    });
    expect(itemsIn('Last decisions')).toEqual([
      'Decided mergedMerged · 19 Oct 2026 · Version 3',
      'Decided declinedDeclined · 18 Oct 2026',
      'Decided investigatedInvestigation opened · 17 Oct 2026',
    ]);
  });

  it('shows at most five, and only this journey’s', () => {
    const many = Array.from({ length: 6 }, (_, index) =>
      decided(`n${index}`, { decidedAt: `2026-10-1${index}T12:00:00.000Z` }),
    );
    const other = proposal('other', { journeyId: MEDICINES, status: 'decided' });
    renderBoard({
      flow: {
        ...EMPTY_FLOW,
        proposals: [...many.map((item) => item.proposal), other],
        decisions: [
          ...many.map((item) => item.decision),
          decision('other', other.id, { decidedAt: '2026-10-19T12:00:00.000Z' }),
        ],
      },
    });
    const titles = within(section('Last decisions'))
      .getAllByRole('link')
      .map((link) => link.textContent);
    expect(titles).toEqual(['Decided n5', 'Decided n4', 'Decided n3', 'Decided n2', 'Decided n1']);
  });

  it('says None when there are none', () => {
    renderBoard();
    expect(within(section('Last decisions')).getByText('None')).toBeInTheDocument();
  });
});

describe('every list says None when it is empty', () => {
  it('says it four times on a journey with no gaps, investigations, proposals or decisions', () => {
    renderBoard({ journeyId: MEDICINES });
    expect(screen.getAllByText('None')).toHaveLength(4);
  });
});

describe('links into the grid', () => {
  const grid = (level: number, ...ids: [Id, Id, Id?, Id?]): string => {
    const [service, journey, stage, element] = ids;
    return [
      `/?level=${level}`,
      `service=${service}`,
      `journey=${journey}`,
      ...(stage === undefined ? [] : [`stage=${stage}`]),
      ...(element === undefined ? [] : [`element=${element}`]),
    ].join('&');
  };

  it("takes a gap with an element to the element at level 3, in the element's stage in the official version", () => {
    renderBoard();
    const moved = gapTitled('Check medicines at home');
    expect(moved.gap.elementId).toBe(CHECK_MEDICINES);
    expect(hrefOf('Check medicines at home')).toBe(
      grid(3, SERVICE, FRAILTY, CARED_FOR, CHECK_MEDICINES),
    );
    expect(hrefOf('Book transport to the clinic')).toBe(
      grid(3, SERVICE, FRAILTY, ACCESS_CARE, BOOK_TRANSPORT),
    );
  });

  it("uses the element's stage in the official version, not the one the draft has moved it to", () => {
    const original = workspace.journeys[FRAILTY];
    const element = original?.draft.elements[BOOK_TRANSPORT];
    if (original === undefined || element === undefined) throw new Error('Expected the seed.');
    const state: WorkspaceState = {
      ...workspace,
      journeys: {
        ...workspace.journeys,
        [FRAILTY]: {
          ...original,
          draft: {
            ...original.draft,
            elements: {
              ...original.draft.elements,
              [BOOK_TRANSPORT]: { ...element, stageId: CARED_FOR },
            },
          },
        },
      },
    };
    renderBoard({
      state,
      flow: {
        ...EMPTY_FLOW,
        investigations: [investigation('moved-in-draft', { elementId: BOOK_TRANSPORT })],
      },
    });
    const official = grid(3, SERVICE, FRAILTY, ACCESS_CARE, BOOK_TRANSPORT);
    expect(hrefOf('Book transport to the clinic')).toBe(official);
    expect(hrefOf('Hypothesis moved-in-draft')).toBe(official);
  });

  it('takes a gap with no element to its stage at level 2', () => {
    renderBoard();
    const extra = gapTitled('Call the pharmacy about medicines');
    expect(extra.gap.elementId).toBeUndefined();
    expect(hrefOf('Call the pharmacy about medicines')).toBe(
      grid(2, SERVICE, FRAILTY, RETURN_HOME),
    );
  });

  it('writes the addresses the grid reads, with exactly the keys its level uses', () => {
    renderBoard();
    const levels = new Set<number>();
    for (const link of within(section('Top gaps')).getAllByRole('link')) {
      const href = link.getAttribute('href') ?? '';
      const url = parseUrl(href.slice(1));
      levels.add(url.level);
      expect(url.serviceId).toBe(SERVICE);
      expect(url.journeyId).toBe(FRAILTY);
      expect(url.stageId).toBeDefined();
      expect(url.elementId !== undefined).toBe(url.level === 3);
      expect(href.includes('&element=')).toBe(url.level === 3);
    }
    expect([...levels].sort()).toEqual([2, 3]);
  });

  it('takes an investigation with an element to the element at level 3, in its official stage', () => {
    renderBoard({
      flow: {
        ...EMPTY_FLOW,
        investigations: [investigation('on-element', { elementId: BOOK_TRANSPORT })],
      },
    });
    expect(hrefOf('Hypothesis on-element')).toBe(
      grid(3, SERVICE, FRAILTY, ACCESS_CARE, BOOK_TRANSPORT),
    );
  });

  it("falls back to the draft's stage for an element that isn't in the official version", () => {
    const original = v1.elements[BOOK_TRANSPORT];
    const journey = workspace.journeys[FRAILTY];
    if (original === undefined || journey === undefined) throw new Error('Expected the seed.');
    const draftOnly = seedId('test.element.draft-only');
    const state: WorkspaceState = {
      ...workspace,
      journeys: {
        ...workspace.journeys,
        [FRAILTY]: {
          ...journey,
          draft: {
            ...journey.draft,
            elements: {
              ...journey.draft.elements,
              [draftOnly]: { ...original, id: draftOnly, stageId: CARED_FOR },
            },
          },
        },
      },
    };
    renderBoard({
      state,
      flow: {
        ...EMPTY_FLOW,
        investigations: [investigation('draft-only', { elementId: draftOnly })],
      },
    });
    expect(hrefOf('Hypothesis draft-only')).toBe(grid(3, SERVICE, FRAILTY, CARED_FOR, draftOnly));
  });

  it("takes an investigation with no element to its gap's link, else to the journey", () => {
    const extra = gapTitled('Call the pharmacy about medicines');
    renderBoard({
      flow: {
        ...EMPTY_FLOW,
        investigations: [
          investigation('from-gap', { gapId: extra.gap.id }),
          investigation('from-nowhere', { gapId: seedId('test.gap.unlisted') }),
          investigation('plain'),
        ],
      },
    });
    expect(hrefOf('Hypothesis from-gap')).toBe(grid(2, SERVICE, FRAILTY, RETURN_HOME));
    expect(hrefOf('Hypothesis from-nowhere')).toBe(grid(1, SERVICE, FRAILTY));
    expect(hrefOf('Hypothesis plain')).toBe(grid(1, SERVICE, FRAILTY));
  });

  it('takes a proposal to /?proposal=<id> and a decision to /?decision=<id>', () => {
    const waiting = proposal('waiting');
    const decidedProposal = proposal('done', { status: 'decided', title: 'Done one' });
    const made = decision('done', decidedProposal.id, { outcome: 'merge' });
    renderBoard({
      flow: { ...EMPTY_FLOW, proposals: [waiting, decidedProposal], decisions: [made] },
    });
    expect(hrefOf('Proposal waiting')).toBe(`/?proposal=${waiting.id}`);
    expect(hrefOf('Done one')).toBe(`/?decision=${made.id}`);
  });

  describe('a click', () => {
    it('goes in place when the host gives onNavigate, and the browser does not follow the link', () => {
      const onNavigate = vi.fn<(href: string) => void>();
      renderBoard({ onNavigate });
      const link = screen.getByRole('link', { name: 'Book transport to the clinic' });
      expect(clickPrevented(link)).toBe(true);
      expect(onNavigate).toHaveBeenCalledExactlyOnceWith(
        grid(3, SERVICE, FRAILTY, ACCESS_CARE, BOOK_TRANSPORT),
      );
    });

    it('does the same for the way back and for proposals and decisions', () => {
      const onNavigate = vi.fn<(href: string) => void>();
      const waiting = proposal('waiting');
      renderBoard({ onNavigate, flow: { ...EMPTY_FLOW, proposals: [waiting] } });
      clickPrevented(screen.getByRole('link', { name: 'Working grid' }));
      clickPrevented(screen.getByRole('link', { name: 'Proposal waiting' }));
      expect(onNavigate.mock.calls.map(([href]) => href)).toEqual([
        grid(1, SERVICE, FRAILTY),
        `/?proposal=${waiting.id}`,
      ]);
    });

    it('is the browser’s own with a modifier key, so a link opens in a new tab', () => {
      const onNavigate = vi.fn<(href: string) => void>();
      renderBoard({ onNavigate });
      const link = screen.getByRole('link', { name: 'Book transport to the clinic' });
      for (const modifier of [
        { ctrlKey: true },
        { metaKey: true },
        { shiftKey: true },
        { altKey: true },
      ]) {
        expect(clickPrevented(link, modifier)).toBe(false);
      }
      expect(clickPrevented(link, { button: 1 })).toBe(false);
      expect(onNavigate).not.toHaveBeenCalled();
    });

    it('is the browser’s own when the host gives no onNavigate', () => {
      renderBoard();
      expect(
        clickPrevented(screen.getByRole('link', { name: 'Book transport to the clinic' })),
      ).toBe(false);
    });
  });
});

// --- Print --------------------------------------------------------------------------------------

/** The text of the first block that starts with `opener`, its braces balanced. */
function blockAfter(source: string, opener: string): string {
  const start = source.indexOf(opener);
  if (start < 0) throw new Error(`Expected "${opener}" in the stylesheet.`);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') depth -= 1;
    if (depth === 0) return source.slice(open + 1, index);
  }
  throw new Error(`Expected the block after "${opener}" to close.`);
}

/** Every declaration of the rules whose selector list holds `selector`, in a block of simple rules. */
function declarations(block: string, selector: string): string[] {
  const found: string[] = [];
  for (const [, selectors = '', body = ''] of block.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (selectors.split(',').some((item) => item.trim() === selector)) {
      found.push(
        ...body
          .split(';')
          .map((item) => item.trim().replace(/\s+/g, ' '))
          .filter(Boolean),
      );
    }
  }
  return found;
}

/** A token's size in pixels, from tokens.css. */
function tokenPx(name: string): number {
  const found = new RegExp(`${name}:\\s*(\\d+)px`).exec(tokens);
  if (found?.[1] === undefined) throw new Error(`Expected the token ${name}.`);
  return Number(found[1]);
}

describe('the print rules', () => {
  const print = blockAfter(css, '@media print');

  it('sets the page to A4 with a 12 mm margin', () => {
    expect(css).toMatch(/@page\s*\{[^}]*size:\s*A4;[^}]*margin:\s*12mm;?[^}]*\}/);
  });

  it('hides the controls: the way back and the select, the remove button, an open dialog', () => {
    for (const selector of ['.jm-board-bar', '.jm-board-button', '.jm-board-error']) {
      expect(declarations(print, selector), selector).toContain('display: none');
    }
    expect(declarations(print, 'body:has(.jm-board) .jm-dialog-backdrop')).toContain(
      'display: none',
    );
  });

  it('puts the way back and the select in the bar that print hides', () => {
    renderBoard({ flow: { ...EMPTY_FLOW, narratives: [narrative()] } });
    const bar = screen.getByRole('link', { name: 'Working grid' }).closest('.jm-board-bar');
    expect(bar).not.toBeNull();
    expect(bar).toContainElement(screen.getByLabelText('Journey'));
    expect(screen.getByRole('button', { name: 'Remove summary' })).toHaveClass('jm-board-button');
  });

  it('prints links as plain text in the text colour', () => {
    const rule = declarations(print, '.jm-board a');
    expect(rule).toContain('color: var(--jm-color-text)');
    expect(rule).toContain('text-decoration: none');
  });

  it('keeps the traffic-light colours and icons', () => {
    const rule = declarations(print, '.jm-board');
    expect(rule).toContain('print-color-adjust: exact');
    expect(rule).toContain('-webkit-print-color-adjust: exact');
  });

  it('lays the sections out in two columns on paper', () => {
    const query = '@media (min-width: 720px), print';
    expect(css).toContain(query);
    expect(declarations(blockAfter(css, query), '.jm-board-grid')).toEqual([
      'grid-template-columns: repeat(2, minmax(0, 1fr))',
    ]);
  });

  it('never prints type smaller than 9 pt (12 px)', () => {
    const sizes = [...print.matchAll(/font-size:\s*var\((--jm-text-[a-z]+)\)/g)].map(([, name]) =>
      tokenPx(name ?? ''),
    );
    expect(sizes.length).toBeGreaterThan(5);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(12);
    expect(print).not.toMatch(/font-size:\s*[\d.]+(px|pt|em|rem)/);
  });

  it('keeps a title or a hypothesis to two lines on paper, so five of each fit', () => {
    const rule = declarations(print, '.jm-board-item__title');
    expect(rule).toContain('-webkit-line-clamp: 2');
    expect(rule).toContain('overflow: hidden');
  });

  it('keeps each section whole', () => {
    expect(declarations(css, '.jm-board-section')).toContain('break-inside: avoid');
  });
});

describe('the screen styles', () => {
  it('uses the design tokens only: no colour is written out', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(rgb|hsl)a?\(/i);
  });

  it('names every class with jm-board, apart from the health badge and the dialog it styles', () => {
    const classes = [...css.matchAll(/\.(jm-[a-z0-9_-]+)/gi)].map(([, name]) => name ?? '');
    const others = classes.filter(
      (name) =>
        !name.startsWith('jm-board') &&
        !['jm-health', 'jm-dialog', 'jm-dialog-backdrop', 'jm-panel-button'].includes(name),
    );
    expect(others).toEqual([]);
  });

  it('wraps long words and lets its grid cells shrink, so a phone never scrolls sideways', () => {
    expect(declarations(css, '.jm-board')).toContain('overflow-wrap: anywhere');
    expect(declarations(css, '.jm-board-grid')).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(declarations(css, '.jm-board-section')).toContain('min-width: 0');
    expect(declarations(css, '.jm-board-column')).toContain('min-width: 0');
  });

  it('keeps the writer’s line breaks in the summary', () => {
    expect(declarations(css, '.jm-board-summary')).toContain('white-space: pre-line');
  });

  it('makes every control at least 44 px tall', () => {
    for (const selector of ['.jm-board-link', '.jm-board-pick__select', '.jm-board-button']) {
      expect(declarations(css, selector), selector).toContain('min-height: 44px');
    }
  });
});
