import { render, screen, within } from '@testing-library/react';
import type { Source } from '@journeymapper/model';
import { describe, expect, it } from 'vitest';

import { formatDate } from '../format';
import { checkedText, SourceLine, SourceList } from './SourceList';
import { daysBefore, makeSource, NOW, verifiedDaysAgo } from './test-data';

// A step's sources as the panel and the card show them (CONTEXT-CONTRACT 2.7): the label, a link
// only for a web address, else the text with the location after it; the system; and when it was
// last checked, with an element's stale warning after 90 days.

function renderLine(source: Source, timeZone = 'UTC') {
  return render(<SourceLine source={source} now={NOW} timeZone={timeZone} />);
}

describe('SourceLine: the link rule', () => {
  it.each([
    'https://example.org/sharepoint/discharge-policy',
    'http://intranet.example.org/frailty/register',
  ])('makes the label a link to %s that opens in a new tab, safely', (url) => {
    renderLine(makeSource({ url }));

    const link = screen.getByRole('link', { name: 'Discharge policy' });
    expect(link).toHaveAttribute('href', url);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    // The address is the link's target, not repeated as text.
    expect(screen.queryByText(url)).not.toBeInTheDocument();
  });

  it.each([
    ['a Windows file path', 'C:\\Policies\\Discharge policy v3.docx'],
    ['a shared drive path', '\\\\trust-share\\policies\\discharge.pdf'],
    ['a SharePoint-like path', 'SharePoint > Policies > Discharge'],
    ['a Unix file path', '/srv/policies/discharge.md'],
    ['a scheme-relative address', '//example.org/discharge-policy'],
    ['a script address', 'javascript:alert(1)'],
    ['a mail address', 'mailto:ward@example.org'],
    ['an FTP address', 'ftp://example.org/discharge.pdf'],
    ['a web address not written in lower case', 'HTTPS://example.org/discharge-policy'],
    ['a web address after a space', ' https://example.org/discharge-policy'],
  ])('shows %s as text after the label, never as a link', (_what, url) => {
    const { container } = renderLine(makeSource({ url }));

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(container.querySelector('a')).toBeNull();
    expect(screen.getByText('Discharge policy')).toBeInTheDocument();
    const location = container.querySelector('.jm-source__location');
    expect(location?.textContent).toBe(url);
    // The location comes after the label, in the same line of the source.
    expect(container.querySelector('.jm-source__name')).toHaveTextContent(
      `Discharge policy ${url.trim()}`,
      { normalizeWhitespace: true },
    );
  });

  it('shows the label alone when there is no link or location', () => {
    const { container } = renderLine(makeSource({ url: undefined }));

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(container.querySelector('.jm-source__location')).toBeNull();
    expect(container.querySelector('.jm-source__name')?.textContent).toBe('Discharge policy');
  });
});

describe('SourceLine: the system and when it was checked', () => {
  it('shows the system, then "Checked" and the date', () => {
    const { container } = renderLine(
      makeSource({ freshness: { ...verifiedDaysAgo(10), verifiedAt: '2026-10-07T09:00:00.000Z' } }),
    );

    const meta = container.querySelector('.jm-source__meta');
    expect(meta?.querySelector('.jm-source__system')?.textContent).toBe('SharePoint');
    expect(within(meta as HTMLElement).getByText('Checked 7 Oct 2026')).toBeInTheDocument();
  });

  it('leaves the system out when the source has none', () => {
    const { container } = renderLine(makeSource({ system: undefined }));

    expect(container.querySelector('.jm-source__system')).toBeNull();
    expect(screen.getByText(/^Checked /)).toBeInTheDocument();
  });

  it('writes the date in the time zone it is given', () => {
    const freshness = { ...verifiedDaysAgo(1), verifiedAt: '2026-10-16T23:30:00.000Z' };

    const { unmount } = renderLine(makeSource({ freshness }), 'UTC');
    expect(screen.getByText('Checked 16 Oct 2026')).toBeInTheDocument();
    unmount();

    renderLine(makeSource({ freshness }), 'Europe/London');
    expect(screen.getByText('Checked 17 Oct 2026')).toBeInTheDocument();
  });

  it('says the same as checkedText, with the browser’s time zone by default', () => {
    const source = makeSource();
    render(<SourceLine source={source} now={NOW} />);

    expect(checkedText(source)).toBe(`Checked ${formatDate(source.freshness.verifiedAt)}`);
    expect(screen.getByText(checkedText(source))).toBeInTheDocument();
  });
});

describe('SourceLine: a stale source', () => {
  it('is not stale at exactly 90 days', () => {
    const { container } = renderLine(makeSource({ freshness: verifiedDaysAgo(90) }));

    expect(screen.queryByText(/Not verified/)).not.toBeInTheDocument();
    expect(container.querySelector('.jm-freshness')).not.toHaveClass('jm-freshness--stale');
    expect(container.querySelector('svg')).toBeNull();
  });

  it('has an element’s stale look and words at 91 days', () => {
    const { container } = renderLine(makeSource({ freshness: verifiedDaysAgo(91) }));

    const badge = container.querySelector('.jm-freshness');
    expect(badge).toHaveClass('jm-freshness', 'jm-freshness--stale');
    expect(
      within(badge as HTMLElement).getByText(`Checked ${formatDate(daysBefore(91), 'UTC')}`),
    ).toBeInTheDocument();
    expect(within(badge as HTMLElement).getByText('Not verified for 90 days')).toBeInTheDocument();
    // The mark is decoration: the words carry the warning.
    expect(badge?.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('turns stale just after 90 days, as the model counts them', () => {
    renderLine(
      makeSource({ freshness: { ...verifiedDaysAgo(90), verifiedAt: daysBefore(90.001) } }),
    );

    expect(screen.getByText('Not verified for 90 days')).toBeInTheDocument();
  });
});

describe('SourceList', () => {
  const sources = [
    makeSource({ id: 's-1', label: 'Discharge policy' }),
    makeSource({
      id: 's-2',
      label: 'Frailty register guidance',
      url: undefined,
      system: 'Intranet',
    }),
    makeSource({
      id: 's-3',
      label: 'Information-sharing agreement',
      url: 'Shared care record > Governance > Agreement v3',
      system: undefined,
      freshness: verifiedDaysAgo(169),
    }),
  ];

  it('lists every source in its order, one line each, with nothing to press', () => {
    render(<SourceList sources={sources} now={NOW} timeZone="UTC" />);

    const items = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(items.map((item) => item.querySelector('.jm-source__name')?.textContent)).toStrictEqual([
      'Discharge policy',
      'Frailty register guidance',
      'Information-sharing agreement Shared care record > Governance > Agreement v3',
    ]);
    expect(within(items[0] as HTMLElement).getByRole('link')).toBeInTheDocument();
    expect(within(items[1] as HTMLElement).getByText('Intranet')).toBeInTheDocument();
    expect(
      within(items[2] as HTMLElement).getByText('Not verified for 90 days'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('is an empty list for no sources', () => {
    render(<SourceList sources={[]} now={NOW} />);

    expect(within(screen.getByRole('list')).queryAllByRole('listitem')).toHaveLength(0);
  });
});
