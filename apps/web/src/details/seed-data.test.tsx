import { isStale, metricHealth, stageHealth } from '@journeymapper/model';
import type { Element, JourneyState } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { formatDate } from '../format';
import { SEED_NOW, seedWorkspace } from '../test/seed-state';
import { EvidenceList } from './EvidenceList';
import { ExpandedCardBody } from './ExpandedCardBody';
import { FreshnessBadge } from './FreshnessBadge';
import { elementEvidence, stageOutcomes } from './helpers';
import { MetricSummary } from './MetricSummary';
import { OutcomeList } from './OutcomeList';
import { makeEntry } from './test-data';

// The detail components on the frailty demo, as the server would serve it (contract 11).

const frailty: JourneyState = (() => {
  const journey = seedWorkspace().journeys[seedId('journey.frailty')];
  if (journey === undefined) {
    throw new Error('Expected the seed workspace to hold the frailty journey.');
  }
  return journey;
})();

function elementTitled(title: string): Element {
  const element = Object.values(frailty.draft.elements).find((item) => item.title === title);
  if (element === undefined) {
    throw new Error(`Expected the frailty journey to hold the element "${title}".`);
  }
  return element;
}

function stageNamed(name: string): string {
  const stage = Object.values(frailty.draft.stages).find((item) => item.name === name);
  if (stage === undefined) {
    throw new Error(`Expected the frailty journey to hold the stage "${name}".`);
  }
  return stage.id;
}

describe('the demo’s evidence', () => {
  it('lists the strongest evidence for a decision first', () => {
    const decision = elementTitled('Decide how urgent it is');
    render(
      <EvidenceList evidence={elementEvidence(frailty.records, decision.id)} timeZone="UTC" />,
    );

    const records = elementEvidence(frailty.records, decision.id);
    const quantitative = records.find((item) => item.strength === 'quantitative');
    const qualitative = records.find((item) => item.strength === 'qualitative');
    if (quantitative === undefined || qualitative === undefined) {
      throw new Error('Expected the decision to have quantitative and qualitative evidence.');
    }
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    // Quantitative (added 30 days before the seed's now) outranks qualitative (45 days).
    expect(items[0]).toHaveTextContent('Quantitative');
    expect(items[0]).toHaveTextContent('Call records show the decision takes longest');
    expect(items[0]).toHaveTextContent('Source: Demo placeholder: call log review');
    expect(items[0]).toHaveTextContent(`Added ${formatDate(quantitative.addedAt, 'UTC')} by you`);
    expect(items[1]).toHaveTextContent('Qualitative');
    expect(items[1]).toHaveTextContent(`Added ${formatDate(qualitative.addedAt, 'UTC')} by you`);
  });

  it('shows the one anecdote behind the weak decision', () => {
    const weak = elementTitled('Decide if they are ready to go home');
    render(<EvidenceList evidence={elementEvidence(frailty.records, weak.id)} />);

    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent('Anecdote');
  });
});

describe('the demo’s metrics', () => {
  it('shows a stage’s outcomes with their metrics, health and synthetic note', () => {
    const outcomes = stageOutcomes(frailty.draft, stageNamed('Access care'));
    render(<OutcomeList outcomes={outcomes} metrics={frailty.records.metrics} />);

    expect(screen.getByText('Business')).toBeInTheDocument();
    expect(screen.getByText('Operations')).toBeInTheDocument();

    const wait = screen.getByText('Wait before a call is answered').closest('li');
    if (wait === null) throw new Error('Expected the wait metric inside a list item.');
    expect(within(wait).getByText('2.7 minutes')).toBeInTheDocument();
    expect(within(wait).getByText('Target: below 3 minutes')).toBeInTheDocument();
    expect(within(wait).getByText('On target')).toBeInTheDocument();
    expect(within(wait).getByText('Synthetic demo data')).toBeInTheDocument();
    expect(within(wait).getByText('Trend over 12 points, from 4.2 to 2.7')).toBeInTheDocument();

    const admissions = screen
      .getByText('Emergency admissions for people with frailty')
      .closest('li');
    if (admissions === null) throw new Error('Expected the admissions metric inside a list item.');
    expect(within(admissions).getByText('32 per thousand people')).toBeInTheDocument();
    expect(
      within(admissions).getByText('Target: below 30 per thousand people'),
    ).toBeInTheDocument();
    expect(within(admissions).getByText('Off target')).toBeInTheDocument();
  });

  it('agrees with the model on every metric’s health', () => {
    const words = { 'on-target': 'On target', 'off-target': 'Off target', unknown: 'No data' };
    for (const metric of Object.values(frailty.records.metrics)) {
      const { unmount } = render(<MetricSummary metric={metric} />);
      expect(screen.getByText(words[metricHealth(metric).status])).toBeInTheDocument();
      expect(screen.getByText(metric.name)).toBeInTheDocument();
      expect(screen.getByText('Synthetic demo data')).toBeInTheDocument();
      unmount();
    }
  });

  it('shows a stage as off target when the model does', () => {
    const returnHome = stageNamed('Return home');
    expect(stageHealth(frailty.draft, frailty.records, returnHome).status).toBe('off-target');
    render(
      <OutcomeList
        outcomes={stageOutcomes(frailty.draft, returnHome)}
        metrics={frailty.records.metrics}
      />,
    );

    expect(screen.getByText('82 %')).toBeInTheDocument();
    expect(screen.getByText('Target: above 85 %')).toBeInTheDocument();
    expect(screen.getByText('Off target')).toBeInTheDocument();
  });
});

describe('the demo’s freshness', () => {
  it('warns on the element that has gone unverified and on no other', () => {
    const elements = Object.values(frailty.draft.elements);
    const stale = elements.filter((element) => isStale(element.freshness, SEED_NOW));
    expect(stale.length).toBeGreaterThan(0);

    for (const element of elements) {
      const { unmount } = render(<FreshnessBadge freshness={element.freshness} now={SEED_NOW} />);
      const warned = screen.queryByText('Not verified for 90 days') !== null;
      expect(warned, element.title).toBe(stale.includes(element));
      unmount();
    }
  });
});

describe('the demo’s expanded card body', () => {
  it('shows every section for a decision with evidence in a stage with metrics', () => {
    const decision = elementTitled('Decide how urgent it is');
    render(
      <ExpandedCardBody
        element={decision}
        snapshot={frailty.draft}
        records={frailty.records}
        history={{
          entries: [makeEntry(7, ['verifyElement']), makeEntry(3, ['addElement'])],
          loading: false,
          error: null,
        }}
        now={SEED_NOW}
        timeZone="UTC"
      />,
    );

    expect(
      screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent),
    ).toStrictEqual(['Description', 'Sources', 'Evidence', 'Metrics', 'History']);
    expect(screen.getByText(decision.description ?? '')).toBeInTheDocument();
    // Its one source has no system and no location, so it says only when it was checked: 12 days
    // before the seed's now, 5 October.
    expect(screen.getByText('Duty nurses’ own triage rules of thumb')).toBeInTheDocument();
    expect(
      screen.getByText(`Checked ${formatDate('2026-10-05T12:00:00.000Z', 'UTC')}`),
    ).toBeInTheDocument();
    expect(screen.getByText('Quantitative')).toBeInTheDocument();
    expect(screen.getByText('Wait before a call is answered')).toBeInTheDocument();
    expect(screen.getByText('Emergency admissions for people with frailty')).toBeInTheDocument();
    expect(screen.getByText('Verified')).toBeInTheDocument();
    expect(screen.getByText('Added')).toBeInTheDocument();
  });

  it('shows a step’s sources, a web address as a link and a plain location as text', () => {
    const agreement = elementTitled('Pass the plan to the community team');
    render(
      <ExpandedCardBody
        element={agreement}
        snapshot={frailty.draft}
        records={frailty.records}
        history={{ entries: [], loading: false, error: null }}
        now={SEED_NOW}
        timeZone="UTC"
      />,
    );

    expect(screen.getByRole('heading', { level: 3, name: 'Sources' })).toBeInTheDocument();
    expect(screen.getByText('Information-sharing agreement')).toBeInTheDocument();
    expect(screen.getByText('Shared care record > Governance > Agreement v3')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Information-sharing agreement' })).toBeNull();
    // Checked 44 days before the seed's now, on 3 September, so it is fresh.
    expect(
      screen.getByText(`Checked ${formatDate('2026-09-03T12:00:00.000Z', 'UTC')}`),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Not verified for/)).not.toBeInTheDocument();
  });

  it('warns on the one stale source, a link with its system, and on no other', () => {
    const policy = elementTitled('Decide if they are ready to go home');
    render(
      <ExpandedCardBody
        element={policy}
        snapshot={frailty.draft}
        records={frailty.records}
        history={{ entries: [], loading: false, error: null }}
        now={SEED_NOW}
        timeZone="UTC"
      />,
    );

    const link = screen.getByRole('link', { name: 'Local hospital discharge policy' });
    expect(link).toHaveAttribute(
      'href',
      'https://example.org/sharepoint/discharge/discharge-policy',
    );
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByText('SharePoint')).toBeInTheDocument();
    // Checked 150 days before the seed's now, on 20 May.
    expect(
      screen.getByText(`Checked ${formatDate('2026-05-20T12:00:00.000Z', 'UTC')}`),
    ).toBeInTheDocument();
    expect(screen.getByText('Not verified for 90 days')).toBeInTheDocument();
  });

  it('leaves out Evidence for an element with none, and keeps the rest', () => {
    const noEvidence = Object.values(frailty.draft.elements).find(
      (element) => elementEvidence(frailty.records, element.id).length === 0,
    );
    if (noEvidence === undefined) throw new Error('Expected an element with no evidence.');
    render(
      <ExpandedCardBody
        element={noEvidence}
        snapshot={frailty.draft}
        records={frailty.records}
        history={{ entries: [], loading: false, error: null }}
        now={SEED_NOW}
      />,
    );

    expect(screen.queryByRole('heading', { name: 'Evidence' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Description' })).toBeInTheDocument();
  });
});
