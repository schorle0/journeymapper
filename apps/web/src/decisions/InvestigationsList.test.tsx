import { applyToWorkspace, encodeUlid, LOCAL_USER, officialVersion } from '@journeymapper/model';
import type { GapView, Id, Investigation } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { allGaps } from '../branches/modes.js';
import { SEED_NOW, seedBranches, seedWorkspace } from '../test/seed-state.js';
import { InvestigationsList } from './InvestigationsList.js';
import type { InvestigationsListProps } from './InvestigationsList.js';
import type { ActionResult } from './types.js';

// The investigations list (DECISION-CONTRACT 6.5) on the frailty demo: its order, each item's
// words, what is overdue, the buttons each status allows, and a failed change.

const workspace = seedWorkspace(SEED_NOW);
const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');
const NOW = '2026-10-20T12:00:00.000Z';

function listId(n: number): Id {
  const random = new Uint8Array(10);
  random[8] = 0xd4;
  random[9] = n;
  return encodeUlid(4_000, random);
}

/** The id of the official element with this title, so a test names a real step. */
function elementNamed(title: string): Id {
  const version = officialVersion(workspace, FRAILTY);
  const found = Object.values(version?.snapshot.elements ?? {}).find((e) => e.title === title);
  if (found === undefined) throw new Error(`Expected the seed to have the step "${title}".`);
  return found.id;
}

const CHECK_MEDICINES = elementNamed('Check medicines at home');
const VISIT = elementNamed('Visit at home each week');

/** An open investigation on the frailty journey's step "Check medicines at home". */
function investigation(n: number, overrides: Partial<Investigation> = {}): Investigation {
  return {
    id: listId(n),
    journeyId: FRAILTY,
    elementId: CHECK_MEDICINES,
    hypothesis: `Hypothesis ${n}`,
    ownerRole: 'Pharmacist',
    status: 'open',
    dueAt: '2026-11-03T00:00:00.000Z',
    openedAt: '2026-10-10T09:00:00.000Z',
    ...overrides,
  };
}

interface Spies {
  onSetStatus: ReturnType<
    typeof vi.fn<(id: Id, status: Investigation['status']) => Promise<ActionResult>>
  >;
  onSelect: ReturnType<typeof vi.fn<(investigation: Investigation) => void>>;
}

function setup(
  investigations: readonly Investigation[],
  props: Partial<InvestigationsListProps> = {},
  onSetStatus?: (id: Id, status: Investigation['status']) => Promise<ActionResult>,
) {
  const spies: Spies = {
    onSetStatus: vi.fn<(id: Id, status: Investigation['status']) => Promise<ActionResult>>(
      onSetStatus ?? (() => Promise.resolve({ ok: true })),
    ),
    onSelect: vi.fn<(investigation: Investigation) => void>(),
  };
  const result = render(
    <InvestigationsList
      investigations={investigations}
      state={workspace}
      now={NOW}
      onSetStatus={spies.onSetStatus}
      onSelect={spies.onSelect}
      {...props}
    />,
  );
  return { ...result, spies, user: userEvent.setup() };
}

/** A promise the test settles by hand, to hold a change in flight. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function items(): HTMLElement[] {
  return within(screen.getByRole('list')).getAllByRole('listitem');
}

/** The list item whose hypothesis is this one. */
function itemFor(hypothesis: string): HTMLElement {
  const found = items().find((entry) => within(entry).queryByText(hypothesis) !== null);
  if (found === undefined) throw new Error(`Expected an item for "${hypothesis}".`);
  return found;
}

/** The line under a hypothesis: its step, owner, due date and status. */
function metaOf(hypothesis: string): HTMLElement {
  const found = itemFor(hypothesis).querySelector('p');
  if (found === null) throw new Error(`Expected a line of details for "${hypothesis}".`);
  return found;
}

/** The hypotheses of the listed investigations, in the order shown. */
function order(): string[] {
  return items().map((entry) => within(entry).getAllByRole('button')[0]?.textContent ?? '');
}

let consoleError: MockInstance<typeof console.error>;
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  const errors = consoleError.mock.calls.map((call) => String(call[0]));
  vi.restoreAllMocks();
  expect(errors).toStrictEqual([]);
});

describe('InvestigationsList: the list', () => {
  it('has an empty state', () => {
    setup([]);
    expect(screen.getByText('No investigations yet.')).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });

  it('shows each investigation’s hypothesis, step, owner, due date and status in words', () => {
    setup([investigation(1)]);
    expect(
      within(itemFor('Hypothesis 1')).getByRole('button', { name: 'Hypothesis 1' }),
    ).toBeVisible();
    expect(metaOf('Hypothesis 1').textContent).toBe(
      'Check medicines at home Owner: Pharmacist Due 3 Nov 2026 Open',
    );
  });

  it('says every status in words', () => {
    setup([
      investigation(1, { status: 'open' }),
      investigation(2, { status: 'reporting' }),
      investigation(3, { status: 'closed' }),
    ]);
    expect(metaOf('Hypothesis 1').textContent).toMatch(/ Open$/);
    expect(metaOf('Hypothesis 2').textContent).toMatch(/ Reporting$/);
    expect(metaOf('Hypothesis 3').textContent).toMatch(/ Closed$/);
  });

  it('puts a heading above the list when it is given one, and above the empty state too', () => {
    setup([investigation(1)], { heading: 'Investigations' });
    expect(screen.getByRole('heading', { level: 3, name: 'Investigations' })).toBeInTheDocument();
    cleanup();
    setup([], { heading: 'Investigations' });
    expect(screen.getByRole('heading', { level: 3, name: 'Investigations' })).toBeInTheDocument();
    expect(screen.getByText('No investigations yet.')).toBeInTheDocument();
  });

  it('selects an investigation from its hypothesis, with the investigation itself', async () => {
    const chosen = investigation(2);
    const { spies, user } = setup([investigation(1), chosen]);
    await user.click(within(itemFor('Hypothesis 2')).getByRole('button', { name: 'Hypothesis 2' }));
    expect(spies.onSelect).toHaveBeenCalledExactlyOnceWith(chosen);
  });

  it('selects a closed investigation too', async () => {
    const closed = investigation(1, { status: 'closed' });
    const { spies, user } = setup([closed]);
    await user.click(screen.getByRole('button', { name: 'Hypothesis 1' }));
    expect(spies.onSelect).toHaveBeenCalledExactlyOnceWith(closed);
  });

  it('doesn’t change the investigations it is given', () => {
    const given = [investigation(2, { dueAt: '2026-12-01T00:00:00.000Z' }), investigation(1)];
    const before = structuredClone(given);
    setup(given);
    expect(given).toStrictEqual(before);
  });
});

describe('InvestigationsList: the order', () => {
  it('puts open and reporting first, then closed; each by due date, none last, then when opened', () => {
    setup([
      investigation(1, { dueAt: '2026-11-10T00:00:00.000Z', openedAt: '2026-10-01T09:00:00.000Z' }),
      investigation(2, {
        status: 'reporting',
        dueAt: '2026-11-03T00:00:00.000Z',
        openedAt: '2026-10-05T09:00:00.000Z',
      }),
      investigation(3, { dueAt: undefined, openedAt: '2026-10-02T09:00:00.000Z' }),
      investigation(4, {
        status: 'closed',
        dueAt: '2026-10-01T00:00:00.000Z',
        openedAt: '2026-09-01T09:00:00.000Z',
      }),
      investigation(5, { dueAt: '2026-11-03T00:00:00.000Z', openedAt: '2026-10-03T09:00:00.000Z' }),
      investigation(6, { dueAt: undefined, openedAt: '2026-10-01T09:00:00.000Z' }),
      investigation(7, {
        status: 'closed',
        dueAt: undefined,
        openedAt: '2026-09-02T09:00:00.000Z',
      }),
    ]);
    expect(order()).toStrictEqual([
      // Due 3 Nov: opened 3 Oct, then 5 Oct.
      'Hypothesis 5',
      'Hypothesis 2',
      // Due 10 Nov.
      'Hypothesis 1',
      // No due date: opened 1 Oct, then 2 Oct.
      'Hypothesis 6',
      'Hypothesis 3',
      // Closed: the one with a due date, then the one without.
      'Hypothesis 4',
      'Hypothesis 7',
    ]);
  });

  it('puts a reporting investigation among the open ones, by its due date', () => {
    setup([
      investigation(1, { status: 'reporting', dueAt: '2026-12-01T00:00:00.000Z' }),
      investigation(2, { status: 'open', dueAt: '2026-11-01T00:00:00.000Z' }),
    ]);
    expect(order()).toStrictEqual(['Hypothesis 2', 'Hypothesis 1']);
  });

  it('puts a closed investigation after open ones however soon it was due', () => {
    setup([
      investigation(1, { status: 'closed', dueAt: '2026-01-01T00:00:00.000Z' }),
      investigation(2, { status: 'open', dueAt: '2027-01-01T00:00:00.000Z' }),
    ]);
    expect(order()).toStrictEqual(['Hypothesis 2', 'Hypothesis 1']);
  });

  it('breaks a tie by id, so the order doesn’t depend on how they arrive', () => {
    const a = investigation(1);
    const b = investigation(2);
    setup([b, a]);
    expect(order()).toStrictEqual(['Hypothesis 1', 'Hypothesis 2']);
    cleanup();
    setup([a, b]);
    expect(order()).toStrictEqual(['Hypothesis 1', 'Hypothesis 2']);
  });

  it('compares due dates as moments, not as text', () => {
    setup([
      investigation(1, { dueAt: '2026-11-03T10:00:00Z' }),
      investigation(2, { dueAt: '2026-11-03T09:00:00.000Z' }),
    ]);
    expect(order()).toStrictEqual(['Hypothesis 2', 'Hypothesis 1']);
  });
});

describe('InvestigationsList: due dates', () => {
  it('says Due before the date, and Overdue with the date once it has passed', () => {
    setup([
      investigation(1, { dueAt: '2026-10-01T00:00:00.000Z' }),
      investigation(2, { dueAt: '2026-11-03T00:00:00.000Z' }),
    ]);
    expect(itemFor('Hypothesis 1')).toHaveTextContent('Overdue 1 Oct 2026');
    expect(itemFor('Hypothesis 1')).not.toHaveTextContent('Due 1 Oct');
    expect(itemFor('Hypothesis 2')).toHaveTextContent('Due 3 Nov 2026');
    expect(itemFor('Hypothesis 2')).not.toHaveTextContent('Overdue');
  });

  it('marks an overdue date so it stands out, and no other', () => {
    setup([
      investigation(1, { dueAt: '2026-10-01T00:00:00.000Z' }),
      investigation(2, { dueAt: '2026-11-03T00:00:00.000Z' }),
    ]);
    expect(within(itemFor('Hypothesis 1')).getByText('Overdue 1 Oct 2026')).toHaveClass(
      'jm-investigation-item__overdue',
    );
    expect(within(itemFor('Hypothesis 2')).getByText('Due 3 Nov 2026')).not.toHaveClass(
      'jm-investigation-item__overdue',
    );
  });

  it('says Overdue for a reporting investigation, but not for a closed one', () => {
    setup([
      investigation(1, { status: 'reporting', dueAt: '2026-10-01T00:00:00.000Z' }),
      investigation(2, { status: 'closed', dueAt: '2026-10-01T00:00:00.000Z' }),
    ]);
    expect(itemFor('Hypothesis 1')).toHaveTextContent('Overdue 1 Oct 2026');
    expect(itemFor('Hypothesis 2')).toHaveTextContent('Due 1 Oct 2026');
    expect(itemFor('Hypothesis 2')).not.toHaveTextContent('Overdue');
  });

  it('isn’t overdue at the moment it falls due', () => {
    setup([investigation(1, { dueAt: NOW })]);
    expect(itemFor('Hypothesis 1')).toHaveTextContent('Due 20 Oct 2026');
    expect(itemFor('Hypothesis 1')).not.toHaveTextContent('Overdue');
  });

  it('follows the time it is given', () => {
    const due = [investigation(1, { dueAt: '2026-11-03T00:00:00.000Z' })];
    const { rerender } = setup(due, { now: '2026-11-02T23:00:00.000Z' });
    expect(itemFor('Hypothesis 1')).toHaveTextContent('Due 3 Nov 2026');
    rerender(
      <InvestigationsList
        investigations={due}
        state={workspace}
        now="2026-11-04T01:00:00.000Z"
        onSetStatus={() => Promise.resolve({ ok: true })}
        onSelect={() => undefined}
      />,
    );
    expect(itemFor('Hypothesis 1')).toHaveTextContent('Overdue 3 Nov 2026');
  });

  it('says when there is no due date', () => {
    setup([investigation(1, { dueAt: undefined })]);
    expect(itemFor('Hypothesis 1')).toHaveTextContent('No due date');
    expect(itemFor('Hypothesis 1')).not.toHaveTextContent(/Due \d|Overdue/);
  });
});

describe('InvestigationsList: the step', () => {
  it('names the step from the official version', () => {
    setup([investigation(1, { elementId: VISIT })]);
    expect(itemFor('Hypothesis 1')).toHaveTextContent('Visit at home each week');
  });

  it('prefers the official version’s title to a newer one in the draft', () => {
    const renamed = applyToWorkspace(
      workspace,
      FRAILTY,
      [
        {
          type: 'updateElement',
          elementId: CHECK_MEDICINES,
          patch: { title: 'Check medicines before discharge' },
        },
      ],
      LOCAL_USER,
    );
    if (!renamed.ok) throw new Error(renamed.error.message);
    setup([investigation(1)], { state: renamed.state });
    expect(itemFor('Hypothesis 1')).toHaveTextContent('Check medicines at home');
    expect(itemFor('Hypothesis 1')).not.toHaveTextContent('before discharge');
  });

  it('names a step that is only in the draft', () => {
    const stage = Object.values(workspace.journeys[FRAILTY]?.draft.stages ?? {}).find(
      (entry) => entry.name === 'Return home',
    );
    const lane = Object.values(workspace.journeys[FRAILTY]?.draft.lanes ?? {}).find(
      (entry) => entry.name === 'Backstage',
    );
    if (stage === undefined || lane === undefined) throw new Error('Expected the seed’s grid.');
    const added = listId(90);
    const result = applyToWorkspace(
      workspace,
      FRAILTY,
      [
        {
          type: 'addElement',
          element: {
            id: added,
            stageId: stage.id,
            laneId: lane.id,
            slot: 2,
            type: 'action',
            title: 'Call the pharmacy about medicines',
            ownerRole: 'Pharmacist',
            freshness: {
              verifiedAt: SEED_NOW,
              verifiedBy: { kind: 'assistant', client: 'claude-code' },
            },
          },
        },
      ],
      LOCAL_USER,
    );
    if (!result.ok) throw new Error(result.error.message);
    setup([investigation(1, { elementId: added })], { state: result.state });
    expect(itemFor('Hypothesis 1')).toHaveTextContent('Call the pharmacy about medicines');
  });

  describe('on a gap with no step of its own', () => {
    const views: GapView[] = allGaps(workspace, seedBranches(SEED_NOW)).flatMap(
      (journey) => journey.views,
    );
    const extra = views.find((view) => view.gap.kind === 'extra');
    if (extra === undefined) throw new Error('Expected the seed to have an extra step gap.');

    it('says which stage the gap is in', () => {
      setup([investigation(1, { elementId: undefined, gapId: extra.gap.id })], { gaps: views });
      expect(itemFor('Hypothesis 1')).toHaveTextContent('A gap in Return home');
    });

    it('says which stage the gap is in when its step has gone', () => {
      setup([investigation(1, { elementId: listId(91), gapId: extra.gap.id })], { gaps: views });
      expect(itemFor('Hypothesis 1')).toHaveTextContent('A gap in Return home');
    });

    it('prefers the step to the gap, when there is a step', () => {
      setup([investigation(1, { gapId: extra.gap.id })], { gaps: views });
      expect(itemFor('Hypothesis 1')).toHaveTextContent('Check medicines at home');
      expect(itemFor('Hypothesis 1')).not.toHaveTextContent('A gap in');
    });

    it('says "No step" when the gap can’t be found', () => {
      setup([investigation(1, { elementId: undefined, gapId: listId(92) })], { gaps: views });
      expect(itemFor('Hypothesis 1')).toHaveTextContent('No step');
    });

    it('says "No step" when it isn’t given the gaps', () => {
      setup([investigation(1, { elementId: undefined, gapId: extra.gap.id })]);
      expect(itemFor('Hypothesis 1')).toHaveTextContent('No step');
    });
  });

  it('says "No step" for one with neither a step nor a gap, or whose step is gone', () => {
    setup([
      investigation(1, { elementId: undefined }),
      investigation(2, { elementId: listId(93) }),
      investigation(3, { journeyId: listId(94) }),
    ]);
    expect(itemFor('Hypothesis 1')).toHaveTextContent('No step');
    expect(itemFor('Hypothesis 2')).toHaveTextContent('No step');
    expect(itemFor('Hypothesis 3')).toHaveTextContent('No step');
  });

  it('looks for a step in its own journey only', () => {
    // The medicines journey has no step with this id.
    setup([investigation(1, { journeyId: MEDICINES })]);
    expect(itemFor('Hypothesis 1')).toHaveTextContent('No step');
  });
});

describe('InvestigationsList: the buttons a status allows', () => {
  function buttonNames(hypothesis: string): string[] {
    return within(itemFor(hypothesis))
      .getAllByRole('button')
      .slice(1)
      .map((button) => button.textContent);
  }

  it('offers Mark as reporting and Close to an open investigation', () => {
    setup([investigation(1, { status: 'open' })]);
    expect(buttonNames('Hypothesis 1')).toStrictEqual(['Mark as reporting', 'Close']);
  });

  it('offers only Close to a reporting investigation', () => {
    setup([investigation(1, { status: 'reporting' })]);
    expect(buttonNames('Hypothesis 1')).toStrictEqual(['Close']);
  });

  it('offers nothing to a closed investigation', () => {
    setup([investigation(1, { status: 'closed' })]);
    expect(buttonNames('Hypothesis 1')).toStrictEqual([]);
  });

  it('moves an open investigation to reporting', async () => {
    const { spies, user } = setup([investigation(1), investigation(2)]);
    await user.click(
      within(itemFor('Hypothesis 2')).getByRole('button', { name: 'Mark as reporting' }),
    );
    expect(spies.onSetStatus).toHaveBeenCalledExactlyOnceWith(listId(2), 'reporting');
    expect(spies.onSelect).not.toHaveBeenCalled();
  });

  it('closes an open investigation, and a reporting one', async () => {
    const { spies, user } = setup([investigation(1), investigation(2, { status: 'reporting' })]);
    await user.click(within(itemFor('Hypothesis 1')).getByRole('button', { name: 'Close' }));
    expect(spies.onSetStatus).toHaveBeenLastCalledWith(listId(1), 'closed');
    await user.click(within(itemFor('Hypothesis 2')).getByRole('button', { name: 'Close' }));
    expect(spies.onSetStatus).toHaveBeenLastCalledWith(listId(2), 'closed');
    expect(spies.onSetStatus).toHaveBeenCalledTimes(2);
  });

  it('describes each button by its investigation, so several of them can be told apart', () => {
    setup([investigation(1), investigation(2)]);
    expect(
      within(itemFor('Hypothesis 1')).getByRole('button', { name: 'Close' }),
    ).toHaveAccessibleDescription('Hypothesis 1');
    expect(
      within(itemFor('Hypothesis 2')).getByRole('button', { name: 'Mark as reporting' }),
    ).toHaveAccessibleDescription('Hypothesis 2');
  });

  it('follows the status it is given: Mark as reporting goes once it is reporting', () => {
    const open = [investigation(1)];
    const { rerender } = setup(open);
    expect(buttonNames('Hypothesis 1')).toStrictEqual(['Mark as reporting', 'Close']);
    rerender(
      <InvestigationsList
        investigations={[investigation(1, { status: 'reporting' })]}
        state={workspace}
        now={NOW}
        onSetStatus={() => Promise.resolve({ ok: true })}
        onSelect={() => undefined}
      />,
    );
    expect(buttonNames('Hypothesis 1')).toStrictEqual(['Close']);
    expect(metaOf('Hypothesis 1').textContent).toMatch(/ Reporting$/);
  });
});

describe('InvestigationsList: changing a status', () => {
  it('says Saving… on the button pressed and disables the item’s buttons until it answers', async () => {
    const pending = deferred<ActionResult>();
    const { user } = setup([investigation(1), investigation(2)], {}, () => pending.promise);
    await user.click(
      within(itemFor('Hypothesis 1')).getByRole('button', { name: 'Mark as reporting' }),
    );

    const mine = within(itemFor('Hypothesis 1'));
    expect(mine.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(mine.getByRole('button', { name: 'Close' })).toBeDisabled();
    // Another investigation’s buttons are its own.
    expect(
      within(itemFor('Hypothesis 2')).getByRole('button', { name: 'Mark as reporting' }),
    ).toBeEnabled();

    await act(async () => {
      pending.resolve({ ok: true });
      await pending.promise;
    });
    expect(mine.getByRole('button', { name: 'Mark as reporting' })).toBeEnabled();
    expect(mine.getByRole('button', { name: 'Close' })).toBeEnabled();
  });

  it('says Saving… on Close when Close was pressed', async () => {
    const pending = deferred<ActionResult>();
    const { user } = setup([investigation(1)], {}, () => pending.promise);
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Mark as reporting' })).toBeDisabled();
    await act(async () => {
      pending.resolve({ ok: true });
      await pending.promise;
    });
  });

  it('sends once when pressed again before the buttons have rendered as disabled', async () => {
    const pending = deferred<ActionResult>();
    const { spies } = setup([investigation(1)], {}, () => pending.promise);
    const close = screen.getByRole('button', { name: 'Close' });
    // Two presses in one batch: the second lands before React has drawn the disabled button.
    act(() => {
      close.click();
      close.click();
    });
    expect(spies.onSetStatus).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve({ ok: true });
      await pending.promise;
    });
  });

  it('shows the server’s message under that investigation, as it is', async () => {
    const message = 'An investigation that is closed can’t be reopened.';
    const { user } = setup([investigation(1), investigation(2)], {}, (id) =>
      Promise.resolve(id === listId(1) ? { ok: false, message } : { ok: true }),
    );
    await user.click(within(itemFor('Hypothesis 1')).getByRole('button', { name: 'Close' }));

    expect(within(itemFor('Hypothesis 1')).getByRole('alert')).toHaveTextContent(message);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(within(itemFor('Hypothesis 2')).queryByRole('alert')).not.toBeInTheDocument();
    // The buttons are back, so the person can try again.
    expect(within(itemFor('Hypothesis 1')).getByRole('button', { name: 'Close' })).toBeEnabled();
  });

  it('takes the message away when the person tries again', async () => {
    let answers = 0;
    const { spies, user } = setup([investigation(1)], {}, () => {
      answers += 1;
      return Promise.resolve(answers === 1 ? { ok: false, message: 'Not now.' } : { ok: true });
    });
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Not now.');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(spies.onSetStatus).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows a thrown error’s message, or its own words when nothing says why', async () => {
    const first = setup([investigation(1)], {}, () => Promise.reject(new Error('Offline.')));
    await first.user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Offline.');
    cleanup();

    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    const second = setup([investigation(1)], {}, () => Promise.reject('nope'));
    await second.user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The status could not be changed. Try again.',
    );
  });
});
