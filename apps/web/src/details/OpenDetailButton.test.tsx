import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ExpandedCardBody } from './ExpandedCardBody';
import type { ExpandedCardBodyProps } from './ExpandedCardBody';
import { OpenDetailButton, openDetailLabel } from './OpenDetailButton';
import { makeElement, makeRecords, makeSnapshot, NOW } from './test-data';

// The expanded card's way into a step's detail (DEPTH-CONTRACT 6.3): its words say what is there,
// and it is a plain button.

describe('openDetailLabel', () => {
  it.each([
    [1, false, 'Open detail: 1 page'],
    [2, false, 'Open detail: 2 pages'],
    [12, false, 'Open detail: 12 pages'],
    [0, true, 'Open detail: a child journey'],
    [1, true, 'Open detail: 1 page and a child journey'],
    [3, true, 'Open detail: 3 pages and a child journey'],
  ])('says %i pages and a child journey (%s) as "%s"', (pages, childJourney, label) => {
    expect(openDetailLabel({ pages, childJourney })).toBe(label);
  });

  it('says just "Open detail" for nothing, which no card shows', () => {
    expect(openDetailLabel({ pages: 0, childJourney: false })).toBe('Open detail');
  });
});

describe('OpenDetailButton', () => {
  it('is a button named by its words, which opens the detail when clicked', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<OpenDetailButton pages={1} childJourney onOpen={onOpen} />);

    const button = screen.getByRole('button', { name: 'Open detail: 1 page and a child journey' });
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveClass('jm-open-detail');
    await user.click(button);

    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it.each(['{Enter}', ' '])('opens the detail with %s too', async (key) => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<OpenDetailButton pages={2} childJourney={false} onOpen={onOpen} />);

    const button = screen.getByRole('button', { name: 'Open detail: 2 pages' });
    button.focus();
    await user.keyboard(key);

    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});

describe('ExpandedCardBody with detail', () => {
  const element = makeElement({ id: 'element-1', stageId: 'stage-1' });
  const props: ExpandedCardBodyProps = {
    element,
    snapshot: makeSnapshot({ elements: [element] }),
    records: makeRecords(),
    history: { entries: [], loading: false, error: null },
    now: NOW,
    timeZone: 'UTC',
  };

  it('starts with the Open detail button when the canvas passes the detail', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const { container } = render(
      <ExpandedCardBody {...props} detail={{ pages: 0, childJourney: true, onOpen }} />,
    );

    const button = screen.getByRole('button', { name: 'Open detail: a child journey' });
    expect(container.querySelector('.jm-card-body')?.firstElementChild).toBe(button);
    // The rest of the body is still there after it.
    expect(screen.getByText('No description, evidence or metrics yet.')).toBeInTheDocument();
    await user.click(button);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('has no button without the detail', () => {
    render(<ExpandedCardBody {...props} />);

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByText(/Open detail/)).not.toBeInTheDocument();
  });
});
