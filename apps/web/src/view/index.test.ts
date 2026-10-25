import type {
  DetailLayout,
  GridLayout,
  Id,
  LayoutEntity,
  Point,
  Rect,
  ServiceLayout,
  WorkspaceState,
} from '@journeymapper/model';
import { describe, expect, expectTypeOf, it } from 'vitest';

import * as view from './index';
import type { Camera, Focus, Level, LevelLayout, StatusFilter, UrlView, ViewState } from './index';

// The view model's public API is exactly contract sections 7.1 and 7.5, with level 4 from
// DEPTH-CONTRACT 6.1 and the status filter from VISUAL-CONTRACT 5.3: these values, and these types
// with these shapes. The type checks run when `pnpm typecheck` compiles the tests.

describe('the public API', () => {
  it('exports exactly the values of contract 7.1 and 7.5, and the status filter', () => {
    expect(Object.keys(view).sort()).toStrictEqual(
      [
        'FIT_MARGIN',
        'FIT_MARGIN_BOTTOM',
        'TOOLBAR_ROOM',
        'SCALE_RANGE',
        'STATUS_FILTERS',
        'STATUS_FILTER_HIDES',
        'STATUS_FILTER_LABELS',
        'hiddenStatuses',
        'isHiddenBy',
        'setStatusFilter',
        'shownSnapshot',
        'endTransition',
        'formatUrl',
        'goTo',
        'initialView',
        'levelLayout',
        'panBy',
        'parseUrl',
        'reconcile',
        'screenToWorld',
        'select',
        'setViewport',
        'worldRectToScreen',
        'worldToScreen',
        'zoomAt',
        'zoomInto',
        'zoomOut',
      ].sort(),
    );
  });

  it('has the contract constants', () => {
    expect(view.FIT_MARGIN).toBe(32);
    // The floating toolbar's room under a fit (VISUAL-CONTRACT 5.3), and half a margin above it.
    expect(view.TOOLBAR_ROOM).toBe(70);
    expect(view.FIT_MARGIN_BOTTOM).toBe(86);
    expect(view.SCALE_RANGE).toStrictEqual({
      0: { min: 0.5, max: 2 },
      1: { min: 0.4, max: 2 },
      2: { min: 0.5, max: 2 },
      3: { min: 0.5, max: 2 },
      4: { min: 0.5, max: 2 },
    });
    expect(Object.isFrozen(view.SCALE_RANGE)).toBe(true);
    expect(Object.isFrozen(view.SCALE_RANGE[1])).toBe(true);
    expect(Object.isFrozen(view.SCALE_RANGE[4])).toBe(true);
  });

  it('has the contract types', () => {
    expectTypeOf<Level>().toEqualTypeOf<0 | 1 | 2 | 3 | 4>();
    expectTypeOf<Camera>().toEqualTypeOf<{ scale: number; x: number; y: number }>();
    expectTypeOf<Focus>().toEqualTypeOf<{
      serviceId: Id | null;
      journeyId: Id | null;
      stageId: Id | null;
      elementId: Id | null;
    }>();
    expectTypeOf<ViewState>().toEqualTypeOf<{
      level: Level;
      focus: Focus;
      selection: LayoutEntity | null;
      camera: Camera;
      viewport: { width: number; height: number };
      transition: { id: number; from: { level: Level; focus: Focus; camera: Camera } } | null;
      filter?: StatusFilter;
    }>();
    expectTypeOf<StatusFilter>().toEqualTypeOf<'everything' | 'todayAndPlanned' | 'today'>();
    expectTypeOf<LevelLayout>().toEqualTypeOf<
      | { level: 0; serviceId: Id; layout: ServiceLayout }
      | { level: 1 | 2 | 3; journeyId: Id; layout: GridLayout }
      | { level: 4; journeyId: Id; elementId: Id; layout: DetailLayout }
    >();
    expectTypeOf<UrlView>().toEqualTypeOf<{
      level: Level;
      serviceId?: Id;
      journeyId?: Id;
      stageId?: Id;
      elementId?: Id;
    }>();
    expectTypeOf(view.SCALE_RANGE).toEqualTypeOf<Record<Level, { min: number; max: number }>>();
  });

  it('has the contract signatures', () => {
    type Size = { width: number; height: number };
    expectTypeOf(view.levelLayout).toEqualTypeOf<
      (
        state: WorkspaceState,
        level: Level,
        focus: Focus,
        filter?: StatusFilter,
      ) => LevelLayout | null
    >();
    expectTypeOf(view.setStatusFilter).toEqualTypeOf<
      (view: ViewState, state: WorkspaceState, filter: StatusFilter) => ViewState
    >();
    expectTypeOf(view.initialView).toEqualTypeOf<
      (state: WorkspaceState | null, url: UrlView, viewport: Size) => ViewState
    >();
    expectTypeOf(view.setViewport).toEqualTypeOf<(view: ViewState, size: Size) => ViewState>();
    expectTypeOf(view.panBy).toEqualTypeOf<
      (view: ViewState, dx: number, dy: number) => ViewState
    >();
    expectTypeOf(view.zoomAt).toEqualTypeOf<
      (view: ViewState, state: WorkspaceState, factor: number, point: Point) => ViewState
    >();
    expectTypeOf(view.zoomInto).toEqualTypeOf<
      (view: ViewState, state: WorkspaceState, entity?: LayoutEntity | null) => ViewState
    >();
    expectTypeOf(view.zoomOut).toEqualTypeOf<
      (view: ViewState, state: WorkspaceState) => ViewState
    >();
    expectTypeOf(view.goTo).toEqualTypeOf<
      (view: ViewState, state: WorkspaceState, level: Level, focus: Partial<Focus>) => ViewState
    >();
    expectTypeOf(view.select).toEqualTypeOf<
      (view: ViewState, state: WorkspaceState, entity: LayoutEntity | null) => ViewState
    >();
    expectTypeOf(view.endTransition).toEqualTypeOf<(view: ViewState, id: number) => ViewState>();
    expectTypeOf(view.reconcile).toEqualTypeOf<
      (view: ViewState, state: WorkspaceState, previous: WorkspaceState | null) => ViewState
    >();
    expectTypeOf(view.screenToWorld).toEqualTypeOf<(camera: Camera, point: Point) => Point>();
    expectTypeOf(view.worldToScreen).toEqualTypeOf<(camera: Camera, point: Point) => Point>();
    expectTypeOf(view.worldRectToScreen).toEqualTypeOf<(camera: Camera, rect: Rect) => Rect>();
    expectTypeOf(view.parseUrl).toEqualTypeOf<(search: string) => UrlView>();
    expectTypeOf(view.formatUrl).toEqualTypeOf<(view: ViewState) => string>();
  });
});
