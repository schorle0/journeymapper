import type { WorkspaceState } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { seedWorkspace } from '../test/seed-state';
import { initialView } from '../view';
import type { Level, ViewState } from '../view';
import { focusCrumbs, focusJourneyName } from './crumbs';
import { DETAIL_CRUMB, LEVEL_NAMES, levelAnnouncement, pageTitle } from './words';

const workspace = seedWorkspace();
const SERVICE = Object.keys(workspace.services)[0] ?? '';
const FRAILTY = seedId('journey.frailty');
const draft = workspace.journeys[FRAILTY]?.draft;
if (draft === undefined) throw new Error('Expected the frailty journey.');
const STAGE = Object.values(draft.stages).find((item) => item.name === 'Access care')?.id;
const ELEMENT = Object.values(draft.elements).find(
  (item) => item.title === 'Decide how urgent it is',
)?.id;
if (STAGE === undefined || ELEMENT === undefined) throw new Error('Expected the seed ids.');

function viewAt(level: Level, state: WorkspaceState = workspace): ViewState {
  return initialView(
    state,
    {
      level,
      serviceId: SERVICE,
      journeyId: FRAILTY,
      stageId: STAGE,
      elementId: ELEMENT,
    },
    { width: 1000, height: 800 },
  );
}

describe('focusCrumbs', () => {
  const serviceName = workspace.services[SERVICE]?.name ?? '';

  it('goes from the service down to the level, an element by its title', () => {
    expect(focusCrumbs(workspace, viewAt(0))).toStrictEqual([{ level: 0, name: serviceName }]);
    expect(focusCrumbs(workspace, viewAt(3))).toStrictEqual([
      { level: 0, name: serviceName },
      { level: 1, name: draft.journey.name },
      { level: 2, name: 'Access care' },
      { level: 3, name: 'Decide how urgent it is' },
    ]);
  });

  it('ends "… › <element> › Detail" at level 4, the Detail crumb last', () => {
    // "Open the shared care record" has a detail page, so the URL's level 4 opens.
    const opened = Object.values(draft.elements).find(
      (item) => item.title === 'Open the shared care record',
    );
    if (opened === undefined) throw new Error('Expected the element with a detail page.');
    const view = initialView(
      workspace,
      {
        level: 4,
        serviceId: SERVICE,
        journeyId: FRAILTY,
        stageId: opened.stageId,
        elementId: opened.id,
      },
      { width: 1000, height: 800 },
    );
    expect(view.level).toBe(4);
    const stageName = draft.stages[opened.stageId]?.name ?? '';
    expect(focusCrumbs(workspace, view)).toStrictEqual([
      { level: 0, name: serviceName },
      { level: 1, name: draft.journey.name },
      { level: 2, name: stageName },
      { level: 3, name: 'Open the shared care record' },
      { level: 4, name: 'Detail' },
    ]);
    // One level up, the element is the last crumb again.
    expect(focusCrumbs(workspace, { ...view, level: 3 }).at(-1)).toStrictEqual({
      level: 3,
      name: 'Open the shared care record',
    });
  });

  it('has no Detail crumb when the element is gone', () => {
    const view = viewAt(3);
    expect(
      focusCrumbs(workspace, {
        ...view,
        level: 4,
        focus: { ...view.focus, elementId: 'gone' },
      }),
    ).toHaveLength(3);
  });

  it('ignores focus fields deeper than the level', () => {
    const view = viewAt(3);
    expect(focusCrumbs(workspace, { ...view, level: 1 })).toHaveLength(2);
  });

  it('stops where the focus no longer exists, and is empty without a service', () => {
    const view = viewAt(3);
    expect(
      focusCrumbs(workspace, { ...view, focus: { ...view.focus, stageId: 'gone' } }),
    ).toHaveLength(2);
    expect(
      focusCrumbs(workspace, { ...view, focus: { ...view.focus, serviceId: 'gone' } }),
    ).toStrictEqual([]);
  });
});

describe('focusJourneyName and the page title', () => {
  it('names the journey in focus below level 0 only', () => {
    expect(focusJourneyName(workspace, viewAt(0))).toBeNull();
    expect(focusJourneyName(workspace, viewAt(2))).toBe(draft.journey.name);
  });

  it('puts the journey before the app’s name', () => {
    expect(pageTitle(null)).toBe('journeymapper');
    expect(pageTitle('Frailty pathway')).toBe('Frailty pathway · journeymapper');
  });

  it('announces a level by its kind and name', () => {
    expect(levelAnnouncement(0, 'Frailty pathway (demo)')).toBe('Service: Frailty pathway (demo)');
    expect(levelAnnouncement(1, 'Frailty')).toBe('Journey: Frailty');
    expect(levelAnnouncement(2, 'Access care')).toBe('Stage: Access care');
    expect(levelAnnouncement(3, 'Ask for help')).toBe('Element: Ask for help');
  });

  it('calls level 4 Detail, and says its crumb once', () => {
    expect(LEVEL_NAMES[4]).toBe('Detail');
    expect(DETAIL_CRUMB).toBe('Detail');
    expect(levelAnnouncement(4, DETAIL_CRUMB)).toBe('Detail');
  });
});
