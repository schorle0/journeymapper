import { applyToWorkspace, LOCAL_USER } from '@journeymapper/model';
import type { AnyCommand, Id, LaneKind, WorkspaceState } from '@journeymapper/model';
import { describe, expect, it } from 'vitest';

import { testId } from '../panel/visual-test-kit';
import { focusCrumbs } from '../shell/crumbs';
import { goTo, initialView, parseUrl, select } from '../view';
import type { ViewState } from '../view';
import { laneLabel, phoneCrumbs, phoneShown, stageRows, stagesOf } from './model';
import type { PhoneRow } from './model';
import { homeCare, IDS, phoneUrl, phoneWorkspace } from './test-fixture';

// What the phone shows for a view, and a stage's rows (VISUAL-CONTRACT 7), on the fixture.

const state = phoneWorkspace();
const draft = homeCare(state).draft;

function viewAt(url: string): ViewState {
  return initialView(state, parseUrl(url), { width: 390, height: 844 });
}

/** A row as a short line of text: a lane's label and its steps, a line, or the chips. */
function rowText(row: PhoneRow): string {
  switch (row.kind) {
    case 'line':
      return `— ${row.line.label} (${row.line.kind})`;
    case 'touchpoints':
      return `[${row.touchpoints.map((touchpoint) => touchpoint.name).join(', ')}]`;
    case 'lane':
      return `${laneLabel(row)}: ${row.steps.map((step) => step.title).join(', ')}`;
  }
}

describe('phoneShown', () => {
  it('lists the service’s journeys at level 0, in the service’s order', () => {
    expect(phoneShown(state, viewAt(phoneUrl(0)))).toStrictEqual({
      kind: 'service',
      journeys: [
        { id: IDS.journey, name: 'Home care' },
        { id: IDS.medicines, name: 'Medicines at home' },
      ],
    });
  });

  it('shows the focus stage from level 2, and the focus step’s sheet from level 3', () => {
    expect(phoneShown(state, viewAt(phoneUrl(2, { stage: IDS.support })))).toStrictEqual({
      kind: 'journey',
      journeyId: IDS.journey,
      stageId: IDS.support,
      elementId: null,
    });
    expect(
      phoneShown(state, viewAt(phoneUrl(3, { stage: IDS.access, element: IDS.visit }))),
    ).toStrictEqual({
      kind: 'journey',
      journeyId: IDS.journey,
      stageId: IDS.access,
      elementId: IDS.visit,
    });
  });

  it('at level 1 shows the selection’s stage, else the first, without moving the view', () => {
    const level1 = viewAt(phoneUrl(1));
    expect(phoneShown(state, level1)).toMatchObject({ stageId: IDS.access, elementId: null });
    const stageSelected = select(level1, state, { kind: 'stage', stageId: IDS.home });
    expect(phoneShown(state, stageSelected)).toMatchObject({ stageId: IDS.home });
    const stepSelected = select(level1, state, { kind: 'element', elementId: IDS.checkIn });
    expect(phoneShown(state, stepSelected)).toMatchObject({
      stageId: IDS.support,
      elementId: null,
    });
    // A selected cell counts too.
    const cellSelected = select(level1, state, {
      kind: 'cell',
      stageId: IDS.home,
      laneId: IDS.back,
    });
    expect(phoneShown(state, cellSelected)).toMatchObject({ stageId: IDS.home });
  });

  it('has no stage to show for a journey without stages', () => {
    const empty = goTo(viewAt(phoneUrl(0)), state, 1, { journeyId: IDS.medicines });
    expect(phoneShown(state, empty)).toStrictEqual({
      kind: 'journey',
      journeyId: IDS.medicines,
      stageId: null,
      elementId: null,
    });
  });
});

describe('phoneCrumbs', () => {
  it('stops at the journey: the stage is the chosen tab and the step its sheet', () => {
    const crumbs = focusCrumbs(state, viewAt(phoneUrl(3, { element: IDS.ask })));
    expect(crumbs.map((crumb) => crumb.name)).toStrictEqual([
      'Care at home',
      'Home care',
      'Access care',
      'Ask for help',
    ]);
    expect(phoneCrumbs(crumbs).map((crumb) => crumb.name)).toStrictEqual([
      'Care at home',
      'Home care',
    ]);
    expect(phoneCrumbs(focusCrumbs(state, viewAt(phoneUrl(0))))).toStrictEqual([
      { level: 0, name: 'Care at home' },
    ]);
  });
});

describe('stagesOf', () => {
  it('lists the stages in journey order', () => {
    expect(stagesOf(draft).map((stage) => stage.name)).toStrictEqual([
      'Access care',
      'Get support',
      'Return home',
    ]);
  });
});

describe('stageRows', () => {
  it('stacks every lane in order with its steps, the four lines between them and the chips', () => {
    expect(stageRows(draft, IDS.access).map(rowText)).toStrictEqual([
      'Person · Grace: Ask for help, Keep up daily routines',
      '— Line of interaction (interaction)',
      'Frontstage: Take the first call, One number to ring, day and night',
      // Where the grid's touchpoint row goes, in registry order; Home is another stage's.
      '[GP phone line, Shared care record]',
      '— Line of visibility (visibility)',
      'Backstage: Decide how urgent it is, Visit the same day, Rank the review list',
      '— Line of internal interaction (internal)',
      'Support: Fit equipment at home, Book transport to the clinic',
      '— Line of automation (automation)',
      'Agent · Triage agent: Sort the referrals',
    ]);
  });

  it('keeps every lane in a stage with few steps, with only its own chips', () => {
    expect(stageRows(draft, IDS.support).map(rowText)).toStrictEqual([
      'Person · Grace: ',
      '— Line of interaction (interaction)',
      'Frontstage: Make a check-in call',
      '[Home]',
      '— Line of visibility (visibility)',
      'Backstage: ',
      '— Line of internal interaction (internal)',
      'Support: ',
      '— Line of automation (automation)',
      'Agent · Triage agent: ',
    ]);
  });

  it('leaves the chips out of a stage none of whose steps places one', () => {
    expect(stageRows(draft, IDS.home).some((row) => row.kind === 'touchpoints')).toBe(false);
    expect(stageRows(draft, IDS.home).filter((row) => row.kind === 'lane')).toHaveLength(5);
  });

  it('is empty for a stage the journey doesn’t have', () => {
    expect(stageRows(draft, IDS.ask)).toStrictEqual([]);
  });

  /** A journey with these lanes, in this order, and one stage. */
  function withLanes(kinds: readonly LaneKind[]): WorkspaceState['journeys'][string]['draft'] {
    const journeyId: Id = testId(200);
    const stageId: Id = testId(201);
    let result = applyToWorkspace(
      state,
      null,
      [
        {
          type: 'createJourney',
          journey: { id: journeyId, serviceId: IDS.service, name: 'Lanes' },
        },
      ],
      LOCAL_USER,
    );
    if (!result.ok) throw new Error(result.error.message);
    const commands: AnyCommand[] = [
      { type: 'addStage', stage: { id: stageId, name: 'Only', intendedOutcome: '', order: 0 } },
      ...kinds.map((kind, index): AnyCommand => ({
        type: 'addLane',
        lane: { id: testId(210 + index), kind, name: `Lane ${index + 1}`, order: index },
      })),
    ];
    result = applyToWorkspace(result.state, journeyId, commands, LOCAL_USER);
    if (!result.ok) throw new Error(result.error.message);
    const made = result.state.journeys[journeyId]?.draft;
    if (made === undefined) throw new Error('Expected the journey.');
    return made;
  }

  it('draws a line only where lanes stand on both sides of it', () => {
    const only = (kinds: readonly LaneKind[]) =>
      stageRows(withLanes(kinds), testId(201)).map((row) =>
        row.kind === 'line' ? row.line.kind : row.kind === 'lane' ? row.lane.kind : 'chips',
      );
    // A person lane last has nothing under it, so no line of interaction.
    expect(only(['frontstage', 'person'])).toStrictEqual(['frontstage', 'visibility', 'person']);
    // An agent lane first has nothing above it, so no line of automation.
    expect(only(['agent', 'backstage', 'support'])).toStrictEqual([
      'agent',
      'backstage',
      'internal',
      'support',
    ]);
    // No frontstage lane: no line of visibility.
    expect(only(['person', 'backstage'])).toStrictEqual(['person', 'interaction', 'backstage']);
    // Two lines in one gutter, in the grid's order.
    expect(only(['person', 'agent'])).toStrictEqual([
      'person',
      'interaction',
      'automation',
      'agent',
    ]);
    expect(only(['backstage', 'agent'])).toStrictEqual([
      'backstage',
      'internal',
      'automation',
      'agent',
    ]);
    expect(only(['person', 'frontstage', 'data'])).toStrictEqual([
      'person',
      'interaction',
      'frontstage',
      'visibility',
      'data',
    ]);
    expect(only(['support'])).toStrictEqual(['support']);
  });
});

describe('laneLabel', () => {
  it('puts the kind before the name, unless the name is the kind’s own word', () => {
    const rows = stageRows(draft, IDS.access).filter((row) => row.kind === 'lane');
    expect(rows.map(laneLabel)).toStrictEqual([
      'Person · Grace',
      'Frontstage',
      'Backstage',
      'Support',
      'Agent · Triage agent',
    ]);
  });
});
