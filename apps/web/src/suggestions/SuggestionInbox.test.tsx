import type { Suggestion } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { formatDateTime } from '../format';
import { seedWorkspace } from '../test/seed-state';
import { SuggestionInbox } from './SuggestionInbox';
import {
  brokenSuggestion,
  draftSuggestion,
  FILED_AT,
  kitId,
  newJourneySuggestion,
} from './test-kit';

// The inbox (MCP contract 8.3) on the frailty demo.

const state = seedWorkspace();
const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');
const SERVICE = Object.keys(state.services)[0] ?? '';

const WHEN = formatDateTime(FILED_AT);
const draft = draftSuggestion(state, FRAILTY);
const fresh = newJourneySuggestion(SERVICE);

function renderInbox(suggestions: Suggestion[], onOpen: (id: string) => void = vi.fn()) {
  return render(<SuggestionInbox suggestions={suggestions} state={state} onOpen={onOpen} />);
}

describe('SuggestionInbox: the list', () => {
  it('has the heading Suggestions at level 2, and names the panel for screen readers', () => {
    renderInbox([draft]);

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(/^Suggestions$/);
    expect(screen.getAllByRole('heading')).toHaveLength(1);
    expect(screen.getByRole('complementary', { name: 'Suggestions' })).toBeInTheDocument();
  });

  it('lists one button for each suggestion', () => {
    renderInbox([draft, fresh]);

    const list = screen.getByRole('list');
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list).getAllByRole('button')).toHaveLength(2);
  });

  it('shows the journey’s name, who wrote it, when, and the number of lines', () => {
    renderInbox([draft]);

    const item = screen.getByRole('button');
    expect(within(item).getByText('Frailty pathway, end to end (demo)')).toBeInTheDocument();
    expect(within(item).getByText('Claude (claude-code)')).toBeInTheDocument();
    expect(within(item).getByText(WHEN)).toBeInTheDocument();
    expect(within(item).getByText('7 lines')).toBeInTheDocument();
  });

  it('names a suggestion for a new journey as such', () => {
    renderInbox([fresh]);

    const item = screen.getByRole('button');
    expect(within(item).getByText('New journey: Leaving hospital')).toBeInTheDocument();
    expect(within(item).getByText('3 lines')).toBeInTheDocument();
  });

  it('says 1 line for a suggestion with one', () => {
    renderInbox([
      { ...draft, commands: draft.commands.slice(0, 1), summary: draft.summary.slice(0, 1) },
    ]);

    expect(screen.getByText('1 line')).toBeInTheDocument();
    expect(screen.queryByText('1 lines')).not.toBeInTheDocument();
  });

  it('names the client that wrote it', () => {
    renderInbox([{ ...draft, source: { kind: 'assistant', client: 'claude-ai' } }]);

    expect(screen.getByText('Claude (claude-ai)')).toBeInTheDocument();
  });

  it('gives each button a name that holds every fact, read in order', () => {
    renderInbox([draft]);

    expect(screen.getByRole('button')).toHaveAccessibleName(
      `Frailty pathway, end to end (demo) Claude (claude-code) ${WHEN} 7 lines`,
    );
  });

  it('names the journey a second suggestion is for', () => {
    const medicines = draftSuggestion(state, FRAILTY, { id: kitId(70), journeyId: MEDICINES });

    renderInbox([medicines]);

    expect(screen.getByText('Medication reconciliation (demo)')).toBeInTheDocument();
  });

  it('says so when the journey is gone', () => {
    renderInbox([brokenSuggestion(state, FRAILTY, { id: kitId(71), journeyId: kitId(72) })]);

    expect(screen.getByText('A journey that no longer exists')).toBeInTheDocument();
  });

  it('keeps the order it is given, newest first', () => {
    const older = draftSuggestion(state, FRAILTY, {
      id: kitId(73),
      createdAt: '2026-10-16T09:00:00.000Z',
    });

    renderInbox([fresh, draft, older]);

    const names = screen.getAllByRole('button').map((button) => button.textContent);
    expect(names[0]).toContain('New journey: Leaving hospital');
    expect(names[1]).toContain('Frailty pathway, end to end (demo)');
    expect(names[1]).toContain(WHEN);
    expect(names[2]).toContain(formatDateTime('2026-10-16T09:00:00.000Z'));
  });
});

describe('SuggestionInbox: opening a review', () => {
  it('opens the suggestion that was clicked', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    renderInbox([draft, fresh], onOpen);

    await user.click(screen.getByRole('button', { name: /New journey: Leaving hospital/ }));

    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(fresh.id);
  });

  it('opens a suggestion from the keyboard', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    renderInbox([draft, fresh], onOpen);

    await user.tab();
    expect(screen.getAllByRole('button')[0]).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.tab();
    await user.keyboard(' ');

    expect(onOpen).toHaveBeenNthCalledWith(1, draft.id);
    expect(onOpen).toHaveBeenNthCalledWith(2, fresh.id);
  });

  it('is only buttons that open reviews: nothing is opened by showing the list', () => {
    const onOpen = vi.fn();
    renderInbox([draft, fresh], onOpen);

    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe('SuggestionInbox: nothing waiting', () => {
  it('says what to do instead of showing a list', () => {
    renderInbox([]);

    expect(
      screen.getByText(
        'No suggestions waiting. Ask Claude to map a document or structure an account, and what it suggests appears here.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('still has its heading', () => {
    renderInbox([]);

    expect(screen.getByRole('heading', { level: 2, name: 'Suggestions' })).toBeInTheDocument();
  });
});
