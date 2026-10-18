import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { Suggestion, WorkspaceState } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { formatDateTime } from '../format';
import { seedWorkspace } from '../test/seed-state';
import { startReview } from './review';
import type { Review } from './review';
import { SuggestionReview } from './SuggestionReview';
import type { ReviewActionResult } from './SuggestionReview';
import {
  brokenSuggestion,
  draftSuggestion,
  FILED_AT,
  kitId,
  newJourneySuggestion,
} from './test-kit';

// One suggestion's review (MCP contract 8.3) on the frailty demo. The draft suggestion has seven
// lines; see test-kit.ts for how they depend on each other:
//
//   0 addStage     1 addLane      2 addElement (0, 1)   3 addElement (0)
//   4 linkElements (2, 3)         5 renameStage         6 addOutcome (0)

const FRAILTY = seedId('journey.frailty');
const state = seedWorkspace();
const SERVICE = Object.keys(state.services)[0] ?? '';
const WHEN = formatDateTime(FILED_AT);

const draft = draftSuggestion(state, FRAILTY);
const fresh = newJourneySuggestion(SERVICE);
const broken = brokenSuggestion(state, FRAILTY);
const gone = draftSuggestion(state, FRAILTY, { id: kitId(80), journeyId: kitId(81) });

// Read from disk: Vitest gives an empty string for a CSS file imported with ?raw.
const panelCss = readFileSync(resolve(import.meta.dirname, 'SuggestionPanel.css'), 'utf8');

const OK: ReviewActionResult = { ok: true };
const FAILED = (message: string): Promise<ReviewActionResult> =>
  Promise.resolve({ ok: false, message });

type AcceptFn = (lines: number[]) => Promise<ReviewActionResult>;
type RejectFn = () => Promise<ReviewActionResult>;

/** Spies that answer "done" unless the test says otherwise. */
const acceptSpy = (answer: AcceptFn = () => Promise.resolve(OK)) => vi.fn<AcceptFn>(answer);
const rejectSpy = (answer: RejectFn = () => Promise.resolve(OK)) => vi.fn<RejectFn>(answer);
const changeSpy = () => vi.fn<(review: Review) => void>();

interface HarnessProps {
  suggestion: Suggestion;
  workspace?: WorkspaceState;
  initial?: Review;
  onChange?: (review: Review) => void;
  onBack?: () => void;
  onAccept?: AcceptFn;
  onReject?: RejectFn;
}

/** The review with its state kept the way the shell keeps it. */
function Harness({
  suggestion,
  workspace = state,
  initial,
  onChange = () => undefined,
  onBack = () => undefined,
  onAccept = () => Promise.resolve(OK),
  onReject = () => Promise.resolve(OK),
}: HarnessProps) {
  const [review, setReview] = useState(initial ?? startReview(suggestion));
  return (
    <SuggestionReview
      suggestion={suggestion}
      state={workspace}
      review={review}
      onChange={(next) => {
        onChange(next);
        setReview(next);
      }}
      onBack={onBack}
      onAccept={onAccept}
      onReject={onReject}
    />
  );
}

function renderReview(props: HarnessProps) {
  return { user: userEvent.setup(), ...render(<Harness {...props} />) };
}

/** A promise the test settles when it likes, to look at the panel while a call is in flight. */
function pending() {
  let settle: (result: ReviewActionResult) => void = () => undefined;
  const promise = new Promise<ReviewActionResult>((resolve) => {
    settle = resolve;
  });
  return {
    promise,
    settle: async (result: ReviewActionResult) => {
      await act(async () => {
        settle(result);
        await promise;
      });
    },
  };
}

const checkboxes = () => screen.getAllByRole('checkbox');
const checkbox = (index: number) => {
  const box = checkboxes()[index];
  if (box === undefined) throw new Error(`Expected a checkbox at ${index}.`);
  return box;
};
const ticks = () => checkboxes().map((box) => (box as HTMLInputElement).checked);
const accept = (count: number) =>
  screen.getByRole('button', { name: `Accept ${count} line${count === 1 ? '' : 's'}` });
const reject = () => screen.getByRole('button', { name: 'Reject suggestion' });
const confirmReject = () =>
  within(screen.getByRole('dialog')).getByRole('button', { name: 'Reject suggestion' });
const panel = () => screen.getByRole('complementary', { name: 'Review suggestion' });

describe('SuggestionReview: the heading', () => {
  it('names the journey, with who wrote the suggestion and when', () => {
    renderReview({ suggestion: draft });

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      'Frailty pathway, end to end (demo)',
    );
    expect(screen.getByText(`Suggested by Claude (claude-code), ${WHEN}`)).toBeInTheDocument();
  });

  it('says New journey and the name for a new journey', () => {
    renderReview({ suggestion: fresh });

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      'New journey: Leaving hospital',
    );
  });

  it('is one landmark with one heading, which sits under the app’s h1', () => {
    renderReview({ suggestion: draft });

    expect(within(panel()).getAllByRole('heading')).toHaveLength(1);
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
  });

  it('goes back to the inbox with the Back button', async () => {
    const onBack = vi.fn();
    const { user } = renderReview({ suggestion: draft, onBack });

    await user.click(screen.getByRole('button', { name: 'Back to suggestions' }));

    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe('SuggestionReview: what Claude worked from', () => {
  it('collapses the source text under its summary and keeps its line breaks', async () => {
    const { user } = renderReview({ suggestion: draft });

    const summary = screen.getByText('What Claude worked from');
    const details = summary.closest('details');
    expect(summary.tagName).toBe('SUMMARY');
    expect(details).not.toHaveAttribute('open');
    const text = screen.getByText(/The family wants to know/);
    expect(text).not.toBeVisible();
    expect(text.textContent).toBe('The family wants to know what happens next.\nShe asked twice.');
    expect(panelCss).toMatch(/\.jm-suggestions__source-text\s*\{[^}]*white-space:\s*pre-wrap/);

    await user.click(summary);

    expect(details).toHaveAttribute('open');
    expect(text).toBeVisible();
  });

  it('is left out when there is no source text', () => {
    renderReview({ suggestion: { ...draft, sourceText: undefined } });

    expect(screen.queryByText('What Claude worked from')).not.toBeInTheDocument();
  });

  it('is left out when the source text is only space', () => {
    renderReview({ suggestion: { ...draft, sourceText: '  \n ' } });

    expect(screen.queryByText('What Claude worked from')).not.toBeInTheDocument();
  });
});

describe('SuggestionReview: the lines', () => {
  it('shows each line as a checkbox labelled with its summary, all ticked to start with', () => {
    renderReview({ suggestion: draft });

    const boxes = checkboxes();
    expect(boxes).toHaveLength(7);
    expect(ticks()).toStrictEqual(Array<boolean>(7).fill(true));
    for (const [index, line] of draft.summary.entries()) {
      expect(boxes[index]).toHaveAccessibleName(line);
    }
    expect(boxes[0]).toHaveAccessibleName("Add the stage 'Review' after 'Return home'");
  });

  it('groups them under a legend for screen readers that is not drawn', () => {
    renderReview({ suggestion: draft });

    const group = screen.getByRole('group', { name: 'Lines to accept' });
    expect(within(group).getAllByRole('checkbox')).toHaveLength(7);
    expect(screen.getByText('Lines to accept')).toHaveClass('jm-visually-hidden');
  });

  it('lists the lines of a new journey', () => {
    renderReview({ suggestion: fresh });

    expect(checkboxes()).toHaveLength(3);
    expect(checkbox(1)).toHaveAccessibleName("Add the frontstage lane 'Ward staff'");
  });

  it('names a line by its position when the suggestion has no summary for it', () => {
    renderReview({ suggestion: { ...fresh, summary: [] } });

    expect(checkbox(2)).toHaveAccessibleName('Line 3');
  });

  it('makes each row at least 44 px tall and the panel 360 px wide', () => {
    expect(panelCss).toMatch(/\.jm-suggestion-line__label\s*\{[^}]*min-height:\s*44px/);
    expect(panelCss).toMatch(/\.jm-suggestion-item\s*\{[^}]*min-height:\s*44px/);
    expect(panelCss).toMatch(/\.jm-suggestions\s*\{[^}]*width:\s*360px/);
  });

  it('uses the design tokens and no colours of its own', () => {
    expect(panelCss).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(panelCss).not.toMatch(/\b(rgb|rgba|hsl|hsla)\(/);
    const sizes = panelCss.match(/font-size:[^;]+;/g) ?? [];
    expect(sizes.length).toBeGreaterThan(0);
    for (const size of sizes) {
      expect(size).toMatch(/var\(--jm-text-/);
    }
  });
});

describe('SuggestionReview: ticking and unticking', () => {
  it('unticks the lines that need a line, tells onChange, and says so', async () => {
    const onChange = changeSpy();
    const { user } = renderReview({ suggestion: draft, onChange });

    await user.click(checkbox(0));

    expect(ticks()).toStrictEqual([false, true, false, false, false, true, false]);
    expect(onChange.mock.lastCall?.[0]).toStrictEqual({
      suggestionId: draft.id,
      selected: [false, true, false, false, false, true, false],
      hovered: 0,
    });
    expect(screen.getByRole('status')).toHaveTextContent('Also unticked 4 lines that need it.');
  });

  it('says 1 line when one other line changed', async () => {
    const { user } = renderReview({ suggestion: draft });

    await user.click(checkbox(3));

    expect(ticks()).toStrictEqual([true, true, true, false, false, true, true]);
    expect(screen.getByRole('status')).toHaveTextContent(/^Also unticked 1 line that needs it\.$/);
  });

  it('ticks the lines a line needs, and says so', async () => {
    const { user } = renderReview({ suggestion: draft });
    await user.click(screen.getByRole('button', { name: 'Select none' }));

    await user.click(checkbox(4));

    expect(ticks()).toStrictEqual([true, true, true, true, true, false, false]);
    expect(screen.getByRole('status')).toHaveTextContent('Also ticked 4 lines it needs.');
  });

  it('says 1 line when a single line is ticked with it', async () => {
    const { user } = renderReview({ suggestion: draft });
    await user.click(screen.getByRole('button', { name: 'Select none' }));

    await user.click(checkbox(6));

    expect(ticks()).toStrictEqual([true, false, false, false, false, false, true]);
    expect(screen.getByRole('status')).toHaveTextContent(/^Also ticked 1 line it needs\.$/);
  });

  it('says nothing when only the line itself changed', async () => {
    const { user } = renderReview({ suggestion: draft });
    await user.click(checkbox(0));
    expect(screen.getByRole('status')).not.toBeEmptyDOMElement();

    await user.click(checkbox(5));

    expect(ticks()[5]).toBe(false);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('has a polite live region that is in the page before anything is said', () => {
    renderReview({ suggestion: draft });

    const region = screen.getByRole('status');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toBeEmptyDOMElement();
  });

  it('ticks a line when its words are clicked', async () => {
    const { user } = renderReview({ suggestion: draft });

    await user.click(
      screen.getByText("Rename the stage 'Stay well' to 'Stay well and independent'"),
    );

    expect(ticks()[5]).toBe(false);
  });

  it('can be ticked from the keyboard', async () => {
    const { user } = renderReview({ suggestion: draft });
    act(() => {
      checkbox(5).focus();
    });

    await user.keyboard(' ');

    expect(ticks()[5]).toBe(false);
  });

  it('selects all and selects none', async () => {
    const onChange = changeSpy();
    const { user } = renderReview({ suggestion: draft, onChange });

    await user.click(screen.getByRole('button', { name: 'Select none' }));
    expect(ticks()).toStrictEqual(Array<boolean>(7).fill(false));
    expect(accept(0)).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Select all' }));
    expect(ticks()).toStrictEqual(Array<boolean>(7).fill(true));
    expect(accept(7)).toBeEnabled();
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('clears what it said about the last toggle when everything is ticked or unticked', async () => {
    const { user } = renderReview({ suggestion: draft });
    await user.click(checkbox(0));
    expect(screen.getByRole('status')).not.toBeEmptyDOMElement();

    await user.click(screen.getByRole('button', { name: 'Select all' }));

    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('takes its ticks from the review it is given', () => {
    const initial: Review = {
      ...startReview(draft),
      selected: [true, false, false, true, false, true, false],
    };
    renderReview({ suggestion: draft, initial });

    expect(ticks()).toStrictEqual(initial.selected);
    expect(accept(3)).toBeEnabled();
  });
});

describe('SuggestionReview: pointing at a line', () => {
  it('sets hovered when the pointer is over a row and clears it when it leaves', async () => {
    const onChange = changeSpy();
    const { user } = renderReview({ suggestion: draft, onChange });

    await user.hover(checkbox(2));
    expect(onChange.mock.lastCall?.[0].hovered).toBe(2);

    await user.unhover(checkbox(2));
    expect(onChange.mock.lastCall?.[0].hovered).toBeNull();
  });

  it('sets hovered when the pointer is over a row’s words', async () => {
    const onChange = changeSpy();
    const { user } = renderReview({ suggestion: draft, onChange });

    await user.hover(screen.getByText("Link 'Call the family' to 'Check the plan'"));

    expect(onChange.mock.lastCall?.[0].hovered).toBe(4);
  });

  it('moves hovered from one row to the next', async () => {
    const onChange = changeSpy();
    const { user } = renderReview({ suggestion: draft, onChange });

    await user.hover(checkbox(1));
    await user.hover(checkbox(3));

    expect(onChange.mock.lastCall?.[0].hovered).toBe(3);
  });

  it('sets hovered when a checkbox takes the focus and clears it when it loses it', () => {
    const onChange = changeSpy();
    renderReview({ suggestion: draft, onChange });

    act(() => {
      checkbox(3).focus();
    });
    expect(onChange.mock.lastCall?.[0].hovered).toBe(3);

    act(() => {
      checkbox(3).blur();
    });
    expect(onChange.mock.lastCall?.[0].hovered).toBeNull();
  });

  it('follows the focus as it moves with Tab', async () => {
    const onChange = changeSpy();
    const { user } = renderReview({ suggestion: draft, onChange });
    act(() => {
      checkbox(0).focus();
    });

    await user.tab();

    expect(checkbox(1)).toHaveFocus();
    expect(onChange.mock.lastCall?.[0].hovered).toBe(1);
  });

  it('keeps the ticks when it changes hovered', async () => {
    const onChange = changeSpy();
    const { user } = renderReview({ suggestion: draft, onChange });
    await user.click(checkbox(5));

    await user.hover(checkbox(0));

    const review = onChange.mock.lastCall?.[0];
    expect(review?.hovered).toBe(0);
    expect(review?.selected[5]).toBe(false);
  });

  it('does not ask for a change when hovered is already that line', async () => {
    const onChange = changeSpy();
    const initial: Review = { ...startReview(draft), hovered: 2 };
    const { user } = renderReview({ suggestion: draft, initial, onChange });

    await user.hover(checkbox(2));

    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('SuggestionReview: a line that can’t apply', () => {
  it('shows the model’s message under it, linked to its checkbox', () => {
    renderReview({ suggestion: broken });

    const message = screen.getByText(/^Can't apply: There is no stage with the id /);
    expect(message).toBeInTheDocument();
    expect(message.textContent).toContain(kitId(8));
    expect(checkbox(1)).toHaveAccessibleDescription(message.textContent);
    expect(checkbox(0)).not.toHaveAttribute('aria-describedby');
  });

  it('disables Accept and says why beside it', () => {
    renderReview({ suggestion: broken });

    const button = accept(2);
    expect(button).toBeDisabled();
    const reason = "Untick the lines that can't apply, or tick what they need.";
    expect(screen.getByText(reason)).toBeInTheDocument();
    expect(button).toHaveAccessibleDescription(reason);
  });

  it('lets Accept through again once the line is unticked, and takes the message away', async () => {
    const { user } = renderReview({ suggestion: broken });

    await user.click(checkbox(1));

    expect(screen.queryByText(/Can't apply/)).not.toBeInTheDocument();
    expect(accept(1)).toBeEnabled();
    expect(accept(1)).not.toHaveAttribute('aria-describedby');
    expect(screen.queryByText(/Untick the lines/)).not.toBeInTheDocument();
  });

  it('shows no message for a failing line that is not ticked', () => {
    renderReview({
      suggestion: broken,
      initial: { ...startReview(broken), selected: [true, false] },
    });

    expect(screen.queryByText(/Can't apply/)).not.toBeInTheDocument();
    expect(accept(1)).toBeEnabled();
  });

  it('shows a message under each line that fails, and not under the ones that apply', () => {
    renderReview({
      suggestion: draft,
      initial: { ...startReview(draft), selected: [false, false, true, true, true, false, false] },
    });

    // Lines 2, 3 and 4 need the stage or the lane, which are not ticked.
    expect(screen.getAllByText(/^Can't apply: /)).toHaveLength(3);
    expect(accept(3)).toBeDisabled();
  });

  it('clears a message when the lines it needs are ticked', async () => {
    const { user } = renderReview({
      suggestion: draft,
      initial: {
        ...startReview(draft),
        selected: [false, false, true, false, false, false, false],
      },
    });
    expect(screen.getAllByText(/^Can't apply: /)).toHaveLength(1);

    await user.click(checkbox(0));
    expect(screen.getAllByText(/^Can't apply: /)).toHaveLength(1);
    await user.click(checkbox(1));

    expect(screen.queryByText(/^Can't apply: /)).not.toBeInTheDocument();
    expect(accept(3)).toBeEnabled();
  });

  it('disables Accept with nothing ticked, and says to tick a line', async () => {
    const { user } = renderReview({ suggestion: draft });

    await user.click(screen.getByRole('button', { name: 'Select none' }));

    expect(accept(0)).toBeDisabled();
    expect(accept(0)).toHaveAccessibleDescription('Tick at least one line to accept.');
  });
});

describe('SuggestionReview: accepting', () => {
  it('counts the ticked lines on the button', async () => {
    const { user } = renderReview({ suggestion: draft });

    expect(accept(7)).toHaveClass('jm-panel-button--primary');
    await user.click(checkbox(5));
    expect(accept(6)).toBeInTheDocument();
    // Unticking the lane also unticks the element and the link in it: 3 lines are left.
    await user.click(checkbox(1));
    expect(accept(3)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Select none' }));
    expect(accept(0)).toBeInTheDocument();
    await user.click(checkbox(5));
    expect(accept(1)).toBeInTheDocument();
  });

  it('passes exactly the ticked indexes, ascending', async () => {
    const onAccept = acceptSpy();
    const { user } = renderReview({ suggestion: draft, onAccept });
    await user.click(checkbox(5));
    await user.click(checkbox(1));

    await user.click(accept(3));

    expect(onAccept).toHaveBeenCalledTimes(1);
    expect(onAccept).toHaveBeenCalledWith([0, 3, 6]);
  });

  it('passes every line when none was unticked', async () => {
    const onAccept = acceptSpy();
    const { user } = renderReview({ suggestion: fresh, onAccept });

    await user.click(accept(3));

    expect(onAccept).toHaveBeenCalledWith([0, 1, 2]);
  });

  it('passes the lines a toggle ticked with the one that was clicked', async () => {
    const onAccept = acceptSpy();
    const { user } = renderReview({ suggestion: draft, onAccept });
    await user.click(screen.getByRole('button', { name: 'Select none' }));
    await user.click(checkbox(4));

    await user.click(accept(5));

    expect(onAccept).toHaveBeenCalledWith([0, 1, 2, 3, 4]);
  });

  it('does not accept anything until the button is pressed', () => {
    const onAccept = acceptSpy();
    renderReview({ suggestion: draft, onAccept });

    expect(onAccept).not.toHaveBeenCalled();
  });

  it('is busy while the call is in flight: the panel and every button', async () => {
    const call = pending();
    const onAccept = acceptSpy(() => call.promise);
    const { user } = renderReview({ suggestion: draft, onAccept });
    expect(panel()).not.toHaveAttribute('aria-busy');

    await user.click(accept(7));

    expect(panel()).toHaveAttribute('aria-busy', 'true');
    expect(accept(7)).toBeDisabled();
    for (const name of ['Back to suggestions', 'Select all', 'Select none', 'Reject suggestion']) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
    }
    for (const box of checkboxes()) {
      expect(box).toBeDisabled();
    }

    await call.settle(OK);

    expect(panel()).not.toHaveAttribute('aria-busy');
    expect(accept(7)).toBeEnabled();
    expect(onAccept).toHaveBeenCalledTimes(1);
  });

  it('sends only once however often the button is pressed', async () => {
    const call = pending();
    const onAccept = acceptSpy(() => call.promise);
    const { user } = renderReview({ suggestion: draft, onAccept });

    await user.dblClick(accept(7));

    expect(onAccept).toHaveBeenCalledTimes(1);
    await call.settle(OK);
  });

  it('shows the message of a failure in an alert inside the panel, and frees the buttons', async () => {
    const onAccept = acceptSpy(() => FAILED('This suggestion has already been handled.'));
    const { user } = renderReview({ suggestion: draft, onAccept });

    await user.click(accept(7));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This suggestion has already been handled.');
    expect(panel()).toContainElement(alert);
    expect(panel()).not.toHaveAttribute('aria-busy');
    expect(accept(7)).toBeEnabled();
    expect(ticks()).toStrictEqual(Array<boolean>(7).fill(true));
  });

  it('puts the focus back on the button after a failure', async () => {
    const onAccept = acceptSpy(() => FAILED('No.'));
    const { user } = renderReview({ suggestion: draft, onAccept });

    await user.click(accept(7));
    await screen.findByRole('alert');

    expect(accept(7)).toHaveFocus();
  });

  it('takes the alert away on the next try', async () => {
    const answers: Promise<ReviewActionResult>[] = [FAILED('Try again later.')];
    const onAccept = acceptSpy(() => answers.shift() ?? Promise.resolve(OK));
    const { user } = renderReview({ suggestion: draft, onAccept });

    await user.click(accept(7));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await user.click(accept(7));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(onAccept).toHaveBeenCalledTimes(2);
  });

  it('shows the message of an error the call throws', async () => {
    const onAccept = acceptSpy(() => Promise.reject(new Error('The connection dropped.')));
    const { user } = renderReview({ suggestion: draft, onAccept });

    await user.click(accept(7));

    expect(await screen.findByRole('alert')).toHaveTextContent('The connection dropped.');
    expect(panel()).not.toHaveAttribute('aria-busy');
  });

  it('shows words of its own when what is thrown has no message', async () => {
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- this is the case under test
    const onAccept = acceptSpy(() => Promise.reject('gone'));
    const { user } = renderReview({ suggestion: draft, onAccept });

    await user.click(accept(7));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "The request didn't go through. Try again.",
    );
  });
});

describe('SuggestionReview: rejecting', () => {
  it('asks first, and does not reject until it is confirmed', async () => {
    const onReject = rejectSpy();
    const { user } = renderReview({ suggestion: draft, onReject });

    await user.click(reject());

    const dialog = screen.getByRole('dialog', { name: 'Reject this suggestion?' });
    expect(dialog).toHaveAccessibleDescription('Nothing in it will be applied.');
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(onReject).not.toHaveBeenCalled();
  });

  it('rejects when the dialog’s button is pressed', async () => {
    const onReject = rejectSpy();
    const { user } = renderReview({ suggestion: draft, onReject });
    await user.click(reject());

    await user.click(confirmReject());

    expect(onReject).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('does nothing on Cancel, and gives the focus back to the button', async () => {
    const onReject = rejectSpy();
    const { user } = renderReview({ suggestion: draft, onReject });
    await user.click(reject());

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onReject).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(reject()).toHaveFocus();
  });

  it('does nothing on Escape', async () => {
    const onReject = rejectSpy();
    const { user } = renderReview({ suggestion: draft, onReject });
    await user.click(reject());

    await user.keyboard('{Escape}');

    expect(onReject).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('does not touch the ticks', async () => {
    const { user } = renderReview({ suggestion: draft });
    await user.click(checkbox(5));
    await user.click(reject());
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(ticks()[5]).toBe(false);
  });

  it('is busy while the call is in flight, and the dialog has closed', async () => {
    const call = pending();
    const onReject = rejectSpy(() => call.promise);
    const { user } = renderReview({ suggestion: draft, onReject });
    await user.click(reject());

    await user.click(confirmReject());

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(panel()).toHaveAttribute('aria-busy', 'true');
    expect(reject()).toBeDisabled();
    expect(accept(7)).toBeDisabled();
    await call.settle(OK);
    expect(panel()).not.toHaveAttribute('aria-busy');
  });

  it('shows a failure in the panel’s alert and gives the focus back to the button', async () => {
    const onReject = rejectSpy(() => FAILED('The server is not answering.'));
    const { user } = renderReview({ suggestion: draft, onReject });
    await user.click(reject());
    await user.click(confirmReject());

    const alert = await screen.findByRole('alert');

    expect(alert).toHaveTextContent('The server is not answering.');
    expect(panel()).toContainElement(alert);
    expect(reject()).toBeEnabled();
    expect(reject()).toHaveFocus();
  });

  it('can reject a suggestion that has lines that can’t apply', async () => {
    const onReject = rejectSpy();
    const { user } = renderReview({ suggestion: broken, onReject });

    expect(accept(2)).toBeDisabled();
    await user.click(reject());
    await user.click(confirmReject());

    expect(onReject).toHaveBeenCalledTimes(1);
  });
});

describe('SuggestionReview: a journey that is gone', () => {
  it('says so and offers only Reject, and Back', () => {
    renderReview({ suggestion: gone });

    expect(
      screen.getByText('The journey this suggestion was for no longer exists.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Lines to accept' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Accept/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Select all' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Select none' })).not.toBeInTheDocument();
    expect(reject()).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Back to suggestions' })).toBeEnabled();
  });

  it('still names the suggestion and keeps what Claude worked from', () => {
    renderReview({ suggestion: gone });

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      'A journey that no longer exists',
    );
    expect(screen.getByText('What Claude worked from')).toBeInTheDocument();
  });

  it('can still be rejected, after asking', async () => {
    const onReject = rejectSpy();
    const { user } = renderReview({ suggestion: gone, onReject });

    await user.click(reject());
    expect(onReject).not.toHaveBeenCalled();
    await user.click(confirmReject());

    expect(onReject).toHaveBeenCalledTimes(1);
  });

  it('is the same for a workspace that lost the journey after the review opened', () => {
    const lost: WorkspaceState = {
      ...state,
      journeys: Object.fromEntries(Object.entries(state.journeys).filter(([id]) => id !== FRAILTY)),
    };

    renderReview({ suggestion: draft, workspace: lost });

    expect(
      screen.getByText('The journey this suggestion was for no longer exists.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });
});

describe('SuggestionReview: a new journey', () => {
  it('unticks what depends on a line, and accepts the rest', async () => {
    const onAccept = acceptSpy();
    const { user } = renderReview({ suggestion: fresh, onAccept });

    await user.click(checkbox(1));
    expect(screen.getByRole('status')).toHaveTextContent('Also unticked 1 line that needs it.');
    await user.click(accept(1));

    expect(onAccept).toHaveBeenCalledWith([0]);
  });
});
