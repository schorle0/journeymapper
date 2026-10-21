import { applyToWorkspace, encodeUlid, LOCAL_USER, LOCAL_USER_ID } from '@journeymapper/model';
import type { Decision, Id, Proposal, WorkspaceState } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { fetchExports } from '../api/client.js';
import type { ApiResult, ExportsResponse } from '../api/types.js';
import { formatDate } from '../format.js';
import { SEED_NOW, seedWorkspace } from '../test/seed-state.js';
import { VersionsList } from './VersionsList.js';
import type { VersionsListProps } from './VersionsList.js';

// The Versions tab (DECISION-CONTRACT 6.4) on the frailty demo: one version, then three with the
// decisions that released them, Show changes, Compare with its defaults and its checks, and each
// version's Exports (DEPTH-CONTRACT 6.4) against a fake API.

vi.mock('../api/client.js', () => ({ fetchExports: vi.fn() }));
const fetchExportsMock = vi.mocked(fetchExports);

const seeded = seedWorkspace(SEED_NOW);
const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');

function versionsId(n: number): Id {
  const random = new Uint8Array(10);
  random[8] = 0xc3;
  random[9] = n;
  return encodeUlid(3_000, random);
}

/** The state with the next version of the journey released by this decision, as a merge does. */
function release(
  state: WorkspaceState,
  journeyId: Id,
  number: number,
  decisionId: Id | undefined,
  note: string,
  releasedAt: string,
): WorkspaceState {
  const result = applyToWorkspace(
    state,
    null,
    [
      {
        type: 'releaseVersion',
        version: {
          id: versionsId((journeyId === MEDICINES ? 50 : 10) + number),
          journeyId,
          number,
          note,
          releasedAt,
          ...(decisionId === undefined ? {} : { decisionId }),
        },
      },
    ],
    LOCAL_USER,
  );
  if (!result.ok) throw new Error(result.error.message);
  return result.state;
}

function proposalOf(n: number, title: string): Proposal {
  return {
    id: versionsId(20 + n),
    journeyId: FRAILTY,
    baseVersionId: versionsId(10 + n),
    title,
    source: { kind: 'assistant' },
    commands: [],
    rationale: 'Why.',
    evidenceIds: [],
    impact: {
      stagesTouched: [],
      elementsTouched: [],
      rolesTouched: [],
      agentsTouched: [],
      outcomesTouched: [],
      lintAfter: [],
      conflicts: [],
    },
    status: 'decided',
    createdAt: '2026-10-17T12:00:00.000Z',
  };
}

function decisionOf(n: number, proposal: Proposal): Decision {
  return {
    id: versionsId(30 + n),
    proposalId: proposal.id,
    outcome: 'merge',
    rationale: 'It is right.',
    decidedBy: [LOCAL_USER_ID],
    loop: 'double',
    decidedAt: '2026-10-18T09:00:00.000Z',
    versionId: versionsId(10 + n),
  };
}

const proposal2 = proposalOf(2, 'Move the pharmacy call');
const proposal3 = proposalOf(3, 'Add the home visit check');
const decision2 = decisionOf(2, proposal2);
const decision3 = decisionOf(3, proposal3);

const AT_2 = '2026-10-18T09:00:00.000Z';
const AT_3 = '2026-10-19T09:00:00.000Z';
const NOTE_2 = 'The pharmacy call moves to Return home.';
const NOTE_3 = 'Home visits are checked each week.';

const twoVersions = release(seeded, FRAILTY, 2, decision2.id, NOTE_2, AT_2);
const threeVersions = release(twoVersions, FRAILTY, 3, decision3.id, NOTE_3, AT_3);

const v1 = Object.values(seeded.versions).find((version) => version.journeyId === FRAILTY);
if (v1 === undefined) throw new Error('Expected the seed’s version 1 of the frailty journey.');
const v2Id = versionsId(12);
const v3Id = versionsId(13);

interface Spies {
  onOpenDecision: ReturnType<typeof vi.fn<(id: Id) => void>>;
  onCompare: ReturnType<typeof vi.fn<(fromVersionId: Id, to: Id) => void>>;
}

function setup(props: Partial<VersionsListProps> = {}) {
  const spies: Spies = {
    onOpenDecision: vi.fn<(id: Id) => void>(),
    onCompare: vi.fn<(fromVersionId: Id, to: Id) => void>(),
  };
  const element = (extra: Partial<VersionsListProps>) => (
    <VersionsList
      state={threeVersions}
      journeyId={FRAILTY}
      decisions={[decision2, decision3]}
      proposals={[proposal2, proposal3]}
      onOpenDecision={spies.onOpenDecision}
      onCompare={spies.onCompare}
      {...props}
      {...extra}
    />
  );
  const result = render(element({}));
  return {
    ...result,
    spies,
    user: userEvent.setup(),
    /** Renders again with other props, as the shell does when the state changes. */
    update: (extra: Partial<VersionsListProps>) => {
      result.rerender(element(extra));
    },
  };
}

function items(): HTMLElement[] {
  // The versions are the first list; an open Exports has a list of files inside its version.
  const [versions] = screen.getAllByRole('list');
  if (versions === undefined) throw new Error('Expected the list of versions.');
  return within(versions)
    .getAllByRole('listitem')
    .filter((entry) => entry.parentElement === versions);
}

/** The list item of this version number. */
function item(number: number): HTMLElement {
  const found = items().find((entry) => entry.textContent.startsWith(`Version ${number}`));
  if (found === undefined) throw new Error(`Expected an item for version ${number}.`);
  return found;
}

function fromSelect(): HTMLElement {
  return screen.getByRole('combobox', { name: 'From' });
}

function toSelect(): HTMLElement {
  return screen.getByRole('combobox', { name: 'To' });
}

function compareButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Compare' });
}

function optionNames(select: HTMLElement): (string | null)[] {
  return within(select)
    .getAllByRole('option')
    .map((option) => option.textContent);
}

let consoleError: MockInstance<typeof console.error>;
let savedNames: string[];
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  fetchExportsMock.mockReset();
  // Every version's files, as the server would name them: its own id and number.
  fetchExportsMock.mockImplementation((id): Promise<ApiResult<ExportsResponse>> => {
    const number = id === v1.id ? 1 : id === v2Id ? 2 : 3;
    return Promise.resolve({
      ok: true,
      value: {
        versionId: id,
        journeyId: FRAILTY,
        number,
        journeySlug: 'frailty-pathway-end-to-end-demo',
        files: [
          {
            path: 'README.md',
            kind: 'index',
            title: 'Index (README.md)',
            text: `# Index ${number}`,
          },
          {
            path: 'skills/access-care/SKILL.md',
            kind: 'skill',
            title: 'Access care (SKILL.md)',
            text: `# Skill ${number}`,
          },
        ],
      },
    });
  });
  // jsdom has no object URLs and doesn't follow links, so both are replaced.
  savedNames = [];
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => 'blob:file' });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => undefined });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    savedNames.push(this.download);
  });
});
afterEach(() => {
  cleanup();
  const errors = consoleError.mock.calls.map((call) => String(call[0]));
  vi.restoreAllMocks();
  Reflect.deleteProperty(URL, 'createObjectURL');
  Reflect.deleteProperty(URL, 'revokeObjectURL');
  expect(errors).toStrictEqual([]);
});

describe('VersionsList: the list', () => {
  it('says to open a journey when none is open', () => {
    setup({ journeyId: null });
    expect(screen.getByText('Open a journey to see its versions.')).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('says there are no versions for a journey without one', () => {
    setup({ state: { ...seeded, versions: {} } });
    expect(screen.getByText('No versions yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('lists three versions newest first', () => {
    setup();
    expect(items().map((entry) => entry.textContent.slice(0, 9))).toStrictEqual([
      'Version 3',
      'Version 2',
      'Version 1',
    ]);
  });

  it('shows each version’s date and note', () => {
    setup();
    expect(item(3)).toHaveTextContent(formatDate(AT_3));
    expect(within(item(3)).getByText(NOTE_3)).toBeInTheDocument();
    expect(item(2)).toHaveTextContent(formatDate(AT_2));
    expect(within(item(2)).getByText(NOTE_2)).toBeInTheDocument();
    expect(item(1)).toHaveTextContent(formatDate(SEED_NOW));
    expect(within(item(1)).getByText('Version 1 (demo)')).toBeInTheDocument();
  });

  it('shows a decided version with the proposal it merged, as a button to its decision', async () => {
    const { spies, user } = setup();
    const merged = within(item(3)).getByRole('button', {
      name: 'Merged: Add the home visit check',
    });
    await user.click(merged);
    expect(spies.onOpenDecision).toHaveBeenCalledExactlyOnceWith(decision3.id);

    await user.click(
      within(item(2)).getByRole('button', { name: 'Merged: Move the pharmacy call' }),
    );
    expect(spies.onOpenDecision).toHaveBeenLastCalledWith(decision2.id);
  });

  it('says version 1 was released without a decision, with no button to one', () => {
    setup();
    expect(within(item(1)).getByText('Released without a decision')).toBeInTheDocument();
    expect(within(item(1)).queryByRole('button', { name: /Merged/ })).not.toBeInTheDocument();
    expect(within(item(2)).queryByText('Released without a decision')).not.toBeInTheDocument();
  });

  it('still opens the decision when the proposal behind it can’t be found', async () => {
    const { spies, user } = setup({ proposals: [] });
    await user.click(within(item(3)).getByRole('button', { name: 'Merged' }));
    expect(spies.onOpenDecision).toHaveBeenCalledWith(decision3.id);
  });

  it('still opens the decision when the decision itself hasn’t loaded', async () => {
    const { spies, user } = setup({ decisions: [], proposals: [] });
    await user.click(within(item(2)).getByRole('button', { name: 'Merged' }));
    expect(spies.onOpenDecision).toHaveBeenCalledWith(decision2.id);
  });

  it('lists only the versions of the journey it is given', () => {
    // The seed's past decision already gave the medicines journey a version 2: this adds a 3.
    const both = release(seeded, MEDICINES, 3, decision2.id, 'Reviewed.', AT_2);
    setup({ state: both, journeyId: MEDICINES });
    expect(items()).toHaveLength(3);
    expect(item(3)).toHaveTextContent('Reviewed.');
    expect(item(2)).toBeInTheDocument();
    expect(item(1)).toBeInTheDocument();
  });
});

describe('VersionsList: Show changes', () => {
  it('is on every version after the first, and not on version 1', () => {
    setup();
    expect(within(item(3)).getByRole('button', { name: 'Show changes' })).toBeInTheDocument();
    expect(within(item(2)).getByRole('button', { name: 'Show changes' })).toBeInTheDocument();
    expect(within(item(1)).queryByRole('button', { name: 'Show changes' })).not.toBeInTheDocument();
  });

  it('compares a version with the one before it', async () => {
    const { spies, user } = setup();
    await user.click(within(item(3)).getByRole('button', { name: 'Show changes' }));
    expect(spies.onCompare).toHaveBeenLastCalledWith(v2Id, v3Id);

    await user.click(within(item(2)).getByRole('button', { name: 'Show changes' }));
    expect(spies.onCompare).toHaveBeenLastCalledWith(v1.id, v2Id);
    expect(spies.onCompare).toHaveBeenCalledTimes(2);
  });

  it('is described by the version it is on, so several of them can be told apart', () => {
    setup();
    expect(
      within(item(3)).getByRole('button', { name: 'Show changes' }),
    ).toHaveAccessibleDescription('Version 3');
    expect(
      within(item(2)).getByRole('button', { name: 'Show changes' }),
    ).toHaveAccessibleDescription('Version 2');
  });

  it('isn’t on the only version', () => {
    setup({ state: seeded });
    expect(screen.queryByRole('button', { name: 'Show changes' })).not.toBeInTheDocument();
  });
});

describe('VersionsList: Compare with three versions', () => {
  it('offers every version in From, and every version and the draft in To', () => {
    setup();
    expect(screen.getByRole('form', { name: 'Compare' })).toBeInTheDocument();
    expect(optionNames(fromSelect())).toStrictEqual(['Version 1', 'Version 2', 'Version 3']);
    expect(optionNames(toSelect())).toStrictEqual([
      'Version 1',
      'Version 2',
      'Version 3',
      'The draft',
    ]);
  });

  it('starts at the previous version and the latest', async () => {
    const { spies, user } = setup();
    expect(fromSelect()).toHaveDisplayValue('Version 2');
    expect(toSelect()).toHaveDisplayValue('Version 3');
    expect(compareButton()).toBeEnabled();

    await user.click(compareButton());
    expect(spies.onCompare).toHaveBeenCalledExactlyOnceWith(v2Id, v3Id);
  });

  it('compares whichever versions are picked', async () => {
    const { spies, user } = setup();
    await user.selectOptions(fromSelect(), 'Version 1');
    await user.click(compareButton());
    expect(spies.onCompare).toHaveBeenLastCalledWith(v1.id, v3Id);

    await user.selectOptions(toSelect(), 'Version 2');
    await user.click(compareButton());
    expect(spies.onCompare).toHaveBeenLastCalledWith(v1.id, v2Id);
  });

  it('compares a version with the draft as the string "draft"', async () => {
    const { spies, user } = setup();
    await user.selectOptions(fromSelect(), 'Version 3');
    await user.selectOptions(toSelect(), 'The draft');
    await user.click(compareButton());
    expect(spies.onCompare).toHaveBeenCalledExactlyOnceWith(v3Id, 'draft');
  });

  it('allows the older version on the right, and sends them as picked', async () => {
    const { spies, user } = setup();
    await user.selectOptions(fromSelect(), 'Version 3');
    await user.selectOptions(toSelect(), 'Version 1');
    await user.click(compareButton());
    expect(spies.onCompare).toHaveBeenCalledExactlyOnceWith(v3Id, v1.id);
  });

  it('disables Compare, and says why, when both name the same version', async () => {
    const { spies, user } = setup();
    expect(screen.queryByText('Choose two different versions to compare.')).not.toBeInTheDocument();

    await user.selectOptions(fromSelect(), 'Version 3');
    expect(compareButton()).toBeDisabled();
    const note = screen.getByText('Choose two different versions to compare.');
    expect(compareButton()).toHaveAccessibleDescription(note.textContent);

    // Not even a submit that doesn't come from the button gets through.
    fireEvent.submit(screen.getByRole('form', { name: 'Compare' }));
    expect(spies.onCompare).not.toHaveBeenCalled();

    await user.selectOptions(toSelect(), 'The draft');
    expect(compareButton()).toBeEnabled();
    expect(screen.queryByText('Choose two different versions to compare.')).not.toBeInTheDocument();
  });

  it('keeps following the latest versions until the person picks one', () => {
    const { update } = setup({ state: twoVersions });
    expect(fromSelect()).toHaveDisplayValue('Version 1');
    expect(toSelect()).toHaveDisplayValue('Version 2');

    update({ state: threeVersions });
    expect(fromSelect()).toHaveDisplayValue('Version 2');
    expect(toSelect()).toHaveDisplayValue('Version 3');
  });

  it('keeps what the person picked when a newer version arrives', async () => {
    const { update, user } = setup({ state: twoVersions });
    await user.selectOptions(toSelect(), 'The draft');
    update({ state: threeVersions });
    // From was never picked, so it follows; To was, so it stays.
    expect(fromSelect()).toHaveDisplayValue('Version 2');
    expect(toSelect()).toHaveDisplayValue('The draft');
  });

  it('starts again when the journey changes', async () => {
    // The medicines journey has the seed's versions 1 and 2, and the frailty journey three.
    const { update, user } = setup({ state: threeVersions });
    await user.selectOptions(fromSelect(), 'Version 1');
    await user.selectOptions(toSelect(), 'The draft');

    update({ journeyId: MEDICINES });
    expect(fromSelect()).toHaveDisplayValue('Version 1');
    expect(toSelect()).toHaveDisplayValue('Version 2');
    expect(optionNames(fromSelect())).toStrictEqual(['Version 1', 'Version 2']);
  });
});

describe('VersionsList: Compare with fewer versions', () => {
  it('with two versions starts at version 1 and version 2', async () => {
    const { spies, user } = setup({ state: twoVersions });
    expect(fromSelect()).toHaveDisplayValue('Version 1');
    expect(toSelect()).toHaveDisplayValue('Version 2');
    await user.click(compareButton());
    expect(spies.onCompare).toHaveBeenCalledExactlyOnceWith(v1.id, v2Id);
  });

  it('with only version 1 starts at it and the draft', async () => {
    const { spies, user } = setup({ state: seeded, decisions: [], proposals: [] });
    expect(optionNames(fromSelect())).toStrictEqual(['Version 1']);
    expect(optionNames(toSelect())).toStrictEqual(['Version 1', 'The draft']);
    expect(fromSelect()).toHaveDisplayValue('Version 1');
    expect(toSelect()).toHaveDisplayValue('The draft');
    expect(compareButton()).toBeEnabled();

    await user.click(compareButton());
    expect(spies.onCompare).toHaveBeenCalledExactlyOnceWith(v1.id, 'draft');
  });

  it('with only version 1 shows it as released without a decision', () => {
    setup({ state: seeded });
    expect(items()).toHaveLength(1);
    expect(within(item(1)).getByText('Released without a decision')).toBeInTheDocument();
  });

  it('with only version 1 disables Compare once the draft is swapped for it', async () => {
    const { user } = setup({ state: seeded });
    await user.selectOptions(toSelect(), 'Version 1');
    expect(compareButton()).toBeDisabled();
  });
});

describe('VersionsList: Exports', () => {
  function exportsButton(number: number): HTMLElement {
    return within(item(number)).getByRole('button', { name: 'Exports' });
  }

  it('is on every version, the first and the only one included, each closed to begin with', () => {
    setup();
    for (const number of [1, 2, 3]) {
      expect(within(item(number)).getAllByRole('button', { name: 'Exports' })).toHaveLength(1);
      expect(exportsButton(number)).toHaveAttribute('aria-expanded', 'false');
      expect(exportsButton(number)).toHaveAccessibleDescription(`Version ${number}`);
    }
    expect(screen.getAllByRole('button', { name: 'Exports' })).toHaveLength(3);
  });

  it('is on the only version too', () => {
    setup({ state: seeded });
    expect(screen.getAllByRole('button', { name: 'Exports' })).toHaveLength(1);
  });

  it('is not there without a journey or without versions', () => {
    const { unmount } = setup({ journeyId: null });
    expect(screen.queryByRole('button', { name: 'Exports' })).not.toBeInTheDocument();
    unmount();
    setup({ state: { ...seeded, versions: {} } });
    expect(screen.queryByRole('button', { name: 'Exports' })).not.toBeInTheDocument();
  });

  it('asks for nothing until one is opened', async () => {
    const { user } = setup();
    expect(fetchExportsMock).not.toHaveBeenCalled();

    await user.click(within(item(3)).getByRole('button', { name: 'Show changes' }));
    expect(fetchExportsMock).not.toHaveBeenCalled();
  });

  it('comes after the decision and Show changes in each version, in the tab order', () => {
    setup();
    expect(
      within(item(2))
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toStrictEqual(['Merged: Move the pharmacy call', 'Show changes', 'Exports']);
    expect(
      within(item(1))
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toStrictEqual(['Exports']);
  });

  it('opens one version’s files and asks for that version’s only', async () => {
    const { user } = setup();

    await user.click(exportsButton(2));

    expect(fetchExportsMock).toHaveBeenCalledExactlyOnceWith(v2Id);
    expect(exportsButton(2)).toHaveAttribute('aria-expanded', 'true');
    expect(
      await within(item(2)).findByRole('button', { name: 'Download Index (README.md)' }),
    ).toBeInTheDocument();
    expect(exportsButton(3)).toHaveAttribute('aria-expanded', 'false');
    expect(exportsButton(1)).toHaveAttribute('aria-expanded', 'false');
    expect(within(item(3)).queryByRole('button', { name: /Download/ })).not.toBeInTheDocument();
    expect(within(item(1)).queryByRole('button', { name: /Download/ })).not.toBeInTheDocument();
  });

  it('keeps one version open while another is opened, each with its own files', async () => {
    const { user } = setup();

    await user.click(exportsButton(3));
    await user.click(exportsButton(2));

    expect(fetchExportsMock.mock.calls).toStrictEqual([[v3Id], [v2Id]]);
    expect(
      await within(item(3)).findByRole('button', { name: 'Download Access care (SKILL.md)' }),
    ).toBeInTheDocument();
    expect(
      await within(item(2)).findByRole('button', { name: 'Download Access care (SKILL.md)' }),
    ).toBeInTheDocument();

    // Closing one leaves the other, and opening it again asks for nothing more.
    await user.click(exportsButton(3));
    expect(within(item(3)).queryByRole('button', { name: /Download/ })).not.toBeInTheDocument();
    expect(within(item(2)).getAllByRole('button', { name: /Download/ })).toHaveLength(2);
    await user.click(exportsButton(3));
    expect(within(item(3)).getAllByRole('button', { name: /Download/ })).toHaveLength(2);
    expect(fetchExportsMock).toHaveBeenCalledTimes(2);
  });

  it('saves a version’s file under that version’s number', async () => {
    const { user } = setup();
    await user.click(exportsButton(3));
    await user.click(
      await within(item(3)).findByRole('button', { name: 'Download Access care (SKILL.md)' }),
    );
    await user.click(exportsButton(1));
    await user.click(
      await within(item(1)).findByRole('button', { name: 'Download Index (README.md)' }),
    );

    expect(savedNames).toStrictEqual([
      'frailty-pathway-end-to-end-demo-version-3-skills-access-care-SKILL.md',
      'frailty-pathway-end-to-end-demo-version-1-README.md',
    ]);
  });

  it('keeps Show changes and the decision working beside it', async () => {
    const { spies, user } = setup();
    await user.click(exportsButton(3));
    await user.click(within(item(3)).getByRole('button', { name: 'Show changes' }));
    await user.click(within(item(3)).getByRole('button', { name: /Merged/ }));

    expect(spies.onCompare).toHaveBeenCalledExactlyOnceWith(v2Id, v3Id);
    expect(spies.onOpenDecision).toHaveBeenCalledExactlyOnceWith(decision3.id);
  });
});
