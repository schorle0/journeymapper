import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { OutcomeList } from './OutcomeList';
import { daysBefore, makeMetric, makeOutcome } from './test-data';

describe('OutcomeList', () => {
  it('renders nothing for an empty list', () => {
    const { container } = render(<OutcomeList outcomes={[]} metrics={{}} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("shows each outcome's level and statement, and a summary for each of its metrics", () => {
    const wait = makeMetric({ id: 'm-wait', name: 'Wait before a call is answered' });
    const safe = makeMetric({
      id: 'm-safe',
      name: 'People who feel safe at home',
      unit: '%',
      threshold: { op: '>', value: 85 },
      series: [{ at: daysBefore(0), value: 82 }],
    });
    render(
      <OutcomeList
        outcomes={[
          makeOutcome({
            id: 'o-1',
            level: 'operations',
            statement: 'Calls are answered quickly.',
            metricIds: ['m-wait', 'm-safe'],
          }),
        ]}
        metrics={{ 'm-wait': wait, 'm-safe': safe }}
      />,
    );

    const outcome = screen.getByText('Calls are answered quickly.').closest('li');
    expect(outcome).not.toBeNull();
    const scope = within(outcome as HTMLElement);
    expect(scope.getByText('Operations')).toBeInTheDocument();
    expect(scope.getByText('Wait before a call is answered')).toBeInTheDocument();
    expect(scope.getByText('People who feel safe at home')).toBeInTheDocument();
    expect(scope.getByText('On target')).toBeInTheDocument();
    expect(scope.getByText('Off target')).toBeInTheDocument();
  });

  it('uses the label for each level', () => {
    render(
      <OutcomeList
        outcomes={[
          makeOutcome({ id: 'o-1', level: 'person', statement: 'A' }),
          makeOutcome({ id: 'o-2', level: 'business', statement: 'B' }),
          makeOutcome({ id: 'o-3', level: 'operations', statement: 'C' }),
        ]}
        metrics={{}}
      />,
    );

    expect(screen.getByText('Person')).toBeInTheDocument();
    expect(screen.getByText('Business')).toBeInTheDocument();
    expect(screen.getByText('Operations')).toBeInTheDocument();
  });

  it('skips metric ids that match no metric, and shows an outcome with none as a statement', () => {
    const wait = makeMetric({ id: 'm-wait', name: 'Wait before a call is answered' });
    render(
      <OutcomeList
        outcomes={[
          makeOutcome({
            id: 'o-1',
            statement: 'First',
            metricIds: ['gone', 'm-wait', 'also-gone'],
          }),
          makeOutcome({ id: 'o-2', statement: 'Second', metricIds: [] }),
          makeOutcome({ id: 'o-3', statement: 'Third', metricIds: ['gone'] }),
        ]}
        metrics={{ 'm-wait': wait }}
      />,
    );

    // One metric summary in all: the one id that exists.
    expect(screen.getAllByText('Wait before a call is answered')).toHaveLength(1);
    // Four list items: the three outcomes and the one metric inside the first.
    expect(screen.getAllByRole('listitem')).toHaveLength(4);
    const third = screen.getByText('Third').closest('li');
    expect(within(third as HTMLElement).queryByRole('list')).not.toBeInTheDocument();
  });

  it('does not mistake an id like "constructor" for a metric', () => {
    render(
      <OutcomeList
        outcomes={[makeOutcome({ statement: 'Only text', metricIds: ['constructor', 'toString'] })]}
        metrics={{}}
      />,
    );

    expect(screen.getByText('Only text')).toBeInTheDocument();
    expect(screen.queryByText('No data yet')).not.toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });

  it('lists outcomes in id order, whatever order they are given in', () => {
    render(
      <OutcomeList
        outcomes={[
          makeOutcome({ id: 'o-c', statement: 'Third' }),
          makeOutcome({ id: 'o-a', statement: 'First' }),
          makeOutcome({ id: 'o-b', statement: 'Second' }),
        ]}
        metrics={{}}
      />,
    );

    const order = screen.getAllByRole('listitem').map((item) => item.textContent);
    expect(order).toStrictEqual(['OperationsFirst', 'OperationsSecond', 'OperationsThird']);
  });

  it('shows a metric once for each outcome that names it', () => {
    const shared = makeMetric({ id: 'm-shared', name: 'Emergency admissions' });
    render(
      <OutcomeList
        outcomes={[
          makeOutcome({ id: 'o-1', statement: 'Fewer admissions', metricIds: ['m-shared'] }),
          makeOutcome({ id: 'o-2', statement: 'Changes caught early', metricIds: ['m-shared'] }),
        ]}
        metrics={{ 'm-shared': shared }}
      />,
    );

    expect(screen.getAllByText('Emergency admissions')).toHaveLength(2);
  });
});
