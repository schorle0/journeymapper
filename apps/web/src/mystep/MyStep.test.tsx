import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { derivedId, describeCommands, officialVersion } from '@journeymapper/model';
import type { Branch, Id, Version, WorkspaceState } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { SEED_NOW, seedBranches, seedWorkspace } from '../test/seed-state.js';
import { isOwnBranch } from './branches.js';
import { MyStep, WIDE_QUERY } from './MyStep.js';
import { PREVIEW_ID_PREFIX } from './PreviewCanvas.js';
import {
  caredForCommands,
  createMyStepStore,
  elementTitled,
  stageNamed,
  testBranch,
} from './test-kit.js';
import type { MyStepFakeStore } from './test-kit.js';

// My step (BRANCH-CONTRACT 6.2 and 6.7) on the frailty demo, with a fake store in place of the
// server: picking and the URL, the brief, releasing version 1, saving an account, My branches,
// the preview with the overlay, saving, sharing and discarding, review links, errors, and the
// page's accessibility as far as jsdom can tell. jsdom does no layout, so the canvas is given a
// size, and reduced motion is on so no fade outlives a test.

/**
 * The page's stylesheet, as written: jsdom applies no CSS, and Vitest empties imported CSS, so the
 * tests read its rules from the file. Vitest runs from the repo's root or from apps/web.
 */
const css = readFileSync(
  ['apps/web/src/mystep/MyStep.css', 'src/mystep/MyStep.css']
    .map((path) => resolve(process.cwd(), path))
    .find((path) => existsSync(path)) ?? 'MyStep.css',
  'utf8',
);

// --- The seed ------------------------------------------------------------------------------------

const workspace = seedWorkspace(SEED_NOW);
const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');
function officialOrThrow(journeyId: Id): Version {
  const found = officialVersion(workspace, journeyId);
  if (found === undefined) throw new Error('Expected the seed to release version 1.');
  return found;
}
const version = officialOrThrow(FRAILTY);
const v1 = version.snapshot;
const FRAILTY_NAME = v1.journey.name;
const MEDICINES_NAME = workspace.journeys[MEDICINES]?.draft.journey.name ?? '';
const ACCESS_CARE = stageNamed(v1, 'Access care');
const CARED_FOR = stageNamed(v1, 'Cared for');
const STAY_WELL = stageNamed(v1, 'Stay well');

const VISIT = elementTitled(v1, 'Visit at home each week');
const PASS_PLAN = elementTitled(v1, 'Pass the plan to the community team');
const CHECK_MEDICINES = elementTitled(v1, 'Check medicines at home');
const GHOST = derivedId(`ghost:${CHECK_MEDICINES}`);

const SEED_BRANCHES = seedBranches(SEED_NOW);
const PENDING = SEED_BRANCHES.find(isOwnBranch);
const THEIRS = SEED_BRANCHES.find((branch) => !isOwnBranch(branch));
if (PENDING === undefined || THEIRS === undefined) {
  throw new Error('Expected the seed to hold a pending account and others’ branches.');
}

/** The local user's draft in Cared for: one change, one removal and one move. */
const DRAFT = testBranch(version, 'draft', {
  status: 'draft',
  authorRole: 'Community nurse',
  account: { text: 'We visit every two weeks, and the plan comes by phone.', stageId: CARED_FOR },
  commands: caredForCommands(v1),
  createdAt: '2026-10-17T10:00:00.000Z',
});
/** The same changes saved privately, a little later, with no stage named. */
const PRIVATE = testBranch(version, 'private', {
  status: 'private',
  authorRole: 'Practice nurse',
  account: { text: 'The same, written again.' },
  commands: caredForCommands(v1),
  createdAt: '2026-10-17T11:00:00.000Z',
});
/** Shared a week before. */
const SHARED = testBranch(version, 'shared', {
  status: 'shared',
  authorRole: 'Frailty nurse',
  account: { text: 'Shared a while ago.', stageId: ACCESS_CARE },
  commands: caredForCommands(v1),
  createdAt: '2026-10-10T09:00:00.000Z',
});

const ALL_BRANCHES: Branch[] = [...SEED_BRANCHES, DRAFT, PRIVATE, SHARED];

/** The workspace without the medicines journey's version, so it can be released. */
function withoutMedicinesVersion(): WorkspaceState {
  return {
    ...workspace,
    versions: Object.fromEntries(
      Object.entries(workspace.versions).filter(([, item]) => item.journeyId !== MEDICINES),
    ),
  };
}

/** The workspace with version 1's two agents given other authorities. */
function withAuthorities(): WorkspaceState {
  const summary = elementTitled(v1, 'Draft the call summary');
  const rank = elementTitled(v1, 'Rank the review list');
  const elements = { ...v1.elements };
  for (const [id, authority] of [
    [summary, 'delegated'],
    [rank, 'autonomous'],
  ] as const) {
    const element = elements[id];
    if (element?.agent === undefined) throw new Error('Expected an agent.');
    elements[id] = { ...element, agent: { ...element.agent, authority } };
  }
  return {
    ...workspace,
    versions: {
      ...workspace.versions,
      [version.id]: { ...version, snapshot: { ...v1, elements } },
    },
  };
}

// --- The page ------------------------------------------------------------------------------------

/** The canvas's size, since jsdom does no layout. */
const CANVAS = { width: 343, height: 400 };
let wide = false;

function urlFor(parts: { journey?: Id; stage?: Id; role?: string; branch?: Id } = {}): string {
  const params = new URLSearchParams();
  if (parts.journey !== undefined) params.append('journey', parts.journey);
  if (parts.stage !== undefined) params.append('stage', parts.stage);
  if (parts.role !== undefined) params.append('role', parts.role);
  if (parts.branch !== undefined) params.append('branch', parts.branch);
  const query = params.toString();
  return query === '' ? '' : `?${query}`;
}

function renderMyStep(
  search = '',
  store: MyStepFakeStore = createMyStepStore(workspace, ALL_BRANCHES),
) {
  window.history.replaceState(null, '', `/my-step${search}`);
  const user = userEvent.setup();
  const view = render(<MyStep store={store} now={() => SEED_NOW} />);
  return { ...view, store, user };
}

function section(name: string): HTMLElement {
  const heading = screen.getByRole('heading', { name, level: 2 });
  const found = heading.closest('section');
  if (found === null) throw new Error(`Expected the heading "${name}" to head a section.`);
  return found;
}

function branchItem(branch: Branch): HTMLElement {
  const item = document.querySelector<HTMLElement>(`[data-branch="${branch.id}"]`);
  if (item === null) throw new Error(`Expected the branch ${branch.id} in the list.`);
  return item;
}

function dialog(): HTMLElement {
  return screen.getByRole('dialog');
}

let consoleError: MockInstance<typeof console.error>;
beforeEach(() => {
  wide = false;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const box = this.classList.contains('jm-canvas') ? CANVAS : { width: 0, height: 0 };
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
    vi.fn((query: string) => ({
      matches: query === WIDE_QUERY ? wide : query.includes('reduce'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  // React reports updates outside act, bad props and keys through console.error.
  const errors = consoleError.mock.calls.map((call) => String(call[0]));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
  expect(errors).toStrictEqual([]);
});

// --- Picking and the URL -------------------------------------------------------------------------

describe('picking', () => {
  it('lists the journeys by service with their official version', () => {
    renderMyStep();
    const journeys = section('Your journey');
    expect(within(journeys).getByRole('heading', { level: 3 }).textContent).toBe(
      workspace.services[v1.journey.serviceId]?.name,
    );
    expect(within(journeys).getByRole('link', { name: `${FRAILTY_NAME} Version 1` })).toBeVisible();
    // The seed's past decision made version 2 the medicines journey's official version.
    expect(
      within(journeys).getByRole('link', { name: `${MEDICINES_NAME} Version 2` }),
    ).toBeVisible();
    expect(document.title).toBe('My step · journeymapper');
  });

  it('puts the journey, then the stage or role, in the URL', async () => {
    const { user } = renderMyStep();
    const push = vi.spyOn(window.history, 'pushState');

    await user.click(screen.getByRole('link', { name: `${FRAILTY_NAME} Version 1` }));
    expect(window.location.pathname).toBe('/my-step');
    expect(window.location.search).toBe(urlFor({ journey: FRAILTY }));
    expect(screen.getByRole('heading', { name: 'Your step' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'By stage' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await user.click(screen.getByRole('link', { name: 'Access care' }));
    expect(window.location.search).toBe(urlFor({ journey: FRAILTY, stage: ACCESS_CARE }));
    expect(screen.getByText('Stage: Access care')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'What good looks like' })).toHaveFocus();

    await user.click(screen.getByRole('link', { name: 'Change step' }));
    expect(window.location.search).toBe(urlFor({ journey: FRAILTY }));
    await user.click(screen.getByRole('button', { name: 'By role' }));
    expect(screen.getByRole('button', { name: 'By role' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('link', { name: 'Community nurse' }));
    expect(window.location.search).toBe(urlFor({ journey: FRAILTY, role: 'Community nurse' }));
    expect(window.location.search).toBe(`?journey=${FRAILTY}&role=Community+nurse`);
    expect(screen.getByText('Role: Community nurse')).toBeVisible();

    await user.click(screen.getByRole('link', { name: 'Change journey' }));
    expect(window.location.search).toBe('');
    expect(screen.getByRole('heading', { name: 'Your journey' })).toHaveFocus();
    // Every pick is a step Back can undo.
    expect(push).toHaveBeenCalledTimes(5);
  });

  it('lists the roles the official version names', async () => {
    const { user } = renderMyStep(urlFor({ journey: FRAILTY }));
    await user.click(screen.getByRole('button', { name: 'By role' }));
    const roles = within(screen.getByRole('list', { name: 'Roles' }))
      .getAllByRole('link')
      .map((link) => link.textContent);
    expect(roles).toContain('Clinical lead');
    expect(roles).toContain('Community nurse');
    // The seed's planned step in Access care is owned by the Frailty lead, a role of its own.
    expect(roles).toContain('Frailty lead');
    expect(roles).toHaveLength(19);
  });

  it('goes back and forward through the picks', async () => {
    const { user } = renderMyStep();
    await user.click(screen.getByRole('link', { name: `${FRAILTY_NAME} Version 1` }));
    await user.click(screen.getByRole('link', { name: 'Cared for' }));
    expect(screen.getByText('Stage: Cared for')).toBeVisible();

    await act(async () => {
      window.history.back();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await waitFor(() => {
      expect(window.location.search).toBe(urlFor({ journey: FRAILTY }));
    });
    expect(screen.queryByText('Stage: Cared for')).toBeNull();
    expect(screen.getByRole('link', { name: 'Cared for' })).toBeVisible();

    await act(async () => {
      window.history.back();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await waitFor(() => {
      expect(window.location.search).toBe('');
    });
    expect(screen.getByRole('link', { name: `${FRAILTY_NAME} Version 1` })).toBeVisible();

    await act(async () => {
      window.history.forward();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await act(async () => {
      window.history.forward();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await waitFor(() => {
      expect(window.location.search).toBe(urlFor({ journey: FRAILTY, stage: CARED_FOR }));
    });
    expect(screen.getByText('Stage: Cared for')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'What good looks like' })).toBeVisible();
  });

  it('corrects a URL whose journey or stage is not there, in place', () => {
    const replace = vi.spyOn(window.history, 'replaceState');
    renderMyStep(urlFor({ journey: FRAILTY, stage: derivedId('no-such-stage') }));
    expect(window.location.search).toBe(urlFor({ journey: FRAILTY }));
    expect(replace).toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Your step' })).toBeVisible();
  });

  it('says so when the URL’s role names no step', () => {
    renderMyStep(urlFor({ journey: FRAILTY, role: 'Astronaut' }));
    expect(within(section('Your step')).getByRole('alert').textContent).toBe(
      `No step in "${FRAILTY_NAME}" names the role "Astronaut".`,
    );
    expect(screen.queryByRole('heading', { name: 'What good looks like' })).toBeNull();
  });
});

// --- The brief -----------------------------------------------------------------------------------

describe('the brief', () => {
  it('shows every part for a stage, with authority in words', () => {
    renderMyStep(urlFor({ journey: FRAILTY, stage: ACCESS_CARE }));
    const headings = screen.getAllByRole('heading', { level: 2 }).map((item) => item.textContent);
    expect(headings).toStrictEqual([
      'Your journey',
      'Your step',
      'What good looks like',
      'What happens here',
      'Agents involved',
      'When to escalate',
      'Tell us how it really works',
      'My branches',
    ]);

    const good = section('What good looks like');
    expect(within(good).getByRole('heading', { level: 3, name: 'Access care' })).toBeVisible();
    expect(within(good).getByText(v1.stages[ACCESS_CARE]?.intendedOutcome ?? '')).toBeVisible();
    expect(
      within(good).getByText(
        'Operations outcome: Calls are answered and sorted quickly, so nobody waits long to hear what happens next.',
      ),
    ).toBeVisible();

    const happens = section('What happens here');
    expect(
      within(happens)
        .getAllByRole('heading', { level: 3 })
        .map((item) => item.textContent),
    ).toStrictEqual(['Person', 'Frontstage', 'Backstage', 'Support', 'Data', 'AI agents']);
    expect(within(happens).getByText('Decide how urgent it is')).toBeVisible();
    expect(within(happens).getByText('Duty nurse')).toBeVisible();

    const agents = section('Agents involved');
    expect(agents.textContent).toContain(
      'Intake assistant assists the Care navigator. The Clinical lead is accountable for it.',
    );

    const escalate = section('When to escalate');
    expect(
      within(escalate)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toStrictEqual([
      'Draft the call summary escalates to Decide how urgent it is',
      'Draft the call summary escalates to Duty nurse',
    ]);
  });

  it('leaves out the parts with nothing in them', () => {
    renderMyStep(urlFor({ journey: FRAILTY, stage: STAY_WELL }));
    expect(screen.getByRole('heading', { name: 'What good looks like' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'What happens here' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Agents involved' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'When to escalate' })).toBeNull();
  });

  it('shows every part for a role, across its stages', () => {
    renderMyStep(urlFor({ journey: FRAILTY, role: 'Clinical lead' }));
    expect(
      within(section('What good looks like'))
        .getAllByRole('heading', { level: 3 })
        .map((item) => item.textContent),
    ).toStrictEqual(['Access care', 'Manage change']);
    expect(section('What happens here').textContent).toContain('Care navigator, in Access care');
    const agents = section('Agents involved').textContent;
    expect(agents).toContain('Intake assistant assists the Care navigator.');
    expect(agents).toContain('Review planner works alongside the Frailty nurse.');
    expect(screen.getByRole('heading', { name: 'When to escalate' })).toBeVisible();
  });

  it('says "acts for" and "acts on its own"', () => {
    renderMyStep(
      urlFor({ journey: FRAILTY, role: 'Clinical lead' }),
      createMyStepStore(withAuthorities(), []),
    );
    const agents = section('Agents involved').textContent;
    expect(agents).toContain('Intake assistant acts for the Care navigator.');
    expect(agents).toContain('Review planner acts on its own.');
  });

  it('leaves out agents and escalations for a role with none', () => {
    renderMyStep(urlFor({ journey: FRAILTY, role: 'Older person' }));
    expect(screen.getByRole('heading', { name: 'What happens here' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Agents involved' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'When to escalate' })).toBeNull();
  });
});

// --- Releasing version 1 -------------------------------------------------------------------------

describe('releasing version 1', () => {
  it('asks first, releases, then shows version 1', async () => {
    const store = createMyStepStore(withoutMedicinesVersion(), []);
    const { user } = renderMyStep('', store);
    const journeys = section('Your journey');
    expect(within(journeys).getByText('No official version yet')).toBeVisible();
    expect(within(journeys).queryByRole('link', { name: new RegExp(MEDICINES_NAME) })).toBeNull();

    await user.click(within(journeys).getByRole('button', { name: 'Release version 1' }));
    expect(dialog()).toHaveAccessibleDescription(
      `Release version 1 of "${MEDICINES_NAME}"? People can then branch from it.`,
    );
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(store.calls.releaseVersion).toStrictEqual([]);

    await user.click(within(journeys).getByRole('button', { name: 'Release version 1' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Release version 1' }));
    expect(store.calls.releaseVersion).toStrictEqual([{ journeyId: MEDICINES }]);
    const link = await within(journeys).findByRole('link', { name: `${MEDICINES_NAME} Version 1` });
    expect(within(journeys).queryByText('No official version yet')).toBeNull();
    expect(within(journeys).getByRole('status').textContent).toContain(
      `Released version 1 of "${MEDICINES_NAME}".`,
    );
    await waitFor(() => {
      expect(link).toHaveFocus();
    });
  });

  it('releases from a picked journey, then offers its steps', async () => {
    const store = createMyStepStore(withoutMedicinesVersion(), []);
    const { user } = renderMyStep(urlFor({ journey: MEDICINES }), store);
    expect(screen.queryByRole('heading', { name: 'Your step' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Release version 1' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Release version 1' }));
    const heading = await screen.findByRole('heading', { name: 'Your step' });
    await waitFor(() => {
      expect(heading).toHaveFocus();
    });
    expect(screen.getByRole('link', { name: 'Gather' })).toBeVisible();
  });

  it('shows the server’s message when the release fails', async () => {
    const store = createMyStepStore(withoutMedicinesVersion(), []);
    store.failNext.releaseVersion = {
      status: 409,
      code: 'INVALID_COMMAND',
      message: `"${MEDICINES_NAME}" already has version 1. Later versions come from a recorded decision.`,
    };
    const { user } = renderMyStep('', store);
    await user.click(screen.getByRole('button', { name: 'Release version 1' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Release version 1' }));
    const alert = within(section('Your journey')).getByRole('alert');
    await waitFor(() => {
      expect(alert.textContent).toContain('already has version 1');
    });
  });
});

// --- Saving an account ---------------------------------------------------------------------------

describe('saving an account', () => {
  const ACCOUNT = 'The first call comes from the daughter, not the person, so we ring back twice.';

  it('sends the stage with the account, then says what to ask Claude', async () => {
    const { user, store } = renderMyStep(urlFor({ journey: FRAILTY, stage: ACCESS_CARE }));
    await user.type(screen.getByRole('textbox', { name: 'Your role' }), 'Care navigator');
    await user.type(screen.getByRole('textbox', { name: 'How it really works' }), ACCOUNT);
    await user.click(screen.getByRole('button', { name: 'Save my account' }));

    expect(store.calls.saveAccount).toStrictEqual([
      { journeyId: FRAILTY, authorRole: 'Care navigator', text: ACCOUNT, stageId: ACCESS_CARE },
    ]);
    const note = within(section('Tell us how it really works')).getByRole('status');
    await waitFor(() => {
      expect(note.textContent).toContain(
        'Saved. Ask Claude to structure it: in Claude Code or Claude Desktop, say "Structure my pending accounts".',
      );
    });
    await waitFor(() => {
      expect(note.firstElementChild).toHaveFocus();
    });
    expect(screen.getByRole('textbox', { name: 'How it really works' })).toHaveValue('');
    // The new account is the newest in My branches, waiting for Claude.
    const first = within(section('My branches')).getAllByRole('listitem')[0];
    expect(first?.textContent).toContain('Waiting for Claude');
    expect(first?.textContent).toContain(ACCOUNT);
  });

  it('fills in the role from a role pick and sends no stage', async () => {
    const { user, store } = renderMyStep(urlFor({ journey: FRAILTY, role: 'Community nurse' }));
    expect(screen.getByRole('textbox', { name: 'Your role' })).toHaveValue('Community nurse');
    await user.type(screen.getByRole('textbox', { name: 'How it really works' }), `  ${ACCOUNT}  `);
    await user.click(screen.getByRole('button', { name: 'Save my account' }));
    expect(store.calls.saveAccount).toStrictEqual([
      { journeyId: FRAILTY, authorRole: 'Community nurse', text: ACCOUNT },
    ]);
  });

  it('says what is missing, under each field, and sends nothing', async () => {
    const { user, store } = renderMyStep(urlFor({ journey: FRAILTY, stage: ACCESS_CARE }));
    await user.click(screen.getByRole('button', { name: 'Save my account' }));
    const role = screen.getByRole('textbox', { name: 'Your role' });
    const text = screen.getByRole('textbox', { name: 'How it really works' });
    expect(role).toHaveAttribute('aria-invalid', 'true');
    expect(role).toHaveAccessibleDescription(
      'Only your role is shown when you share, never your name. Add your role, such as Community nurse.',
    );
    expect(text).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Write how it really works before you save.')).toBeVisible();
    expect(role).toHaveFocus();
    expect(store.calls.saveAccount).toStrictEqual([]);

    await user.type(role, 'GP');
    fireEvent.change(text, { target: { value: 'a'.repeat(20_001) } });
    await user.click(screen.getByRole('button', { name: 'Save my account' }));
    expect(
      screen.getByText('This is 20,001 characters. Shorten it to 20,000 or fewer.'),
    ).toBeVisible();
    expect(role).not.toHaveAttribute('aria-invalid');
    expect(text).toHaveFocus();
    expect(store.calls.saveAccount).toStrictEqual([]);
  });

  it('shows the server’s message in an alert when saving fails', async () => {
    const store = createMyStepStore(workspace, ALL_BRANCHES);
    store.failNext.saveAccount = {
      status: 409,
      code: 'NO_VERSION',
      message: `"${FRAILTY_NAME}" has no official version yet. Release version 1 first.`,
    };
    const { user } = renderMyStep(urlFor({ journey: FRAILTY, stage: ACCESS_CARE }), store);
    await user.type(screen.getByRole('textbox', { name: 'Your role' }), 'GP');
    await user.type(screen.getByRole('textbox', { name: 'How it really works' }), ACCOUNT);
    await user.click(screen.getByRole('button', { name: 'Save my account' }));
    const alert = within(section('Tell us how it really works')).getByRole('alert');
    await waitFor(() => {
      expect(alert.textContent).toContain('has no official version yet. Release version 1 first.');
    });
    // Nothing is lost: the account is still there to send again.
    expect(screen.getByRole('textbox', { name: 'How it really works' })).toHaveValue(ACCOUNT);
  });
});

// --- My branches ---------------------------------------------------------------------------------

describe('my branches', () => {
  it('lists only the local user’s, newest first, with their status in words', () => {
    renderMyStep(urlFor({ journey: FRAILTY }));
    const items = within(section('My branches')).getAllByRole('listitem');
    expect(items.map((item) => item.getAttribute('data-branch'))).toStrictEqual([
      PRIVATE.id,
      DRAFT.id,
      PENDING.id,
      SHARED.id,
    ]);
    expect(items.map((item) => item.querySelector('.jm-mystep-status')?.textContent)).toStrictEqual(
      ['Private', 'Draft', 'Waiting for Claude', 'Shared'],
    );
    // Others' branches aren't listed.
    for (const branch of SEED_BRANCHES.filter((item) => !isOwnBranch(item))) {
      expect(document.querySelector(`[data-branch="${branch.id}"]`)).toBeNull();
    }
  });

  it('shows a pending account’s text and what to ask Claude', () => {
    renderMyStep(urlFor({ journey: FRAILTY }));
    const item = branchItem(PENDING);
    expect(item.textContent).toContain(PENDING.account.text);
    expect(item.textContent).toContain(
      'Ask Claude to structure it: in Claude Code or Claude Desktop, say "Structure my pending accounts".',
    );
    expect(within(item).queryByRole('button', { name: 'Preview' })).toBeNull();
    expect(within(branchItem(SHARED)).queryByRole('button', { name: 'Preview' })).toBeNull();
  });
});

// --- The preview ---------------------------------------------------------------------------------

describe('the preview', () => {
  it('draws the overlay on a compact read-only canvas, with the summary lines', async () => {
    const { user } = renderMyStep(urlFor({ journey: FRAILTY, stage: ACCESS_CARE }));
    const toggle = within(branchItem(DRAFT)).getByRole('button', { name: 'Preview' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);

    expect(window.location.search).toBe(
      urlFor({ journey: FRAILTY, stage: ACCESS_CARE, branch: DRAFT.id }),
    );
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveTextContent('Close preview');
    const heading = screen.getByRole('heading', { name: 'Your branch over version 1' });
    expect(heading).toHaveFocus();

    // The canvas draws the overlay's display: what the branch removed is back, marked removed;
    // the change and the move are marked; the ghost stands where the moved step was.
    const card = (id: Id) => document.getElementById(`${PREVIEW_ID_PREFIX}jm-element-${id}`);
    expect(card(PASS_PLAN)).toHaveAttribute('data-mark', 'removed');
    expect(card(VISIT)).toHaveAttribute('data-mark', 'changed');
    expect(card(CHECK_MEDICINES)).toHaveAttribute('data-mark', 'moved');
    expect(card(GHOST)).toHaveAttribute('data-mark', 'ghost');
    expect(card(VISIT)).toHaveTextContent('Visit at home every two weeks');
    expect(screen.getByRole('region', { name: 'Blueprint canvas' })).toHaveAttribute(
      'data-readonly',
      'true',
    );
    expect(screen.getByRole('grid')).toHaveAttribute('aria-readonly', 'true');
    // Level 2 of the account's stage.
    expect(screen.getByRole('grid').closest('[data-level]')).toHaveAttribute('data-level', '2');
    expect(document.getElementById(`${PREVIEW_ID_PREFIX}jm-stage-${CARED_FOR}`)).not.toBeNull();
    expect(document.getElementById(`${PREVIEW_ID_PREFIX}jm-stage-${ACCESS_CARE}`)).toBeNull();

    const lines = within(screen.getByRole('list', { name: 'What changes' }))
      .getAllByRole('listitem')
      .map((item) => item.textContent);
    expect(lines).toStrictEqual(describeCommands(v1, DRAFT.commands));
    expect(lines).toHaveLength(3);

    // Closing it puts focus back on its toggle.
    await user.click(toggle);
    expect(window.location.search).toBe(urlFor({ journey: FRAILTY, stage: ACCESS_CARE }));
    expect(screen.queryByRole('heading', { name: 'Your branch over version 1' })).toBeNull();
    expect(toggle).toHaveFocus();
  });

  it('opens on the stage holding most changes when the account names none', async () => {
    const { user } = renderMyStep(urlFor({ journey: FRAILTY }));
    await user.click(within(branchItem(PRIVATE)).getByRole('button', { name: 'Preview' }));
    expect(document.getElementById(`${PREVIEW_ID_PREFIX}jm-stage-${CARED_FOR}`)).not.toBeNull();
    expect(screen.getByText(/^Cared for, with what you changed marked/)).toBeVisible();
  });

  it('offers adjusting on the grid only on a wide screen', () => {
    const { unmount } = renderMyStep(urlFor({ journey: FRAILTY, branch: DRAFT.id }));
    expect(screen.queryByRole('link', { name: 'Adjust on the grid' })).toBeNull();
    unmount();
    wide = true;
    renderMyStep(urlFor({ journey: FRAILTY, branch: DRAFT.id }));
    const service = v1.journey.serviceId;
    expect(screen.getByRole('link', { name: 'Adjust on the grid' })).toHaveAttribute(
      'href',
      `/?level=1&service=${service}&journey=${FRAILTY}&branch=${DRAFT.id}&mode=adjust`,
    );
  });

  it('saves a draft privately without asking, and says so', async () => {
    const { user, store } = renderMyStep(urlFor({ journey: FRAILTY, branch: DRAFT.id }));
    await user.click(screen.getByRole('button', { name: 'Save privately' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(store.calls.saveBranch).toStrictEqual([DRAFT.id]);
    const preview = screen
      .getByRole('heading', { name: 'Your branch over version 1' })
      .closest('section');
    if (preview === null) throw new Error('Expected the preview.');
    const note = within(preview).getByRole('status');
    await waitFor(() => {
      expect(note.textContent).toContain('Saved privately. Only you can see it.');
    });
    await waitFor(() => {
      expect(note.firstElementChild).toHaveFocus();
    });
    // Still open, now private: Save privately has gone, Share and Discard stay.
    expect(branchItem(DRAFT).querySelector('.jm-mystep-status')?.textContent).toBe('Private');
    expect(screen.queryByRole('button', { name: 'Save privately' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Share' })).toBeVisible();
  });

  it('asks before sharing, in the contract’s words, then shares', async () => {
    const { user, store } = renderMyStep(urlFor({ journey: FRAILTY, branch: DRAFT.id }));
    await user.click(screen.getByRole('button', { name: 'Share' }));
    expect(dialog()).toHaveAccessibleDescription(
      'Share this branch? It will show your role, not your name.',
    );
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    expect(store.calls.shareBranch).toStrictEqual([]);

    await user.click(screen.getByRole('button', { name: 'Share' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Share branch' }));
    expect(store.calls.shareBranch).toStrictEqual([DRAFT.id]);
    const note = within(section('My branches')).getAllByRole('status').at(-1);
    await waitFor(() => {
      expect(note?.textContent).toContain('Shared. It shows your role, not your name.');
    });
    await waitFor(() => {
      expect(note?.firstElementChild).toHaveFocus();
    });
    // A shared branch can't change, so its preview closes.
    expect(window.location.search).toBe(urlFor({ journey: FRAILTY }));
    expect(screen.queryByRole('heading', { name: 'Your branch over version 1' })).toBeNull();
    expect(branchItem(DRAFT).querySelector('.jm-mystep-status')?.textContent).toBe('Shared');
    expect(screen.queryByRole('alert', { name: /isn't yours/ })).toBeNull();
    expect(document.body.textContent).not.toContain("That branch isn't yours, or it's gone.");
  });

  it('asks before discarding, then puts focus on the list', async () => {
    const { user, store } = renderMyStep(urlFor({ journey: FRAILTY, branch: PRIVATE.id }));
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(dialog()).toHaveAccessibleDescription("Discard this branch? It can't be brought back.");
    await user.click(within(dialog()).getByRole('button', { name: 'Discard branch' }));
    expect(store.calls.discardBranch).toStrictEqual([PRIVATE.id]);
    const list = within(section('My branches')).getByRole('list', { name: 'My branches' });
    await waitFor(() => {
      expect(list).toHaveFocus();
    });
    expect(document.querySelector(`[data-branch="${PRIVATE.id}"]`)).toBeNull();
    expect(within(section('My branches')).getAllByRole('status').at(-1)?.textContent).toContain(
      'Discarded your branch.',
    );
    expect(window.location.search).toBe(urlFor({ journey: FRAILTY }));
    expect(document.body.textContent).not.toContain("That branch isn't yours, or it's gone.");
  });

  it('shows the server’s message in an alert when sharing fails', async () => {
    const store = createMyStepStore(workspace, ALL_BRANCHES);
    store.failNext.shareBranch = {
      status: 409,
      code: 'WRONG_STATUS',
      message: 'A shared branch can’t change.',
    };
    const { user } = renderMyStep(urlFor({ journey: FRAILTY, branch: DRAFT.id }), store);
    await user.click(screen.getByRole('button', { name: 'Share' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Share branch' }));
    const preview = screen
      .getByRole('heading', { name: 'Your branch over version 1' })
      .closest('section');
    if (preview === null) throw new Error('Expected the preview.');
    await waitFor(() => {
      expect(within(preview).getByRole('alert').textContent).toContain(
        'A shared branch can’t change.',
      );
    });
    // The preview stays, with its actions ready again.
    expect(screen.getByRole('button', { name: 'Share' })).toBeEnabled();
  });
});

// --- Review links --------------------------------------------------------------------------------

describe('review links', () => {
  it('opens the branch’s preview on its journey and stage once branches load', async () => {
    const store = createMyStepStore(workspace, [], {
      branches: { status: 'loading', rev: 0, list: [] },
    });
    renderMyStep(urlFor({ branch: DRAFT.id }), store);
    // While the branches load, the link waits, and says nothing.
    expect(window.location.search).toBe(urlFor({ branch: DRAFT.id }));
    expect(screen.queryByText("That branch isn't yours, or it's gone.")).toBeNull();

    act(() => {
      store.set({ branches: { status: 'ready', rev: 1, list: ALL_BRANCHES } });
    });
    expect(window.location.search).toBe(
      urlFor({ journey: FRAILTY, stage: CARED_FOR, branch: DRAFT.id }),
    );
    expect(screen.getByText('Stage: Cared for')).toBeVisible();
    const heading = screen.getByRole('heading', { name: 'Your branch over version 1' });
    await waitFor(() => {
      expect(heading).toHaveFocus();
    });
  });

  it('keeps the journey and stage it opened on when the branch is shared or discarded', async () => {
    const { user, store } = renderMyStep(urlFor({ branch: DRAFT.id }));
    await user.click(screen.getByRole('button', { name: 'Share' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Share branch' }));
    expect(store.calls.shareBranch).toStrictEqual([DRAFT.id]);
    await screen.findByText('Shared. It shows your role, not your name.');
    expect(window.location.search).toBe(urlFor({ journey: FRAILTY, stage: CARED_FOR }));
    expect(screen.getByText('Stage: Cared for')).toBeVisible();
    cleanup();

    const again = renderMyStep(urlFor({ branch: PRIVATE.id }));
    await again.user.click(screen.getByRole('button', { name: 'Discard' }));
    await again.user.click(within(dialog()).getByRole('button', { name: 'Discard branch' }));
    await screen.findByText('Discarded your branch.');
    expect(window.location.search).toBe(urlFor({ journey: FRAILTY, stage: CARED_FOR }));
    expect(document.body.textContent).not.toContain("That branch isn't yours, or it's gone.");
  });

  it('says another person’s branch, or one that is gone, isn’t theirs', () => {
    for (const id of [THEIRS.id, derivedId('gone')]) {
      const { unmount } = renderMyStep(urlFor({ branch: id }));
      expect(screen.getAllByRole('alert')[0]?.textContent).toContain(
        "That branch isn't yours, or it's gone.",
      );
      expect(window.location.search).toBe('');
      expect(screen.queryByRole('heading', { name: 'Your branch over version 1' })).toBeNull();
      unmount();
    }
  });
});

// --- Loading -------------------------------------------------------------------------------------

describe('loading', () => {
  it('says it is loading, then that the server can’t be reached', () => {
    const store = createMyStepStore(null, [], { status: 'loading' });
    renderMyStep('', store);
    expect(screen.getByText('Loading…')).toHaveAttribute('role', 'status');
    act(() => {
      store.set({ status: 'error' });
    });
    const message = screen
      .getAllByRole('alert')
      .find((item) => /pnpm start/.test(item.textContent));
    expect(message?.textContent).toBe("Can't reach the local server. Start it with pnpm start.");
    expect(within(message ?? document.body).getByText('pnpm start').tagName).toBe('CODE');
    expect(screen.queryByText(/pnpm dev/)).not.toBeInTheDocument();
  });

  it('says when the branches didn’t load', () => {
    const store = createMyStepStore(workspace, [], {
      branches: { status: 'error', rev: 0, list: [] },
      lastError: { status: 0, code: 'NETWORK', message: 'Can’t reach the local server.' },
    });
    renderMyStep(urlFor({ journey: FRAILTY }), store);
    expect(within(section('My branches')).getByRole('alert').textContent).toContain(
      'Your branches didn’t load. Can’t reach the local server.'.replace('didn’t', "didn't"),
    );
  });
});

// --- Accessibility -------------------------------------------------------------------------------

describe('accessibility', () => {
  /** The page's own controls: everything a person can operate, apart from the canvas's items. */
  function controls(): HTMLElement[] {
    return Array.from(
      document.querySelectorAll<HTMLElement>('button, a[href], input, textarea, select, summary'),
    ).filter((item) => item.closest('.jm-canvas') === null && item.closest('.jm-dialog') === null);
  }

  it('names every control, makes each 44 px tall, and repeats no id', async () => {
    const { user } = renderMyStep(
      urlFor({ journey: FRAILTY, stage: ACCESS_CARE, branch: DRAFT.id }),
    );
    wide = true;
    // Every kind of control is on the page: picks, the form, the list, the preview and a message.
    await user.click(screen.getByRole('button', { name: 'Save privately' }));
    await screen.findByText('Saved privately. Only you can see it.');

    const buttons = screen.getAllByRole('button');
    expect(screen.getAllByRole('button', { name: /\S/ })).toHaveLength(buttons.length);
    const links = screen.getAllByRole('link');
    expect(screen.getAllByRole('link', { name: /\S/ })).toHaveLength(links.length);
    const fields = screen.getAllByRole('textbox');
    expect(fields).toHaveLength(2);
    expect(screen.getAllByRole('textbox', { name: /\S/ })).toHaveLength(2);

    const found = controls();
    expect(found.length).toBeGreaterThan(8);
    for (const item of found) {
      expect(item.classList.contains('jm-mystep-target'), item.outerHTML.slice(0, 120)).toBe(true);
    }
    // The class is 44 px tall in the stylesheet, and so are the dialog's buttons on this page.
    expect(css).toMatch(/\.jm-mystep-target \{\s*min-height: 44px;\s*\}/);
    expect(css).toMatch(
      /body:has\(\.jm-mystep\) \.jm-dialog \.jm-panel-button \{\s*min-height: 44px;/,
    );

    // Every id on the page is used once: the preview's canvas writes its ids with its prefix.
    const ids = Array.from(document.querySelectorAll('[id]')).map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.some((id) => id.startsWith(`${PREVIEW_ID_PREFIX}jm-`))).toBe(true);
    expect(ids.filter((id) => id.startsWith('jm-'))).toStrictEqual([]);
  });

  it('has one main, a banner and headings in order', () => {
    renderMyStep(urlFor({ journey: FRAILTY, stage: ACCESS_CARE, branch: DRAFT.id }));
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.getAllByRole('banner')).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('My step');
    const levels = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6'))
      .filter((item) => item.closest('.jm-canvas') === null)
      .map((item) => Number(item.tagName.slice(1)));
    for (const [index, level] of levels.entries()) {
      const previous = index === 0 ? 0 : (levels[index - 1] ?? 0);
      expect(level, `heading ${index} jumps from h${previous} to h${level}`).toBeLessThanOrEqual(
        previous + 1,
      );
    }
    expect(screen.getByRole('link', { name: 'Working grid' })).toHaveAttribute(
      'href',
      `/?level=1&service=${v1.journey.serviceId}&journey=${FRAILTY}`,
    );
  });
});
