import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { Id, JourneySnapshot, LayoutEntity, WorkspaceState } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { seedWorkspace } from '../test/seed-state';
import { initialView, levelLayout } from '../view';
import type { Level, ViewState } from '../view';
import { laneOf, pressInPanel, stageOf, toolbarProps } from './toolbar-model';
import type { PanelRequest, ToolbarInput } from './toolbar-model';
import {
  ADD_LANE_BELOW_LABEL,
  ADD_LANE_END_LABEL,
  ADD_LINK_FORM_LABEL,
  ADD_STAGE_AFTER_LABEL,
  ADD_STAGE_END_LABEL,
} from './words';

// What the canvas toolbar can do from where the view is (VISUAL-CONTRACT 5.3).

const state = seedWorkspace();
const SERVICE = seedId('service.frailty');
const FRAILTY = seedId('journey.frailty');
const draft = state.journeys[FRAILTY]?.draft as JourneySnapshot;
const VIEWPORT = { width: 1280, height: 800 };

function stageNamed(name: string): Id {
  const stage = Object.values(draft.stages).find((candidate) => candidate.name === name);
  if (stage === undefined) throw new Error(`Expected the stage ${name}.`);
  return stage.id;
}
function titled(title: string) {
  const element = Object.values(draft.elements).find((candidate) => candidate.title === title);
  if (element === undefined) throw new Error(`Expected the step ${title}.`);
  return element;
}
const ACCESS_CARE = stageNamed('Access care');
const urgent = titled('Decide how urgent it is');
// It has a detail page, so the level menu offers its detail.
const record = titled('Open the shared care record');

function viewAt(
  level: Level,
  selection: LayoutEntity | null = null,
  focusStep: { id: Id; stageId: Id } = urgent,
): ViewState {
  const view = initialView(
    state,
    {
      level,
      serviceId: SERVICE,
      journeyId: FRAILTY,
      stageId: focusStep.stageId,
      elementId: focusStep.id,
    },
    VIEWPORT,
  );
  expect(view.level).toBe(level);
  return { ...view, selection };
}

/** The toolbar's props for a view, with a view the tools change and the requests they make. */
function harness(view: ViewState, overrides: Partial<ToolbarInput> = {}) {
  let current = view;
  const requests: PanelRequest[] = [];
  const onAddStep = vi.fn();
  const props = toolbarProps({
    view,
    state,
    readOnly: false,
    detailsShown: true,
    setView: (update) => {
      current = update(current);
    },
    shownState: () => state,
    onAddStep,
    onPanel: (request) => requests.push(request),
    ...overrides,
  });
  return { props, view: () => current, requests, onAddStep };
}

const element = (elementId: Id): LayoutEntity => ({ kind: 'element', elementId });
const stage = (stageId: Id): LayoutEntity => ({ kind: 'stage', stageId });

describe('stageOf and laneOf', () => {
  it('find the stage and the lane an element, a cell, a stage or a lane is in or is', () => {
    const lane = urgent.laneId;
    const cell: LayoutEntity = { kind: 'cell', stageId: ACCESS_CARE, laneId: lane };
    expect(stageOf(draft, element(urgent.id))).toBe(urgent.stageId);
    expect(laneOf(draft, element(urgent.id))).toBe(lane);
    expect(stageOf(draft, cell)).toBe(ACCESS_CARE);
    expect(laneOf(draft, cell)).toBe(lane);
    expect(stageOf(draft, stage(ACCESS_CARE))).toBe(ACCESS_CARE);
    expect(laneOf(draft, stage(ACCESS_CARE))).toBeNull();
    expect(laneOf(draft, { kind: 'lane', laneId: lane })).toBe(lane);
    expect(stageOf(draft, { kind: 'lane', laneId: lane })).toBeNull();
    expect(stageOf(draft, { kind: 'segment', journeyId: FRAILTY, stageId: ACCESS_CARE })).toBe(
      ACCESS_CARE,
    );
  });

  it('find none for nothing, a journey, or what the journey doesn’t hold', () => {
    expect(stageOf(draft, null)).toBeNull();
    expect(laneOf(draft, null)).toBeNull();
    expect(stageOf(draft, { kind: 'journey', journeyId: FRAILTY })).toBeNull();
    expect(stageOf(draft, element('gone'))).toBeNull();
    expect(laneOf(draft, element('gone'))).toBeNull();
    expect(stageOf(draft, stage('gone'))).toBeNull();
    expect(laneOf(draft, { kind: 'lane', laneId: 'gone' })).toBeNull();
    expect(stageOf(draft, { kind: 'cell', stageId: 'gone', laneId: urgent.laneId })).toBeNull();
  });
});

describe('pressInPanel', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  function panel(html: string): void {
    document.body.innerHTML = `<button type="button">Add stage</button><aside class="jm-panel">${html}</aside>`;
  }

  it('presses the panel’s button with exactly those words', () => {
    panel(
      '<button type="button">Add stage before</button> <button type="button"> Add stage </button>',
    );
    const [outside, before, end] = document.querySelectorAll('button');
    const pressed: string[] = [];
    for (const [name, button] of [
      ['outside', outside],
      ['before', before],
      ['end', end],
    ] as const) {
      button?.addEventListener('click', () => pressed.push(name));
    }

    pressInPanel({ kind: 'press', label: 'Add stage' });

    expect(pressed).toStrictEqual(['end']);
  });

  it('focuses the first field of the form for a link', () => {
    panel(
      `<form aria-label="Edit"><input name="a"></form><form aria-label="${ADD_LINK_FORM_LABEL}"><select name="to"></select><input name="b"></form>`,
    );

    pressInPanel({ kind: 'link' });

    expect(document.activeElement).toBe(document.querySelector('select[name="to"]'));
  });

  it('does nothing without a panel, or without the control', () => {
    document.body.innerHTML = '<button type="button">Add stage</button>';
    const click = vi.fn();
    document.querySelector('button')?.addEventListener('click', click);
    pressInPanel({ kind: 'press', label: 'Add stage' });
    pressInPanel({ kind: 'link' });
    expect(click).not.toHaveBeenCalled();

    panel('<button type="button">Something else</button>');
    pressInPanel({ kind: 'press', label: 'Add lane' });
    pressInPanel({ kind: 'link' });
    expect(document.activeElement).toBe(document.body);
  });

  it('uses the panel’s own words, which the panels write', () => {
    const source = (name: string): string =>
      readFileSync(resolve(import.meta.dirname, '../panel', name), 'utf8');
    expect(source('StagePanel.tsx')).toContain(`'${ADD_STAGE_AFTER_LABEL}'`);
    expect(source('JourneyPanel.tsx')).toContain(`label="${ADD_STAGE_END_LABEL}"`);
    expect(source('LanePanel.tsx')).toContain(`label="${ADD_LANE_BELOW_LABEL}"`);
    expect(source('JourneyPanel.tsx')).toContain(`label="${ADD_LANE_END_LABEL}"`);
    expect(source('LinkEditor.tsx')).toContain(`aria-label="${ADD_LINK_FORM_LABEL}"`);
  });
});

describe('toolbarProps', () => {
  it('shows the level, the scale and the filter, everything by default', () => {
    const view = viewAt(1);
    const { props } = harness(view);
    expect(props.level).toBe(1);
    expect(props.scale).toBe(view.camera.scale);
    expect(props.filter).toBe('everything');
    expect(harness({ ...view, filter: 'today' }).props.filter).toBe('today');
  });

  describe('the zoom level menu', () => {
    const enabled = (view: ViewState): boolean[] =>
      harness(view).props.levels.map((level) => level.enabled);

    it('offers the service and the journey at level 1, then the selection’s stage and step', () => {
      expect(harness(viewAt(1)).props.levels.map((level) => level.level)).toStrictEqual([
        0, 1, 2, 3, 4,
      ]);
      expect(enabled(viewAt(1))).toStrictEqual([true, true, false, false, false]);
      expect(enabled(viewAt(1, stage(ACCESS_CARE)))).toStrictEqual([
        true,
        true,
        true,
        false,
        false,
      ]);
      expect(enabled(viewAt(1, element(urgent.id)))).toStrictEqual([true, true, true, true, false]);
      // A step with detail offers its detail too.
      expect(enabled(viewAt(1, element(record.id)))).toStrictEqual([true, true, true, true, true]);
    });

    it('offers a journey at level 0 only when one is selected', () => {
      expect(enabled(viewAt(0))).toStrictEqual([true, false, false, false, false]);
      expect(enabled(viewAt(0, { kind: 'journey', journeyId: FRAILTY }))).toStrictEqual([
        true,
        true,
        false,
        false,
        false,
      ]);
    });

    it('offers the focus stage and step at levels 2 and 3', () => {
      expect(enabled(viewAt(2))).toStrictEqual([true, true, true, false, false]);
      expect(enabled(viewAt(3))).toStrictEqual([true, true, true, true, false]);
    });

    it('goes to the level chosen, at the selection', () => {
      const h = harness(viewAt(1, element(record.id)));

      h.props.levels[3]?.go();
      expect(h.view().level).toBe(3);
      expect(h.view().focus).toMatchObject({ stageId: record.stageId, elementId: record.id });

      const detail = harness(viewAt(1, element(record.id)));
      detail.props.levels[4]?.go();
      expect(detail.view().level).toBe(4);

      const service = harness(viewAt(2));
      service.props.levels[0]?.go();
      expect(service.view().level).toBe(0);

      const journey = harness(viewAt(0, { kind: 'journey', journeyId: FRAILTY }));
      journey.props.levels[1]?.go();
      expect(journey.view().level).toBe(1);
      expect(journey.view().focus.journeyId).toBe(FRAILTY);
    });
  });

  it('zooms out and in about the middle of the canvas, as - and + do', () => {
    const view = viewAt(2);
    const out = harness(view);
    out.props.onZoomOut();
    const zoomIn = harness(view);
    zoomIn.props.onZoomIn();
    expect(out.view().camera.scale).toBeLessThan(view.camera.scale);
    expect(zoomIn.view().camera.scale).toBeGreaterThan(view.camera.scale);
  });

  it('sets the filter, which the layout then follows', () => {
    const h = harness(viewAt(1));
    h.props.onFilter('today');
    expect(h.view().filter).toBe('today');
    h.props.onFilter('everything');
    expect(h.view().filter).toBeUndefined();
    expect(levelLayout(state, 1, h.view().focus, h.view().filter)).toBe(
      levelLayout(state, 1, h.view().focus),
    );
  });

  describe('Add', () => {
    it('adds a step at the selection, as N does, on the grid at levels 1 and 2', () => {
      for (const level of [1, 2] as const) {
        const h = harness(viewAt(level, element(urgent.id)));
        h.props.add.step?.();
        expect(h.onAddStep).toHaveBeenCalledTimes(1);
      }
      const cell: LayoutEntity = { kind: 'cell', stageId: ACCESS_CARE, laneId: urgent.laneId };
      expect(harness(viewAt(1, cell)).props.add.step).not.toBeNull();
    });

    it('adds no step without a place for it, at level 3, or read-only', () => {
      expect(harness(viewAt(1)).props.add.step).toBeNull();
      expect(harness(viewAt(1, stage(ACCESS_CARE))).props.add.step).toBeNull();
      expect(harness(viewAt(3, element(urgent.id))).props.add.step).toBeNull();
      expect(harness(viewAt(1, element(urgent.id)), { readOnly: true }).props.add.step).toBeNull();
    });

    it('adds a stage after the selection’s stage, from the panel’s own form', () => {
      const h = harness(viewAt(1, element(urgent.id)));
      h.props.add.stage?.();
      expect(h.view().selection).toStrictEqual(stage(urgent.stageId));
      expect(h.requests).toStrictEqual([{ kind: 'press', label: ADD_STAGE_AFTER_LABEL }]);
    });

    it('adds a stage at the journey’s end when nothing in a stage is selected', () => {
      const h = harness(viewAt(1, { kind: 'lane', laneId: urgent.laneId }));
      h.props.add.stage?.();
      expect(h.view().selection).toBeNull();
      expect(h.requests).toStrictEqual([{ kind: 'press', label: ADD_STAGE_END_LABEL }]);
    });

    it('adds a lane below the selection’s lane, else at the end', () => {
      const below = harness(viewAt(1, element(urgent.id)));
      below.props.add.lane?.();
      expect(below.view().selection).toStrictEqual({ kind: 'lane', laneId: urgent.laneId });
      expect(below.requests).toStrictEqual([{ kind: 'press', label: ADD_LANE_BELOW_LABEL }]);

      const end = harness(viewAt(1, stage(ACCESS_CARE)));
      end.props.add.lane?.();
      expect(end.view().selection).toBeNull();
      expect(end.requests).toStrictEqual([{ kind: 'press', label: ADD_LANE_END_LABEL }]);
    });

    it('adds no stage or lane without the side panel, read-only, or off the grid', () => {
      const none = (view: ViewState, overrides: Partial<ToolbarInput> = {}) => {
        const { add } = harness(view, overrides).props;
        return [add.stage, add.lane];
      };
      expect(none(viewAt(1), { detailsShown: false })).toStrictEqual([null, null]);
      expect(none(viewAt(1), { readOnly: true })).toStrictEqual([null, null]);
      expect(none(viewAt(0))).toStrictEqual([null, null]);
      expect(none(viewAt(4, element(record.id), record))).toStrictEqual([null, null]);
      expect(none(viewAt(3)).every((tool) => tool !== null)).toBe(true);
    });
  });

  describe('Link', () => {
    it('takes a selected step to the panel’s form for a link', () => {
      const h = harness(viewAt(1, element(urgent.id)));
      h.props.link?.();
      expect(h.requests).toStrictEqual([{ kind: 'link' }]);
      expect(h.view().selection).toStrictEqual(element(urgent.id));
    });

    it('is not there without a selected step, the side panel, or a way to change things', () => {
      expect(harness(viewAt(1)).props.link).toBeNull();
      expect(harness(viewAt(1, stage(ACCESS_CARE))).props.link).toBeNull();
      expect(harness(viewAt(1, element(urgent.id)), { detailsShown: false }).props.link).toBeNull();
      expect(harness(viewAt(1, element(urgent.id)), { readOnly: true }).props.link).toBeNull();
    });
  });

  it('works on the state the canvas shows when the tool is used', () => {
    const later: WorkspaceState = { ...state };
    const shownState = vi.fn(() => later);
    const h = harness(viewAt(1), { shownState });
    h.props.onZoomIn();
    h.props.onFilter('today');
    h.props.levels[0]?.go();
    expect(shownState).toHaveBeenCalledTimes(3);
  });
});
