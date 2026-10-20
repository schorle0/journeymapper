import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { applyToWorkspace, encodeUlid, LOCAL_USER, proposalReview } from '@journeymapper/model';
import type {
  Command,
  Id,
  ImpactSummary,
  JourneySnapshot,
  Proposal,
  ProposalReview,
  WorkspaceState,
} from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { SEED_NOW, seedWorkspace } from '../test/seed-state';
import { DecideForm } from './DecideForm';
import type { ActionResult, DecideInput } from './types';

// The decide form (DECISION-CONTRACT 6.3, the Decide bullet), on proposals written against
// version 1 of the frailty demo, with reviews from the model's own `proposalReview`. The main
// proposal adds a step and links it, so it suggests a double loop and merges into version 2.

const state = seedWorkspace();
const FRAILTY = seedId('journey.frailty');
const START_VISITS = seedId('element.start-the-home-care-visits');
const HAND_OVER = seedId('element.hand-over-to-home-care');
const CALL_SUMMARY = seedId('element.draft-the-call-summary');
const TITLE = 'Call the pharmacy before the home care visits';

function kitId(n: number): Id {
  const random = new Uint8Array(10);
  random[9] = n;
  return encodeUlid(3_000, random);
}

const NEW_STEP = kitId(1);
const V1 = Object.values(state.versions).find((version) => version.journeyId === FRAILTY);
if (V1 === undefined) throw new Error('Expected version 1 of the frailty journey.');
const DRAFT = state.journeys[FRAILTY]?.draft;
if (DRAFT === undefined) throw new Error('Expected the frailty draft.');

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
      freshness: { verifiedAt: SEED_NOW, verifiedBy: { kind: 'assistant', client: 'claude-code' } },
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
    source: { kind: 'assistant' },
    commands: COMMANDS,
    rationale: 'All three say someone rings the pharmacy first.',
    evidenceIds: [],
    impact: NO_IMPACT,
    status: 'open',
    createdAt: SEED_NOW,
    ...overrides,
  };
}

function reviewOf(proposal: Proposal, workspace: WorkspaceState = state): ProposalReview {
  const result = proposalReview(workspace, proposal, SEED_NOW);
  if (!result.ok) throw new Error(result.error.message);
  return result.review;
}

const proposal = proposalOf();
const review = reviewOf(proposal);

/** The draft with 'Start the home care visits' removed, so the first link conflicts. */
const diverged = (() => {
  const result = applyToWorkspace(
    state,
    FRAILTY,
    [{ type: 'removeElement', elementId: START_VISITS }],
    LOCAL_USER,
  );
  if (!result.ok) throw new Error(result.error.message);
  return result.state;
})();
const conflicted = reviewOf(proposal, diverged);

// Read from disk: Vitest gives an empty string for a CSS file imported with ?raw.
const formCss = readFileSync(resolve(import.meta.dirname, 'DecideForm.css'), 'utf8');

const OK: ActionResult = { ok: true };
type DecideFn = (input: DecideInput) => Promise<ActionResult>;
const decideSpy = (answer: DecideFn = () => Promise.resolve(OK)) => vi.fn<DecideFn>(answer);

interface Props {
  proposal?: Proposal;
  review?: ProposalReview;
  draft?: JourneySnapshot | null;
  onDecide?: DecideFn;
  busy?: boolean;
}

function renderForm({
  proposal: shown = proposal,
  review: reviewed = review,
  draft = DRAFT ?? null,
  onDecide = () => Promise.resolve(OK),
  busy,
}: Props = {}) {
  const view = render(
    <DecideForm proposal={shown} review={reviewed} draft={draft} onDecide={onDecide} busy={busy} />,
  );
  return { user: userEvent.setup(), ...view };
}

/** A promise the test settles when it likes, to look at the form while a call is in flight. */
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

const radio = (name: string | RegExp) => screen.getByRole('radio', { name });
const field = (name: string) => screen.getByRole('textbox', { name });
const submit = (name: string) => screen.getByRole('button', { name });
const MERGE = 'Merge and release version 2';
const dialog = () => screen.getByRole('dialog');
const confirmMerge = () => within(dialog()).getByRole('button', { name: MERGE });

describe('DecideForm: what it offers', () => {
  it('is a section named Decide with its h3', () => {
    renderForm();

    const heading = screen.getByRole('heading', { level: 3, name: 'Decide' });
    expect(screen.getByRole('region', { name: 'Decide' })).toContainElement(heading);
    expect(screen.getByRole('form', { name: 'Decide' })).toBeInTheDocument();
  });

  it('offers the three outcomes as a radio group, with merge ticked', () => {
    renderForm();

    const group = screen.getByRole('group', { name: 'Your decision' });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((item) => item.getAttribute('value'))).toStrictEqual([
      'merge',
      'decline',
      'investigate',
    ]);
    expect(radio('Merge into version 2')).toBeChecked();
    expect(radio('Decline')).not.toBeChecked();
    expect(radio('Investigate first')).not.toBeChecked();
  });

  it('names the next version in the merge', () => {
    renderForm({ review: { ...review, nextVersion: 5 } });

    expect(radio('Merge into version 5')).toBeChecked();
    expect(submit('Merge and release version 5')).toBeInTheDocument();
  });

  it('asks why, as a required field', () => {
    renderForm();

    const why = field('Why you decided this');
    expect(why.tagName).toBe('TEXTAREA');
    expect(why).toBeRequired();
    expect(why).toHaveValue('');
  });

  it('offers the loop as a radio group with what each means, and the suggested one ticked', () => {
    renderForm();

    const group = screen.getByRole('group', { name: 'Loop' });
    expect(within(group).getAllByRole('radio')).toHaveLength(3);
    expect(radio('Single loop: tactics within the current design')).not.toBeChecked();
    expect(radio('Double loop: changes the design itself')).toBeChecked();
    expect(radio('Triple loop: changes the purpose')).not.toBeChecked();
    expect(group).toHaveAccessibleDescription('Suggested: double loop, because steps change.');
    expect(screen.getByText('Suggested: double loop, because steps change.')).toBeVisible();
  });

  it('suggests a single loop when no step changes', () => {
    const renamed = proposalOf({
      commands: [
        { type: 'renameStage', stageId: seedId('stage.stay-well'), name: 'Stay well at home' },
      ],
    });
    renderForm({ proposal: renamed, review: reviewOf(renamed) });

    expect(radio(/^Single loop/)).toBeChecked();
    expect(screen.getByRole('group', { name: 'Loop' })).toHaveAccessibleDescription(
      'Suggested: single loop, because no step changes.',
    );
  });

  it('suggests a triple loop when the purpose changes', () => {
    const limited = proposalOf({
      commands: [
        {
          type: 'addHardLimit',
          hardLimit: { id: kitId(4), text: 'A person always calls back', appliesTo: [] },
        },
      ],
    });
    renderForm({ proposal: limited, review: reviewOf(limited) });

    expect(radio(/^Triple loop/)).toBeChecked();
    expect(screen.getByRole('group', { name: 'Loop' })).toHaveAccessibleDescription(
      'Suggested: triple loop, because the purpose changes.',
    );
  });

  it('follows the suggestion as the review changes, until the person picks a loop', async () => {
    const { user, rerender } = renderForm();
    const draft = DRAFT;

    rerender(
      <DecideForm
        proposal={proposal}
        review={{ ...review, suggestedLoop: 'triple' }}
        draft={draft}
        onDecide={() => Promise.resolve(OK)}
      />,
    );
    expect(radio(/^Triple loop/)).toBeChecked();

    await user.click(radio(/^Single loop/));
    rerender(
      <DecideForm
        proposal={proposal}
        review={{ ...review, suggestedLoop: 'double' }}
        draft={draft}
        onDecide={() => Promise.resolve(OK)}
      />,
    );
    expect(radio(/^Single loop/)).toBeChecked();
  });

  it('makes each choice a row at least 44 px tall, with a 24 px radio', () => {
    expect(formCss).toMatch(/\.jm-decide__option\s*\{[^}]*min-height:\s*44px/);
    expect(formCss).toMatch(/\.jm-decide__radio\s*\{[^}]*width:\s*24px;[^}]*height:\s*24px/);
    expect(formCss).toMatch(/\.jm-decide__submit\s*\{[^}]*min-height:\s*44px/);
  });

  it('uses the design tokens and no colours of its own', () => {
    expect(formCss).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(formCss).not.toMatch(/\b(rgb|rgba|hsl|hsla)\(/);
    for (const size of formCss.match(/font-size:[^;]+;/g) ?? []) {
      expect(size).toMatch(/var\(--jm-text-/);
    }
  });
});

describe('DecideForm: the fields for each outcome', () => {
  it('asks for a release note for a merge, with the proposal’s title in it', () => {
    renderForm();

    expect(field('Release note')).toHaveValue(TITLE);
    expect(screen.queryByRole('textbox', { name: 'Hypothesis' })).not.toBeInTheDocument();
    expect(submit(MERGE)).toBeInTheDocument();
  });

  it('follows the title until the person writes a note of their own', async () => {
    const { user, rerender } = renderForm();
    const draft = DRAFT;
    const renamed = { ...proposal, title: 'Ring the pharmacy first' };

    rerender(
      <DecideForm proposal={renamed} review={review} draft={draft} onDecide={decideSpy()} />,
    );
    expect(field('Release note')).toHaveValue('Ring the pharmacy first');

    await user.type(field('Release note'), ' today');
    rerender(
      <DecideForm proposal={proposal} review={review} draft={draft} onDecide={decideSpy()} />,
    );
    expect(field('Release note')).toHaveValue('Ring the pharmacy first today');
  });

  it('asks for nothing more to decline, and says so on the button', async () => {
    const { user } = renderForm();

    await user.click(radio('Decline'));

    expect(screen.queryByRole('textbox', { name: 'Release note' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Hypothesis' })).not.toBeInTheDocument();
    expect(submit('Decline proposal')).toBeEnabled();
  });

  it('asks for a hypothesis, an owner role, a due date and a step to investigate', async () => {
    const { user } = renderForm();

    await user.click(radio('Investigate first'));

    expect(field('Hypothesis')).toBeRequired();
    expect(field('Hypothesis').tagName).toBe('TEXTAREA');
    expect(field('Owner role')).toBeRequired();
    const due = screen.getByLabelText('Due date');
    expect(due).toHaveAttribute('type', 'date');
    expect(due).not.toBeRequired();
    const step = screen.getByRole('combobox', { name: 'Step' });
    expect(step).toHaveValue('');
    expect(screen.queryByRole('textbox', { name: 'Release note' })).not.toBeInTheDocument();
    expect(submit('Open investigation')).toBeEnabled();
  });

  it('offers the steps the proposal touches that are in the draft, after No step', async () => {
    const { user } = renderForm();
    await user.click(radio('Investigate first'));

    const options = within(screen.getByRole('combobox', { name: 'Step' })).getAllByRole('option');

    expect(options[0]).toHaveTextContent('No step');
    expect(
      options
        .slice(1)
        .map((option) => option.textContent)
        .sort(),
    ).toStrictEqual([
      'Draft the call summary',
      'Hand over to home care',
      'Start the home care visits',
    ]);
  });

  it('leaves the step out when the proposal touches no step in the draft', async () => {
    const { user } = renderForm({ draft: null });
    await user.click(radio('Investigate first'));

    expect(screen.queryByRole('combobox', { name: 'Step' })).not.toBeInTheDocument();
  });

  it('keeps what was typed when the outcome changes and back', async () => {
    const { user } = renderForm();
    await user.type(field('Why you decided this'), 'Because.');
    await user.click(radio('Investigate first'));
    await user.type(field('Owner role'), 'Pharmacist');
    await user.click(radio('Decline'));
    await user.click(radio('Investigate first'));

    expect(field('Why you decided this')).toHaveValue('Because.');
    expect(field('Owner role')).toHaveValue('Pharmacist');
  });
});

describe('DecideForm: checking the fields', () => {
  it('asks why before anything is sent, under the field, and puts the focus there', async () => {
    const onDecide = decideSpy();
    const { user } = renderForm({ onDecide });
    await user.click(radio('Decline'));

    await user.click(submit('Decline proposal'));

    const why = field('Why you decided this');
    expect(why).toHaveAttribute('aria-invalid', 'true');
    expect(why).toHaveAccessibleDescription('Write why you decided this.');
    expect(why).toHaveFocus();
    expect(onDecide).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('counts only spaces as blank', async () => {
    const onDecide = decideSpy();
    const { user } = renderForm({ onDecide });
    await user.click(radio('Decline'));
    await user.type(field('Why you decided this'), '   ');

    await user.click(submit('Decline proposal'));

    expect(screen.getByText('Write why you decided this.')).toBeInTheDocument();
    expect(onDecide).not.toHaveBeenCalled();
  });

  it('asks for the hypothesis and the owner role, focusing the first that is wrong', async () => {
    const onDecide = decideSpy();
    const { user } = renderForm({ onDecide });
    await user.click(radio('Investigate first'));
    await user.type(field('Why you decided this'), 'We need to know when it happens.');

    await user.click(submit('Open investigation'));

    expect(field('Hypothesis')).toHaveAccessibleDescription('Write the hypothesis to test.');
    expect(field('Owner role')).toHaveAccessibleDescription(
      'Give the role that owns the investigation.',
    );
    expect(field('Hypothesis')).toHaveFocus();
    expect(field('Why you decided this')).not.toHaveAttribute('aria-invalid');
    expect(onDecide).not.toHaveBeenCalled();
  });

  it('clears a problem once it is put right and sent again', async () => {
    const onDecide = decideSpy();
    const { user } = renderForm({ onDecide });
    await user.click(radio('Decline'));
    await user.click(submit('Decline proposal'));
    expect(screen.getByText('Write why you decided this.')).toBeInTheDocument();

    await user.type(field('Why you decided this'), 'Nobody works this way.');
    await user.click(submit('Decline proposal'));

    expect(screen.queryByText('Write why you decided this.')).not.toBeInTheDocument();
    expect(onDecide).toHaveBeenCalledTimes(1);
  });

  it('checks a merge before it asks to confirm', async () => {
    const { user } = renderForm();

    await user.click(submit(MERGE));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(field('Why you decided this')).toHaveFocus();
  });
});

describe('DecideForm: merging', () => {
  it('asks first, and sends nothing until it is confirmed', async () => {
    const onDecide = decideSpy();
    const { user } = renderForm({ onDecide });
    await user.type(field('Why you decided this'), 'All three branches agree.');

    await user.click(submit(MERGE));

    expect(dialog()).toHaveAccessibleName('Merge this proposal and release version 2?');
    expect(dialog()).toHaveAccessibleDescription(
      'People and agents reading the official version get it.',
    );
    expect(within(dialog()).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(onDecide).not.toHaveBeenCalled();
  });

  it('sends exactly the merge once confirmed: why, the suggested loop and the title as the note', async () => {
    const onDecide = decideSpy();
    const { user } = renderForm({ onDecide });
    await user.type(field('Why you decided this'), '  All three branches agree.  ');
    await user.click(submit(MERGE));

    await user.click(confirmMerge());

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onDecide).toHaveBeenCalledTimes(1);
    expect(onDecide).toHaveBeenCalledWith({
      outcome: 'merge',
      rationale: 'All three branches agree.',
      loop: 'double',
      note: TITLE,
    });
  });

  it('sends the loop and the note the person chose', async () => {
    const onDecide = decideSpy();
    const { user } = renderForm({ onDecide });
    await user.type(field('Why you decided this'), 'Small change.');
    await user.click(radio(/^Single loop/));
    await user.clear(field('Release note'));
    await user.type(field('Release note'), 'Version 2: the pharmacy call');
    await user.click(submit(MERGE));
    await user.click(confirmMerge());

    expect(onDecide).toHaveBeenCalledWith({
      outcome: 'merge',
      rationale: 'Small change.',
      loop: 'single',
      note: 'Version 2: the pharmacy call',
    });
  });

  it('leaves the note out when it is blank, so the title stands in', async () => {
    const onDecide = decideSpy();
    const { user } = renderForm({ onDecide });
    await user.type(field('Why you decided this'), 'Yes.');
    await user.clear(field('Release note'));
    await user.click(submit(MERGE));
    await user.click(confirmMerge());

    expect(onDecide).toHaveBeenCalledWith({ outcome: 'merge', rationale: 'Yes.', loop: 'double' });
  });

  it('does nothing on Cancel, and gives the focus back to the button', async () => {
    const onDecide = decideSpy();
    const { user } = renderForm({ onDecide });
    await user.type(field('Why you decided this'), 'Yes.');
    await user.click(submit(MERGE));

    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }));

    expect(onDecide).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(submit(MERGE)).toHaveFocus();
  });

  it('gives the merge confirmation the accent, since nothing is deleted', async () => {
    const { user, container } = renderForm();
    await user.type(field('Why you decided this'), 'Yes.');

    await user.click(submit(MERGE));

    expect(container.querySelector('.jm-decide')).toHaveAttribute('data-confirm', 'merge');
    expect(formCss).toMatch(
      /body:has\(\.jm-decide\[data-confirm='merge'\]\) \.jm-dialog \.jm-panel-button--danger\s*\{[^}]*background:\s*var\(--jm-color-accent\)/,
    );
    await user.keyboard('{Escape}');
    expect(container.querySelector('.jm-decide')).not.toHaveAttribute('data-confirm');
  });
});

describe('DecideForm: a merge that is blocked', () => {
  it('disables the merge and says why beside the button', () => {
    renderForm({ review: conflicted });

    const button = submit(MERGE);
    const words =
      'Resolve the conflict first: remove the line that conflicts, or change the draft so it applies.';
    expect(button).toBeDisabled();
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(button).toHaveAccessibleDescription(words);
  });

  it('says why when there is nothing to release', () => {
    const empty = proposalOf({
      source: { kind: 'person', userId: LOCAL_USER.userId },
      commands: [],
    });
    renderForm({ proposal: empty, review: reviewOf(empty) });

    expect(submit(MERGE)).toBeDisabled();
    expect(submit(MERGE)).toHaveAccessibleDescription(
      'Nothing to release: with this proposal the draft is the same as version 1.',
    );
  });

  it('lets a decline or an investigation through', async () => {
    const onDecide = decideSpy();
    const { user } = renderForm({ review: conflicted, onDecide });
    await user.type(field('Why you decided this'), 'It no longer fits.');

    await user.click(radio('Decline'));

    expect(submit('Decline proposal')).toBeEnabled();
    expect(submit('Decline proposal')).not.toHaveAttribute('aria-describedby');
    expect(screen.queryByText(/^Resolve the conflict/)).not.toBeInTheDocument();
    await user.click(submit('Decline proposal'));
    expect(onDecide).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when Enter is pressed in a field', async () => {
    const onDecide = decideSpy();
    const { user } = renderForm({ review: conflicted, onDecide });
    await user.type(field('Why you decided this'), 'Yes.');

    await user.type(field('Release note'), '{Enter}');

    expect(onDecide).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('DecideForm: declining and investigating', () => {
  it('declines without asking, and sends exactly the decline', async () => {
    const onDecide = decideSpy();
    const { user } = renderForm({ onDecide });
    await user.click(radio('Decline'));
    await user.type(field('Why you decided this'), 'Nobody works this way.');
    await user.click(radio(/^Single loop/));

    await user.click(submit('Decline proposal'));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onDecide).toHaveBeenCalledWith({
      outcome: 'decline',
      rationale: 'Nobody works this way.',
      loop: 'single',
    });
  });

  it('opens an investigation with the due date at midnight UTC and the step', async () => {
    const onDecide = decideSpy();
    const { user } = renderForm({ onDecide });
    await user.click(radio('Investigate first'));
    await user.type(field('Why you decided this'), 'We need to know when it happens.');
    await user.type(field('Hypothesis'), 'The call comes before the visits.');
    await user.type(field('Owner role'), ' Pharmacist ');
    await user.type(screen.getByLabelText('Due date'), '2026-11-03');
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Step' }),
      'Start the home care visits',
    );

    await user.click(submit('Open investigation'));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onDecide).toHaveBeenCalledWith({
      outcome: 'investigate',
      rationale: 'We need to know when it happens.',
      loop: 'double',
      investigation: {
        hypothesis: 'The call comes before the visits.',
        ownerRole: 'Pharmacist',
        dueAt: '2026-11-03T00:00:00.000Z',
        elementId: START_VISITS,
      },
    });
  });

  it('leaves the due date and the step out when they aren’t set', async () => {
    const onDecide = decideSpy();
    const { user } = renderForm({ onDecide });
    await user.click(radio('Investigate first'));
    await user.type(field('Why you decided this'), 'Why.');
    await user.type(field('Hypothesis'), 'Hypothesis.');
    await user.type(field('Owner role'), 'Pharmacist');

    await user.click(submit('Open investigation'));

    expect(onDecide).toHaveBeenCalledWith({
      outcome: 'investigate',
      rationale: 'Why.',
      loop: 'double',
      investigation: { hypothesis: 'Hypothesis.', ownerRole: 'Pharmacist' },
    });
  });

  it('starts again after the investigation is opened, since the proposal stays open', async () => {
    const { user } = renderForm();
    await user.click(radio('Investigate first'));
    await user.type(field('Why you decided this'), 'Why.');
    await user.type(field('Hypothesis'), 'Hypothesis.');
    await user.type(field('Owner role'), 'Pharmacist');

    await user.click(submit('Open investigation'));

    expect(await screen.findByRole('radio', { name: 'Merge into version 2' })).toBeChecked();
    expect(field('Why you decided this')).toHaveValue('');
    expect(submit(MERGE)).toHaveFocus();
  });
});

describe('DecideForm: while the call is in flight', () => {
  it.each([
    ['merge', 'Merging…'],
    ['decline', 'Declining…'],
    ['investigate', 'Opening…'],
  ] as const)('says what it is doing for a %s, and disables everything', async (outcome, label) => {
    const call = pending();
    const onDecide = decideSpy(() => call.promise);
    const { user } = renderForm({ onDecide });
    const option = {
      merge: 'Merge into version 2',
      decline: 'Decline',
      investigate: 'Investigate first',
    };
    await user.click(radio(option[outcome]));
    await user.type(field('Why you decided this'), 'Why.');
    if (outcome === 'investigate') {
      await user.type(field('Hypothesis'), 'Hypothesis.');
      await user.type(field('Owner role'), 'Pharmacist');
    }
    await user.click(screen.getByRole('button', { name: /^(Merge and|Decline|Open)/ }));
    if (outcome === 'merge') {
      await user.click(confirmMerge());
    }

    const button = screen.getByRole('button', { name: label });
    expect(button).toBeDisabled();
    for (const item of screen.getAllByRole('radio')) {
      expect(item).toBeDisabled();
    }
    expect(field('Why you decided this')).toBeDisabled();

    await call.settle(OK);

    expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument();
    expect(onDecide).toHaveBeenCalledTimes(1);
  });

  it('sends only once however often the button is pressed', async () => {
    const call = pending();
    const onDecide = decideSpy(() => call.promise);
    const { user } = renderForm({ onDecide });
    await user.click(radio('Decline'));
    await user.type(field('Why you decided this'), 'Why.');

    await user.dblClick(submit('Decline proposal'));

    expect(onDecide).toHaveBeenCalledTimes(1);
    await call.settle(OK);
  });

  it('is disabled while something else is busy', () => {
    renderForm({ busy: true });

    for (const item of screen.getAllByRole('radio')) {
      expect(item).toBeDisabled();
    }
    expect(field('Why you decided this')).toBeDisabled();
    expect(field('Release note')).toBeDisabled();
    expect(submit(MERGE)).toBeDisabled();
  });
});

describe('DecideForm: when the server says no', () => {
  it('shows the message in an alert in the form, keeps the fields and frees the button', async () => {
    const onDecide = decideSpy(() =>
      Promise.resolve({ ok: false, message: 'This proposal was already decided.' }),
    );
    const { user } = renderForm({ onDecide });
    await user.click(radio('Decline'));
    await user.type(field('Why you decided this'), 'Why.');

    await user.click(submit('Decline proposal'));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This proposal was already decided.');
    expect(screen.getByRole('form', { name: 'Decide' })).toContainElement(alert);
    expect(field('Why you decided this')).toHaveValue('Why.');
    expect(submit('Decline proposal')).toBeEnabled();
    expect(submit('Decline proposal')).toHaveFocus();
  });

  it('puts the focus back on the button after a merge fails', async () => {
    const onDecide = decideSpy(() => Promise.resolve({ ok: false, message: 'Conflicts.' }));
    const { user } = renderForm({ onDecide });
    await user.type(field('Why you decided this'), 'Why.');
    await user.click(submit(MERGE));
    await user.click(confirmMerge());

    expect(await screen.findByRole('alert')).toHaveTextContent('Conflicts.');
    expect(submit(MERGE)).toHaveFocus();
  });

  it('takes the alert away on the next try', async () => {
    const answers: Promise<ActionResult>[] = [Promise.resolve({ ok: false, message: 'No.' })];
    const onDecide = decideSpy(() => answers.shift() ?? Promise.resolve(OK));
    const { user } = renderForm({ onDecide });
    await user.click(radio('Decline'));
    await user.type(field('Why you decided this'), 'Why.');
    await user.click(submit('Decline proposal'));
    expect(await screen.findByRole('alert')).toBeInTheDocument();

    await user.click(submit('Decline proposal'));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(onDecide).toHaveBeenCalledTimes(2);
  });

  it('shows the message of an error the call throws, or words of its own', async () => {
    const answers = [
      () => Promise.reject(new Error('The connection dropped.')),
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- this is the case under test
      () => Promise.reject('gone'),
    ];
    const onDecide = decideSpy(() => (answers.shift() ?? (() => Promise.resolve(OK)))());
    const { user } = renderForm({ onDecide });
    await user.click(radio('Decline'));
    await user.type(field('Why you decided this'), 'Why.');

    await user.click(submit('Decline proposal'));
    expect(await screen.findByRole('alert')).toHaveTextContent('The connection dropped.');

    await user.click(submit('Decline proposal'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "The request didn't go through. Try again.",
    );
  });
});
