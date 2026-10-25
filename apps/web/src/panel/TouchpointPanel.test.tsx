import type { LayoutEntity } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { bareSeedWorkspace } from '../test/seed-state';
import { TouchpointPanel } from './index';
import { journeyOf } from './test-kit';
import { testId, withVisual } from './visual-test-kit';

// The touchpoint panel (VISUAL-CONTRACT 5.5): its name, kind, description and owner, and the
// steps that place it, each leading to its step.

const FRAILTY = seedId('journey.frailty');
const ASK = seedId('element.ask-for-help');
const FIRST_CALL = seedId('element.take-the-first-call');
const RECORD = testId(60);
const HOME = testId(61);

const draft = journeyOf(
  withVisual(bareSeedWorkspace(), FRAILTY, [
    {
      type: 'addTouchpoint',
      touchpoint: {
        id: RECORD,
        name: 'Shared care record',
        kind: 'system',
        description: 'The record GPs, community teams and the hospital all read.',
        ownerRole: 'Digital lead',
      },
    },
    { type: 'addTouchpoint', touchpoint: { id: HOME, name: 'Home', kind: 'place' } },
    { type: 'updateElement', elementId: FIRST_CALL, patch: { touchpointIds: [RECORD] } },
    { type: 'updateElement', elementId: ASK, patch: { touchpointIds: [RECORD] } },
  ]),
  FRAILTY,
).draft;

describe('TouchpointPanel', () => {
  it('names the touchpoint, its kind, description and owner', () => {
    render(<TouchpointPanel touchpointId={RECORD} snapshot={draft} onSelect={() => undefined} />);

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      'Touchpoint: Shared care record',
    );
    expect(screen.getByText('Touchpoint · System')).toBeInTheDocument();
    expect(
      screen.getByText('The record GPs, community teams and the hospital all read.'),
    ).toBeInTheDocument();
    const facts = document.querySelector('.jm-touchpoint-panel__facts');
    expect(facts).toHaveTextContent('KindSystem');
    expect(facts).toHaveTextContent('OwnerDigital lead');
  });

  it('lists the steps that place it in the grid’s order, each selecting its step', async () => {
    const onSelect = vi.fn<(entity: LayoutEntity) => void>();
    render(<TouchpointPanel touchpointId={RECORD} snapshot={draft} onSelect={onSelect} />);
    const section = screen.getByRole('region', { name: 'Steps that use it' });

    expect(section).toHaveTextContent('2 steps in the blueprint');
    const buttons = within(section).getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toStrictEqual([
      'Ask for helpAccess care · Person',
      'Take the first callAccess care · Frontstage',
    ]);
    await userEvent.setup().click(buttons[1] ?? document.body);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ kind: 'element', elementId: FIRST_CALL });
  });

  it('says when no step uses it, and when it has no owner', () => {
    render(<TouchpointPanel touchpointId={HOME} snapshot={draft} onSelect={() => undefined} />);
    expect(screen.getByText('No step uses it yet.')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Steps that use it' })).toHaveTextContent(
      '0 steps in the blueprint',
    );
    expect(screen.getByText('Not yet owned')).toBeInTheDocument();
  });

  it('says the touchpoint has gone when the journey no longer has it', () => {
    render(
      <TouchpointPanel touchpointId={testId(99)} snapshot={draft} onSelect={() => undefined} />,
    );
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Touchpoint');
    expect(screen.getByText('This touchpoint is no longer in the journey.')).toBeInTheDocument();
  });

  it('says 1 step, not 1 steps', () => {
    const one = journeyOf(
      withVisual(bareSeedWorkspace(), FRAILTY, [
        { type: 'addTouchpoint', touchpoint: { id: HOME, name: 'Home', kind: 'place' } },
        { type: 'updateElement', elementId: ASK, patch: { touchpointIds: [HOME] } },
      ]),
      FRAILTY,
    ).draft;
    render(<TouchpointPanel touchpointId={HOME} snapshot={one} onSelect={() => undefined} />);
    expect(screen.getByRole('region', { name: 'Steps that use it' })).toHaveTextContent(
      '1 step in the blueprint',
    );
  });
});
