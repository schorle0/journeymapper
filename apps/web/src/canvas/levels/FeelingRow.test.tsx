import { layoutGrid, LEVEL_METRICS } from '@journeymapper/model';
import type { JourneySnapshot } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { bareSeedWorkspace, seedWorkspace } from '../../test/seed-state';
import { FeelingRow } from './FeelingRow';
import { dressed } from './visual-fixture';

// The feeling row's sentence id carries the canvas's prefix, as every other id a canvas writes does,
// so two canvases side by side never share one (BRANCH-CONTRACT 6.5).

const FRAILTY_ID = seedId('journey.frailty');

/** The frailty journey with feelings on four person steps, as the grid's tests have it. */
function dressedDraft(): JourneySnapshot {
  const journey = dressed(bareSeedWorkspace(), FRAILTY_ID).journeys[FRAILTY_ID];
  if (journey === undefined) throw new Error('Expected the dressed frailty journey.');
  return journey.draft;
}

describe('FeelingRow sentence id', () => {
  it('gives each row its sentence id with its own prefix, so two rows side by side never share one', () => {
    const snapshot = dressedDraft();
    const layout = layoutGrid(snapshot, { metrics: LEVEL_METRICS[1] });
    const onSelectStep = vi.fn();
    render(
      <>
        <FeelingRow
          layout={layout}
          snapshot={snapshot}
          onSelectStep={onSelectStep}
          idPrefix="official-"
        />
        <FeelingRow
          layout={layout}
          snapshot={snapshot}
          onSelectStep={onSelectStep}
          idPrefix="branch-"
        />
      </>,
    );

    // Each toolbar is described by its own row's sentence, by id.
    const [official, branch] = screen.getAllByRole('toolbar', { name: 'Feeling' });
    const officialId = official?.getAttribute('aria-describedby');
    const branchId = branch?.getAttribute('aria-describedby');
    expect(officialId?.startsWith('official-')).toBe(true);
    expect(branchId?.startsWith('branch-')).toBe(true);
    expect(branchId).not.toBe(officialId);
    expect(official?.querySelector('p')).toHaveAttribute('id', officialId);
    expect(branch?.querySelector('p')).toHaveAttribute('id', branchId);
  });
});

describe('FeelingRow words (B107)', () => {
  it('marks where each word sits against the curve: on it, or above it at the right edge', () => {
    // The seed's frailty journey ends on "Relieved and unsure", too long for the room at the right,
    // after "Worried", lower: the curve climbs to it, so its word sits above the curve's level.
    const snapshot = seedWorkspace().journeys[FRAILTY_ID]?.draft;
    if (snapshot === undefined) throw new Error('Expected the frailty journey.');
    const layout = layoutGrid(snapshot, { metrics: LEVEL_METRICS[1] });
    render(<FeelingRow layout={layout} snapshot={snapshot} onSelectStep={vi.fn()} />);
    const faces = screen.getAllByRole('button');
    expect(
      faces.map((face) => [
        face.textContent,
        face.getAttribute('data-word-side'),
        face.getAttribute('data-word-level'),
      ]),
    ).toStrictEqual([
      ['Content', 'right', 'on'],
      ['Anxious', 'right', 'on'],
      ['Listened to', 'right', 'on'],
      ['Worried', 'right', 'on'],
      ['Relieved and unsure', 'left', 'above'],
    ]);
  });
});
