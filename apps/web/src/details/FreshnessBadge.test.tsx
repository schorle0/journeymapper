import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { FreshnessBadge } from './FreshnessBadge';
import { daysBefore, NOW, verifiedDaysAgo } from './test-data';

describe('FreshnessBadge', () => {
  it('says when and by whom, with no warning, for something verified recently', () => {
    const { container } = render(<FreshnessBadge freshness={verifiedDaysAgo(12)} now={NOW} />);

    expect(screen.getByText('Verified 12 days ago by you')).toBeInTheDocument();
    expect(screen.queryByText(/Not verified/)).not.toBeInTheDocument();
    expect(container.querySelector('svg')).toBeNull();
    expect(container.firstElementChild).toHaveClass('jm-freshness');
    expect(container.firstElementChild).not.toHaveClass('jm-freshness--stale');
  });

  it('adds a warning mark and the words when it has gone unverified for over 90 days', () => {
    const { container } = render(<FreshnessBadge freshness={verifiedDaysAgo(120)} now={NOW} />);

    expect(screen.getByText('Verified 120 days ago by you')).toBeInTheDocument();
    expect(screen.getByText('Not verified for 90 days')).toBeInTheDocument();
    expect(container.firstElementChild).toHaveClass('jm-freshness', 'jm-freshness--stale');
    // The mark is decoration: the words carry the warning.
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('is stale after more than 90 days, not at exactly 90', () => {
    const { container, rerender } = render(
      <FreshnessBadge freshness={verifiedDaysAgo(90)} now={NOW} />,
    );
    expect(screen.queryByText(/Not verified/)).not.toBeInTheDocument();

    rerender(
      <FreshnessBadge
        freshness={{ ...verifiedDaysAgo(90), verifiedAt: daysBefore(90.001) }}
        now={NOW}
      />,
    );
    expect(screen.getByText('Not verified for 90 days')).toBeInTheDocument();
    expect(container.firstElementChild).toHaveClass('jm-freshness--stale');
  });

  it('uses the limit it is given in the test and in the words', () => {
    const { rerender } = render(
      <FreshnessBadge freshness={verifiedDaysAgo(40)} now={NOW} notVerifiedDays={30} />,
    );
    expect(screen.getByText('Not verified for 30 days')).toBeInTheDocument();

    rerender(<FreshnessBadge freshness={verifiedDaysAgo(20)} now={NOW} notVerifiedDays={30} />);
    expect(screen.queryByText(/Not verified/)).not.toBeInTheDocument();

    // A longer limit than the default lets 120 days pass.
    rerender(<FreshnessBadge freshness={verifiedDaysAgo(120)} now={NOW} notVerifiedDays={180} />);
    expect(screen.queryByText(/Not verified/)).not.toBeInTheDocument();
  });

  it('writes a limit of one day in the singular', () => {
    render(<FreshnessBadge freshness={verifiedDaysAgo(3)} now={NOW} notVerifiedDays={1} />);
    expect(screen.getByText('Not verified for 1 day')).toBeInTheDocument();
  });

  it('says who verified it when it was not the local user', () => {
    render(
      <FreshnessBadge
        freshness={{ verifiedAt: daysBefore(1), verifiedBy: { kind: 'feed', source: 'Pharmacy' } }}
        now={NOW}
      />,
    );
    expect(screen.getByText('Verified yesterday by the Pharmacy feed')).toBeInTheDocument();
  });

  it('says "today" for something verified in the last day', () => {
    render(<FreshnessBadge freshness={verifiedDaysAgo(0)} now={NOW} />);
    expect(screen.getByText('Verified today by you')).toBeInTheDocument();
  });

  it('says what it is given in place of when and by whom, with the same warning', () => {
    const { container } = render(
      <FreshnessBadge freshness={verifiedDaysAgo(120)} now={NOW} text="Checked 19 Jun 2026" />,
    );

    expect(screen.getByText('Checked 19 Jun 2026')).toBeInTheDocument();
    expect(screen.queryByText(/^Verified/)).not.toBeInTheDocument();
    expect(screen.getByText('Not verified for 90 days')).toBeInTheDocument();
    expect(container.firstElementChild).toHaveClass('jm-freshness', 'jm-freshness--stale');
  });
});
