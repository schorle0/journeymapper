import { seedId } from '@journeymapper/seed';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { gapsOf } from '../branches/index.js';
import { branchByRole } from '../branches/test-kit.js';
import { seedBranches, seedWorkspace } from '../test/seed-state.js';
import type { PanelGaps } from './BranchesAndGaps.js';
import {
  elementEntity,
  elementTitled,
  journeyOf,
  renderPanel,
  stageEntity,
  stageNamed,
} from './test-kit.js';

// Level 3's `Branches and gaps` in the side panel (BRANCH-CONTRACT 6.3), on the frailty demo
// and the gaps its three shared seed branches make.

const state = seedWorkspace();
const branches = seedBranches();
const frailtyId = seedId('journey.frailty');
const { draft } = journeyOf(state, frailtyId);
const views = gapsOf(state, branches, frailtyId)?.views ?? [];
const nurse = branchByRole(branches, 'Community nurse');
const transport = elementTitled(draft, 'Book transport to the clinic');

function gapsProp() {
  return {
    gaps: views,
    onOpenBranch: vi.fn<PanelGaps['onOpenBranch']>(),
  } satisfies PanelGaps;
}

function section(): HTMLElement | null {
  return screen.queryByRole('region', { name: 'Branches and gaps' });
}

describe('ElementPanel: Branches and gaps', () => {
  it('lists the gaps on the element, in words, and the branches behind them', () => {
    renderPanel(state, frailtyId, { selection: elementEntity(transport), gaps: gapsProp() });

    const found = section();
    expect(found).not.toBeNull();
    expect(within(found ?? document.body).getByRole('heading', { level: 3 })).toHaveTextContent(
      'Branches and gaps',
    );
    expect(found).toHaveTextContent('Missing in 2 branches');
    expect(found).not.toHaveTextContent('Ready for a proposal');
    expect(
      within(found ?? document.body)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toStrictEqual(["GP's branch", "Community nurse's branch"]);
  });

  it('opens a branch at this element', async () => {
    const gaps = gapsProp();
    renderPanel(state, frailtyId, { selection: elementEntity(transport), gaps });

    await userEvent.setup().click(screen.getByRole('button', { name: "Community nurse's branch" }));

    expect(gaps.onOpenBranch.mock.calls).toStrictEqual([[nurse.id, transport.id]]);
  });

  it('says when a gap is ready for a proposal', () => {
    const extra = views.find((view) => view.gap.kind === 'extra');
    if (extra === undefined) throw new Error('Expected the extra step.');
    // The same gap, as if it were on this element.
    const onElement = { ...extra, gap: { ...extra.gap, elementId: transport.id } };
    renderPanel(state, frailtyId, {
      selection: elementEntity(transport),
      gaps: { gaps: [onElement], onOpenBranch: vi.fn() },
    });

    expect(section()).toHaveTextContent('Extra step in 3 branches Ready for a proposal');
    expect(within(section() ?? document.body).getAllByRole('button')).toHaveLength(3);
  });

  it('is left out on an element with no gaps, without the gaps, and for anything else', () => {
    const view = renderPanel(state, frailtyId, {
      selection: elementEntity(elementTitled(draft, 'Decide how urgent it is')),
      gaps: gapsProp(),
    });
    expect(screen.getByRole('complementary', { name: 'Details' })).toBeInTheDocument();
    expect(section()).toBeNull();

    view.update({ selection: elementEntity(transport), gaps: undefined });
    expect(section()).toBeNull();

    view.update({ selection: stageEntity(stageNamed(draft, 'Access care')), gaps: gapsProp() });
    expect(section()).toBeNull();
  });
});
