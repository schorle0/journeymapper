import type { EvidenceStrength } from '@journeymapper/model';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { EvidenceList } from './EvidenceList';
import { daysBefore, makeEvidence } from './test-data';

describe('EvidenceList', () => {
  it('renders nothing for an empty list', () => {
    const { container } = render(<EvidenceList evidence={[]} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("shows an item's strength, summary, source, date and who added it", () => {
    render(
      <EvidenceList
        timeZone="UTC"
        evidence={[
          makeEvidence({
            strength: 'quantitative',
            summary: 'Call records show the decision takes longest without notes.',
            source: 'Demo placeholder: call log review',
            addedAt: '2026-08-17T09:15:00.000Z',
          }),
        ]}
      />,
    );

    const item = screen.getByRole('listitem');
    expect(within(item).getByText('Quantitative')).toBeInTheDocument();
    expect(
      within(item).getByText('Call records show the decision takes longest without notes.'),
    ).toBeInTheDocument();
    expect(within(item).getByText('Source: Demo placeholder: call log review')).toBeInTheDocument();
    expect(item).toHaveTextContent('Added 17 Aug 2026 by you');
    // A `time` element, so the date is machine-readable too.
    expect(within(item).getByText('17 Aug 2026')).toHaveAttribute(
      'datetime',
      '2026-08-17T09:15:00.000Z',
    );
  });

  it('writes the date in the time zone it is given', () => {
    const evidence = [makeEvidence({ addedAt: '2026-10-17T23:30:00.000Z' })];

    const { unmount } = render(<EvidenceList evidence={evidence} timeZone="UTC" />);
    expect(screen.getByText('17 Oct 2026')).toBeInTheDocument();
    unmount();

    render(<EvidenceList evidence={evidence} timeZone="Asia/Tokyo" />);
    expect(screen.getByText('18 Oct 2026')).toBeInTheDocument();
  });

  it('says who added it in the same words as freshness', () => {
    render(
      <EvidenceList
        evidence={[
          makeEvidence({ id: 'a', addedBy: { kind: 'assistant', client: 'claude-code' } }),
          makeEvidence({ id: 'b', addedBy: { kind: 'agent', agentId: 'agent-1' } }),
        ]}
      />,
    );

    const [first, second] = screen.getAllByRole('listitem');
    // Same strength and date, so the id order decides: a, then b.
    expect(first).toHaveTextContent('by Claude (claude-code)');
    expect(second).toHaveTextContent('by an agent');
  });

  it('lists the strongest first, then the newest first', () => {
    const rows: [string, EvidenceStrength, number][] = [
      ['assumption, newest', 'assumption', 1],
      ['anecdote', 'anecdote', 5],
      ['quantitative, older', 'quantitative', 40],
      ['tested, older', 'tested', 20],
      ['qualitative', 'qualitative', 3],
      ['quantitative, newer', 'quantitative', 10],
      ['tested, newer', 'tested', 2],
    ];
    render(
      <EvidenceList
        evidence={rows.map(([label, strength, days], index) =>
          makeEvidence({
            id: `e-${index}`,
            summary: `Summary: ${label}`,
            strength,
            addedAt: daysBefore(days),
          }),
        )}
      />,
    );

    const order = screen
      .getAllByRole('listitem')
      .map((item) => within(item).getByText(/^Summary: /).textContent);
    expect(order).toStrictEqual([
      'Summary: tested, newer',
      'Summary: tested, older',
      'Summary: quantitative, newer',
      'Summary: quantitative, older',
      'Summary: qualitative',
      'Summary: anecdote',
      'Summary: assumption, newest',
    ]);
  });

  it('draws a five-step meter, filled to the strength, that screen readers skip', () => {
    const filledSteps: [EvidenceStrength, number][] = [
      ['assumption', 1],
      ['anecdote', 2],
      ['qualitative', 3],
      ['quantitative', 4],
      ['tested', 5],
    ];
    for (const [strength, filled] of filledSteps) {
      const { container, unmount } = render(
        <EvidenceList evidence={[makeEvidence({ strength })]} />,
      );

      const meter = container.querySelector('.jm-strength-meter');
      expect(meter).toHaveAttribute('aria-hidden', 'true');
      expect(meter?.children).toHaveLength(5);
      expect(meter?.querySelectorAll('.jm-strength-meter__step--filled')).toHaveLength(filled);
      unmount();
    }
  });

  it('does not reorder the list it is given', () => {
    const evidence = [
      makeEvidence({ id: 'a', strength: 'assumption' }),
      makeEvidence({ id: 'b', strength: 'tested' }),
    ];
    render(<EvidenceList evidence={evidence} />);

    expect(evidence.map((item) => item.id)).toStrictEqual(['a', 'b']);
  });
});
