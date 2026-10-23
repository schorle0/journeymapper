import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ExpandedCardBody } from './ExpandedCardBody';
import type { ExpandedCardBodyProps, ExpandedCardHistory } from './ExpandedCardBody';
import {
  daysBefore,
  makeElement,
  makeEntry,
  makeEvidence,
  makeMetric,
  makeOutcome,
  makeRecords,
  makeSnapshot,
  makeSource,
  NOW,
  verifiedDaysAgo,
} from './test-data';

const NO_HISTORY: ExpandedCardHistory = { entries: [], loading: false, error: null };
const SOME_HISTORY: ExpandedCardHistory = {
  entries: [makeEntry(2, ['updateElement']), makeEntry(1, ['addElement'])],
  loading: false,
  error: null,
};

/** An element in `stage-1` with a description, one piece of evidence and one metric. */
function fullProps(overrides: Partial<ExpandedCardBodyProps> = {}): ExpandedCardBodyProps {
  const element = makeElement({
    id: 'element-1',
    stageId: 'stage-1',
    description: 'The duty nurse decides how quickly the person needs to be seen.',
  });
  return {
    element,
    snapshot: makeSnapshot({
      elements: [element],
      outcomes: [
        makeOutcome({ id: 'o-1', statement: 'Calls are answered quickly.', metricIds: ['m-1'] }),
      ],
    }),
    records: makeRecords({
      evidence: [makeEvidence({ id: 'e-1', attachedTo: 'element-1', summary: 'A real finding.' })],
      metrics: [makeMetric({ id: 'm-1', name: 'Wait before a call is answered' })],
    }),
    history: SOME_HISTORY,
    now: NOW,
    timeZone: 'UTC',
    ...overrides,
  };
}

function headings(): string[] {
  return screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);
}

describe('ExpandedCardBody', () => {
  it('shows every section, each under an h3, in order', () => {
    render(<ExpandedCardBody {...fullProps()} />);

    expect(headings()).toStrictEqual(['Description', 'Evidence', 'Metrics', 'History']);
    expect(
      screen.getByText('The duty nurse decides how quickly the person needs to be seen.'),
    ).toBeInTheDocument();
    expect(screen.getByText('A real finding.')).toBeInTheDocument();
    expect(screen.getByText('Calls are answered quickly.')).toBeInTheDocument();
    expect(screen.getByText('Wait before a call is answered')).toBeInTheDocument();
    expect(screen.getByText('Edited')).toBeInTheDocument();
    expect(screen.queryByText('No description, evidence or metrics yet.')).not.toBeInTheDocument();
  });

  it('puts each piece of content under its own heading', () => {
    render(<ExpandedCardBody {...fullProps()} />);

    const section = (name: string): HTMLElement => {
      const parent = screen.getByRole('heading', { level: 3, name }).parentElement;
      if (parent === null) throw new Error(`The heading "${name}" has no section.`);
      return parent;
    };
    expect(within(section('Description')).getByText(/duty nurse/)).toBeInTheDocument();
    expect(within(section('Evidence')).getByText('A real finding.')).toBeInTheDocument();
    expect(within(section('Metrics')).getByText('Calls are answered quickly.')).toBeInTheDocument();
    expect(within(section('History')).getByText('Edited')).toBeInTheDocument();
  });

  it('shows only the body, not the card header', () => {
    render(<ExpandedCardBody {...fullProps()} />);

    expect(screen.queryByText('Take the first call')).not.toBeInTheDocument();
    expect(screen.queryByText(/^Verified/)).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 2 })).not.toBeInTheDocument();
  });

  describe('leaves out a section with nothing in it', () => {
    it('Description, when the element has none or only spaces', () => {
      const withNone = fullProps({ element: makeElement({ description: undefined }) });
      const { unmount } = render(<ExpandedCardBody {...withNone} />);
      expect(headings()).toStrictEqual(['Evidence', 'Metrics', 'History']);
      unmount();

      render(
        <ExpandedCardBody {...fullProps({ element: makeElement({ description: '  \n ' }) })} />,
      );
      expect(headings()).toStrictEqual(['Evidence', 'Metrics', 'History']);
    });

    it('Evidence, when none is attached to this element', () => {
      const props = fullProps({
        records: makeRecords({
          evidence: [makeEvidence({ attachedTo: 'element-2', summary: 'About another element.' })],
          metrics: [makeMetric({ id: 'm-1' })],
        }),
      });
      render(<ExpandedCardBody {...props} />);

      expect(headings()).toStrictEqual(['Description', 'Metrics', 'History']);
      expect(screen.queryByText('About another element.')).not.toBeInTheDocument();
    });

    it("Metrics, when the stage has no outcomes or only other stages' outcomes", () => {
      const element = makeElement({ description: 'A description.' });
      const props = fullProps({
        element,
        snapshot: makeSnapshot({
          elements: [element],
          outcomes: [
            makeOutcome({ stageId: 'stage-2', metricIds: ['m-1'], statement: 'Elsewhere' }),
          ],
        }),
      });
      render(<ExpandedCardBody {...props} />);

      expect(headings()).toStrictEqual(['Description', 'Evidence', 'History']);
      expect(screen.queryByText('Elsewhere')).not.toBeInTheDocument();
    });

    it('Metrics, when none of its stage’s outcomes has a metric that exists', () => {
      const props = fullProps({
        snapshot: makeSnapshot({
          outcomes: [
            makeOutcome({ id: 'o-1', metricIds: [] }),
            makeOutcome({ id: 'o-2', metricIds: ['gone'] }),
          ],
        }),
        records: makeRecords({
          evidence: [makeEvidence({ attachedTo: 'element-1' })],
        }),
      });
      render(<ExpandedCardBody {...props} />);

      expect(headings()).toStrictEqual(['Description', 'Evidence', 'History']);
    });

    it('History, when it has no entries and is neither loading nor in error', () => {
      const { unmount } = render(<ExpandedCardBody {...fullProps({ history: NO_HISTORY })} />);
      expect(headings()).toStrictEqual(['Description', 'Evidence', 'Metrics']);
      unmount();

      render(
        <ExpandedCardBody
          {...fullProps({ history: { entries: null, loading: false, error: null } })}
        />,
      );
      expect(headings()).toStrictEqual(['Description', 'Evidence', 'Metrics']);
      expect(screen.queryByText('No history yet.')).not.toBeInTheDocument();
    });
  });

  describe('shows History', () => {
    it('while it loads', () => {
      render(
        <ExpandedCardBody
          {...fullProps({ history: { entries: null, loading: true, error: null } })}
        />,
      );

      expect(headings()).toContain('History');
      expect(screen.getByText('Loading history…')).toBeInTheDocument();
    });

    it('with an error, in an alert', () => {
      render(
        <ExpandedCardBody
          {...fullProps({
            history: { entries: null, loading: false, error: 'Could not load the history.' },
          })}
        />,
      );

      expect(headings()).toContain('History');
      expect(screen.getByRole('alert')).toHaveTextContent('Could not load the history.');
    });

    it('with entries, newest first as given, in the time zone it is given', () => {
      render(
        <ExpandedCardBody
          {...fullProps({
            timeZone: 'Asia/Tokyo',
            history: {
              loading: false,
              error: null,
              entries: [
                makeEntry(2, ['moveElement'], { at: '2026-10-17T19:30:00.000Z' }),
                makeEntry(1, ['addElement'], { at: '2026-10-01T00:00:00.000Z' }),
              ],
            },
          })}
        />,
      );

      const items = within(
        screen.getByRole('heading', { name: 'History' }).parentElement as HTMLElement,
      ).getAllByRole('listitem');
      expect(items.map((item) => item.textContent)).toStrictEqual([
        'Moved18 Oct 2026, 04:30 by you',
        'Added1 Oct 2026, 09:00 by you',
      ]);
    });
  });

  describe('with no description, evidence or metrics', () => {
    const bare = (history: ExpandedCardHistory): ExpandedCardBodyProps => {
      const element = makeElement({ description: undefined });
      return fullProps({
        element,
        snapshot: makeSnapshot({ elements: [element] }),
        records: makeRecords(),
        history,
      });
    };

    it('says so, and shows no section at all, when there is no history either', () => {
      render(<ExpandedCardBody {...bare(NO_HISTORY)} />);

      expect(screen.getByText('No description, evidence or metrics yet.')).toBeInTheDocument();
      expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    });

    it('still says so above a History that has something to show', () => {
      render(<ExpandedCardBody {...bare(SOME_HISTORY)} />);

      expect(screen.getByText('No description, evidence or metrics yet.')).toBeInTheDocument();
      expect(headings()).toStrictEqual(['History']);
    });

    it('still says so while the history loads, so the message does not appear later', () => {
      render(<ExpandedCardBody {...bare({ entries: null, loading: true, error: null })} />);

      expect(screen.getByText('No description, evidence or metrics yet.')).toBeInTheDocument();
      expect(screen.getByText('Loading history…')).toBeInTheDocument();
    });
  });

  it('says nothing about being empty when only one of the three has something', () => {
    const element = makeElement({ description: 'Just a description.' });
    render(
      <ExpandedCardBody
        {...fullProps({
          element,
          snapshot: makeSnapshot({ elements: [element] }),
          records: makeRecords(),
          history: NO_HISTORY,
        })}
      />,
    );

    expect(headings()).toStrictEqual(['Description']);
    expect(screen.queryByText('No description, evidence or metrics yet.')).not.toBeInTheDocument();
  });

  it('writes evidence dates in the time zone it is given', () => {
    const props = fullProps({
      records: makeRecords({
        evidence: [makeEvidence({ attachedTo: 'element-1', addedAt: '2026-10-17T23:30:00.000Z' })],
        metrics: [makeMetric({ id: 'm-1' })],
      }),
      timeZone: 'Asia/Tokyo',
    });
    render(<ExpandedCardBody {...props} />);

    expect(screen.getByText('18 Oct 2026')).toBeInTheDocument();
  });

  it('keeps the description’s line breaks as text, not as markup', () => {
    const element = makeElement({ description: 'First line.\nSecond <b>line</b>.' });
    render(<ExpandedCardBody {...fullProps({ element })} />);

    const description = screen.getByText(/First line\./);
    expect(description.textContent).toBe('First line.\nSecond <b>line</b>.');
    expect(description.querySelector('b')).toBeNull();
  });

  it('reads the metric for an outcome from this journey’s records', () => {
    const props = fullProps({
      snapshot: makeSnapshot({
        outcomes: [makeOutcome({ id: 'o-1', metricIds: ['m-1'] })],
      }),
      records: makeRecords({
        metrics: [
          makeMetric({
            id: 'm-1',
            unit: '%',
            threshold: { op: '>', value: 85 },
            series: [{ at: daysBefore(0), value: 82 }],
          }),
        ],
      }),
    });
    render(<ExpandedCardBody {...props} />);

    expect(screen.getByText('82 %')).toBeInTheDocument();
    expect(screen.getByText('Off target')).toBeInTheDocument();
  });
});

describe('ExpandedCardBody: sources (CONTEXT-CONTRACT 2.7)', () => {
  const sources = [
    makeSource({ id: 's-1', label: 'Discharge policy' }),
    makeSource({
      id: 's-2',
      label: 'Information-sharing agreement',
      url: 'Shared care record > Governance > Agreement v3',
      system: undefined,
      freshness: verifiedDaysAgo(91),
    }),
    makeSource({ id: 's-3', label: 'Medicines procedure', url: undefined, system: undefined }),
  ];
  const sourced = (overrides: Partial<ExpandedCardBodyProps> = {}): ExpandedCardBodyProps => {
    const element = makeElement({
      id: 'element-1',
      description: 'The duty nurse decides how quickly the person needs to be seen.',
      sources,
    });
    return fullProps({ element, snapshot: makeSnapshot({ elements: [element] }), ...overrides });
  };
  const sourcesSection = (): HTMLElement => {
    const parent = screen.getByRole('heading', { level: 3, name: 'Sources' }).parentElement;
    if (parent === null) throw new Error('The Sources heading has no section.');
    return parent;
  };

  it('lists them under their own h3, after the description and before the evidence', () => {
    render(<ExpandedCardBody {...sourced()} />);

    expect(headings()).toStrictEqual(['Description', 'Sources', 'Evidence', 'History']);
    const items = within(sourcesSection()).getAllByRole('listitem');
    expect(items.map((item) => item.querySelector('.jm-source__name')?.textContent)).toStrictEqual([
      'Discharge policy',
      'Information-sharing agreement Shared care record > Governance > Agreement v3',
      'Medicines procedure',
    ]);
  });

  it('shows the same lines as the panel: a link only for a web address, the system, the date', () => {
    render(<ExpandedCardBody {...sourced()} />);

    const section = sourcesSection();
    expect(within(section).getAllByRole('link')).toHaveLength(1);
    const link = within(section).getByRole('link', { name: 'Discharge policy' });
    expect(link).toHaveAttribute('href', 'https://example.org/sharepoint/discharge-policy');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(within(section).getByText('SharePoint')).toBeInTheDocument();
    expect(within(section).getAllByText(/^Checked \d{1,2} [A-Z][a-z]{2} 2026$/)).toHaveLength(3);
  });

  it('flags a source unchecked for over 90 days, by the card’s clock', () => {
    const { rerender } = render(<ExpandedCardBody {...sourced()} />);
    expect(within(sourcesSection()).getAllByText('Not verified for 90 days')).toHaveLength(1);

    // A day earlier by the clock, the same source is exactly 90 days old: not stale.
    rerender(<ExpandedCardBody {...sourced({ now: daysBefore(1) })} />);
    expect(within(sourcesSection()).queryByText('Not verified for 90 days')).toBeNull();
  });

  it('is read-only: nothing in it to press or type in, but its one link', () => {
    render(<ExpandedCardBody {...sourced()} />);

    const section = sourcesSection();
    expect(within(section).queryByRole('button')).not.toBeInTheDocument();
    expect(within(section).queryByRole('textbox')).not.toBeInTheDocument();
    expect(within(section).queryByRole('form')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Add source|Mark as checked|Edit|Remove/ }),
    ).toBeNull();
  });

  it('is left out when the element has no sources', () => {
    render(<ExpandedCardBody {...fullProps()} />);

    expect(headings()).not.toContain('Sources');
    expect(screen.queryByText(/^Checked /)).not.toBeInTheDocument();
  });
});
