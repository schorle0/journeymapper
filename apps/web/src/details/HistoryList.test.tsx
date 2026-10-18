import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { HistoryList } from './HistoryList';
import { makeEntry } from './test-data';

describe('HistoryList', () => {
  it('shows what happened, when and who, for each entry in the order given', () => {
    render(
      <HistoryList
        timeZone="UTC"
        entries={[
          makeEntry(3, ['verifyElement'], { at: '2026-10-17T19:30:00.000Z' }),
          makeEntry(2, ['updateElement'], {
            at: '2026-10-16T08:05:00.000Z',
            actor: { kind: 'assistant', client: 'claude-code' },
          }),
          makeEntry(1, ['addElement'], { at: '2026-10-01T00:00:00.000Z' }),
        ]}
      />,
    );

    const items = screen.getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toStrictEqual([
      'Verified17 Oct 2026, 19:30 by you',
      'Edited16 Oct 2026, 08:05 by Claude (claude-code)',
      'Added1 Oct 2026, 00:00 by you',
    ]);
    // A `time` element, so the moment is machine-readable too.
    const [first] = items;
    expect(within(first as HTMLElement).getByText('17 Oct 2026, 19:30')).toHaveAttribute(
      'datetime',
      '2026-10-17T19:30:00.000Z',
    );
  });

  it('writes the time in the time zone it is given', () => {
    const entries = [makeEntry(1, ['moveElement'], { at: '2026-10-17T19:30:00.000Z' })];

    const { unmount } = render(<HistoryList entries={entries} timeZone="Europe/London" />);
    expect(screen.getByText('17 Oct 2026, 20:30')).toBeInTheDocument();
    unmount();

    render(<HistoryList entries={entries} timeZone="UTC" />);
    expect(screen.getByText('17 Oct 2026, 19:30')).toBeInTheDocument();
  });

  it('labels an entry of one command, and of several by the first and a count', () => {
    render(
      <HistoryList
        entries={[
          makeEntry(2, ['moveElement', 'updateElement', 'linkElements']),
          makeEntry(1, ['removeElement']),
        ]}
      />,
    );

    expect(screen.getByText('Moved and 2 more changes')).toBeInTheDocument();
    expect(screen.getByText('Removed')).toBeInTheDocument();
  });

  it('starts an undo with "Undid: " and a redo with "Redid: "', () => {
    render(
      <HistoryList
        entries={[
          makeEntry(3, ['moveElement', 'updateElement'], { kind: 'redo', targetSeq: 2 }),
          makeEntry(2, ['moveElement', 'updateElement'], { kind: 'undo', targetSeq: 1 }),
          makeEntry(1, ['moveElement', 'updateElement']),
        ]}
      />,
    );

    expect(screen.getByText('Redid: Moved and 1 more change')).toBeInTheDocument();
    expect(screen.getByText('Undid: Moved and 1 more change')).toBeInTheDocument();
    expect(screen.getByText('Moved and 1 more change')).toBeInTheDocument();
  });

  describe('the source line', () => {
    const FROM_SUGGESTION = { kind: 'suggestion', suggestionId: 'suggestion-1' } as const;

    it('shows "From Claude\'s suggestion" under the label of an entry that has a source', () => {
      render(
        <HistoryList
          timeZone="UTC"
          entries={[
            makeEntry(1, ['addStage', 'addLane'], {
              at: '2026-10-17T19:30:00.000Z',
              source: FROM_SUGGESTION,
            }),
          ]}
        />,
      );

      const source = screen.getByText("From Claude's suggestion");
      expect(source).toHaveClass('jm-history__source');
      expect(source.tagName).toBe('P');
      // Its own line, between what happened and when.
      expect(screen.getByRole('listitem').textContent).toBe(
        "Added a stage and 1 more changeFrom Claude's suggestion17 Oct 2026, 19:30 by you",
      );
    });

    it('shows the line only for the entries that have a source', () => {
      const { container } = render(
        <HistoryList
          entries={[
            makeEntry(3, ['updateElement']),
            makeEntry(2, ['addStage'], { source: FROM_SUGGESTION }),
            makeEntry(1, ['addElement'], { actor: { kind: 'assistant', client: 'claude-code' } }),
          ]}
        />,
      );

      const items = screen.getAllByRole('listitem');
      expect(within(items[0] as HTMLElement).queryByText(/suggestion/)).not.toBeInTheDocument();
      expect(within(items[1] as HTMLElement).getByText("From Claude's suggestion")).toBeVisible();
      expect(within(items[2] as HTMLElement).queryByText(/suggestion/)).not.toBeInTheDocument();
      expect(container.querySelectorAll('.jm-history__source')).toHaveLength(1);
    });

    it('shows no line, and no empty paragraph, when no entry has a source', () => {
      const { container } = render(<HistoryList entries={[makeEntry(1, ['verifyElement'])]} />);

      expect(container.querySelector('.jm-history__source')).toBeNull();
      expect(screen.queryByText(/suggestion/)).not.toBeInTheDocument();
    });

    it('keeps the label as it is, and the undo and redo prefixes', () => {
      render(
        <HistoryList
          entries={[
            makeEntry(2, ['moveElement'], { kind: 'undo', targetSeq: 1, source: FROM_SUGGESTION }),
          ]}
        />,
      );

      expect(screen.getByText('Undid: Moved')).toBeInTheDocument();
      expect(screen.getByText("From Claude's suggestion")).toBeInTheDocument();
    });
  });

  it('says it is loading, with no list and no empty message', () => {
    render(<HistoryList entries={[]} loading />);

    expect(screen.getByRole('status')).toHaveTextContent('Loading history…');
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(screen.queryByText('No history yet.')).not.toBeInTheDocument();
  });

  it('shows the entries it has while it loads more', () => {
    render(<HistoryList entries={[makeEntry(1, ['addStage'])]} loading />);

    expect(screen.getByText('Loading history…')).toBeInTheDocument();
    expect(screen.getByText('Added a stage')).toBeInTheDocument();
  });

  it('shows an error as the server worded it, in an alert, with no empty message', () => {
    render(<HistoryList entries={[]} error="The server is not running. Start it with pnpm dev." />);

    expect(screen.getByRole('alert')).toHaveTextContent(
      'The server is not running. Start it with pnpm dev.',
    );
    expect(screen.queryByText('No history yet.')).not.toBeInTheDocument();
    expect(screen.queryByText('Loading history…')).not.toBeInTheDocument();
  });

  it('says "No history yet." when there is nothing to show', () => {
    render(<HistoryList entries={[]} />);

    expect(screen.getByText('No history yet.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('shows no alert when the error is null or empty', () => {
    const { rerender } = render(<HistoryList entries={[]} error={null} />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    rerender(<HistoryList entries={[]} error="" />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('No history yet.')).toBeInTheDocument();
  });
});
