import { encodeUlid, LOCAL_USER } from '@journeymapper/model';
import type { Decision, Id, Investigation, Proposal, Version } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { formatDate, formatDateTime } from '../format';
import { SEED_NOW, seedWorkspace } from '../test/seed-state';
import { DecisionView } from './DecisionView';
import type { DecisionViewProps } from './DecisionView';

// The view of a past decision (DECISION-CONTRACT 6.4): a merge with its version, a decline, and
// an investigation, on a proposal for the frailty demo.

const state = seedWorkspace();
const FRAILTY = seedId('journey.frailty');
const DECIDED_AT = '2026-10-20T14:05:00.000Z';

function kitId(n: number): Id {
  const random = new Uint8Array(10);
  random[9] = n;
  return encodeUlid(3_000, random);
}

const V1 = Object.values(state.versions).find((version) => version.journeyId === FRAILTY);
if (V1 === undefined) throw new Error('Expected version 1 of the frailty journey.');

const proposal: Proposal = {
  id: kitId(20),
  journeyId: FRAILTY,
  baseVersionId: V1.id,
  title: 'Call the pharmacy before the home care visits',
  source: { kind: 'assistant' },
  commands: [],
  rationale: 'All three say someone rings the pharmacy first.\nThe map should show that call.',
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
  createdAt: SEED_NOW,
};

const version: Version = {
  ...V1,
  id: kitId(41),
  number: 2,
  note: 'Version 2: the pharmacy call',
  decisionId: kitId(40),
  releasedAt: DECIDED_AT,
};

const merge: Decision = {
  id: kitId(40),
  proposalId: proposal.id,
  outcome: 'merge',
  rationale: 'All three branches agree, and it changes the design.',
  decidedBy: [LOCAL_USER.userId],
  loop: 'double',
  decidedAt: DECIDED_AT,
  versionId: version.id,
};

const decline: Decision = {
  id: kitId(42),
  proposalId: proposal.id,
  outcome: 'decline',
  rationale: 'Nobody works this way.',
  decidedBy: [LOCAL_USER.userId],
  loop: 'single',
  decidedAt: DECIDED_AT,
};

const investigation: Investigation = {
  id: kitId(50),
  journeyId: FRAILTY,
  elementId: seedId('element.start-the-home-care-visits'),
  hypothesis: 'The call comes before the home care visits start.',
  ownerRole: 'Pharmacist',
  status: 'open',
  dueAt: '2026-11-03T00:00:00.000Z',
  openedAt: DECIDED_AT,
};

const investigate: Decision = {
  id: kitId(43),
  proposalId: proposal.id,
  outcome: 'investigate',
  rationale: 'We need to know when the call happens.',
  decidedBy: [LOCAL_USER.userId],
  loop: 'triple',
  decidedAt: DECIDED_AT,
  investigationId: investigation.id,
};

function renderView(props: Partial<DecisionViewProps> & Pick<DecisionViewProps, 'decision'>) {
  return {
    user: userEvent.setup(),
    ...render(
      <DecisionView
        proposal={proposal}
        onBack={() => undefined}
        onOpenVersion={() => undefined}
        {...props}
      />,
    ),
  };
}

const panel = () => screen.getByRole('complementary', { name: 'Decision' });
const section = (name: string) => screen.getByRole('region', { name });
const headings = () =>
  within(panel())
    .getAllByRole('heading')
    .map((item) => item.textContent);

describe('DecisionView: a merge', () => {
  it('says what it did, who decided and when, and the loop', () => {
    renderView({ decision: merge, version });

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Merged into version 2');
    expect(screen.getByText(`Decided by you, ${formatDateTime(DECIDED_AT)}`)).toBeInTheDocument();
    expect(screen.getByText('Double loop')).toBeInTheDocument();
  });

  it('has its h2 and then Why, Proposal and Version as h3s', () => {
    renderView({ decision: merge, version });

    expect(headings()).toStrictEqual(['Merged into version 2', 'Why', 'Proposal', 'Version']);
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
  });

  it('says why it was decided, and the proposal’s title and rationale', () => {
    renderView({ decision: merge, version });

    expect(
      within(section('Why')).getByText('All three branches agree, and it changes the design.'),
    ).toBeInTheDocument();
    const shown = section('Proposal');
    expect(within(shown).getByText(proposal.title)).toBeInTheDocument();
    expect(within(shown).getByText(/^All three say someone/).textContent).toBe(proposal.rationale);
  });

  it('opens the version it released with a button, and says when and its note', async () => {
    const onOpenVersion = vi.fn();
    const { user } = renderView({ decision: merge, version, onOpenVersion });

    const released = section('Version');
    await user.click(within(released).getByRole('button', { name: 'Version 2' }));

    expect(onOpenVersion).toHaveBeenCalledWith(version.id);
    expect(within(released).getByText(`Released ${formatDate(DECIDED_AT)}`)).toBeInTheDocument();
    expect(within(released).getByText('Version 2: the pharmacy call')).toBeInTheDocument();
  });

  it('says Merged and that the version can’t be found when it is missing', () => {
    renderView({ decision: merge });

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(/^Merged$/);
    expect(
      within(section('Version')).getByText("The version it released can't be found."),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Version/ })).not.toBeInTheDocument();
  });

  it('never shows an id', () => {
    renderView({ decision: merge, version });

    expect(panel().textContent).not.toMatch(/\b[0-9A-HJKMNP-TV-Z]{26}\b/);
  });
});

describe('DecisionView: a decline', () => {
  it('says Declined, with why and the loop, and no version or investigation', () => {
    renderView({ decision: decline });

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Declined');
    expect(screen.getByText('Single loop')).toBeInTheDocument();
    expect(within(section('Why')).getByText('Nobody works this way.')).toBeInTheDocument();
    expect(headings()).toStrictEqual(['Declined', 'Why', 'Proposal']);
  });
});

describe('DecisionView: an investigation', () => {
  it('says an investigation was opened, and shows it', () => {
    renderView({ decision: investigate, investigation });

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Investigation opened');
    expect(screen.getByText('Triple loop')).toBeInTheDocument();
    expect(headings()).toStrictEqual(['Investigation opened', 'Why', 'Proposal', 'Investigation']);
    const opened = section('Investigation');
    expect(
      within(opened).getByText('The call comes before the home care visits start.'),
    ).toBeInTheDocument();
    expect(within(opened).getByText('Owner: Pharmacist')).toBeInTheDocument();
    expect(within(opened).getByText('Due 3 Nov 2026')).toBeInTheDocument();
    expect(within(opened).getByText('Status: Open')).toBeInTheDocument();
  });

  it('says its status and when it has no due date', () => {
    renderView({
      decision: investigate,
      investigation: { ...investigation, status: 'reporting', dueAt: undefined },
    });

    const opened = section('Investigation');
    expect(within(opened).getByText('Status: Reporting')).toBeInTheDocument();
    expect(within(opened).getByText('No due date')).toBeInTheDocument();
  });

  it('says so when the investigation can’t be found', () => {
    renderView({ decision: investigate });

    expect(
      within(section('Investigation')).getByText("The investigation it opened can't be found."),
    ).toBeInTheDocument();
  });
});

describe('DecisionView: who, and the buttons', () => {
  it('says a person for someone other than the local user', () => {
    renderView({ decision: { ...decline, decidedBy: [kitId(70)] } });

    expect(
      screen.getByText(`Decided by a person, ${formatDateTime(DECIDED_AT)}`),
    ).toBeInTheDocument();
  });

  it('goes back with the Back button', async () => {
    const onBack = vi.fn();
    const { user } = renderView({ decision: decline, onBack });

    await user.click(screen.getByRole('button', { name: 'Back to decisions' }));

    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('opens the proposal when the shell can show it', async () => {
    const onOpenProposal = vi.fn();
    const { user } = renderView({ decision: investigate, investigation, onOpenProposal });

    await user.click(
      within(section('Proposal')).getByRole('button', { name: 'Show the proposal' }),
    );

    expect(onOpenProposal).toHaveBeenCalledWith(proposal.id);
  });

  it('offers no proposal button without onOpenProposal', () => {
    renderView({ decision: merge, version });

    expect(screen.queryByRole('button', { name: 'Show the proposal' })).not.toBeInTheDocument();
  });
});
