import { fireEvent, screen, within } from '@testing-library/react';
import { seedId } from '@journeymapper/seed';
import type { LayoutEntity } from '@journeymapper/model';
import { describe, expect, it, vi } from 'vitest';

import { dressed, RECORD, STEPS, stepTitled } from '../canvas/levels/visual-fixture';
import { bareSeedWorkspace } from '../test/seed-state';
import { panelJourneyId } from './SidePanel';
import {
  elementEntity,
  elementTitled,
  journeyOf,
  laneEntity,
  laneNamed,
  renderPanel,
  stageEntity,
  stageNamed,
} from './test-kit';

const state = bareSeedWorkspace();
const frailtyId = seedId('journey.frailty');
const medicinesId = seedId('journey.medicines');
const { draft } = journeyOf(state, frailtyId);

describe('SidePanel: the frame', () => {
  it('is an aside named Details with an h2', () => {
    renderPanel(state, frailtyId);

    const aside = screen.getByRole('complementary', { name: 'Details' });
    expect(aside.tagName).toBe('ASIDE');
    expect(aside).toHaveClass('jm-panel');
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1);
  });

  it('asks the user to choose a journey when there is none', () => {
    renderPanel(state, null, { selection: null });

    expect(screen.getByRole('complementary', { name: 'Details' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Details');
    expect(screen.getByText('Choose a journey to see its details.')).toBeInTheDocument();
  });

  it('asks the same when the journey is not in the workspace', () => {
    renderPanel(state, seedId('journey.nowhere'));

    expect(screen.getByText('Choose a journey to see its details.')).toBeInTheDocument();
  });

  it('asks the same when an element is selected but there is no journey', () => {
    renderPanel(state, null, {
      selection: elementEntity(elementTitled(draft, 'Take the first call')),
    });

    expect(screen.getByText('Choose a journey to see its details.')).toBeInTheDocument();
  });
});

describe('SidePanel: what it shows', () => {
  it('shows an element, a stage, a lane, a cell and a journey for their selections', () => {
    const view = renderPanel(state, frailtyId, {
      selection: elementEntity(elementTitled(draft, 'Take the first call')),
    });
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      'Element: Take the first call',
    );

    view.update({ selection: stageEntity(stageNamed(draft, 'Access care')) });
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Stage: Access care');

    view.update({ selection: laneEntity(laneNamed(draft, 'Backstage')) });
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Lane: Backstage');

    view.update({
      selection: {
        kind: 'cell',
        stageId: stageNamed(draft, 'Access care').id,
        laneId: laneNamed(draft, 'Backstage').id,
      },
    });
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Cell');
    expect(screen.getByText('Backstage, Access care')).toBeInTheDocument();

    view.update({ selection: { kind: 'journey', journeyId: frailtyId } });
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      'Journey: Frailty pathway, end to end (demo)',
    );

    view.update({ selection: null });
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      'Journey: Frailty pathway, end to end (demo)',
    );
  });

  it('shows the journey when the selection is no longer in it', () => {
    const gone: LayoutEntity[] = [
      { kind: 'element', elementId: seedId('gone') },
      { kind: 'stage', stageId: seedId('gone') },
      { kind: 'lane', laneId: seedId('gone') },
      { kind: 'cell', stageId: seedId('gone'), laneId: laneNamed(draft, 'Backstage').id },
      { kind: 'cell', stageId: stageNamed(draft, 'Access care').id, laneId: seedId('gone') },
    ];
    for (const selection of gone) {
      const view = renderPanel(state, frailtyId, { selection });
      expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Journey:');
      view.unmount();
    }
  });
});

describe('SidePanel: scrolling', () => {
  it('scrolls back to the top when it shows something else, and not otherwise', () => {
    const view = renderPanel(state, frailtyId, {
      selection: stageEntity(stageNamed(draft, 'Access care')),
    });
    const aside = screen.getByRole('complementary', { name: 'Details' });

    aside.scrollTop = 120;
    view.update({ now: '2026-10-18T12:00:00.000Z' });
    expect(aside.scrollTop).toBe(120);

    view.update({ selection: laneEntity(laneNamed(draft, 'Backstage')) });
    expect(aside.scrollTop).toBe(0);
  });
});

describe('panelJourneyId', () => {
  it('uses the journey of a selected journey or segment, else the focus journey', () => {
    expect(panelJourneyId({ kind: 'journey', journeyId: medicinesId }, frailtyId)).toBe(
      medicinesId,
    );
    expect(
      panelJourneyId({ kind: 'segment', journeyId: medicinesId, stageId: seedId('s') }, null),
    ).toBe(medicinesId);
    expect(panelJourneyId({ kind: 'stage', stageId: seedId('s') }, frailtyId)).toBe(frailtyId);
    expect(panelJourneyId(null, frailtyId)).toBe(frailtyId);
    expect(panelJourneyId(null, null)).toBeNull();
  });
});

describe('SidePanel: a chosen touchpoint (VISUAL-CONTRACT 5.5)', () => {
  const dressedState = dressed(state, frailtyId);
  const heading = () => screen.getByRole('heading', { level: 2 });

  it('shows the touchpoint in place of the selection, and the selection again without it', () => {
    const selection = elementEntity(stepTitled(dressedState, frailtyId, STEPS.routines));
    const view = renderPanel(dressedState, frailtyId, { selection, touchpointId: RECORD.id });

    expect(heading()).toHaveTextContent(`Touchpoint: ${RECORD.name}`);
    expect(screen.getByRole('complementary', { name: 'Details' })).toBeInTheDocument();

    view.update({ touchpointId: null });
    expect(heading()).toHaveTextContent(`Element: ${STEPS.routines}`);
  });

  it('leads from each step that places it to the step', () => {
    const onSelect = vi.fn();
    renderPanel(dressedState, frailtyId, { touchpointId: RECORD.id, onSelect });
    const aside = screen.getByRole('complementary', { name: 'Details' });

    fireEvent.click(within(aside).getByRole('button', { name: new RegExp(STEPS.family) }));

    expect(onSelect).toHaveBeenCalledWith(
      elementEntity(stepTitled(dressedState, frailtyId, STEPS.family)),
    );
  });

  it('scrolls back to the top when it shows the touchpoint', () => {
    const view = renderPanel(dressedState, frailtyId);
    const aside = screen.getByRole('complementary', { name: 'Details' });
    aside.scrollTop = 80;

    view.update({ touchpointId: RECORD.id });

    expect(aside.scrollTop).toBe(0);
  });

  it('asks for a journey, and shows no touchpoint, without one', () => {
    renderPanel(dressedState, null, { selection: null, touchpointId: RECORD.id });

    expect(screen.getByText('Choose a journey to see its details.')).toBeInTheDocument();
  });
});
