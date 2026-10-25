import type { Element, JourneySnapshot, TouchpointKind } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  fakePictures,
  GRACE,
  IMAGE_ID,
  ROUTINES_DESCRIPTION,
  routinesRecipe,
  settlePictures,
  testId,
  watchDigests,
  withVisual,
} from '../panel/visual-test-kit';
import { PictureServicesProvider } from '../pictures';
import { bareSeedWorkspace } from '../test/seed-state';
import { ExpandedCardBody } from './ExpandedCardBody';
import {
  BASIS_LABELS,
  feelingText,
  FeelingSummary,
  isPersonStep,
  placedTouchpoints,
  scoreText,
  STATUS_LABELS,
  STATUSES,
  statusText,
  TouchpointChip,
  TouchpointIcon,
  TouchpointList,
} from './index';

// M8's fields read-only (VISUAL-CONTRACT 5.5): the words for them, the feeling's face and words,
// touchpoint chips by kind, and the level 3 card's body, which shows the picture, then the
// feeling (person lanes only), the status when it isn't live and the touchpoints.

watchDigests();

const FRAILTY = seedId('journey.frailty');
const ROUTINES = seedId('element.keep-up-daily-routines');
const ASK = seedId('element.ask-for-help');
const FIRST_CALL = seedId('element.take-the-first-call');
const RECORD = testId(80);
const LINE = testId(81);

const state = withVisual(bareSeedWorkspace(), FRAILTY, [
  { type: 'addCastMember', member: GRACE },
  { type: 'addTouchpoint', touchpoint: { id: RECORD, name: 'Shared care record', kind: 'system' } },
  { type: 'addTouchpoint', touchpoint: { id: LINE, name: 'Link worker line', kind: 'channel' } },
  {
    type: 'updateElement',
    elementId: ROUTINES,
    patch: {
      picture: { kind: 'scene', recipe: routinesRecipe(), description: ROUTINES_DESCRIPTION },
      feeling: { score: -1, word: 'Worried', quote: 'I forget things.', basis: 'anecdote' },
      status: 'atRisk',
      touchpointIds: [LINE, RECORD],
    },
  },
  {
    type: 'updateElement',
    elementId: FIRST_CALL,
    patch: {
      picture: { kind: 'image', imageId: IMAGE_ID, description: 'The duty desk.' },
      // A feeling outside a person lane is allowed (B95), but the app doesn't show it.
      feeling: { score: 2, word: 'Calm', basis: 'tested' },
      status: 'planned',
      plannedFor: 'Q1 2027',
    },
  },
]);
const journey = state.journeys[FRAILTY];
if (journey === undefined) throw new Error('Expected the frailty journey.');
const draft: JourneySnapshot = journey.draft;
const element = (id: string): Element => {
  const found = draft.elements[id];
  if (found === undefined) throw new Error(`Expected the element ${id}.`);
  return found;
};

describe('the words for M8’s fields', () => {
  it('lists the six statuses with Live first, and writes planned ones with their date', () => {
    expect(STATUSES.map((status) => STATUS_LABELS[status])).toStrictEqual([
      'Live',
      'Proposed',
      'Planned',
      'Built',
      'At risk',
      'Retired',
    ]);
    expect(statusText(element(FIRST_CALL))).toBe('Planned · Q1 2027');
    expect(statusText({ status: 'planned' })).toBe('Planned');
    expect(statusText(element(ROUTINES))).toBe('At risk');
    expect(statusText(element(ASK))).toBe('Live');
  });

  it('writes scores as the lines do, and feelings with their score in words', () => {
    expect([-2, -1, 0, 1, 2].map((score) => scoreText(score as 0))).toStrictEqual([
      '-2',
      '-1',
      '0',
      '+1',
      '+2',
    ]);
    expect(feelingText({ score: -2, word: 'Anxious', basis: 'qualitative' })).toBe(
      'Anxious, very bad (-2)',
    );
    expect(feelingText({ score: 0, word: 'Relieved and unsure', basis: 'assumption' })).toBe(
      'Relieved and unsure, neutral (0)',
    );
    expect(BASIS_LABELS.assumption).toBe('Assumed, not yet asked');
  });

  it('knows a person lane’s steps, and a step’s touchpoints in its order', () => {
    expect(isPersonStep(draft, element(ROUTINES))).toBe(true);
    expect(isPersonStep(draft, element(FIRST_CALL))).toBe(false);
    expect(
      placedTouchpoints(draft, element(ROUTINES)).map((touchpoint) => touchpoint.name),
    ).toStrictEqual(['Link worker line', 'Shared care record']);
    expect(placedTouchpoints(draft, element(ASK))).toStrictEqual([]);
    // An id the registry doesn't have (in a preview, say) is left out.
    expect(
      placedTouchpoints(draft, { ...element(ASK), touchpointIds: [testId(99), RECORD] }).map(
        (touchpoint) => touchpoint.id,
      ),
    ).toStrictEqual([RECORD]);
  });
});

describe('FeelingSummary and the touchpoint chips', () => {
  it('shows the face, filled, the word and score, the quote and the basis', () => {
    render(
      <FeelingSummary
        feeling={{ score: 1, word: 'Content', quote: 'Good days.', basis: 'qualitative' }}
      />,
    );
    expect(screen.getByText('Content, good (+1)')).toBeInTheDocument();
    expect(screen.getByText('“Good days.”').closest('blockquote')).not.toBeNull();
    expect(screen.getByText('Rests on: Interviews or observation')).toBeInTheDocument();
    const face = document.querySelector('svg.jm-face');
    expect(face).toHaveClass('jm-face--filled');
    expect(face).not.toHaveClass('jm-face--low');
    expect(face).toHaveAttribute('aria-hidden', 'true');
  });

  it('draws an assumed feeling hollow, a low one red, and leaves out a missing quote', () => {
    render(<FeelingSummary feeling={{ score: -1, word: 'Worried', basis: 'assumption' }} />);
    const face = document.querySelector('svg.jm-face');
    expect(face).not.toHaveClass('jm-face--filled');
    expect(face).toHaveClass('jm-face--low');
    expect(document.querySelector('blockquote')).toBeNull();
  });

  it.each(['channel', 'system', 'document', 'place', 'device'] as TouchpointKind[])(
    'draws a %s with its own icon, hidden from readers',
    (kind) => {
      const { container } = render(<TouchpointIcon kind={kind} />);
      const svg = container.querySelector('svg');
      expect(svg).toHaveAttribute('data-kind', kind);
      expect(svg).toHaveAttribute('aria-hidden', 'true');
      expect(svg?.children.length).toBeGreaterThan(0);
    },
  );

  it('draws each kind differently', () => {
    const shapes = (['channel', 'system', 'document', 'place', 'device'] as TouchpointKind[]).map(
      (kind) =>
        render(<TouchpointIcon kind={kind} />).container.innerHTML.replace(/data-kind="\w+"/, ''),
    );
    expect(new Set(shapes).size).toBe(5);
  });

  it('chips a touchpoint with its name, its kind as its title, and what the caller adds', () => {
    render(
      <TouchpointChip touchpoint={{ id: RECORD, name: 'Shared care record', kind: 'system' }}>
        <button type="button">Take it off</button>
      </TouchpointChip>,
    );
    const chip = document.querySelector('.jm-touchpoint-chip');
    expect(chip).toHaveTextContent('Shared care record');
    expect(chip).toHaveAttribute('title', 'System');
    expect(chip).toHaveAttribute('data-touchpoint-id', RECORD);
    expect(
      within(chip as HTMLElement).getByRole('button', { name: 'Take it off' }),
    ).toBeInTheDocument();
  });

  it('lists chips with an accessible name when given one', () => {
    render(
      <TouchpointList
        touchpoints={placedTouchpoints(draft, element(ROUTINES))}
        label="Used here"
      />,
    );
    expect(
      within(screen.getByRole('list', { name: 'Used here' })).getAllByRole('listitem'),
    ).toHaveLength(2);
  });
});

describe('ExpandedCardBody: M8’s fields', () => {
  function body(elementId: string) {
    const fake = fakePictures();
    render(
      <PictureServicesProvider services={fake.services}>
        <ExpandedCardBody
          element={element(elementId)}
          snapshot={draft}
          records={journey?.records ?? { evidence: {}, metrics: {} }}
          history={{ entries: [], loading: false, error: null }}
          now="2026-10-17T12:00:00.000Z"
        />
      </PictureServicesProvider>,
    );
    return fake;
  }
  const headings = () =>
    screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);

  it('starts with the picture, then the feeling, the status and the touchpoints', async () => {
    body(ROUTINES);
    await act(async () => {
      await settlePictures();
    });

    expect(headings().slice(0, 3)).toStrictEqual(['Feeling', 'Status', 'Touchpoints']);
    const picture = screen.getByRole('img', { name: ROUTINES_DESCRIPTION });
    expect(picture.closest('.jm-card-body__picture')).not.toBeNull();
    const feeling = screen.getByRole('heading', { level: 3, name: 'Feeling' });
    expect(
      picture.compareDocumentPosition(feeling) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText('Worried, bad (-1)')).toBeInTheDocument();
    expect(screen.getByText('At risk')).toHaveAttribute('data-status', 'atRisk');
    const chips = Array.from(document.querySelectorAll('.jm-touchpoint-chip')).map(
      (chip) => chip.textContent,
    );
    expect(chips).toStrictEqual(['Link worker line', 'Shared care record']);
  });

  it('shows no feeling outside a person lane, and a planned step’s date', () => {
    body(FIRST_CALL);
    expect(headings()).not.toContain('Feeling');
    expect(screen.queryByText(/Calm/)).toBeNull();
    expect(screen.getByText('Planned · Q1 2027')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'The duty desk.' })).toHaveAttribute(
      'src',
      `/api/pictures/${IMAGE_ID}`,
    );
    expect(headings()).not.toContain('Touchpoints');
  });

  it('leaves out each of them when the step has none, and its status when live', () => {
    body(ASK);
    expect(headings()).not.toContain('Feeling');
    expect(headings()).not.toContain('Status');
    expect(headings()).not.toContain('Touchpoints');
    expect(document.querySelector('.jm-card-body__picture')).toBeNull();
  });

  it('is read-only: nothing in M8’s fields to press or type in', () => {
    body(ROUTINES);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
  });
});
