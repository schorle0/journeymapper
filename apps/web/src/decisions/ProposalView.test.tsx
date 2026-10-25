import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  applyToWorkspace,
  encodeUlid,
  LOCAL_USER,
  proposalReview,
  removeProposalLines,
} from '@journeymapper/model';
import type {
  AnyCommand,
  Branch,
  Command,
  Decision,
  Id,
  ImpactSummary,
  Investigation,
  Proposal,
  ProposalReview,
  WorkspaceState,
} from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { formatDate } from '../format';
import { SEED_NOW, seedBranches, seedWorkspace } from '../test/seed-state';
import { ProposalView } from './ProposalView';
import type { ActionResult, DecideInput } from './types';

// The proposal view (DECISION-CONTRACT 6.3) on proposals written against version 1 of the frailty
// demo, with reviews from the model's own `proposalReview`, as the shell computes them. The main
// proposal comes from the three shared branches and has four lines:
//
//   0 addElement 'Call the pharmacy about medicines'     1 linkElements (0) to 'Start the home…'
//   2 linkElements 'Hand over to home care' to (0)        3 updateElement 'Draft the call summary'
//
// Lines 1 and 2 need line 0; nothing needs lines 1, 2 or 3.

const state = seedWorkspace();
const branches = seedBranches();
const FRAILTY = seedId('journey.frailty');
const NURSE = seedId('branch.nurse');
const HOME_CARE_WORKER = seedId('branch.home-care-worker');
const GP = seedId('branch.gp');
const TESTED = seedId('evidence.draft-the-call-summary-tested');
const QUALITATIVE = seedId('evidence.check-medicines-at-home-qualitative');
const START_VISITS = seedId('element.start-the-home-care-visits');
const HAND_OVER = seedId('element.hand-over-to-home-care');
const CALL_SUMMARY = seedId('element.draft-the-call-summary');
const FILED_AT = '2026-10-15T09:00:00.000Z';
const TITLE = 'Call the pharmacy before the home care visits';
const RATIONALE = 'All three say someone rings the pharmacy first.\nThe map should show that call.';

function kitId(n: number): Id {
  const random = new Uint8Array(10);
  random[9] = n;
  return encodeUlid(3_000, random);
}

const NEW_STEP = kitId(1);
const V1 = Object.values(state.versions).find((version) => version.journeyId === FRAILTY);
if (V1 === undefined) throw new Error('Expected version 1 of the frailty journey.');
const BASE = V1.snapshot;

const COMMANDS: Command[] = [
  {
    type: 'addElement',
    element: {
      id: NEW_STEP,
      stageId: seedId('stage.return-home'),
      laneId: seedId('lane.backstage'),
      slot: 2,
      type: 'action',
      title: 'Call the pharmacy about medicines',
      ownerRole: 'Community nurse',
      freshness: { verifiedAt: FILED_AT, verifiedBy: { kind: 'assistant', client: 'claude-code' } },
    },
  },
  { type: 'linkElements', link: { id: kitId(2), from: NEW_STEP, to: START_VISITS, kind: 'flow' } },
  { type: 'linkElements', link: { id: kitId(3), from: HAND_OVER, to: NEW_STEP, kind: 'flow' } },
  {
    type: 'updateElement',
    elementId: CALL_SUMMARY,
    patch: { description: 'The duty nurse signs off every summary.' },
  },
];

const LINE_TEXTS = [
  "Add 'Call the pharmacy about medicines' in Backstage, Return home",
  "Link 'Call the pharmacy about medicines' to 'Start the home care visits'",
  "Link 'Hand over to home care' to 'Call the pharmacy about medicines'",
  "Change 'Draft the call summary': set the description to 'The duty nurse signs off every summary.'",
];

const NO_IMPACT: ImpactSummary = {
  stagesTouched: [],
  elementsTouched: [],
  rolesTouched: [],
  agentsTouched: [],
  outcomesTouched: [],
  lintAfter: [],
  conflicts: [],
};

function proposalOf(overrides: Partial<Proposal> = {}): Proposal {
  return {
    id: kitId(20),
    journeyId: FRAILTY,
    baseVersionId: V1?.id ?? '',
    title: TITLE,
    source: { kind: 'branches', branchIds: [NURSE, HOME_CARE_WORKER, GP] },
    commands: COMMANDS,
    rationale: RATIONALE,
    evidenceIds: [TESTED, QUALITATIVE],
    impact: NO_IMPACT,
    status: 'open',
    createdAt: FILED_AT,
    ...overrides,
  };
}

function reviewOf(workspace: WorkspaceState, proposal: Proposal): ProposalReview {
  const result = proposalReview(workspace, proposal, SEED_NOW);
  if (!result.ok) throw new Error(result.error.message);
  return result.review;
}

function applied(workspace: WorkspaceState, journeyId: Id | null, commands: AnyCommand[]) {
  const result = applyToWorkspace(workspace, journeyId, commands, LOCAL_USER);
  if (!result.ok) throw new Error(result.error.message);
  return result.state;
}

/** The draft after 'Start the home care visits' is removed and a stage renamed: line 1 conflicts. */
const diverged = applied(state, FRAILTY, [
  { type: 'removeElement', elementId: START_VISITS },
  { type: 'renameStage', stageId: seedId('stage.stay-well'), name: 'Stay well at home' },
]);

const CLAUDE_EVIDENCE = kitId(30);
/** The workspace with a piece of evidence Claude added. */
const withClaudeEvidence = (() => {
  const result = applyToWorkspace(
    state,
    FRAILTY,
    [
      {
        type: 'addEvidence',
        evidence: {
          id: CLAUDE_EVIDENCE,
          attachedTo: CALL_SUMMARY,
          strength: 'quantitative',
          summary: 'Nurses corrected most draft summaries in the trial.',
          source: 'Trial notes',
          addedBy: { kind: 'assistant', client: 'claude-code' },
          addedAt: SEED_NOW,
        },
      },
    ],
    { kind: 'assistant', client: 'claude-code' },
  );
  if (!result.ok) throw new Error(result.error.message);
  return result.state;
})();

const DECISION_ID = kitId(40);
const VERSION_2 = kitId(41);
/** The workspace with version 2 of the frailty journey, released by `DECISION_ID`. */
const released = applied(state, null, [
  {
    type: 'releaseVersion',
    version: {
      id: VERSION_2,
      journeyId: FRAILTY,
      number: 2,
      note: TITLE,
      releasedAt: SEED_NOW,
      decisionId: DECISION_ID,
    },
  },
]);

function decisionOf(overrides: Partial<Decision> = {}): Decision {
  return {
    id: DECISION_ID,
    proposalId: kitId(20),
    outcome: 'merge',
    rationale: 'All three branches agree.',
    decidedBy: [LOCAL_USER.userId],
    loop: 'double',
    decidedAt: SEED_NOW,
    versionId: VERSION_2,
    ...overrides,
  };
}

const investigation: Investigation = {
  id: kitId(50),
  journeyId: FRAILTY,
  elementId: START_VISITS,
  hypothesis: 'The call comes before the visits.',
  ownerRole: 'Pharmacist',
  status: 'open',
  openedAt: SEED_NOW,
};

// Read from disk: Vitest gives an empty string for a CSS file imported with ?raw.
const viewCss = readFileSync(resolve(import.meta.dirname, 'ProposalView.css'), 'utf8');

const OK: ActionResult = { ok: true };
type EditFn = (patch: { title?: string; rationale?: string }) => Promise<ActionResult>;
type RemoveFn = (lines: number[]) => Promise<ActionResult>;
type DecideFn = (input: DecideInput) => Promise<ActionResult>;
const editSpy = (answer: EditFn = () => Promise.resolve(OK)) => vi.fn<EditFn>(answer);
const removeSpy = (answer: RemoveFn = () => Promise.resolve(OK)) => vi.fn<RemoveFn>(answer);
const decideSpy = (answer: DecideFn = () => Promise.resolve(OK)) => vi.fn<DecideFn>(answer);

interface HarnessProps {
  proposal?: Proposal;
  workspace?: WorkspaceState;
  /** In place of the review the harness works out, as the shell does. */
  review?: ProposalReview | null;
  reviewError?: string;
  branches?: readonly Branch[];
  decisions?: readonly Decision[];
  investigations?: readonly Investigation[];
  busy?: boolean;
  onBack?: () => void;
  onEdit?: EditFn;
  onRemoveLines?: RemoveFn;
  onDecide?: DecideFn;
  onOpenDecision?: (id: Id) => void;
}

/**
 * The view with its proposal kept the way the shell keeps it: a successful edit or removal
 * changes the proposal before the call resolves, as the store refetches the flow first
 * (DECISION-CONTRACT 6.1), and the review is worked out again from it.
 */
function Harness({
  proposal: initial = proposalOf(),
  workspace = state,
  review,
  reviewError,
  branches: visible = branches,
  decisions = [],
  investigations = [],
  busy,
  onBack = () => undefined,
  onEdit = () => Promise.resolve(OK),
  onRemoveLines = () => Promise.resolve(OK),
  onDecide = () => Promise.resolve(OK),
  onOpenDecision = () => undefined,
}: HarnessProps) {
  const [proposal, setProposal] = useState(initial);
  const computed = proposalReview(workspace, proposal, SEED_NOW);
  return (
    <ProposalView
      state={workspace}
      proposal={proposal}
      review={review === undefined ? (computed.ok ? computed.review : null) : review}
      reviewError={reviewError}
      branches={visible}
      decisions={decisions}
      investigations={investigations}
      now={SEED_NOW}
      busy={busy}
      onBack={onBack}
      onEdit={async (patch) => {
        const result = await onEdit(patch);
        if (result.ok) {
          setProposal((current) => ({ ...current, ...patch }));
        }
        return result;
      }}
      onRemoveLines={async (lines) => {
        const result = await onRemoveLines(lines);
        if (result.ok) {
          setProposal((current) => ({
            ...current,
            commands: removeProposalLines(BASE, current.commands, lines).commands,
          }));
        }
        return result;
      }}
      onDecide={onDecide}
      onOpenDecision={onOpenDecision}
    />
  );
}

function renderView(props: HarnessProps = {}) {
  return { user: userEvent.setup(), ...render(<Harness {...props} />) };
}

/** A promise the test settles when it likes, to look at the view while a call is in flight. */
function pending() {
  let settle: (result: ActionResult) => void = () => undefined;
  const promise = new Promise<ActionResult>((resolve) => {
    settle = resolve;
  });
  return {
    promise,
    settle: async (result: ActionResult) => {
      await act(async () => {
        settle(result);
        await promise;
      });
    },
  };
}

const panel = () => screen.getByRole('complementary', { name: 'Proposal' });
const section = (name: string) => screen.getByRole('region', { name });
const headings = () =>
  within(panel())
    .getAllByRole('heading')
    .map((item) => item.textContent);
const button = (name: string) => screen.getByRole('button', { name });
const removeButtons = () => screen.queryAllByRole('button', { name: 'Remove line' });
const removeButton = (index: number) => {
  const found = removeButtons()[index];
  if (found === undefined) throw new Error(`Expected a Remove line button at ${index}.`);
  return found;
};
const lineItems = () => within(section('Lines')).queryAllByRole('listitem');
const field = (name: string) => screen.getByRole('textbox', { name });
const ULID = /\b[0-9A-HJKMNP-TV-Z]{26}\b/;

describe('ProposalView: the heading', () => {
  it('names the proposal, its journey, where it came from and when', () => {
    renderView();

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(TITLE);
    expect(screen.getByText('Frailty pathway, end to end (demo)')).toBeInTheDocument();
    expect(
      screen.getByText('From 3 branches: Community nurse, Home care worker, GP'),
    ).toBeInTheDocument();
    expect(screen.getByText(`Filed 2 days ago, ${formatDate(FILED_AT)}`)).toBeInTheDocument();
  });

  it('says Claude drafted an assistant’s proposal', () => {
    renderView({ proposal: proposalOf({ source: { kind: 'assistant' } }) });

    expect(screen.getByText('Drafted by Claude')).toBeInTheDocument();
  });

  it('says From you for the local user’s proposal, and From a person for another’s', () => {
    const { unmount } = renderView({
      proposal: proposalOf({ source: { kind: 'person', userId: LOCAL_USER.userId } }),
    });
    expect(screen.getByText('From you')).toBeInTheDocument();
    unmount();

    renderView({ proposal: proposalOf({ source: { kind: 'person', userId: kitId(70) } }) });
    expect(screen.getByText('From a person')).toBeInTheDocument();
  });

  it('is one landmark, with its h2 and then its h3s in the contract’s order', () => {
    renderView();

    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(headings()).toStrictEqual([
      TITLE,
      'Why',
      'Evidence',
      'Accounts behind it',
      'What it changes',
      'Lines',
      'Decide',
    ]);
    for (const heading of within(panel()).getAllByRole('heading').slice(1)) {
      expect(heading.tagName).toBe('H3');
    }
  });

  it('puts Conflicts and Released with it in their places when there are any', () => {
    renderView({ workspace: diverged });

    expect(headings()).toStrictEqual([
      TITLE,
      'Why',
      'Evidence',
      'Accounts behind it',
      'What it changes',
      'Conflicts',
      'Released with it',
      'Lines',
      'Decide',
    ]);
  });

  it('goes back with the Back button', async () => {
    const onBack = vi.fn();
    const { user } = renderView({ onBack });

    await user.click(button('Back to decisions'));

    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('never shows an id', () => {
    renderView({ workspace: diverged });

    expect(panel().textContent).not.toMatch(ULID);
  });

  it('is 360 px wide, with rows at least 44 px and summaries at least 24 px tall', () => {
    expect(viewCss).toMatch(/\.jm-proposal\s*\{[^}]*width:\s*360px/);
    expect(viewCss).toMatch(/\.jm-proposal-line\s*\{[^}]*min-height:\s*44px/);
    expect(viewCss).toMatch(/\.jm-proposal__disclosure summary\s*\{[^}]*min-height:\s*24px/);
  });

  it('uses the design tokens and no colours of its own', () => {
    expect(viewCss).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(viewCss).not.toMatch(/\b(rgb|rgba|hsl|hsla)\(/);
    const sizes = viewCss.match(/font-size:[^;]+;/g) ?? [];
    expect(sizes.length).toBeGreaterThan(0);
    for (const size of sizes) {
      expect(size).toMatch(/var\(--jm-text-/);
    }
  });
});

describe('ProposalView: how a proposal stands', () => {
  it('says nothing more while it waits', () => {
    renderView();

    expect(screen.queryByRole('button', { name: 'Open the decision' })).not.toBeInTheDocument();
    expect(screen.queryByText(/^Merged|^Declined|^Investigating/)).not.toBeInTheDocument();
  });

  it('says a merged proposal went into its version and links to the decision', async () => {
    const onOpenDecision = vi.fn();
    const { user } = renderView({
      workspace: released,
      proposal: proposalOf({ status: 'decided' }),
      decisions: [decisionOf()],
      onOpenDecision,
    });

    expect(screen.getByText('Merged into version 2')).toBeInTheDocument();
    await user.click(button('Open the decision'));

    expect(onOpenDecision).toHaveBeenCalledWith(DECISION_ID);
  });

  it('says Declined, and links to the last decision', async () => {
    const onOpenDecision = vi.fn();
    const earlier = decisionOf({
      id: kitId(42),
      outcome: 'investigate',
      investigationId: investigation.id,
      versionId: undefined,
      decidedAt: '2026-10-16T09:00:00.000Z',
    });
    const last = decisionOf({ id: kitId(43), outcome: 'decline', versionId: undefined });
    const { user } = renderView({
      proposal: proposalOf({ status: 'decided' }),
      decisions: [last, earlier],
      investigations: [investigation],
      onOpenDecision,
    });

    expect(screen.getByText('Declined')).toBeInTheDocument();
    await user.click(button('Open the decision'));

    expect(onOpenDecision).toHaveBeenCalledWith(kitId(43));
  });

  it('says Investigating while its investigation is open, and keeps it open to decide', async () => {
    const onOpenDecision = vi.fn();
    const decision = decisionOf({
      id: kitId(44),
      outcome: 'investigate',
      investigationId: investigation.id,
      versionId: undefined,
    });
    const { user } = renderView({
      decisions: [decision],
      investigations: [investigation],
      onOpenDecision,
    });

    expect(screen.getByText('Investigating')).toBeInTheDocument();
    expect(button('Edit')).toBeEnabled();
    expect(screen.getByRole('region', { name: 'Decide' })).toBeInTheDocument();
    await user.click(button('Open the decision'));
    expect(onOpenDecision).toHaveBeenCalledWith(kitId(44));
  });

  it('offers nothing to edit, remove or decide on a decided proposal', () => {
    renderView({
      workspace: released,
      proposal: proposalOf({ status: 'decided' }),
      decisions: [decisionOf()],
    });

    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(removeButtons()).toHaveLength(0);
    expect(screen.queryByRole('region', { name: 'Decide' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Conflicts' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Released with it' })).not.toBeInTheDocument();
  });

  it('shows a decided proposal’s lines as written and its impact as stored, not replayed', () => {
    const stored: ImpactSummary = {
      ...NO_IMPACT,
      stagesTouched: [seedId('stage.return-home')],
      elementsTouched: [START_VISITS],
    };
    renderView({
      workspace: released,
      proposal: proposalOf({ status: 'decided', impact: stored }),
      decisions: [decisionOf()],
    });

    const lines = lineItems();
    expect(lines.map((item) => item.textContent)).toStrictEqual(
      LINE_TEXTS.map((text, index) => `${index + 1}. ${text}`),
    );
    expect(within(section('Lines')).queryByText('Conflict')).not.toBeInTheDocument();
    const changes = section('What it changes');
    expect(within(changes).getByText('Stages: Return home')).toBeInTheDocument();
    expect(within(changes).getByText('Steps: Start the home care visits')).toBeInTheDocument();
    expect(within(changes).getByText('Checks after: No warnings')).toBeInTheDocument();
  });
});

describe('ProposalView: why, and editing it', () => {
  it('shows the rationale with its line breaks, and Edit', () => {
    renderView();

    const why = section('Why');
    const text = within(why).getByText(/All three say someone/);
    expect(text.textContent).toBe(RATIONALE);
    expect(viewCss).toMatch(/\.jm-proposal__text\s*\{[^}]*white-space:\s*pre-wrap/);
    expect(within(why).getByRole('button', { name: 'Edit' })).toBeEnabled();
  });

  it('swaps the rationale for a form with the title and why, and puts the focus in the title', async () => {
    const { user } = renderView();

    await user.click(button('Edit'));

    expect(field('Title')).toHaveValue(TITLE);
    expect(field('Title')).toHaveFocus();
    expect(field('Title')).toBeRequired();
    expect(field('Why')).toHaveValue(RATIONALE);
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(
      within(section('Why')).queryByText(/^All three say/, { selector: 'p' }),
    ).not.toBeInTheDocument();
    expect(button('Save')).toBeInTheDocument();
    expect(button('Cancel')).toBeInTheDocument();
  });

  it('goes back on Cancel without sending, drops the changes and focuses Edit', async () => {
    const onEdit = editSpy();
    const { user } = renderView({ onEdit });
    await user.click(button('Edit'));
    await user.type(field('Title'), ' and more');

    await user.click(button('Cancel'));

    expect(onEdit).not.toHaveBeenCalled();
    expect(button('Edit')).toHaveFocus();
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(TITLE);
    await user.click(button('Edit'));
    expect(field('Title')).toHaveValue(TITLE);
  });

  it('sends only what changed, trimmed, then shows it, says so and focuses Edit', async () => {
    const onEdit = editSpy();
    const { user } = renderView({ onEdit });
    await user.click(button('Edit'));
    await user.clear(field('Title'));
    await user.type(field('Title'), '  Ring the pharmacy first  ');

    await user.click(button('Save'));

    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onEdit).toHaveBeenCalledWith({ title: 'Ring the pharmacy first' });
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Ring the pharmacy first');
    expect(screen.queryByRole('textbox', { name: 'Title' })).not.toBeInTheDocument();
    expect(button('Edit')).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('Saved the proposal.');
  });

  it('sends the rationale alone when only it changed', async () => {
    const onEdit = editSpy();
    const { user } = renderView({ onEdit });
    await user.click(button('Edit'));
    await user.type(field('Why'), ' The GP agrees.');

    await user.click(button('Save'));

    expect(onEdit).toHaveBeenCalledWith({ rationale: `${RATIONALE} The GP agrees.` });
    expect(within(section('Why')).getByText(/The GP agrees\.$/)).toBeInTheDocument();
  });

  it('closes without sending when nothing changed', async () => {
    const onEdit = editSpy();
    const { user } = renderView({ onEdit });
    await user.click(button('Edit'));

    await user.click(button('Save'));

    expect(onEdit).not.toHaveBeenCalled();
    expect(button('Edit')).toHaveFocus();
  });

  it('asks for a title and a rationale, under each, focusing the first', async () => {
    const onEdit = editSpy();
    const { user } = renderView({ onEdit });
    await user.click(button('Edit'));
    await user.clear(field('Title'));
    await user.clear(field('Why'));
    await user.type(field('Why'), '   ');

    await user.click(button('Save'));

    expect(field('Title')).toHaveAttribute('aria-invalid', 'true');
    expect(field('Title')).toHaveAccessibleDescription('Give the proposal a title.');
    expect(field('Why')).toHaveAccessibleDescription('Write why this change is needed.');
    expect(field('Title')).toHaveFocus();
    expect(onEdit).not.toHaveBeenCalled();
  });

  it('takes a title of up to 120 characters', async () => {
    const onEdit = editSpy();
    const { user } = renderView({ onEdit });
    await user.click(button('Edit'));
    await user.clear(field('Title'));
    await user.click(field('Title'));
    await user.paste('a'.repeat(121));

    await user.click(button('Save'));

    expect(field('Title')).toHaveAccessibleDescription(
      'Keep the title to 120 characters or fewer.',
    );
    expect(onEdit).not.toHaveBeenCalled();

    await user.type(field('Title'), '{Backspace}');
    await user.click(button('Save'));
    expect(onEdit).toHaveBeenCalledWith({ title: 'a'.repeat(120) });
  });

  it('shows the server’s message in an alert in the form, and keeps the form', async () => {
    const onEdit = editSpy(() =>
      Promise.resolve({ ok: false, message: 'This proposal was already decided.' }),
    );
    const { user } = renderView({ onEdit });
    await user.click(button('Edit'));
    await user.type(field('Title'), ' now');

    await user.click(button('Save'));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This proposal was already decided.');
    expect(section('Why')).toContainElement(alert);
    expect(field('Title')).toHaveValue(`${TITLE} now`);
    expect(button('Save')).toHaveFocus();
  });

  it('says Saving… and disables what sends while the call is in flight', async () => {
    const call = pending();
    const onEdit = editSpy(() => call.promise);
    const { user } = renderView({ onEdit });
    await user.click(button('Edit'));
    await user.type(field('Title'), ' now');

    await user.click(button('Save'));

    expect(button('Saving…')).toBeDisabled();
    expect(button('Cancel')).toBeDisabled();
    expect(field('Title')).toBeDisabled();
    expect(panel()).toHaveAttribute('aria-busy', 'true');
    for (const item of removeButtons()) {
      expect(item).toBeDisabled();
    }
    expect(screen.getByRole('radio', { name: 'Decline' })).toBeDisabled();

    await call.settle(OK);
    expect(panel()).not.toHaveAttribute('aria-busy');
    expect(button('Edit')).toHaveFocus();
  });

  it('sends with Enter in the title', async () => {
    const onEdit = editSpy();
    const { user } = renderView({ onEdit });
    await user.click(button('Edit'));

    await user.type(field('Title'), ' now{Enter}');

    expect(onEdit).toHaveBeenCalledWith({ title: `${TITLE} now` });
  });
});

describe('ProposalView: evidence and the accounts behind it', () => {
  it('shows each piece of evidence with its strength, summary, source and who added it', () => {
    renderView();

    const evidence = section('Evidence');
    const items = within(evidence).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    // Strongest first.
    expect(items[0]).toHaveTextContent(/^Tested/);
    expect(items[0]).toHaveTextContent(/A small trial with duty nurses found/);
    expect(items[0]).toHaveTextContent(/Source: /);
    expect(items[0]).toHaveTextContent(/by you$/);
    expect(items[1]).toHaveTextContent(/^Qualitative/);
  });

  it('says Claude added Claude’s evidence', () => {
    renderView({
      workspace: withClaudeEvidence,
      proposal: proposalOf({ evidenceIds: [CLAUDE_EVIDENCE] }),
    });

    const item = within(section('Evidence')).getByRole('listitem');
    expect(item).toHaveTextContent('Quantitative');
    expect(item).toHaveTextContent('Nurses corrected most draft summaries in the trial.');
    expect(item).toHaveTextContent('Source: Trial notes');
    expect(item).toHaveTextContent('by Claude (claude-code)');
  });

  it('says when there is none', () => {
    renderView({ proposal: proposalOf({ evidenceIds: [] }) });

    expect(within(section('Evidence')).getByText('No evidence attached.')).toBeInTheDocument();
  });

  it('collapses each account under its role, in the proposal’s order', async () => {
    const { user } = renderView();

    const accounts = section('Accounts behind it');
    const summaries = within(accounts)
      .getAllByText(/./, { selector: 'summary' })
      .map((summary) => summary.textContent);
    expect(summaries).toStrictEqual(['Community nurse', 'Home care worker', 'GP']);
    const nurse = branches.find((branch) => branch.id === NURSE);
    const text = within(accounts).getByText(nurse?.account.text ?? '');
    expect(text).not.toBeVisible();
    expect(text.closest('details')).not.toHaveAttribute('open');

    await user.click(within(accounts).getByText('Community nurse'));

    expect(text).toBeVisible();
  });

  it('leaves the accounts out for a proposal that has no branches behind it', () => {
    renderView({ proposal: proposalOf({ source: { kind: 'assistant' } }) });

    expect(screen.queryByRole('region', { name: 'Accounts behind it' })).not.toBeInTheDocument();
  });

  it('says so when none of its branches can be shown', () => {
    renderView({ branches: [] });

    expect(
      within(section('Accounts behind it')).getByText(
        "The branches behind it can't be shown right now.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('From 3 branches')).toBeInTheDocument();
  });
});

describe('ProposalView: what it changes', () => {
  it('names the stages, steps, roles, agents and outcomes it touches', () => {
    renderView();

    const changes = section('What it changes');
    expect(within(changes).getByText('Stages: Access care, Return home')).toBeInTheDocument();
    expect(
      within(changes).getByText(
        'Steps: Call the pharmacy about medicines, Start the home care visits, Draft the call summary, Hand over to home care',
      ),
    ).toBeInTheDocument();
    expect(
      within(changes).getByText(
        'Roles: Care navigator, Clinical lead, Community nurse, Discharge coordinator, Duty nurse, Home care worker',
      ),
    ).toBeInTheDocument();
    expect(within(changes).getByText('Agents: Intake assistant')).toBeInTheDocument();
    expect(within(changes).getByText('Outcomes:')).toBeInTheDocument();
    expect(
      within(changes).getByText(
        'People feel safe and looked after in their first weeks back at home.',
      ),
    ).toBeInTheDocument();
  });

  it('says None for each empty list and No warnings with nothing to check', () => {
    const review = reviewOf(state, proposalOf());
    renderView({ review: { ...review, impact: NO_IMPACT } });

    const changes = section('What it changes');
    for (const label of ['Stages', 'Steps', 'Roles', 'Agents', 'Outcomes']) {
      expect(within(changes).getByText(`${label}: None`)).toBeInTheDocument();
    }
    expect(within(changes).getByText('Checks after: No warnings')).toBeInTheDocument();
    expect(within(changes).queryByText(/./, { selector: 'summary' })).not.toBeInTheDocument();
  });

  it('counts the warnings after it, expandable to the list', async () => {
    const review = reviewOf(state, proposalOf());
    const { user } = renderView();
    // The step that wasn't verified, the weak decision, the stale source and the step at risk; the
    // new link fixes the handoff.
    expect(review.impact.lintAfter).toHaveLength(4);

    const summary = within(section('What it changes')).getByText('Checks after: 4 warnings');
    expect(summary.tagName).toBe('SUMMARY');
    const message = screen.getByText(review.impact.lintAfter[0]?.message ?? '');
    expect(message).not.toBeVisible();

    await user.click(summary);

    expect(message).toBeVisible();
    expect(screen.getByText(review.impact.lintAfter[1]?.message ?? '')).toBeVisible();
    expect(screen.getByText(review.impact.lintAfter[2]?.message ?? '')).toBeVisible();
    expect(screen.getByText(review.impact.lintAfter[3]?.message ?? '')).toBeVisible();
  });

  it('says 1 warning for one', () => {
    const review = reviewOf(state, proposalOf());
    const one = { ...review.impact, lintAfter: review.impact.lintAfter.slice(0, 1) };
    renderView({ review: { ...review, impact: one } });

    expect(
      within(section('What it changes')).getByText('Checks after: 1 warning'),
    ).toBeInTheDocument();
  });

  it('names a step the proposal removes, from the draft, since the next version lacks it', () => {
    renderView({
      proposal: proposalOf({
        commands: [
          { type: 'removeElement', elementId: seedId('element.book-transport-to-the-clinic') },
        ],
      }),
    });

    // Removing it also touches the step that linked to it.
    expect(
      within(section('What it changes')).getByText(
        'Steps: Decide how urgent it is, Book transport to the clinic',
      ),
    ).toBeInTheDocument();
  });
});

describe('ProposalView: sources in what it changes (CONTEXT-CONTRACT 2.3)', () => {
  const READY = seedId('element.decide-if-they-are-ready-to-go-home');
  const checked = { verifiedAt: FILED_AT, verifiedBy: LOCAL_USER };
  const policy = {
    id: kitId(80),
    label: 'Discharge policy',
    url: 'https://example.org/discharge-policy',
    system: 'SharePoint',
    freshness: checked,
  };
  const guidance = { id: kitId(81), label: 'Frailty register guidance', freshness: checked };
  const checklist = { id: kitId(82), label: 'Ward checklist', freshness: checked };
  const addChecklist: Command = { type: 'addSource', elementId: CALL_SUMMARY, source: checklist };

  /** The items of What it changes, in order. */
  const impactItems = () =>
    Array.from(section('What it changes').querySelectorAll('.jm-proposal__impact > li')).map(
      (item) => item.textContent,
    );

  it('puts a line for each step whose sources change right after the steps', () => {
    renderView({ proposal: proposalOf({ commands: [...COMMANDS, addChecklist] }) });

    const items = impactItems();
    const steps = items.findIndex((text) => text.startsWith('Steps: '));
    expect(steps).toBe(1);
    expect(items[steps + 1]).toBe('Sources on "Draft the call summary": 1 added');
    expect(items[steps + 2]).toMatch(/^Roles: /);
    expect(items.filter((text) => text.startsWith('Sources on '))).toHaveLength(1);
  });

  it('counts sources added, removed and changed on a version that has some', () => {
    const versionId = kitId(84);
    const withSources = applied(state, FRAILTY, [
      { type: 'addSource', elementId: READY, source: policy },
      { type: 'addSource', elementId: READY, source: guidance },
    ]);
    const released2 = applied(withSources, null, [
      {
        type: 'releaseVersion',
        version: {
          id: versionId,
          journeyId: FRAILTY,
          number: 2,
          note: 'Sources',
          releasedAt: SEED_NOW,
          decisionId: kitId(85),
        },
      },
    ]);
    renderView({
      workspace: released2,
      proposal: proposalOf({
        baseVersionId: versionId,
        commands: [
          { type: 'removeSource', sourceId: guidance.id },
          {
            type: 'updateSource',
            sourceId: policy.id,
            patch: { freshness: { verifiedAt: SEED_NOW, verifiedBy: LOCAL_USER } },
          },
          { type: 'addSource', elementId: READY, source: checklist },
        ],
      }),
    });

    expect(impactItems()).toContain(
      'Sources on "Decide if they are ready to go home": 1 added, 1 removed, 1 changed',
    );
    expect(impactItems()[1]).toBe('Steps: Decide if they are ready to go home');
    expect(impactItems()[2]).toBe(
      'Sources on "Decide if they are ready to go home": 1 added, 1 removed, 1 changed',
    );
  });

  it('shows a decided proposal’s source lines as it was written', () => {
    renderView({
      workspace: released,
      proposal: proposalOf({ status: 'decided', commands: [...COMMANDS, addChecklist] }),
      decisions: [decisionOf()],
    });

    expect(impactItems()).toContain('Sources on "Draft the call summary": 1 added');
  });

  it('has no source line when no step’s sources change', () => {
    renderView();

    expect(impactItems().some((text) => text.startsWith('Sources on '))).toBe(false);
  });
});

describe('ProposalView: conflicts and what is released with it', () => {
  it('lists each conflict with its line and the model’s message', () => {
    const review = reviewOf(diverged, proposalOf());
    renderView({ workspace: diverged });

    const conflicts = section('Conflicts');
    const items = within(conflicts).getAllByRole('listitem');
    expect(items).toHaveLength(1);
    expect(
      within(items[0] as HTMLElement).getByText(
        "Line 2: Link 'Call the pharmacy about medicines' to an element",
      ),
    ).toBeInTheDocument();
    expect(
      within(items[0] as HTMLElement).getByText(review.lines[1]?.conflict?.message ?? 'missing'),
    ).toBeInTheDocument();
  });

  it('marks the line that conflicts with a word, and only that line', () => {
    renderView({ workspace: diverged });

    const lines = lineItems();
    expect(within(lines[1] as HTMLElement).getByText('Conflict')).toBeInTheDocument();
    expect(within(section('Lines')).getAllByText('Conflict')).toHaveLength(1);
  });

  it('says what the draft releases with it, and lists it', () => {
    renderView({ workspace: diverged });

    const released = section('Released with it');
    expect(
      within(released).getByText(
        "The draft has 2 changes that aren't in version 1 yet. Merging releases them too.",
      ),
    ).toBeInTheDocument();
    expect(
      within(released)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toStrictEqual([
      "Remove 'Start the home care visits' from Frontstage, Return home and its 2 links",
      "Rename the stage 'Stay well' to 'Stay well at home'",
    ]);
  });

  it('leaves both out when there is nothing to say', () => {
    renderView();

    expect(screen.queryByRole('region', { name: 'Conflicts' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Released with it' })).not.toBeInTheDocument();
    expect(within(section('Lines')).queryByText('Conflict')).not.toBeInTheDocument();
  });

  it('blocks the merge with the review’s words', () => {
    renderView({ workspace: diverged });

    expect(button('Merge and release version 2')).toBeDisabled();
    expect(button('Merge and release version 2')).toHaveAccessibleDescription(
      'Resolve the conflict first: remove the line that conflicts, or change the draft so it applies.',
    );
  });
});

describe('ProposalView: the lines', () => {
  it('lists each line, numbered, with Remove line described by it', () => {
    renderView();

    const lines = lineItems();
    expect(lines.map((item) => item.textContent.replace(/Remove line$/, ''))).toStrictEqual(
      LINE_TEXTS.map((text, index) => `${index + 1}. ${text}`),
    );
    expect(removeButtons()).toHaveLength(4);
    expect(removeButton(1)).toHaveAccessibleDescription(`2. ${LINE_TEXTS[1] ?? ''}`);
  });

  it('removes a line nobody needs straight away, says so, and focuses the line in its place', async () => {
    const onRemoveLines = removeSpy();
    const { user } = renderView({ onRemoveLines });

    await user.click(removeButton(1));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onRemoveLines).toHaveBeenCalledTimes(1);
    expect(onRemoveLines).toHaveBeenCalledWith([1]);
    expect(lineItems()).toHaveLength(3);
    expect(screen.getByRole('status')).toHaveTextContent('Removed the line.');
    expect(removeButton(1)).toHaveFocus();
    expect(removeButton(1)).toHaveAccessibleDescription(`2. ${LINE_TEXTS[2] ?? ''}`);
  });

  it('focuses the last line after the last line is removed', async () => {
    const { user } = renderView();

    await user.click(removeButton(3));

    expect(lineItems()).toHaveLength(3);
    expect(removeButton(2)).toHaveFocus();
  });

  it('asks first when other lines need the line, naming them', async () => {
    const onRemoveLines = removeSpy();
    const { user } = renderView({ onRemoveLines });

    await user.click(removeButton(0));

    const dialog = screen.getByRole('dialog', {
      name: 'Remove this line and the 2 lines that need it?',
    });
    expect(dialog).toHaveAccessibleDescription('Lines 2 and 3 need line 1, so they go too.');
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(within(dialog).getByRole('button', { name: 'Remove 3 lines' })).toBeInTheDocument();
    expect(onRemoveLines).not.toHaveBeenCalled();
  });

  it('removes the line and the lines that need it once confirmed, and focuses what is left', async () => {
    const onRemoveLines = removeSpy();
    const { user } = renderView({ onRemoveLines });
    await user.click(removeButton(0));

    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove 3 lines' }),
    );

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onRemoveLines).toHaveBeenCalledWith([0, 1, 2]);
    expect(lineItems()).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent('Removed 3 lines.');
    expect(removeButton(0)).toHaveFocus();
    expect(removeButton(0)).toHaveAccessibleDescription(`1. ${LINE_TEXTS[3] ?? ''}`);
  });

  it('says “the line that needs it” for one', async () => {
    const { user } = renderView({ proposal: proposalOf({ commands: COMMANDS.slice(0, 2) }) });

    await user.click(removeButton(0));

    const dialog = screen.getByRole('dialog', {
      name: 'Remove this line and the line that needs it?',
    });
    expect(dialog).toHaveAccessibleDescription('Line 2 needs line 1, so it goes too.');
    expect(within(dialog).getByRole('button', { name: 'Remove 2 lines' })).toBeInTheDocument();
  });

  it('does nothing on Cancel, and gives the focus back to the button', async () => {
    const onRemoveLines = removeSpy();
    const { user } = renderView({ onRemoveLines });
    await user.click(removeButton(0));

    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));

    expect(onRemoveLines).not.toHaveBeenCalled();
    expect(lineItems()).toHaveLength(4);
    expect(removeButton(0)).toHaveFocus();
  });

  it('focuses the Lines heading once no line is left', async () => {
    const { user } = renderView({ proposal: proposalOf({ commands: COMMANDS.slice(3) }) });

    await user.click(removeButton(0));

    expect(within(section('Lines')).getByText(/has no lines of its own/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Lines' })).toHaveFocus();
  });

  it('shows the server’s message in an alert under the lines and focuses the button again', async () => {
    const onRemoveLines = removeSpy(() =>
      Promise.resolve({ ok: false, message: 'This proposal was already decided.' }),
    );
    const { user } = renderView({ onRemoveLines });

    await user.click(removeButton(3));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This proposal was already decided.');
    expect(section('Lines')).toContainElement(alert);
    expect(lineItems()).toHaveLength(4);
    expect(removeButton(3)).toHaveFocus();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('shows the message of an error the call throws, or words of its own', async () => {
    const answers = [
      () => Promise.reject(new Error('The connection dropped.')),
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- this is the case under test
      () => Promise.reject('gone'),
    ];
    const onRemoveLines = removeSpy(() => (answers.shift() ?? (() => Promise.resolve(OK)))());
    const { user } = renderView({ onRemoveLines });

    await user.click(removeButton(3));
    expect(await screen.findByRole('alert')).toHaveTextContent('The connection dropped.');

    await user.click(removeButton(3));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "The request didn't go through. Try again.",
    );
    expect(lineItems()).toHaveLength(4);
  });

  it('is busy while the call is in flight, and sends only once', async () => {
    const call = pending();
    const onRemoveLines = removeSpy(() => call.promise);
    const { user } = renderView({ onRemoveLines });

    await user.click(removeButton(3));
    await user.click(removeButton(2));

    expect(panel()).toHaveAttribute('aria-busy', 'true');
    for (const item of removeButtons()) {
      expect(item).toBeDisabled();
    }
    expect(button('Edit')).toBeDisabled();
    expect(button('Back to decisions')).toBeDisabled();
    expect(onRemoveLines).toHaveBeenCalledTimes(1);
    await call.settle(OK);
    expect(panel()).not.toHaveAttribute('aria-busy');
  });

  it('says a proposal with no lines releases the draft', () => {
    renderView({
      workspace: diverged,
      proposal: proposalOf({
        source: { kind: 'person', userId: LOCAL_USER.userId },
        commands: [],
        evidenceIds: [],
      }),
    });

    expect(
      within(section('Lines')).getByText(
        "This proposal has no lines of its own. Merging releases the draft's changes.",
      ),
    ).toBeInTheDocument();
    expect(button('Merge and release version 2')).toBeEnabled();
  });
});

describe('ProposalView: deciding', () => {
  it('ends with the decide form for an open proposal, against the next version', () => {
    renderView();

    const decide = section('Decide');
    expect(within(decide).getByRole('radio', { name: 'Merge into version 2' })).toBeChecked();
    expect(within(decide).getByRole('radio', { name: /^Double loop/ })).toBeChecked();
    expect(within(decide).getByRole('textbox', { name: 'Release note' })).toHaveValue(TITLE);
  });

  it('passes the decision on, and keeps the rest of the view still while it is sent', async () => {
    const call = pending();
    const onDecide = decideSpy(() => call.promise);
    const { user } = renderView({ onDecide });
    await user.click(screen.getByRole('radio', { name: 'Decline' }));
    await user.type(field('Why you decided this'), 'Nobody works this way.');

    await user.click(button('Decline proposal'));

    expect(onDecide).toHaveBeenCalledWith({
      outcome: 'decline',
      rationale: 'Nobody works this way.',
      loop: 'double',
    });
    expect(button('Declining…')).toBeDisabled();
    expect(button('Edit')).toBeDisabled();
    expect(removeButton(0)).toBeDisabled();
    await call.settle(OK);
    expect(button('Edit')).toBeEnabled();
  });

  it('disables everything that sends while the app is busy', () => {
    renderView({ busy: true });

    expect(button('Edit')).toBeDisabled();
    for (const item of removeButtons()) {
      expect(item).toBeDisabled();
    }
    expect(button('Merge and release version 2')).toBeDisabled();
    expect(button('Back to decisions')).toBeEnabled();
  });
});

describe('ProposalView: a review that failed', () => {
  const gone = proposalOf({ journeyId: kitId(90) });

  it('shows the review’s message in place of what the review shows', () => {
    renderView({
      proposal: gone,
      review: null,
      reviewError: `There is no journey with the id ${kitId(90)}.`,
    });

    expect(screen.getByText(`There is no journey with the id ${kitId(90)}.`)).toBeInTheDocument();
    expect(headings()).toStrictEqual([TITLE, 'Why', 'Evidence', 'Accounts behind it']);
    expect(screen.getByText('A journey that no longer exists')).toBeInTheDocument();
    expect(removeButtons()).toHaveLength(0);
  });

  it('says so in its own words when there is no message', () => {
    renderView({ proposal: gone, review: null });

    expect(screen.getByText("This proposal can't be reviewed right now.")).toBeInTheDocument();
  });
});
