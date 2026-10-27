import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { emptySnapshot, layoutGrid, LEVEL_METRICS, routeConnectors } from '@journeymapper/model';
import type {
  Element,
  GridLayout,
  Id,
  JourneySnapshot,
  Lane,
  LayoutEntity,
  Outcome,
  Stage,
} from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { stageOutcomes } from '../../details';
import { SEED_NOW, bareSeedWorkspace } from '../../test/seed-state';
import { elementsWithDetail } from '../detail';
import { entityDomId } from '../dom-ids';
import { NO_MARKS } from '../marks';
import type { CanvasMarks, MarksContext } from '../marks';
import { GridLevel } from './GridLevel';
import type { GridLevelProps } from './GridLevel';
import { feelingCurve, feelingFaces, gridBands, gridDividers, touchpointCells } from './visual';
import { dressed, HOME, PHONE_LINE, PLAN, RECORD, STEPS, stepTitled } from './visual-fixture';

// The grid renderers on the frailty demo's main journey (contract 4.3, 6.3, 8.1, 9.3 to 9.5).
// jsdom loads no CSS, so these tests read the inline boxes and the markup; the stylesheet is
// checked in a real browser.

const workspace = bareSeedWorkspace();
const frailty = workspace.journeys[seedId('journey.frailty')];
if (frailty === undefined) {
  throw new Error('Expected the seed workspace to hold the frailty journey.');
}
const { draft, records } = frailty;
const FRAILTY_ID = seedId('journey.frailty');
/** The journey with M8's fields: pictures, feelings, touchpoints and every status. */
const dressedWorkspace = dressed(workspace, FRAILTY_ID);
function dressedJourney(): { draft: JourneySnapshot } {
  const journey = dressedWorkspace.journeys[FRAILTY_ID];
  if (journey === undefined) throw new Error('Expected the dressed frailty journey.');
  return journey;
}
const cardCss = readFileSync(resolve(import.meta.dirname, 'Card.css'), 'utf8');

function stageNamed(name: string): Stage {
  const stage = Object.values(draft.stages).find((item) => item.name === name);
  if (stage === undefined)
    throw new Error(`Expected the frailty journey to hold the stage ${name}.`);
  return stage;
}
function laneNamed(name: string): Lane {
  const lane = Object.values(draft.lanes).find((item) => item.name === name);
  if (lane === undefined) throw new Error(`Expected the frailty journey to hold the lane ${name}.`);
  return lane;
}
function elementTitled(title: string): Element {
  const element = Object.values(draft.elements).find((item) => item.title === title);
  if (element === undefined) throw new Error(`Expected the frailty journey to hold ${title}.`);
  return element;
}

const accessCare = stageNamed('Access care');
const urgent = elementTitled('Decide how urgent it is');
const stale = elementTitled('Book transport to the clinic');
const draftSummary = elementTitled('Draft the call summary');

/** The layout of a level: level 3 expands the "Decide how urgent it is" card unless told not to. */
function layoutFor(
  level: 1 | 2 | 3,
  snapshot: JourneySnapshot = draft,
  expand: boolean = level === 3,
): GridLayout {
  return layoutGrid(snapshot, {
    metrics: LEVEL_METRICS[level],
    ...(level === 1 ? {} : { stageIds: [accessCare.id] }),
    ...(expand ? { expandedElementId: urgent.id } : {}),
  });
}

function propsFor(
  level: 1 | 2 | 3,
  overrides: Partial<GridLevelProps> = {},
  snapshot: JourneySnapshot = draft,
): GridLevelProps {
  const layout = layoutFor(level, snapshot);
  return {
    level,
    layout,
    snapshot,
    records,
    connectors: routeConnectors(layout, Object.values(snapshot.links)),
    selection: null,
    now: SEED_NOW,
    ...overrides,
  };
}

function byId(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`Expected the page to hold an element with the id ${id}.`);
  return found;
}
function byEntity(entity: LayoutEntity, suffix = ''): HTMLElement {
  return byId(entityDomId(entity) + suffix);
}
function element(title: string): LayoutEntity {
  return { kind: 'element', elementId: elementTitled(title).id };
}

/** A pattern that matches text holding the parts in this order, with anything between them. */
function inOrder(...parts: string[]): RegExp {
  const literal = (part: string): string => part.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(parts.map(literal).join('.*'));
}

/** Every item in the roving tabindex that sits in the tab order. */
function tabStops(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[data-entity][tabindex="0"]')];
}

/** The snapshot with some of one stage's fields replaced. */
function withStage(snapshot: JourneySnapshot, stageId: Id, patch: Partial<Stage>): JourneySnapshot {
  const existing = snapshot.stages[stageId];
  if (existing === undefined) throw new Error('Expected the snapshot to hold the stage.');
  return { ...snapshot, stages: { ...snapshot.stages, [stageId]: { ...existing, ...patch } } };
}

/** The snapshot with some of one element's fields replaced. */
function withElement(
  snapshot: JourneySnapshot,
  elementId: Id,
  patch: Partial<Element>,
): JourneySnapshot {
  const existing = snapshot.elements[elementId];
  if (existing === undefined) throw new Error('Expected the snapshot to hold the element.');
  return {
    ...snapshot,
    elements: { ...snapshot.elements, [elementId]: { ...existing, ...patch } },
  };
}

let consoleError: MockInstance<typeof console.error>;
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  // React reports bad props, keys and nesting through console.error.
  expect(consoleError).not.toHaveBeenCalled();
  consoleError.mockRestore();
});

describe('GridLevel root and grid', () => {
  it.each([1, 2, 3] as const)('is a level %i root the size of the layout bounds', (level) => {
    const props = propsFor(level);
    const { container } = render(<GridLevel {...props} />);

    const root = container.firstElementChild;
    expect(root).toHaveClass('jm-level', `jm-level--${level}`);
    expect(root).toHaveAttribute('data-level', String(level));
    expect(root).toHaveStyle({
      width: `${props.layout.bounds.width}px`,
      height: `${props.layout.bounds.height}px`,
    });
  });

  it('writes the tracks of the level 1 layout', () => {
    render(<GridLevel {...propsFor(1)} />);

    const grid = screen.getByRole('grid');
    // 160px lane headers and 5 stage columns of 200px; a header row of 64px, then the lane rows
    // (the Frontstage and Backstage rows hold two cards, so they are taller).
    expect(grid.style.gridTemplateColumns).toBe('160px repeat(5, 200px)');
    expect(grid.style.gridTemplateRows).toBe('64px 64px 120px 120px 64px 64px 64px');
    expect(grid).toHaveStyle({
      columnGap: '24px',
      rowGap: '24px',
      paddingRight: '24px',
      paddingBottom: '24px',
    });
  });

  it.each([1, 2, 3] as const)(
    'has tracks, gaps and padding that put every box where the level %i layout does',
    (level) => {
      const { layout } = propsFor(level);
      render(<GridLevel {...propsFor(level)} />);
      const grid = screen.getByRole('grid');

      // Work out where CSS grid puts each track: a track starts after the tracks before it and
      // one gap for each of them.
      const tracks = (template: string): number[] =>
        [...template.matchAll(/repeat\((\d+), (\d+)px\)|(\d+)px/g)].flatMap((match) =>
          match[3] === undefined
            ? Array.from({ length: Number(match[1]) }, () => Number(match[2]))
            : [Number(match[3])],
        );
      const columns = tracks(grid.style.gridTemplateColumns);
      const rows = tracks(grid.style.gridTemplateRows);
      const gap = Number.parseFloat(grid.style.columnGap);
      expect(Number.parseFloat(grid.style.rowGap)).toBe(gap);
      const startOf = (sizes: number[], index: number): number =>
        sizes.slice(0, index).reduce((sum, size) => sum + size, 0) + index * gap;

      expect(columns).toHaveLength(1 + layout.stages.length);
      expect(rows).toHaveLength(1 + layout.lanes.length);
      // The container is exactly the bounds: the tracks, the gaps and the trailing gutter.
      const width =
        startOf(columns, columns.length) - gap + Number.parseFloat(grid.style.paddingRight);
      const height = startOf(rows, rows.length) - gap + Number.parseFloat(grid.style.paddingBottom);
      expect(width).toBe(layout.bounds.width);
      expect(height).toBe(layout.bounds.height);
      expect(grid).toHaveStyle({
        width: `${layout.bounds.width}px`,
        height: `${layout.bounds.height}px`,
      });

      const placement = (item: HTMLElement): { column: number; row: number } => ({
        column: Number(item.style.gridColumnStart || item.style.gridColumn),
        row: Number(item.style.gridRowStart || item.style.gridRow),
      });
      for (const column of layout.stages) {
        const { column: c, row: r } = placement(
          byEntity({ kind: 'stage', stageId: column.stageId }),
        );
        expect({ x: startOf(columns, c - 1), y: startOf(rows, r - 1) }).toStrictEqual({
          x: column.header.x,
          y: column.header.y,
        });
        expect(columns[c - 1]).toBe(column.header.width);
        expect(rows[r - 1]).toBe(column.header.height);
      }
      for (const lane of layout.lanes) {
        const { column: c, row: r } = placement(byEntity({ kind: 'lane', laneId: lane.laneId }));
        expect({ x: startOf(columns, c - 1), y: startOf(rows, r - 1) }).toStrictEqual({
          x: lane.header.x,
          y: lane.header.y,
        });
        expect(columns[c - 1]).toBe(lane.header.width);
        expect(rows[r - 1]).toBe(lane.header.height);
      }
      for (const cell of layout.cells) {
        const { column: c, row: r } = placement(
          byEntity({ kind: 'cell', stageId: cell.stageId, laneId: cell.laneId }),
        );
        expect({ x: startOf(columns, c - 1), y: startOf(rows, r - 1) }).toStrictEqual({
          x: cell.rect.x,
          y: cell.rect.y,
        });
        expect(columns[c - 1]).toBe(cell.rect.width);
        expect(rows[r - 1]).toBe(cell.rect.height);
      }
    },
  );

  it('is an ARIA grid named for the journey, with a header row and a row for each lane', () => {
    const { layout } = propsFor(1);
    render(<GridLevel {...propsFor(1)} />);

    const grid = screen.getByRole('grid', { name: 'Frailty pathway, end to end (demo) blueprint' });
    const rows = within(grid).getAllByRole('row');
    expect(rows).toHaveLength(1 + layout.lanes.length);

    const headerRow = rows[0];
    if (headerRow === undefined) throw new Error('Expected a header row.');
    const headers = within(headerRow).getAllByRole('columnheader');
    expect(headers).toHaveLength(1 + layout.stages.length);
    expect(headers[0]).toHaveAccessibleName('Lanes');
    expect(headers[0]).toBeEmptyDOMElement();
    expect(headers.slice(1).map((header) => header.getAttribute('aria-label'))).toStrictEqual(
      Object.values(draft.stages)
        .toSorted((a, b) => a.order - b.order)
        .map((stage) => stage.name),
    );

    for (const row of rows.slice(1)) {
      expect(within(row).getAllByRole('rowheader')).toHaveLength(1);
      expect(within(row).getAllByRole('gridcell')).toHaveLength(layout.stages.length);
    }
  });

  it('draws the lines after the grid and the connectors last, so they paint on top', () => {
    const { container } = render(<GridLevel {...propsFor(1)} />);

    const grid = screen.getByRole('grid');
    const lines = container.querySelector('.jm-grid-lines');
    const connectors = container.querySelector('.jm-connectors');
    expect(grid.nextElementSibling).toBe(lines);
    expect(connectors?.parentElement?.lastElementChild).toBe(connectors);
  });
});

describe('GridLevel items', () => {
  it.each([1, 2, 3] as const)(
    'gives every stage header, lane header, cell and card its id and kind at level %i',
    (level) => {
      const props = propsFor(level);
      const { layout } = props;
      const { container } = render(<GridLevel {...props} />);

      const expected: { entity: LayoutEntity; kind: string }[] = [
        ...layout.stages.map((column) => ({
          entity: { kind: 'stage', stageId: column.stageId } as const,
          kind: 'stage',
        })),
        ...layout.lanes.map((row) => ({
          entity: { kind: 'lane', laneId: row.laneId } as const,
          kind: 'lane',
        })),
        ...layout.cells.map((cell) => ({
          entity: { kind: 'cell', stageId: cell.stageId, laneId: cell.laneId } as const,
          kind: 'cell',
        })),
        ...layout.cards.map((card) => ({
          entity: { kind: 'element', elementId: card.elementId } as const,
          kind: 'element',
        })),
      ];
      for (const { entity, kind } of expected) {
        const item = byEntity(entity);
        expect(item).toHaveAttribute('data-entity', kind);
        expect(item).toHaveAttribute('tabindex');
      }
      // Nothing else is marked as an item.
      expect(container.querySelectorAll('[data-entity]')).toHaveLength(expected.length);
    },
  );

  it('uses the contract’s DOM ids', () => {
    render(<GridLevel {...propsFor(2)} />);

    expect(byEntity({ kind: 'stage', stageId: accessCare.id })).toHaveAttribute(
      'id',
      `jm-stage-${accessCare.id}`,
    );
    expect(byEntity(element('Decide how urgent it is'))).toHaveAttribute(
      'id',
      `jm-element-${urgent.id}`,
    );
  });

  it('lays each card inside its cell at the layout’s box, relative to the cell', () => {
    for (const level of [1, 2, 3] as const) {
      const { layout } = propsFor(level);
      const { unmount } = render(<GridLevel {...propsFor(level)} />);

      expect(layout.cards.length).toBeGreaterThan(0);
      for (const card of layout.cards) {
        const cell = layout.cells.find(
          (box) => box.stageId === card.stageId && box.laneId === card.laneId,
        );
        if (cell === undefined) throw new Error('Expected the card to have a cell.');
        const item = byEntity({ kind: 'element', elementId: card.elementId });
        expect(item.parentElement).toBe(
          byEntity({ kind: 'cell', stageId: card.stageId, laneId: card.laneId }),
        );
        expect(item).toHaveStyle({
          left: `${card.rect.x - cell.rect.x}px`,
          top: `${card.rect.y - cell.rect.y}px`,
          width: `${card.rect.width}px`,
          height: `${card.rect.height}px`,
        });
      }
      unmount();
    }
  });

  it('makes the expanded card as tall as the level 3 layout says', () => {
    render(<GridLevel {...propsFor(3)} />);
    expect(byEntity(element('Decide how urgent it is'))).toHaveStyle({
      width: '656px',
      height: '560px',
    });
  });
});

describe('GridLevel selection outline (VISUAL-CONTRACT 5.2)', () => {
  it('outlines the selection 1.5 px near-black, 2 px out, from the stylesheet', () => {
    const css = readFileSync(resolve(import.meta.dirname, 'Level.css'), 'utf8').replaceAll(
      /\s+/g,
      ' ',
    );
    expect(css).toContain(
      '.jm-selected { outline: 1.5px solid var(--jm-color-text); outline-offset: 2px; }',
    );
  });
});

describe('GridLevel roving tabindex', () => {
  const frontstage = laneNamed('Frontstage');
  const selections: { name: string; level: 1 | 2 | 3; selection: LayoutEntity }[] = [
    { name: 'a card', level: 2, selection: { kind: 'element', elementId: draftSummary.id } },
    {
      name: 'a cell',
      level: 2,
      selection: { kind: 'cell', stageId: accessCare.id, laneId: frontstage.id },
    },
    { name: 'a stage header', level: 1, selection: { kind: 'stage', stageId: accessCare.id } },
    { name: 'a lane header', level: 1, selection: { kind: 'lane', laneId: frontstage.id } },
    { name: 'a card at level 1', level: 1, selection: element('Take the first call') },
    { name: 'the expanded card', level: 3, selection: element('Decide how urgent it is') },
  ];

  it.each(selections)('puts $name in the tab order when it is selected', ({ level, selection }) => {
    const { container } = render(<GridLevel {...propsFor(level, { selection })} />);

    const stops = tabStops(container);
    expect(stops).toHaveLength(1);
    expect(stops[0]).toBe(byEntity(selection));
    expect(stops[0]).toHaveAttribute('aria-current', 'true');
    expect(stops[0]).toHaveClass('jm-selected');
    // The only item with aria-current, and the only one marked selected.
    expect(container.querySelectorAll('[aria-current]')).toHaveLength(1);
    expect(container.querySelectorAll('.jm-selected')).toHaveLength(1);
    // Every other item is focusable by script only.
    for (const item of container.querySelectorAll<HTMLElement>('[data-entity]')) {
      expect(item).toHaveAttribute('tabindex', item === stops[0] ? '0' : '-1');
    }
  });

  it('puts the first stage header in the tab order when nothing is selected', () => {
    const { container } = render(<GridLevel {...propsFor(1)} />);

    const stops = tabStops(container);
    expect(stops).toStrictEqual([byEntity({ kind: 'stage', stageId: stageNamed('Stay well').id })]);
    expect(container.querySelector('[aria-current]')).toBeNull();
    expect(container.querySelector('.jm-selected')).toBeNull();
  });

  it('falls back to the first stage header when the selection is not in this layout', () => {
    const { container } = render(
      <GridLevel
        {...propsFor(2, {
          // An element in another stage has no card at level 2.
          selection: element('Keep up daily routines'),
        })}
      />,
    );

    expect(tabStops(container)).toStrictEqual([
      byEntity({ kind: 'stage', stageId: accessCare.id }),
    ]);
    expect(container.querySelector('[aria-current]')).toBeNull();
  });

  it('falls back to the first stage header for entities the grid has no item for', () => {
    const { container } = render(
      <GridLevel
        {...propsFor(1, { selection: { kind: 'journey', journeyId: draft.journey.id } })}
      />,
    );

    expect(tabStops(container)).toHaveLength(1);
    expect(container.querySelector('[aria-current]')).toBeNull();
  });

  it('moves the tab stop when the selection changes', () => {
    const { container, rerender } = render(
      <GridLevel {...propsFor(1, { selection: element('Take the first call') })} />,
    );
    expect(tabStops(container)).toStrictEqual([byEntity(element('Take the first call'))]);

    rerender(<GridLevel {...propsFor(1, { selection: element('Ask for help') })} />);
    expect(tabStops(container)).toStrictEqual([byEntity(element('Ask for help'))]);

    rerender(<GridLevel {...propsFor(1, { selection: null })} />);
    expect(tabStops(container)).toStrictEqual([
      byEntity({ kind: 'stage', stageId: stageNamed('Stay well').id }),
    ]);
  });
});

describe('GridLevel stage and lane headers', () => {
  it('shows the name, the health and the intended outcome at level 1, as round 4 draws them', () => {
    render(<GridLevel {...propsFor(1)} />);

    const header = byEntity({ kind: 'stage', stageId: accessCare.id });
    expect(header).toHaveAttribute('role', 'columnheader');
    expect(header).toHaveAccessibleName('Access care');
    expect(header.querySelector('.jm-stage-header__name')).toHaveTextContent(/^Access care$/);
    // The health: a dot and its word; the outcome on one line (VISUAL-CONTRACT 5.2).
    const health = header.querySelector('.jm-stage-header__health');
    expect(health).toHaveTextContent(/^Off target$/);
    expect(health).toHaveClass('jm-stage-header__health--off-target');
    expect(health?.querySelector('.jm-stage-header__dot')).toHaveAttribute('aria-hidden', 'true');
    const intended = header.querySelector('.jm-stage-header__intended');
    expect(intended).toHaveTextContent(accessCare.intendedOutcome);
    expect(intended).toHaveAttribute('title', accessCare.intendedOutcome);
    // No outcomes at level 1, and nothing more in the header.
    expect(within(header).queryByRole('list')).not.toBeInTheDocument();
    expect(header).toHaveTextContent(`Access careOff target${accessCare.intendedOutcome}`);
  });

  it('is described by its health and its intended outcome, which its name leaves out', () => {
    render(<GridLevel {...propsFor(1)} />);

    const header = byEntity({ kind: 'stage', stageId: accessCare.id });
    expect(header).toHaveAccessibleDescription(`Off target ${accessCare.intendedOutcome}`);
    const stayWell = byEntity({ kind: 'stage', stageId: stageNamed('Stay well').id });
    expect(stayWell.querySelector('.jm-stage-header__health')).toHaveClass(
      'jm-stage-header__health--unknown',
    );
    expect(stayWell).toHaveAccessibleDescription(/^No data /);
  });

  it('draws no health for a stage without the records to judge it, as no data', () => {
    const empty = { ...records, metrics: {} };
    render(<GridLevel {...propsFor(1, { records: empty })} />);

    const header = byEntity({ kind: 'stage', stageId: accessCare.id });
    expect(header.querySelector('.jm-stage-header__health')).toHaveTextContent('No data');
  });

  it('shows the intended outcome and the outcomes in id order at level 2', () => {
    render(<GridLevel {...propsFor(2)} />);

    const header = byEntity({ kind: 'stage', stageId: accessCare.id });
    expect(within(header).getByText('Access care')).toBeInTheDocument();
    expect(within(header).getByText(accessCare.intendedOutcome)).toBeInTheDocument();

    const outcomes = stageOutcomes(draft, accessCare.id);
    expect(outcomes.map((outcome) => outcome.level)).toStrictEqual(['operations', 'business']);
    const items = within(header).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent(`Operations ${outcomes[0]?.statement ?? ''}`);
    expect(items[1]).toHaveTextContent(`Business ${outcomes[1]?.statement ?? ''}`);
    expect(within(header).queryByText(/more$/)).not.toBeInTheDocument();
  });

  it('shows the same at level 3', () => {
    render(<GridLevel {...propsFor(3)} />);

    const header = byEntity({ kind: 'stage', stageId: accessCare.id });
    expect(within(header).getByText(accessCare.intendedOutcome)).toBeInTheDocument();
    expect(within(header).getAllByRole('listitem')).toHaveLength(2);
  });

  it('says there is no intended outcome yet when it is blank', () => {
    const snapshot = withStage(draft, accessCare.id, { intendedOutcome: '   ' });
    render(<GridLevel {...propsFor(2, {}, snapshot)} />);

    const header = byEntity({ kind: 'stage', stageId: accessCare.id });
    expect(within(header).getByText('No intended outcome yet')).toHaveClass(
      'jm-stage-header__intended',
    );
  });

  it('shows no outcome list for a stage without outcomes', () => {
    const bare: JourneySnapshot = { ...draft, outcomes: {} };
    render(<GridLevel {...propsFor(2, {}, bare)} />);

    const header = byEntity({ kind: 'stage', stageId: accessCare.id });
    expect(within(header).getByText(accessCare.intendedOutcome)).toBeInTheDocument();
    expect(within(header).queryByRole('list')).not.toBeInTheDocument();
  });

  it('lists two outcomes and counts the rest as "+N more"', () => {
    const extra = (id: string, level: Outcome['level']): Outcome => ({
      id,
      stageId: accessCare.id,
      level,
      statement: `Statement ${id}`,
      metricIds: [],
    });
    const snapshot: JourneySnapshot = {
      ...draft,
      outcomes: {
        ...draft.outcomes,
        zz1: extra('zz1', 'person'),
        zz2: extra('zz2', 'person'),
        zz3: extra('zz3', 'business'),
      },
    };
    render(<GridLevel {...propsFor(2, {}, snapshot)} />);

    const header = byEntity({ kind: 'stage', stageId: accessCare.id });
    // The seed's two outcomes sort before the made-up ids, so they are the two shown.
    expect(within(header).getAllByRole('listitem')).toHaveLength(3);
    expect(within(header).getByText('+3 more')).toBeInTheDocument();
    expect(within(header).queryByText('Statement zz1')).not.toBeInTheDocument();
  });

  it('shows a lane’s name and, muted, its kind', () => {
    render(<GridLevel {...propsFor(1)} />);

    const header = byEntity({ kind: 'lane', laneId: laneNamed('AI agents').id });
    expect(header).toHaveAttribute('role', 'rowheader');
    expect(header).toHaveAccessibleName('AI agents');
    expect(within(header).getByText('AI agents')).toBeInTheDocument();
    expect(within(header).getByText('Agent')).toHaveClass('jm-lane-header__kind');
  });

  it('leaves the kind out of a lane named after it, ignoring case', () => {
    const person = laneNamed('Person');
    const shouting = {
      ...draft,
      lanes: { ...draft.lanes, [person.id]: { ...person, name: ' PERSON ' } },
    };
    render(<GridLevel {...propsFor(1, {}, shouting)} />);

    for (const name of ['Frontstage', 'Backstage', 'Support', 'Data']) {
      const header = byEntity({ kind: 'lane', laneId: laneNamed(name).id });
      expect(header.querySelector('.jm-lane-header__kind')).toBeNull();
      expect(header).toHaveTextContent(new RegExp(`^${name}$`));
      expect(header).toHaveAccessibleName(name);
    }
    const header = byEntity({ kind: 'lane', laneId: person.id });
    expect(header.querySelector('.jm-lane-header__kind')).toBeNull();
    expect(header).toHaveAccessibleName('PERSON');
    // A lane whose name says more than its kind keeps the kind.
    const agents = byEntity({ kind: 'lane', laneId: laneNamed('AI agents').id });
    expect(agents.querySelector('.jm-lane-header__kind')).toHaveTextContent('Agent');
  });
});

describe('GridLevel cells', () => {
  // A cell's name would have to hold the titles of the cards inside it (WCAG 2.5.3, Label in
  // Name), so a cell has none: the grid's row and column headers name its lane and stage.
  const cellAt = (lane: string, stage: string): HTMLElement =>
    byEntity({ kind: 'cell', stageId: stageNamed(stage).id, laneId: laneNamed(lane).id });

  it.each([1, 2, 3] as const)('has no label of its own at level %i', (level) => {
    const { container } = render(<GridLevel {...propsFor(level)} />);

    const cells = container.querySelectorAll('[data-entity="cell"]');
    expect(cells.length).toBeGreaterThan(0);
    for (const cell of cells) {
      expect(cell).toHaveAttribute('role', 'gridcell');
      expect(cell).not.toHaveAttribute('aria-label');
      expect(cell).not.toHaveAttribute('aria-labelledby');
    }
  });

  it('says "Empty" in visually hidden text when there is nothing in it', () => {
    render(<GridLevel {...propsFor(1)} />);

    const empty = cellAt('AI agents', 'Stay well');
    expect(empty).toHaveTextContent(/^Empty$/);
    expect(within(empty).getByText('Empty')).toHaveClass('jm-visually-hidden');
  });

  it('says "Empty" for every empty cell, and for no cell that holds a card', () => {
    const { layout } = propsFor(1);
    render(<GridLevel {...propsFor(1)} />);

    const holding = new Set(layout.cards.map((card) => `${card.stageId}/${card.laneId}`));
    expect(holding.size).toBeGreaterThan(0);
    expect(holding.size).toBeLessThan(layout.cells.length);
    for (const { stageId, laneId } of layout.cells) {
      const cell = byEntity({ kind: 'cell', stageId, laneId });
      if (holding.has(`${stageId}/${laneId}`)) {
        expect(cell).not.toHaveTextContent('Empty');
      } else {
        expect(cell).toHaveTextContent(/^Empty$/);
      }
    }
  });

  it('shows the cards it holds and no "Empty" text', () => {
    render(<GridLevel {...propsFor(1)} />);

    const full = cellAt('Frontstage', 'Cared for');
    expect(within(full).getAllByRole('button')).toHaveLength(2);
    expect(within(full).queryByText('Empty')).not.toBeInTheDocument();
  });

  it('leaves its lane and stage to the row header and the column header', () => {
    render(<GridLevel {...propsFor(1)} />);

    const grid = screen.getByRole('grid');
    const [headerRow] = within(grid).getAllByRole('row');
    if (headerRow === undefined) throw new Error('Expected a header row.');
    const columnHeaders = within(headerRow).getAllByRole('columnheader').slice(1);
    for (const [lane, stage] of [
      ['Frontstage', 'Cared for'],
      ['Backstage', 'Access care'],
      ['AI agents', 'Stay well'],
    ] as const) {
      const cell = cellAt(lane, stage);
      const row = cell.parentElement;
      if (row === null) throw new Error('Expected the cell to sit in a row.');
      // The row holds the lane's header and the stage's cell, at the stage's column.
      expect(row).toHaveAttribute('role', 'row');
      expect(within(row).getByRole('rowheader')).toHaveAccessibleName(lane);
      const column = within(row).getAllByRole('gridcell').indexOf(cell);
      expect(columnHeaders[column]).toHaveAccessibleName(stage);
    }
  });
});

describe('GridLevel cards at level 1', () => {
  it('names a card by its label: the type, the title, the owner and its findings', () => {
    render(<GridLevel {...propsFor(1)} />);

    expect(
      screen.getByRole('button', { name: 'Decision: Decide how urgent it is, Duty nurse' }),
    ).toBe(byEntity(element('Decide how urgent it is')));
    expect(byEntity(element('Take the first call'))).toHaveAccessibleName(
      'Touchpoint: Take the first call, Care navigator',
    );
    // The audit's findings are the one marker: the count shows, and the name says it in words.
    expect(byEntity(element('Decide if they are ready to go home'))).toHaveAccessibleName(
      'Decision: Decide if they are ready to go home, Consultant geriatrician, 2 findings',
    );
    expect(byEntity({ kind: 'element', elementId: stale.id })).toHaveAccessibleName(
      'Action: Book transport to the clinic, Transport coordinator, 1 finding',
    );
  });

  it('is a button named by its label, its parts joined by commas alone, its content hidden', () => {
    render(<GridLevel {...propsFor(1)} />);

    // Built from the words, not read from the content, whose flex items a browser joins with
    // spaces of its own ("Decide how urgent it is , Duty nurse" in Chromium).
    const card = byEntity(element('Decide how urgent it is'));
    expect(card).toHaveAttribute('role', 'button');
    expect(card).toHaveAttribute('aria-label', 'Decision: Decide how urgent it is, Duty nurse');
    expect(card).not.toHaveAttribute('aria-labelledby');
    // The content would only repeat the label, so assistive technology is told to skip it.
    expect(card.querySelector('.jm-card__content')).toHaveAttribute('aria-hidden', 'true');
    expect(card.querySelector('.jm-visually-hidden:not(:empty)')).toBeNull();
  });

  it.each([1, 2, 3] as const)(
    'holds every word a card shows in its label at level %i (WCAG 2.5.3, Label in Name)',
    (level) => {
      const { container } = render(<GridLevel {...propsFor(level)} />);

      const cards = [...container.querySelectorAll<HTMLElement>('[data-entity="element"]')];
      expect(cards.length).toBeGreaterThan(0);
      for (const item of cards) {
        const label = item.getAttribute('aria-label') ?? '';
        expect(label, item.id).not.toBe('');
        expect(label, item.id).not.toMatch(/ ,/);
        const shown = item.querySelectorAll(
          '.jm-card__title, .jm-card__line, .jm-card__owner, .jm-card__status, .jm-card__findings',
        );
        for (const part of shown) {
          expect(label, item.id).toContain(part.textContent.trim());
        }
      }
    },
  );

  it('shows the type’s icon in grey, the title and the owner, as round 4 draws a card', () => {
    render(<GridLevel {...propsFor(1)} />);

    const card = byEntity(element('Take the first call'));
    const icon = card.querySelector('.jm-type-icon');
    expect(icon).toHaveAttribute('data-type', 'touchpoint');
    expect(icon).toHaveAttribute('aria-hidden', 'true');
    expect(card.querySelector('.jm-card__title')).toHaveTextContent('Take the first call');
    expect(card.querySelector('.jm-card__title')).toHaveClass('jm-clamp-1');
    expect(card.querySelector('.jm-card__owner')).toHaveTextContent(/^Care navigator$/);
    // Visible text: the title and the owner, no type word, no freshness.
    expect(card).toHaveTextContent(/^Take the first call\s*Care navigator$/);
    expect(card).not.toHaveTextContent('Verified');
  });

  it('gives each type its own icon, so the type never rests on colour', () => {
    const { container } = render(<GridLevel {...propsFor(1)} />);

    for (const item of Object.values(draft.elements)) {
      const icon = byEntity({ kind: 'element', elementId: item.id }).querySelector('.jm-type-icon');
      expect(icon).toHaveAttribute('data-type', item.type);
    }
    expect(container.querySelector('.jm-card__decision-mark, .jm-card__stale-dot')).toBeNull();
  });

  it('shows nothing for a missing owner at level 1, as the mock-up draws it', () => {
    const snapshot = withElement(draft, urgent.id, { ownerRole: undefined });
    render(<GridLevel {...propsFor(1, {}, snapshot)} />);

    const card = byEntity({ kind: 'element', elementId: urgent.id });
    expect(card.querySelector('.jm-card__owner')).toBeNull();
    // The audit counts it, though: a step without an owner is a finding.
    expect(card).toHaveAccessibleName('Decision: Decide how urgent it is, 1 finding');
  });

  it('marks findings with a red dot and the count, the one marker on a card', () => {
    const { container } = render(<GridLevel {...propsFor(1)} />);

    const marked = [...container.querySelectorAll<HTMLElement>('.jm-card__findings')];
    expect(marked.map((marker) => marker.closest('[data-entity]')?.id).sort()).toStrictEqual(
      [
        'Book transport to the clinic',
        'Decide if they are ready to go home',
        'Hand over to home care',
      ]
        .map((title) => entityDomId(element(title)))
        .sort(),
    );

    const two = byEntity(element('Decide if they are ready to go home')).querySelector(
      '.jm-card__findings',
    );
    // The count shows, with the rest of the content hidden from assistive technology; the name
    // says it in words.
    expect(two?.querySelector('.jm-card__findings-dot')).not.toBeNull();
    expect(two).toHaveTextContent(/^2$/);
    expect(two?.closest('[aria-hidden="true"]')).toHaveClass('jm-card__content');
    expect(byEntity(element('Decide if they are ready to go home'))).toHaveAccessibleName(
      /, 2 findings$/,
    );
    // No other marker: detail and investigation leave the collapsed card.
    expect(container.querySelector('.jm-detail-tag, .jm-investigation-tag')).toBeNull();
  });

  it('takes no findings without the records’ audit to count them', () => {
    const { container } = render(
      <GridLevel {...propsFor(1, { now: '2026-01-01T00:00:00.000Z' })} />,
    );
    // Earlier, the stale step was fresh: its finding goes, the other two stay.
    expect(container.querySelectorAll('.jm-card__findings')).toHaveLength(2);
    expect(
      byEntity({ kind: 'element', elementId: stale.id }).querySelector('.jm-card__findings'),
    ).toBeNull();
  });
});

describe('GridLevel cards at levels 2 and 3', () => {
  it('shows the icon, the title, the owner, when last verified and the links to other stages', () => {
    render(<GridLevel {...propsFor(2)} />);

    const card = byEntity(element('Ask for help'));
    expect(card.querySelector('.jm-type-icon')).toHaveAttribute('data-type', 'action');
    expect(card.querySelector('.jm-card__title')).toHaveClass('jm-clamp-2');
    expect(within(card).getByText('Older person')).toHaveClass('jm-card__owner');
    expect(within(card).getByText('Verified 12 days ago by you')).toBeInTheDocument();
    expect(within(card).getByText('2 links to other stages')).toBeInTheDocument();
    expect(card).not.toHaveTextContent('Agent:');
  });

  it('is named by its label, holding every word it shows in the order it reads', () => {
    render(<GridLevel {...propsFor(2)} />);

    const card = byEntity(element('Take the first call'));
    expect(card).toHaveAttribute('role', 'button');
    expect(card).toHaveAttribute(
      'aria-label',
      'Touchpoint: Take the first call, Verified 9 days ago by you, Care navigator',
    );
    expect(card).not.toHaveAttribute('aria-labelledby');
    expect(card).toHaveAccessibleName(
      'Touchpoint: Take the first call, Verified 9 days ago by you, Care navigator',
    );
    expect(byEntity({ kind: 'element', elementId: draftSummary.id })).toHaveAccessibleName(
      inOrder(
        'Agent task: Draft the call summary',
        ', Agent: Intake assistant · Assistive',
        ', Verified',
        ', Care navigator',
      ),
    );
    expect(byEntity(element('Ask for help'))).toHaveAccessibleName(
      'Action: Ask for help, Verified 12 days ago by you, 2 links to other stages, Older person',
    );
  });

  it('says "No owner", muted, when an element has none', () => {
    const snapshot = withElement(draft, urgent.id, { ownerRole: undefined });
    render(<GridLevel {...propsFor(2, {}, snapshot)} />);

    const card = byEntity({ kind: 'element', elementId: urgent.id });
    expect(within(card).getByText('No owner')).toHaveClass('jm-card__muted');
    expect(within(card).queryByText('Duty nurse')).not.toBeInTheDocument();
  });

  it('says "No owner" for an owner role that is only spaces', () => {
    const snapshot = withElement(draft, urgent.id, { ownerRole: '  ' });
    render(<GridLevel {...propsFor(2, {}, snapshot)} />);
    expect(
      within(byEntity(element('Decide how urgent it is'))).getByText('No owner'),
    ).toBeVisible();
  });

  it('says when last verified in grey; a stale step is a finding, not a warning of its own', () => {
    render(<GridLevel {...propsFor(2)} />);

    const card = byEntity({ kind: 'element', elementId: stale.id });
    expect(within(card).getByText('Verified 120 days ago by you')).toHaveClass('jm-card__muted');
    expect(card).not.toHaveTextContent('Not verified');
    expect(card).toHaveAccessibleName(/, 1 finding$/);
  });

  it('counts the links to elements in other stages, in or out', () => {
    render(<GridLevel {...propsFor(2)} />);

    // "Ask for help" has a link in from Stay well and one out to Cared for; its third link, to
    // "Take the first call", stays in the stage.
    expect(
      within(byEntity(element('Ask for help'))).getByText('2 links to other stages'),
    ).toBeInTheDocument();
    // "Decide how urgent it is" links out to "Check medicines at home" in Cared for only.
    expect(
      within(byEntity(element('Decide how urgent it is'))).getByText('1 link to another stage'),
    ).toBeInTheDocument();
    // Every link of "Draft the call summary" stays inside Access care.
    expect(byEntity({ kind: 'element', elementId: draftSummary.id })).not.toHaveTextContent(/link/);
  });

  it('shows the same card content at level 3 for the cards that are not expanded', () => {
    render(<GridLevel {...propsFor(3)} />);

    const card = byEntity(element('Ask for help'));
    expect(card).toHaveAttribute('role', 'button');
    expect(card.querySelector('.jm-card__content')).toHaveAttribute('aria-hidden', 'true');
    expect(card).toHaveAccessibleName(
      inOrder('Action: Ask for help', '2 links to other stages', 'Older person'),
    );
  });

  it('does not dim any card at level 2', () => {
    const { container } = render(<GridLevel {...propsFor(2)} />);
    expect(container.querySelector('.jm-card--dimmed')).toBeNull();
  });
});

describe('GridLevel status (VISUAL-CONTRACT 5.2)', () => {
  const dressedDraft = dressedJourney().draft;
  const cardOf = (title: string): HTMLElement =>
    byEntity({ kind: 'element', elementId: stepTitled(dressedWorkspace, FRAILTY_ID, title).id });

  it.each([1, 2] as const)('draws a live step with nothing added at level %i', (level) => {
    render(<GridLevel {...propsFor(level, {}, dressedDraft)} />);

    const card = cardOf(STEPS.firstCall);
    expect(card.querySelector('.jm-card__status')).toBeNull();
    expect(card.className).not.toMatch(/jm-card--status-|jm-card--dashed/);
  });

  it('outlines a proposed and a planned step dashed, with the word, and the date after Planned', () => {
    render(<GridLevel {...propsFor(1, {}, dressedDraft)} />);

    const planned = cardOf(STEPS.medicines);
    expect(planned).toHaveClass('jm-card--status-planned', 'jm-card--dashed');
    expect(planned.querySelector('.jm-card__status')).toHaveTextContent(/^Planned · Q1 2027$/);
    expect(planned).toHaveAccessibleName(/, Community pharmacist, Planned · Q1 2027$/);
    const proposed = cardOf(STEPS.rank);
    expect(proposed).toHaveClass('jm-card--status-proposed', 'jm-card--dashed');
    expect(proposed.querySelector('.jm-card__status')).toHaveTextContent(/^Proposed$/);
  });

  it('says built in grey and at risk in red, with no outline of their own', () => {
    render(<GridLevel {...propsFor(1, {}, dressedDraft)} />);

    const built = cardOf(STEPS.equipment);
    expect(built).toHaveClass('jm-card--status-built');
    expect(built).not.toHaveClass('jm-card--dashed');
    expect(built.querySelector('.jm-card__status')).toHaveTextContent(/^Built$/);
    expect(built.querySelector('.jm-card__status')).not.toHaveClass('jm-card__status--fix');
    const risk = cardOf(STEPS.sameDay);
    expect(risk).toHaveClass('jm-card--status-atRisk');
    expect(risk.querySelector('.jm-card__status')).toHaveTextContent(/^At risk$/);
    expect(risk.querySelector('.jm-card__status')).toHaveClass('jm-card__status--fix');
    // At risk is a finding too (VISUAL-CONTRACT 2.4).
    expect(risk).toHaveAccessibleName(/, At risk, 1 finding$/);
  });

  it('fades a retired step and strikes its title through, from the stylesheet', () => {
    render(<GridLevel {...propsFor(1, {}, dressedDraft)} />);

    const retired = cardOf(STEPS.transport);
    expect(retired).toHaveClass('jm-card--status-retired');
    expect(retired.querySelector('.jm-card__status')).toHaveTextContent(/^Retired$/);
    const css = cardCss.replaceAll(/\s+/g, ' ');
    expect(css).toContain(
      '.jm-card--status-retired .jm-card__frame, .jm-card--status-retired .jm-card__thumb, .jm-card--status-retired .jm-type-icon { opacity: 0.55; }',
    );
    expect(css).toContain(
      '.jm-card--status-retired .jm-card__title { text-decoration: line-through; }',
    );
    expect(css).toContain('.jm-card--dashed { border: 1.5px dashed var(--jm-color-grey-line); }');
    expect(css).toMatch(/\.jm-card__status--fix \{ color: var\(--jm-color-fix\); \}/);
  });
});

describe('GridLevel pictures (VISUAL-CONTRACT 5.2)', () => {
  const dressedDraft = dressedJourney().draft;

  it('puts a frame on a person lane’s card and a thumbnail on another, where the layout does', () => {
    const props = propsFor(1, {}, dressedDraft);
    const { container } = render(<GridLevel {...props} />);

    const pictured = props.layout.cards.filter((card) => card.picture !== undefined);
    expect(pictured.map((card) => card.picture?.kind)).toStrictEqual(['frame', 'thumb', 'frame']);
    for (const box of pictured) {
      const card = byEntity({ kind: 'element', elementId: box.elementId });
      const picture = box.picture;
      if (picture === undefined) throw new Error('Expected a picture.');
      if (picture.kind === 'frame') {
        const frame = card.querySelector<HTMLElement>('.jm-card__frame');
        expect(frame).toHaveStyle({ height: `${picture.rect.height}px` });
        expect(frame?.querySelector('.jm-picture')).toHaveAttribute('data-framing', 'frame');
      } else {
        const thumb = card.querySelector<HTMLElement>('.jm-card__thumb');
        // Inside the card's 1px border.
        expect(thumb).toHaveStyle({
          left: `${picture.rect.x - box.rect.x - 1}px`,
          top: `${picture.rect.y - box.rect.y - 1}px`,
          width: `${picture.rect.width}px`,
          height: `${picture.rect.height}px`,
        });
        expect(thumb?.querySelector('.jm-picture')).toHaveAttribute('data-framing', 'thumb');
      }
    }
    // Every picture on a card is decoration: the card reads its step.
    for (const picture of container.querySelectorAll('.jm-picture')) {
      expect(picture).toHaveAttribute('aria-hidden', 'true');
    }
  });

  it('starts the text of a card with a thumbnail as far after it as it is from the edge', () => {
    render(<GridLevel {...propsFor(1, {}, dressedDraft)} />);
    // At level 1 the thumbnail is 32px, 8px in: the text starts 8px after it, less the border.
    const checkIn = byEntity(element(STEPS.checkIn));
    expect(checkIn.querySelector<HTMLElement>('.jm-card__content')).toHaveStyle({
      paddingLeft: '47px',
    });
    // A card without one keeps the stylesheet's padding.
    const firstCall = byEntity(element(STEPS.firstCall));
    expect(firstCall.querySelector<HTMLElement>('.jm-card__content')?.style.paddingLeft).toBe('');
  });

  it('places no frame on the expanded card, which shows the picture in its body', () => {
    const layout = layoutGrid(dressedDraft, {
      metrics: LEVEL_METRICS[3],
      stageIds: [stageNamed('Stay well').id],
      expandedElementId: elementTitled(STEPS.routines).id,
    });
    render(
      <GridLevel
        {...propsFor(3, { layout, connectors: routeConnectors(layout, []) }, dressedDraft)}
      />,
    );

    const card = byEntity(element(STEPS.routines));
    expect(card).toHaveClass('jm-card--expanded');
    expect(card.querySelector('.jm-card__frame, .jm-card__thumb')).toBeNull();
  });
});

describe('GridLevel level 3', () => {
  it('expands the focus element’s card with a header and a body region holding expandedBody', () => {
    render(<GridLevel {...propsFor(3, { expandedBody: <p>Where the evidence goes</p> })} />);

    const card = byEntity({ kind: 'element', elementId: urgent.id });
    expect(card).toHaveClass('jm-card--expanded');
    // A button must not hold the focusable region, so the expanded card is a group.
    expect(card).toHaveAttribute('role', 'group');
    // A group takes its name from its label, not from its content, so the label stays.
    expect(card).toHaveAttribute('aria-label', 'Decision: Decide how urgent it is');
    expect(card).toHaveAccessibleName('Decision: Decide how urgent it is');

    const region = within(card).getByRole('region', { name: 'Details of Decide how urgent it is' });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(region).toHaveClass('jm-card__body');
    expect(within(region).getByText('Where the evidence goes')).toBeInTheDocument();

    // The header: title, type, owner and freshness, outside the body.
    const header = card.querySelector('.jm-card__header');
    if (!(header instanceof HTMLElement)) throw new Error('Expected a header in the card.');
    expect(region.contains(header)).toBe(false);
    expect(within(header).getByText('Decide how urgent it is')).toBeInTheDocument();
    expect(within(header).getByText('Decision')).toBeInTheDocument();
    expect(within(header).getByText('Duty nurse')).toBeInTheDocument();
    expect(within(header).getByText('Verified 28 days ago by you')).toBeInTheDocument();
  });

  it('draws expandedBody once, and only in the expanded card', () => {
    render(<GridLevel {...propsFor(3, { expandedBody: <p>Body text</p> })} />);

    expect(screen.getAllByText('Body text')).toHaveLength(1);
    expect(screen.getAllByRole('region')).toHaveLength(1);
  });

  it('leaves the region empty without expandedBody', () => {
    render(<GridLevel {...propsFor(3)} />);
    expect(screen.getByRole('region')).toBeEmptyDOMElement();
  });

  it('dims every card but the expanded one', () => {
    const { layout } = propsFor(3);
    const { container } = render(<GridLevel {...propsFor(3)} />);

    const dimmed = [...container.querySelectorAll<HTMLElement>('.jm-card--dimmed')];
    expect(dimmed).toHaveLength(layout.cards.length - 1);
    expect(byEntity({ kind: 'element', elementId: urgent.id })).not.toHaveClass('jm-card--dimmed');
    for (const card of layout.cards) {
      const item = byEntity({ kind: 'element', elementId: card.elementId });
      expect(dimmed.includes(item)).toBe(card.elementId !== urgent.id);
    }
  });

  it('draws expandedBody for no card when the layout expands none', () => {
    const noneExpanded = layoutFor(3, draft, false);
    const props = propsFor(3, {
      layout: noneExpanded,
      connectors: routeConnectors(noneExpanded, Object.values(draft.links)),
      expandedBody: <p>Body text</p>,
    });
    render(<GridLevel {...props} />);

    expect(screen.queryByText('Body text')).not.toBeInTheDocument();
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });
});

describe('GridLevel connectors', () => {
  it.each([1, 2, 3] as const)('draws one path for each connector at level %i', (level) => {
    const props = propsFor(level);
    const { container } = render(<GridLevel {...props} />);

    const paths = [...container.querySelectorAll('path.jm-connector')];
    expect(props.connectors.length).toBeGreaterThan(0);
    expect(paths).toHaveLength(props.connectors.length);
    props.connectors.forEach((connector, index) => {
      const path = paths[index];
      expect(path).toHaveClass('jm-connector', `jm-connector--${connector.kind}`);
      expect(path).toHaveAttribute(
        'd',
        connector.points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' '),
      );
      expect(path).toHaveAttribute('marker-end', 'url(#jm-connector-arrow)');
    });
  });

  it('draws all three kinds the seed has', () => {
    const { container } = render(<GridLevel {...propsFor(1)} />);

    for (const kind of ['flow', 'handoff', 'escalation']) {
      expect(container.querySelectorAll(`path.jm-connector--${kind}`).length).toBeGreaterThan(0);
    }
  });

  it('is hidden from assistive technology and has one arrowhead marker in defs', () => {
    const { container } = render(<GridLevel {...propsFor(1)} />);

    const layer = container.querySelector('svg.jm-connectors');
    const { layout } = propsFor(1);
    expect(layer).toHaveAttribute('aria-hidden', 'true');
    expect(layer).toHaveAttribute('width', String(layout.bounds.width));
    expect(layer).toHaveAttribute('height', String(layout.bounds.height));
    expect(layer).toHaveAttribute('viewBox', `0 0 ${layout.bounds.width} ${layout.bounds.height}`);
    expect(layer?.querySelectorAll('defs > marker')).toHaveLength(1);
    expect(layer?.querySelector('marker')).toHaveAttribute('id', 'jm-connector-arrow');
  });

  it('draws the lines grey at 1.25 px with small arrowheads, escalations dashed', () => {
    const { container } = render(<GridLevel {...propsFor(1)} />);

    const marker = container.querySelector('marker');
    expect(marker).toHaveAttribute('markerWidth', '6');
    expect(marker).toHaveAttribute('markerHeight', '6');
    expect(marker?.querySelector('path')).toHaveAttribute('d', 'M 0 0 L 10 5 L 0 10 Z');
    const css = readFileSync(resolve(import.meta.dirname, 'Connectors.css'), 'utf8').replaceAll(
      /\s+/g,
      ' ',
    );
    expect(css).toContain(
      '.jm-connector { fill: none; stroke: var(--jm-color-connector); stroke-width: 1.25px; }',
    );
    expect(css).toContain('.jm-connector--escalation { stroke-dasharray: 4 4; }');
    // Flow and handoff are solid: no pattern of their own.
    expect(css).not.toMatch(/\.jm-connector--(flow|handoff)/);
  });

  it('draws an empty layer when there are no connectors', () => {
    const { container } = render(<GridLevel {...propsFor(1, { connectors: [] })} />);
    expect(container.querySelectorAll('path.jm-connector')).toHaveLength(0);
    expect(container.querySelector('svg')).not.toBeNull();
  });
});

describe('GridLevel drop indicator and dragging', () => {
  it('draws a 2px accent line at (x, y - 1) when given a drop indicator', () => {
    const { container } = render(
      <GridLevel {...propsFor(2, { dropIndicator: { x: 112, y: 300, width: 376 } })} />,
    );

    const line = container.querySelector('.jm-drop-indicator');
    expect(line).toHaveAttribute('aria-hidden', 'true');
    expect(line).toHaveStyle({ left: '112px', top: '299px', width: '376px' });
  });

  it.each([undefined, null])('draws no line when the drop indicator is %s', (dropIndicator) => {
    const { container } = render(<GridLevel {...propsFor(2, { dropIndicator })} />);
    expect(container.querySelector('.jm-drop-indicator')).toBeNull();
  });

  it('marks the dragged card, and only that card', () => {
    const { container } = render(
      <GridLevel {...propsFor(2, { draggingElementId: draftSummary.id })} />,
    );

    const dragged = container.querySelectorAll('.jm-card--dragging');
    expect(dragged).toHaveLength(1);
    expect(dragged[0]).toBe(byEntity({ kind: 'element', elementId: draftSummary.id }));
    // The text stays: only the border and background change.
    expect(dragged[0]).toHaveTextContent('Draft the call summary');
  });

  it('marks no card when nothing is dragged', () => {
    const { container } = render(<GridLevel {...propsFor(2, { draggingElementId: null })} />);
    expect(container.querySelector('.jm-card--dragging')).toBeNull();
  });
});

describe('GridLevel idSuffix', () => {
  it.each([1, 2, 3] as const)(
    'adds the suffix to every id at level %i, markers included',
    (level) => {
      const props = propsFor(level, { idSuffix: '-out' });
      const { container } = render(<GridLevel {...props} />);

      const ids = [...container.querySelectorAll('[id]')].map((item) => item.id);
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) {
        expect(id.endsWith('-out')).toBe(true);
      }
      expect(ids).toContain('jm-connector-arrow-out');
      expect(ids).toContain(`jm-stage-${accessCare.id}-out`);
      expect(ids).toContain(`jm-element-${urgent.id}-out`);
      for (const path of container.querySelectorAll('path.jm-connector')) {
        expect(path).toHaveAttribute('marker-end', 'url(#jm-connector-arrow-out)');
      }
    },
  );

  it('keeps the two layers of a cross-fade apart', () => {
    const { container } = render(
      <>
        <GridLevel {...propsFor(1)} />
        <GridLevel {...propsFor(1, { idSuffix: '-out' })} />
      </>,
    );

    const ids = [...container.querySelectorAll('[id]')].map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('has no suffix by default', () => {
    render(<GridLevel {...propsFor(1)} />);
    expect(document.getElementById(`jm-stage-${accessCare.id}`)).not.toBeNull();
    expect(document.getElementById('jm-connector-arrow')).not.toBeNull();
  });
});

// Two canvases side by side each put their own prefix before every id (BRANCH-CONTRACT 6.5).
describe('GridLevel idPrefix', () => {
  it.each([1, 2, 3] as const)(
    'puts the prefix before every id at level %i, markers and their references included',
    (level) => {
      const props = propsFor(level, { idPrefix: 'branch-' });
      const { container } = render(<GridLevel {...props} />);

      const ids = [...container.querySelectorAll('[id]')].map((item) => item.id);
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) {
        expect(id.startsWith('branch-jm-')).toBe(true);
      }
      expect(ids).toContain('branch-jm-connector-arrow');
      expect(ids).toContain(`branch-jm-stage-${accessCare.id}`);
      expect(ids).toContain(`branch-jm-element-${urgent.id}`);
      for (const path of container.querySelectorAll('path.jm-connector')) {
        expect(path).toHaveAttribute('marker-end', 'url(#branch-jm-connector-arrow)');
      }
    },
  );

  it('prefixes the accent arrowhead and its references too, with a layer’s suffix after', () => {
    const props = propsFor(1, {
      idPrefix: 'official-',
      idSuffix: '-out',
      marks: { added: new Set(Object.keys(draft.links)), changed: new Set(), hovered: new Set() },
    });
    const { container } = render(<GridLevel {...props} />);

    expect(container.querySelector('#official-jm-connector-arrow-accent-out')).not.toBeNull();
    for (const path of container.querySelectorAll('path.jm-connector')) {
      expect(path).toHaveAttribute('marker-end', 'url(#official-jm-connector-arrow-accent-out)');
    }
  });

  it('keeps two canvases of the same journey apart', () => {
    const { container } = render(
      <>
        <GridLevel {...propsFor(1, { idPrefix: 'official-' })} />
        <GridLevel {...propsFor(1, { idPrefix: 'branch-' })} />
      </>,
    );

    const ids = [...container.querySelectorAll('[id]')].map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('puts the prefix before every id and every id reference on a dressed journey with a feeling row', () => {
    const props = propsFor(
      1,
      { idPrefix: 'branch-', onSelectStep: vi.fn() },
      dressedJourney().draft,
    );
    const { container } = render(<GridLevel {...props} />);

    // The feeling row is drawn, and its toolbar names its sentence: that id is checked too.
    expect(props.layout.feelingRow).toBeDefined();
    const sentence = screen
      .getByRole('toolbar', { name: 'Feeling' })
      .getAttribute('aria-describedby');

    const ids = [...container.querySelectorAll('[id]')].map((item) => item.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids).toContain(sentence);
    for (const id of ids) {
      expect(id.startsWith('branch-')).toBe(true);
    }

    const references = [
      ...container.querySelectorAll('[aria-describedby], [aria-labelledby], [aria-controls]'),
    ].flatMap((item) =>
      ['aria-describedby', 'aria-labelledby', 'aria-controls'].flatMap((name) =>
        (item.getAttribute(name) ?? '').split(/\s+/).filter((token) => token !== ''),
      ),
    );
    expect(references.length).toBeGreaterThan(0);
    expect(references).toContain(sentence);
    for (const reference of references) {
      expect(reference.startsWith('branch-')).toBe(true);
    }
  });

  it('has no prefix by default, so the ids are the contract’s', () => {
    const { container } = render(<GridLevel {...propsFor(1)} />);
    expect(document.getElementById(`jm-stage-${accessCare.id}`)).not.toBeNull();
    expect(document.getElementById(`jm-element-${urgent.id}`)).not.toBeNull();
    expect(document.getElementById('jm-connector-arrow')).not.toBeNull();
    for (const item of container.querySelectorAll('[id]')) {
      expect(item.id.startsWith('jm-')).toBe(true);
    }
  });
});

describe('GridLevel with a journey that has nothing in it', () => {
  const nothing = emptySnapshot(draft.journey);
  const stagesOnly: JourneySnapshot = {
    ...draft,
    journey: { ...draft.journey, laneIds: [] },
    lanes: {},
    elements: {},
    links: {},
  };
  const lanesOnly: JourneySnapshot = {
    ...draft,
    journey: { ...draft.journey, stageIds: [] },
    stages: {},
    elements: {},
    links: {},
    outcomes: {},
  };

  function layoutOf(level: 1 | 2 | 3, snapshot: JourneySnapshot): GridLevelProps {
    const layout = layoutGrid(snapshot, { metrics: LEVEL_METRICS[level] });
    return {
      level,
      layout,
      snapshot,
      records,
      connectors: routeConnectors(layout, Object.values(snapshot.links)),
      selection: null,
      now: SEED_NOW,
    };
  }

  it.each([1, 2, 3] as const)(
    'renders a journey with no stages and no lanes at level %i',
    (level) => {
      const props = layoutOf(level, nothing);
      const { container } = render(<GridLevel {...props} />);

      const metrics = LEVEL_METRICS[level];
      const grid = screen.getByRole('grid');
      // One lane header column and one header row, and no `repeat(0, …)`, which is not CSS.
      expect(grid.style.gridTemplateColumns).toBe(`${metrics.laneHeaderWidth}px`);
      expect(grid.style.gridTemplateRows).toBe(`${metrics.stageHeaderHeight}px`);
      expect(screen.getByRole('columnheader', { name: 'Lanes' })).toBeInTheDocument();
      expect(container.querySelectorAll('[data-entity]')).toHaveLength(0);
      expect(tabStops(container)).toHaveLength(0);
      expect(container.firstElementChild).toHaveStyle({
        width: `${metrics.laneHeaderWidth + metrics.gutter}px`,
        height: `${metrics.stageHeaderHeight + metrics.gutter}px`,
      });
    },
  );

  it('puts the first stage header in the tab order for stages and no lanes', () => {
    const props = layoutOf(1, stagesOnly);
    const { container } = render(<GridLevel {...props} />);

    expect(screen.getByRole('grid').style.gridTemplateRows).toBe('64px');
    expect(container.querySelectorAll('[data-entity="stage"]')).toHaveLength(5);
    expect(container.querySelectorAll('[data-entity="cell"]')).toHaveLength(0);
    expect(tabStops(container)).toStrictEqual([
      byEntity({ kind: 'stage', stageId: stageNamed('Stay well').id }),
    ]);
  });

  it('puts the first lane header in the tab order for lanes and no stages', () => {
    const props = layoutOf(1, lanesOnly);
    const { container } = render(<GridLevel {...props} />);

    expect(container.querySelectorAll('[data-entity="stage"]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-entity="lane"]')).toHaveLength(6);
    expect(tabStops(container)).toStrictEqual([
      byEntity({ kind: 'lane', laneId: laneNamed('Person').id }),
    ]);
  });

  it('draws a selected lane header in a grid with no stages', () => {
    const lane: LayoutEntity = { kind: 'lane', laneId: laneNamed('Data').id };
    const props = { ...layoutOf(1, lanesOnly), selection: lane };
    const { container } = render(<GridLevel {...props} />);

    expect(tabStops(container)).toStrictEqual([byEntity(lane)]);
  });
});

// --- A suggestion's preview (MCP contract 8.4) ------------------------------------------------

describe('GridLevel marks', () => {
  const firstCall = elementTitled('Take the first call');
  const askForHelp = elementTitled('Ask for help');
  const support = laneNamed('Support');
  const frontstage = laneNamed('Frontstage');
  // Two links that stay inside Access care, so every level from 1 to 3 draws them.
  const [inStage, otherLink] = Object.values(draft.links).filter(
    (link) =>
      draft.elements[link.from]?.stageId === accessCare.id &&
      draft.elements[link.to]?.stageId === accessCare.id,
  );
  if (inStage === undefined || otherLink === undefined) {
    throw new Error('Expected two links inside Access care.');
  }

  const marks = {
    added: new Set([firstCall.id, accessCare.id, support.id, inStage.id]),
    changed: new Set([urgent.id, stale.id, frontstage.id, firstCall.id]),
    hovered: new Set([urgent.id, askForHelp.id, accessCare.id, otherLink.id]),
  };

  const card = (item: Element, suffix = ''): HTMLElement =>
    byEntity({ kind: 'element', elementId: item.id }, suffix);
  const stageHeader = (): HTMLElement => byEntity({ kind: 'stage', stageId: accessCare.id });
  const laneHeader = (lane: Lane): HTMLElement => byEntity({ kind: 'lane', laneId: lane.id });
  const pathOf = (
    container: HTMLElement,
    props: GridLevelProps,
    linkId: Id,
  ): SVGElement | undefined =>
    container.querySelectorAll<SVGElement>('path.jm-connector')[
      props.connectors.findIndex((connector) => connector.linkId === linkId)
    ];

  it.each([1, 2, 3] as const)(
    'marks the cards, headers and connectors the sets name at level %i',
    (level) => {
      const props = propsFor(level, { marks });
      const { container } = render(<GridLevel {...props} />);

      // Added, and added wins when an id is in both sets.
      expect(card(firstCall)).toHaveAttribute('data-mark', 'added');
      expect(card(firstCall)).not.toHaveAttribute('data-hovered');
      expect(stageHeader()).toHaveAttribute('data-mark', 'added');
      expect(stageHeader()).toHaveAttribute('data-hovered', 'true');
      expect(laneHeader(support)).toHaveAttribute('data-mark', 'added');
      // Changed, and hovered on its own or with a mark.
      expect(card(urgent)).toHaveAttribute('data-mark', 'changed');
      expect(card(urgent)).toHaveAttribute('data-hovered', 'true');
      expect(card(stale)).toHaveAttribute('data-mark', 'changed');
      expect(laneHeader(frontstage)).toHaveAttribute('data-mark', 'changed');
      expect(card(askForHelp)).not.toHaveAttribute('data-mark');
      expect(card(askForHelp)).toHaveAttribute('data-hovered', 'true');
      // Nothing else is marked.
      expect(card(draftSummary)).not.toHaveAttribute('data-mark');
      expect(card(draftSummary)).not.toHaveAttribute('data-hovered');
      expect(laneHeader(laneNamed('Person'))).not.toHaveAttribute('data-mark');
      expect(container.querySelector('.jm-cell[data-mark], .jm-cell[data-hovered]')).toBeNull();

      // Connectors, by link id: the added one and the hovered one take the accent arrowhead.
      const added = pathOf(container, props, inStage.id);
      expect(added).toHaveAttribute('data-mark', 'added');
      expect(added).toHaveAttribute('marker-end', 'url(#jm-connector-arrow-accent)');
      const hovered = pathOf(container, props, otherLink.id);
      expect(hovered).toHaveAttribute('data-hovered', 'true');
      expect(hovered).not.toHaveAttribute('data-mark');
      expect(hovered).toHaveAttribute('marker-end', 'url(#jm-connector-arrow-accent)');
      const plain = [...container.querySelectorAll('path.jm-connector')].filter(
        (item) => item !== added && item !== hovered,
      );
      for (const item of plain) {
        expect(item).not.toHaveAttribute('data-mark');
        expect(item).not.toHaveAttribute('data-hovered');
        expect(item).toHaveAttribute('marker-end', 'url(#jm-connector-arrow)');
      }
      const markers = container.querySelectorAll('defs > marker');
      expect([...markers].map((marker) => marker.id)).toStrictEqual([
        'jm-connector-arrow',
        'jm-connector-arrow-accent',
      ]);
      expect(markers[1]).toHaveClass('jm-connector-arrow--accent');
    },
  );

  it('marks the fading layer of a cross-fade too, under its own ids', () => {
    const { container } = render(<GridLevel {...propsFor(1, { marks, idSuffix: '-out' })} />);
    expect(card(firstCall, '-out')).toHaveAttribute('data-mark', 'added');
    expect(card(urgent, '-out')).toHaveAttribute('data-hovered', 'true');
    expect(container.querySelector('#jm-connector-arrow-accent-out')).not.toBeNull();
  });

  it('marks nothing by default, and keeps a single arrowhead', () => {
    const { container } = render(<GridLevel {...propsFor(1)} />);
    expect(container.querySelector('[data-mark], [data-hovered]')).toBeNull();
    expect(container.querySelector('.jm-review-tag')).toBeNull();
    expect(container.querySelectorAll('defs > marker')).toHaveLength(1);
  });

  it('names a marked compact card with its mark after its other words', () => {
    render(<GridLevel {...propsFor(1, { marks })} />);

    expect(card(firstCall)).toHaveAccessibleName(
      'Touchpoint: Take the first call, Care navigator, suggested',
    );
    expect(card(urgent)).toHaveAccessibleName(
      'Decision: Decide how urgent it is, Duty nurse, changed by the suggestion',
    );
    expect(card(stale)).toHaveAccessibleName(
      'Action: Book transport to the clinic, Transport coordinator, 1 finding, changed by the suggestion',
    );
    // Hovered alone adds nothing to the name.
    expect(card(askForHelp)).toHaveAccessibleName('Action: Ask for help, Older person');
  });

  it('ends a full card name with its mark, so the name still starts with its type and title', () => {
    render(<GridLevel {...propsFor(2, { marks })} />);

    expect(card(firstCall)).toHaveAttribute(
      'aria-label',
      'Touchpoint: Take the first call, Verified 9 days ago by you, Care navigator, suggested',
    );
    expect(card(firstCall)).toHaveAccessibleName(
      'Touchpoint: Take the first call, Verified 9 days ago by you, Care navigator, suggested',
    );
    expect(card(stale)).toHaveAccessibleName(
      /^Action: Book transport to the clinic, .*, 1 finding, changed by the suggestion$/,
    );
    expect(card(askForHelp)).toHaveAccessibleName(/, Older person$/);
    // The words are read, not shown.
    expect(card(firstCall)).not.toHaveTextContent('suggested');
  });

  it('names the expanded card at level 3 with its mark', () => {
    render(<GridLevel {...propsFor(3, { marks })} />);

    expect(card(urgent)).toHaveAttribute('role', 'group');
    expect(card(urgent)).toHaveAccessibleName(
      'Decision: Decide how urgent it is, changed by the suggestion',
    );
    expect(card(urgent).querySelector(':scope > .jm-review-tag')).not.toBeNull();
  });

  it('names marked stage and lane headers with their mark', () => {
    render(<GridLevel {...propsFor(1, { marks })} />);

    expect(stageHeader()).toHaveAccessibleName('Access care, suggested');
    expect(laneHeader(support)).toHaveAccessibleName('Support, suggested');
    expect(laneHeader(frontstage)).toHaveAccessibleName('Frontstage, changed by the suggestion');
    expect(laneHeader(laneNamed('Person'))).toHaveAccessibleName('Person');
    expect(byEntity({ kind: 'stage', stageId: stageNamed('Stay well').id })).toHaveAccessibleName(
      'Stay well',
    );
  });

  it('shows a "New" or "Changed" tag, as decoration, inside each marked item only', () => {
    const { container } = render(<GridLevel {...propsFor(1, { marks })} />);

    const tagOf = (item: HTMLElement): HTMLElement | null =>
      item.querySelector<HTMLElement>(':scope > .jm-review-tag');
    // The stylesheet draws the word from data-word, so it is no text of the labelled card.
    const wordOf = (tag: HTMLElement | null): string | null | undefined =>
      tag?.querySelector('.jm-review-tag__word')?.getAttribute('data-word');
    const added = tagOf(card(firstCall));
    expect(added).toHaveClass('jm-review-tag--added');
    expect(wordOf(added)).toBe('New');
    expect(added).toHaveTextContent(/^$/);
    expect(added).toHaveAttribute('aria-hidden', 'true');
    expect(card(firstCall)).toHaveTextContent(/^Take the first call\s*Care navigator$/);
    const changed = tagOf(card(urgent));
    expect(changed).toHaveClass('jm-review-tag--changed');
    expect(wordOf(changed)).toBe('Changed');
    expect(changed?.querySelector('.jm-review-tag__dot')).not.toBeNull();
    expect(changed).toHaveAttribute('aria-hidden', 'true');
    expect(wordOf(tagOf(stageHeader()))).toBe('New');
    expect(wordOf(tagOf(laneHeader(frontstage)))).toBe('Changed');
    // Hovered alone shows the ring, not a tag.
    expect(tagOf(card(askForHelp))).toBeNull();
    // Exactly one tag in each item with a mark, and none anywhere else.
    const markedItems = [...container.querySelectorAll('[data-entity][data-mark]')];
    expect(markedItems).toHaveLength(6);
    expect(container.querySelectorAll('.jm-review-tag')).toHaveLength(markedItems.length);
    for (const item of markedItems) {
      expect(item.querySelectorAll(':scope > .jm-review-tag')).toHaveLength(1);
    }
  });

  it.each([1, 2, 3] as const)(
    'keeps every box where the level %i layout puts it, marked or not',
    (level) => {
      const boxes = (container: HTMLElement): [string, string | null][] =>
        [...container.querySelectorAll<HTMLElement>('.jm-level, .jm-grid, [data-entity]')].map(
          (item) => [item.id || item.className, item.getAttribute('style')],
        );
      const plain = render(<GridLevel {...propsFor(level)} />);
      const before = boxes(plain.container);
      plain.unmount();
      render(<GridLevel {...propsFor(level, { marks })} />);
      const after = boxes(document.body);

      expect(before.length).toBeGreaterThan(10);
      expect(after).toStrictEqual(before);
      // The marked card among them still has the layout's own box.
      const { layout } = propsFor(level);
      const box = layout.cards.find((item) => item.elementId === firstCall.id);
      const cell = layout.cells.find(
        (item) => item.stageId === box?.stageId && item.laneId === box.laneId,
      );
      if (box === undefined || cell === undefined) throw new Error('Expected the card box.');
      expect(card(firstCall)).toHaveAttribute('data-mark', 'added');
      expect(card(firstCall)).toHaveStyle({
        left: `${box.rect.x - cell.rect.x}px`,
        top: `${box.rect.y - cell.rect.y}px`,
        width: `${box.rect.width}px`,
        height: `${box.rect.height}px`,
      });
    },
  );
});

describe('GridLevel read-only', () => {
  it('says so on the grid with aria-readonly, and not by default', () => {
    const { rerender } = render(<GridLevel {...propsFor(1, { readOnly: true })} />);
    expect(screen.getByRole('grid')).toHaveAttribute('aria-readonly', 'true');

    rerender(<GridLevel {...propsFor(1)} />);
    expect(screen.getByRole('grid')).not.toHaveAttribute('aria-readonly');
  });
});

// A branch's overlay (BRANCH-CONTRACT 2.5 and 6.4), drawn on a display built by hand: "Take the
// first call" has moved from the frontstage to the person's lane, after "Ask for help", and its
// ghost stands where it was. The overlay's own marks are removed, moved and ghost; added and
// changed read in the branch's words when the context says so.
describe('GridLevel overlay marks', () => {
  const askForHelp = elementTitled('Ask for help');
  const firstCall = elementTitled('Take the first call');
  const person = laneNamed('Person');
  const frontstage = laneNamed('Frontstage');
  const support = laneNamed('Support');
  const dataLane = laneNamed('Data');
  const GHOST: Id = '0000000000GHST0000000000G1';

  function linkBetween(from: Element, to: Element): Id {
    const found = Object.values(draft.links).find(
      (link) => link.from === from.id && link.to === to.id,
    );
    if (found === undefined) throw new Error(`Expected a link from ${from.title} to ${to.title}.`);
    return found.id;
  }
  // Links inside Access care, so every level from 1 to 3 draws them.
  const removedLink = linkBetween(urgent, stale);
  const addedLink = linkBetween(firstCall, draftSummary);
  const changedLink = linkBetween(draftSummary, urgent);

  const display: JourneySnapshot = {
    ...draft,
    elements: {
      ...draft.elements,
      [firstCall.id]: { ...firstCall, laneId: person.id, slot: 1 },
      [GHOST]: {
        id: GHOST,
        stageId: accessCare.id,
        laneId: frontstage.id,
        slot: 0,
        type: firstCall.type,
        title: firstCall.title,
        freshness: firstCall.freshness,
      },
    },
  };

  const overlay: CanvasMarks = {
    added: new Set([draftSummary.id, addedLink]),
    changed: new Set([urgent.id, changedLink]),
    hovered: new Set(),
    removed: new Set([stale.id, support.id, removedLink]),
    moved: new Set([firstCall.id, dataLane.id]),
    ghosts: new Map([[GHOST, firstCall.id]]),
  };

  const ADDED: Record<MarksContext, string> = {
    suggestion: ', suggested',
    branch: ', added in this branch',
    proposal: ', added by the proposal',
    version: ', added in this version',
  };
  const CHANGED: Record<MarksContext, string> = {
    suggestion: ', changed by the suggestion',
    branch: ', changed in this branch',
    proposal: ', changed by the proposal',
    version: ', changed in this version',
  };
  const CONTEXTS = ['suggestion', 'branch', 'proposal', 'version'] as const;
  const LEVELS_AND_CONTEXTS = ([1, 2, 3] as const).flatMap((level) =>
    CONTEXTS.map((context) => [level, context] as const),
  );

  function overlayProps(
    level: 1 | 2 | 3,
    overrides: Partial<GridLevelProps> = {},
    marks: CanvasMarks = overlay,
  ): GridLevelProps {
    return propsFor(level, { marks, ...overrides }, display);
  }
  const card = (id: Id): HTMLElement => byEntity({ kind: 'element', elementId: id });
  const stageHeader = (): HTMLElement => byEntity({ kind: 'stage', stageId: accessCare.id });
  const laneHeader = (lane: Lane): HTMLElement => byEntity({ kind: 'lane', laneId: lane.id });
  const tagOf = (item: HTMLElement): HTMLElement | null =>
    item.querySelector<HTMLElement>(':scope > .jm-review-tag');
  const wordOf = (item: HTMLElement): string | null | undefined =>
    tagOf(item)?.querySelector('.jm-review-tag__word')?.getAttribute('data-word');
  const pathOf = (
    container: HTMLElement,
    props: GridLevelProps,
    linkId: Id,
  ): SVGElement | undefined =>
    container.querySelectorAll<SVGElement>('path.jm-connector')[
      props.connectors.findIndex((connector) => connector.linkId === linkId)
    ];

  describe.each([1, 2, 3] as const)('at level %i', (level) => {
    it('marks each card with its mark and its tag', () => {
      render(<GridLevel {...overlayProps(level)} />);

      const expected: [Id, string, string][] = [
        [stale.id, 'removed', 'Removed'],
        [firstCall.id, 'moved', 'Moved'],
        [GHOST, 'ghost', 'Was here'],
        [draftSummary.id, 'added', 'New'],
        [urgent.id, 'changed', 'Changed'],
      ];
      for (const [id, mark, word] of expected) {
        expect(card(id)).toHaveAttribute('data-mark', mark);
        expect(tagOf(card(id))).toHaveClass(`jm-review-tag--${mark}`);
        expect(tagOf(card(id))).toHaveAttribute('aria-hidden', 'true');
        expect(wordOf(card(id))).toBe(word);
      }
      expect(card(askForHelp.id)).not.toHaveAttribute('data-mark');
      expect(tagOf(card(askForHelp.id))).toBeNull();
    });

    it('marks removed and moved stage headers', () => {
      const removed = render(
        <GridLevel
          {...overlayProps(level, {}, { ...overlay, removed: new Set([accessCare.id]) })}
        />,
      );
      expect(stageHeader()).toHaveAttribute('data-mark', 'removed');
      expect(stageHeader()).toHaveAccessibleName('Access care, removed');
      expect(wordOf(stageHeader())).toBe('Removed');
      removed.unmount();

      render(
        <GridLevel {...overlayProps(level, {}, { ...overlay, moved: new Set([accessCare.id]) })} />,
      );
      expect(stageHeader()).toHaveAttribute('data-mark', 'moved');
      expect(stageHeader()).toHaveAccessibleName('Access care, moved');
      expect(wordOf(stageHeader())).toBe('Moved');
    });

    it('marks removed and moved lane headers', () => {
      render(<GridLevel {...overlayProps(level)} />);

      expect(laneHeader(support)).toHaveAttribute('data-mark', 'removed');
      expect(laneHeader(support)).toHaveAccessibleName('Support, removed');
      expect(wordOf(laneHeader(support))).toBe('Removed');
      expect(laneHeader(dataLane)).toHaveAttribute('data-mark', 'moved');
      expect(laneHeader(dataLane)).toHaveAccessibleName('Data, moved');
      expect(wordOf(laneHeader(dataLane))).toBe('Moved');
      expect(laneHeader(person)).not.toHaveAttribute('data-mark');
    });

    it('draws a removed link marked, with the grey arrowhead, and an added one in the accent', () => {
      const props = overlayProps(level);
      const { container } = render(<GridLevel {...props} />);

      const removed = pathOf(container, props, removedLink);
      expect(removed).toHaveAttribute('data-mark', 'removed');
      expect(removed).toHaveAttribute('marker-end', 'url(#jm-connector-arrow)');
      const added = pathOf(container, props, addedLink);
      expect(added).toHaveAttribute('data-mark', 'added');
      expect(added).toHaveAttribute('marker-end', 'url(#jm-connector-arrow-accent)');
      const changed = pathOf(container, props, changedLink);
      expect(changed).toHaveAttribute('data-mark', 'changed');
      expect(changed).toHaveAttribute('marker-end', 'url(#jm-connector-arrow)');
    });

    it('keeps the ghost out of the tab order, even when it is selected', () => {
      const ghost: LayoutEntity = { kind: 'element', elementId: GHOST };
      const { container, rerender } = render(<GridLevel {...overlayProps(level)} />);
      expect(card(GHOST)).toHaveAttribute('tabindex', '-1');

      rerender(<GridLevel {...overlayProps(level, { selection: ghost })} />);
      // Selected, and marked so, but the tab stop goes where it goes with nothing selected.
      expect(card(GHOST)).toHaveAttribute('aria-current', 'true');
      expect(card(GHOST)).toHaveClass('jm-selected');
      expect(card(GHOST)).toHaveAttribute('tabindex', '-1');
      const firstStage = layoutFor(level, display).stages[0]?.stageId ?? '';
      expect(tabStops(container)).toStrictEqual([byEntity({ kind: 'stage', stageId: firstStage })]);

      // The moved element itself is an ordinary item: selected, it is the tab stop.
      rerender(
        <GridLevel
          {...overlayProps(level, { selection: { kind: 'element', elementId: firstCall.id } })}
        />,
      );
      expect(tabStops(container)).toStrictEqual([card(firstCall.id)]);
    });

    it('shows the ghost’s title alone', () => {
      render(<GridLevel {...overlayProps(level)} />);

      expect(card(GHOST)).toHaveTextContent(/^Take the first call(, moved from here)?$/);
      expect(card(GHOST)).not.toHaveTextContent('Touchpoint');
      expect(card(GHOST)).not.toHaveTextContent('Care navigator');
      expect(card(GHOST)).not.toHaveTextContent(/Verified/);
      expect(card(GHOST)).not.toHaveClass('jm-card--stale');
    });
  });

  describe.each(LEVELS_AND_CONTEXTS)('names at level %i for a %s', (level, context) => {
    it('ends each card’s name with its mark’s words', () => {
      render(<GridLevel {...overlayProps(level, { marksContext: context })} />);

      // A ghost is named for its title and the place, in either context.
      expect(card(GHOST)).toHaveAccessibleName('Take the first call, moved from here');
      if (level === 1) {
        expect(card(stale.id)).toHaveAccessibleName(
          'Action: Book transport to the clinic, Transport coordinator, 1 finding, removed',
        );
        expect(card(firstCall.id)).toHaveAccessibleName(
          'Touchpoint: Take the first call, Care navigator, moved',
        );
        expect(card(draftSummary.id)).toHaveAccessibleName(
          `Agent task: Draft the call summary, Care navigator${ADDED[context]}`,
        );
        expect(card(urgent.id)).toHaveAccessibleName(
          `Decision: Decide how urgent it is, Duty nurse${CHANGED[context]}`,
        );
        expect(card(askForHelp.id)).toHaveAccessibleName('Action: Ask for help, Older person');
        return;
      }
      // Levels 2 and 3: named by content, the type and title first and the mark last.
      expect(card(stale.id)).toHaveAccessibleName(
        /^Action: Book transport to the clinic, .*, 1 finding, removed$/,
      );
      expect(card(firstCall.id)).toHaveAccessibleName(
        /^Touchpoint: Take the first call, .*, moved$/,
      );
      expect(card(draftSummary.id)).toHaveAccessibleName(
        new RegExp(`^Agent task: Draft the call summary, .*${ADDED[context]}$`),
      );
      expect(card(askForHelp.id)).not.toHaveAccessibleName(/(suggested|branch|removed|moved)/);
      expect(card(GHOST)).toHaveAttribute('aria-label', 'Take the first call, moved from here');
      expect(card(GHOST)).not.toHaveTextContent('moved from here');
      // The expanded card at level 3 is a group named by its label.
      expect(card(urgent.id)).toHaveAccessibleName(
        level === 3
          ? `Decision: Decide how urgent it is${CHANGED[context]}`
          : new RegExp(`^Decision: Decide how urgent it is, .*${CHANGED[context]}$`),
      );
    });

    it('ends added and changed headers’ names with the context’s words', () => {
      const marks: CanvasMarks = {
        ...overlay,
        added: new Set([person.id]),
        changed: new Set([frontstage.id, accessCare.id]),
      };
      render(<GridLevel {...overlayProps(level, { marksContext: context }, marks)} />);

      expect(laneHeader(person)).toHaveAccessibleName(`Person${ADDED[context]}`);
      expect(laneHeader(frontstage)).toHaveAccessibleName(`Frontstage${CHANGED[context]}`);
      expect(stageHeader()).toHaveAccessibleName(`Access care${CHANGED[context]}`);
      // Removed and moved read the same in both.
      expect(laneHeader(support)).toHaveAccessibleName('Support, removed');
      expect(laneHeader(dataLane)).toHaveAccessibleName('Data, moved');
    });
  });

  it('names an expanded ghost at level 3 for its title and the place', () => {
    const layout = layoutGrid(display, {
      metrics: LEVEL_METRICS[3],
      stageIds: [accessCare.id],
      expandedElementId: GHOST,
    });
    render(
      <GridLevel
        {...overlayProps(3, {
          layout,
          connectors: routeConnectors(layout, Object.values(display.links)),
          expandedBody: <p>Body</p>,
          marksContext: 'branch',
        })}
      />,
    );

    expect(card(GHOST)).toHaveAttribute('role', 'group');
    expect(card(GHOST)).toHaveAttribute('data-mark', 'ghost');
    expect(card(GHOST)).toHaveAttribute('tabindex', '-1');
    expect(card(GHOST)).toHaveAccessibleName('Take the first call, moved from here');
    expect(wordOf(card(GHOST))).toBe('Was here');
    expect(card(GHOST).querySelector('.jm-card__header')).toHaveTextContent(
      /^Take the first call$/,
    );
  });

  it('keeps an expanded ghost’s body out of the tab order too, and no other card’s', () => {
    const ghostLayout = layoutGrid(display, {
      metrics: LEVEL_METRICS[3],
      stageIds: [accessCare.id],
      expandedElementId: GHOST,
    });
    const { rerender } = render(
      <GridLevel
        {...overlayProps(3, {
          layout: ghostLayout,
          connectors: routeConnectors(ghostLayout, Object.values(display.links)),
          expandedBody: <p>Body</p>,
          selection: { kind: 'element', elementId: GHOST },
        })}
      />,
    );
    const body = within(card(GHOST)).getByRole('region', {
      name: 'Details of Take the first call',
    });
    expect(body).toHaveAttribute('tabindex', '-1');
    // Nothing inside the ghost is a tab stop.
    expect(card(GHOST).querySelectorAll('[tabindex="0"]')).toHaveLength(0);

    // An expanded card that isn't a ghost keeps its body in the tab order, marked or not.
    rerender(<GridLevel {...overlayProps(3, { expandedBody: <p>Body</p> })} />);
    expect(
      within(card(urgent.id)).getByRole('region', { name: 'Details of Decide how urgent it is' }),
    ).toHaveAttribute('tabindex', '0');
  });

  it('applies the precedence added, removed, moved, changed, and keeps a ghost a ghost', () => {
    const marks: CanvasMarks = {
      added: new Set([draftSummary.id, GHOST, support.id, addedLink]),
      changed: new Set([draftSummary.id, stale.id, firstCall.id, urgent.id, support.id]),
      hovered: new Set(),
      removed: new Set([
        draftSummary.id,
        stale.id,
        support.id,
        dataLane.id,
        addedLink,
        removedLink,
      ]),
      moved: new Set([draftSummary.id, stale.id, firstCall.id, dataLane.id]),
      ghosts: new Map([[GHOST, firstCall.id]]),
    };
    const props = overlayProps(1, { marksContext: 'branch' }, marks);
    const { container } = render(<GridLevel {...props} />);

    // Cards.
    expect(card(draftSummary.id)).toHaveAttribute('data-mark', 'added');
    expect(card(stale.id)).toHaveAttribute('data-mark', 'removed');
    expect(card(firstCall.id)).toHaveAttribute('data-mark', 'moved');
    expect(card(urgent.id)).toHaveAttribute('data-mark', 'changed');
    expect(card(GHOST)).toHaveAttribute('data-mark', 'ghost');
    expect(card(GHOST)).toHaveAccessibleName('Take the first call, moved from here');
    // Headers.
    expect(laneHeader(support)).toHaveAttribute('data-mark', 'added');
    expect(laneHeader(support)).toHaveAccessibleName('Support, added in this branch');
    expect(laneHeader(dataLane)).toHaveAttribute('data-mark', 'removed');
    // Connectors.
    expect(pathOf(container, props, addedLink)).toHaveAttribute('data-mark', 'added');
    expect(pathOf(container, props, removedLink)).toHaveAttribute('data-mark', 'removed');
    // One tag in each marked item, the winning mark's.
    expect(container.querySelectorAll('.jm-review-tag')).toHaveLength(
      container.querySelectorAll('[data-entity][data-mark]').length,
    );
    expect(wordOf(card(stale.id))).toBe('Removed');
  });

  it.each([1, 2, 3] as const)('keeps every box where the level %i layout puts it', (level) => {
    const boxes = (root: ParentNode): [string, string | null][] =>
      [...root.querySelectorAll<HTMLElement>('.jm-level, .jm-grid, [data-entity]')].map((item) => [
        item.id || item.className,
        item.getAttribute('style'),
      ]);
    const plain = render(<GridLevel {...propsFor(level, {}, display)} />);
    const before = boxes(plain.container);
    plain.unmount();
    const marked = render(<GridLevel {...overlayProps(level, { marksContext: 'branch' })} />);

    expect(before.length).toBeGreaterThan(10);
    expect(boxes(marked.container)).toStrictEqual(before);
  });
});

// The investigation markers (DECISION-CONTRACT 6.6): a small "Investigating" marker on the cards
// of the elements under investigation, on the plain grid only.
describe('GridLevel investigations', () => {
  const askForHelp = elementTitled('Ask for help');
  const investigations: ReadonlySet<Id> = new Set([urgent.id, stale.id]);
  const card = (item: Element): HTMLElement => byEntity({ kind: 'element', elementId: item.id });
  const markerOf = (item: Element): HTMLElement | null =>
    card(item).querySelector<HTMLElement>(':scope > .jm-investigation-tag');
  const wordOf = (marker: HTMLElement | null): string | null | undefined =>
    marker?.querySelector('.jm-investigation-tag__word')?.getAttribute('data-word');
  /** Every box the level draws, as the inline styles say. */
  const boxes = (root: ParentNode): [string, string | null][] =>
    [...root.querySelectorAll<HTMLElement>('.jm-level, .jm-grid, [data-entity]')].map((item) => [
      item.id || item.className,
      item.getAttribute('style'),
    ]);

  it.each([1, 2] as const)(
    'says so in the names of the cards named, and draws no marker on a collapsed card, at level %i',
    (level) => {
      const { container } = render(<GridLevel {...propsFor(level, { investigations })} />);

      const shown = level === 1 ? [urgent, stale] : [urgent, stale];
      for (const item of shown) {
        expect(card(item)).toHaveClass('jm-card--investigating');
        expect(card(item)).toHaveAccessibleName(/, under investigation$/);
      }
      // One marker on a collapsed card, its findings (VISUAL-CONTRACT 5.2): the investigation's
      // marker waits for the expanded card and the side panel's Investigations.
      expect(container.querySelector('.jm-investigation-tag')).toBeNull();
      expect(card(askForHelp)).not.toHaveClass('jm-card--investigating');
      expect(card(askForHelp)).not.toHaveAccessibleName(/investigation/);
    },
  );

  it('ends the name of a compact card with ", under investigation", after its other words', () => {
    render(<GridLevel {...propsFor(1, { investigations })} />);

    expect(card(urgent)).toHaveAccessibleName(
      'Decision: Decide how urgent it is, Duty nurse, under investigation',
    );
    expect(card(stale)).toHaveAccessibleName(
      'Action: Book transport to the clinic, Transport coordinator, 1 finding, under investigation',
    );
    expect(card(askForHelp)).toHaveAccessibleName('Action: Ask for help, Older person');
    // The words are read, not shown.
    expect(card(urgent)).not.toHaveTextContent('investigation');
  });

  it('ends the name of a full card with it, after every other word', () => {
    render(<GridLevel {...propsFor(2, { investigations })} />);

    expect(card(urgent)).toHaveAccessibleName(
      /^Decision: Decide how urgent it is, .*, Duty nurse, under investigation$/,
    );
    expect(card(askForHelp)).toHaveAccessibleName(/, Older person$/);
  });

  it('marks the expanded card at level 3, and names it, as the place the marker moved to', () => {
    render(<GridLevel {...propsFor(3, { investigations })} />);

    expect(card(urgent)).toHaveAttribute('role', 'group');
    expect(card(urgent)).toHaveAccessibleName(
      'Decision: Decide how urgent it is, under investigation',
    );
    const marker = markerOf(urgent);
    expect(wordOf(marker)).toBe('Investigating');
    expect(marker?.querySelector('.jm-investigation-tag__ring')).not.toBeNull();
    expect(marker).toHaveAttribute('aria-hidden', 'true');
    // The stylesheet draws the word from data-word, so the marker holds no text.
    expect(marker).toHaveTextContent(/^$/);
    expect(card(urgent)).toHaveClass('jm-card--investigating');
    // The other cards, dimmed, carry it in their names alone.
    expect(markerOf(stale)).toBeNull();
    expect(card(stale)).toHaveClass('jm-card--dimmed', 'jm-card--investigating');
  });

  it('draws no marker and says nothing by default, for an empty set, or for ids the journey does not hold', () => {
    const { container, rerender } = render(<GridLevel {...propsFor(3)} />);
    expect(container.querySelector('.jm-investigation-tag, .jm-card--investigating')).toBeNull();
    expect(card(urgent)).toHaveAccessibleName('Decision: Decide how urgent it is');

    rerender(<GridLevel {...propsFor(3, { investigations: new Set() })} />);
    expect(container.querySelector('.jm-investigation-tag')).toBeNull();

    rerender(<GridLevel {...propsFor(3, { investigations: new Set(['not-an-element']) })} />);
    expect(container.querySelector('.jm-investigation-tag')).toBeNull();
  });

  it('marks when the marks are the shared NO_MARKS, or every set is empty', () => {
    const empty: CanvasMarks = {
      added: new Set(),
      changed: new Set(),
      hovered: new Set(),
      removed: new Set(),
      moved: new Set(),
      ghosts: new Map(),
    };
    for (const marks of [NO_MARKS, empty]) {
      const { container, unmount } = render(
        <GridLevel {...propsFor(3, { investigations, marks })} />,
      );
      expect(container.querySelectorAll('.jm-investigation-tag')).toHaveLength(1);
      expect(container.querySelectorAll('.jm-card--investigating')).toHaveLength(2);
      unmount();
    }
  });

  // One id in any set is a mark: a preview, an overlay or a compare has them, and the markers
  // wait for the plain grid. The id is a different element's, so the marked card and the
  // investigated cards are not the same.
  const marked: [string, CanvasMarks][] = [
    ['added', { ...NO_MARKS, added: new Set([askForHelp.id]) }],
    ['changed', { ...NO_MARKS, changed: new Set([askForHelp.id]) }],
    ['hovered', { ...NO_MARKS, hovered: new Set([askForHelp.id]) }],
    ['removed', { ...NO_MARKS, removed: new Set([askForHelp.id]) }],
    ['moved', { ...NO_MARKS, moved: new Set([askForHelp.id]) }],
    ['ghosts', { ...NO_MARKS, ghosts: new Map([['ghost-id', askForHelp.id]]) }],
    [
      'a suggestion’s sets only',
      { added: new Set([askForHelp.id]), changed: new Set(), hovered: new Set() },
    ],
  ];
  it.each(marked)('marks nothing while the marks hold %s', (_name, marks) => {
    const { container } = render(<GridLevel {...propsFor(3, { investigations, marks })} />);

    expect(container.querySelector('.jm-investigation-tag')).toBeNull();
    expect(container.querySelector('.jm-card--investigating')).toBeNull();
    expect(card(urgent)).toHaveAccessibleName('Decision: Decide how urgent it is');
  });

  it.each([1, 2, 3] as const)(
    'keeps every box where the level %i layout puts it, marked or not',
    (level) => {
      const plain = render(<GridLevel {...propsFor(level)} />);
      const before = boxes(plain.container);
      plain.unmount();
      const props = propsFor(level, { investigations });
      render(<GridLevel {...props} />);

      expect(before.length).toBeGreaterThan(10);
      expect(boxes(document.body)).toStrictEqual(before);
      // Each investigated card is exactly the layout's box, relative to its cell.
      for (const item of [urgent, stale]) {
        const box = props.layout.cards.find((candidate) => candidate.elementId === item.id);
        const cell = props.layout.cells.find(
          (candidate) => candidate.stageId === box?.stageId && candidate.laneId === box.laneId,
        );
        if (box === undefined || cell === undefined) throw new Error('Expected the card’s box.');
        expect(card(item)).toHaveStyle({
          left: `${box.rect.x - cell.rect.x}px`,
          top: `${box.rect.y - cell.rect.y}px`,
          width: `${box.rect.width}px`,
          height: `${box.rect.height}px`,
        });
      }
    },
  );

  it('marks the fading layer of a cross-fade too, under its own ids', () => {
    render(<GridLevel {...propsFor(3, { investigations, idSuffix: '-out' })} />);

    const out = byEntity({ kind: 'element', elementId: urgent.id }, '-out');
    expect(out.querySelector(':scope > .jm-investigation-tag')).not.toBeNull();
    expect(out.querySelector(':scope > .jm-investigation-tag')).not.toHaveAttribute('style');
  });
});

// The detail markers (DEPTH-CONTRACT 6.3): ", has detail" last in the names of the cards of the
// elements with detail pages or a child journey, with or without marks, and a small "Detail"
// marker on the expanded card's header (VISUAL-CONTRACT 5.2). On the seed that is the shared care
// record step and "Reconcile the medicines list".
describe('GridLevel details', () => {
  const record = elementTitled('Open the shared care record');
  const reconcile = elementTitled('Reconcile the medicines list');
  const askForHelp = elementTitled('Ask for help');
  const details = elementsWithDetail(workspace.journeys, draft);
  const card = (item: Element): HTMLElement => byEntity({ kind: 'element', elementId: item.id });
  /** Every box the level draws, as the inline styles say. */
  const boxes = (root: ParentNode): [string, string | null][] =>
    [...root.querySelectorAll<HTMLElement>('.jm-level, .jm-grid, [data-entity]')].map((item) => [
      item.id || item.className,
      item.getAttribute('style'),
    ]);
  /** Level 3 with the shared care record step's card expanded, at level 3's metrics. */
  function expandedRecord(overrides: Partial<GridLevelProps> = {}): GridLevelProps {
    const layout = layoutGrid(draft, {
      metrics: LEVEL_METRICS[3],
      stageIds: [accessCare.id],
      expandedElementId: record.id,
    });
    return {
      ...propsFor(3),
      layout,
      connectors: routeConnectors(layout, Object.values(draft.links)),
      ...overrides,
    };
  }

  it('finds the seed’s two steps with detail', () => {
    expect([...details].sort()).toStrictEqual([record.id, reconcile.id].sort());
  });

  it.each([1, 2] as const)(
    'says so last in the names of the cards with detail, and draws no marker on them, at level %i',
    (level) => {
      // Level 1 draws the whole journey; level 2 draws Access care, which holds the record.
      const { container } = render(<GridLevel {...propsFor(level, { details })} />);
      const shown = level === 1 ? [record, reconcile] : [record];

      for (const item of shown) {
        expect(card(item)).toHaveClass('jm-card--has-detail');
        expect(card(item)).toHaveAccessibleName(/, has detail$/);
      }
      expect(container.querySelector('.jm-detail-tag')).toBeNull();
      expect(card(askForHelp)).not.toHaveClass('jm-card--has-detail');
      expect(card(askForHelp)).not.toHaveAccessibleName(/has detail/);
    },
  );

  it('names a compact card with ", has detail" last, after its other words', () => {
    render(<GridLevel {...propsFor(1, { details, investigations: new Set([record.id]) })} />);

    expect(card(reconcile)).toHaveAccessibleName(
      'Action: Reconcile the medicines list, Community pharmacist, has detail',
    );
    expect(card(record)).toHaveAccessibleName(
      'System: Open the shared care record, Digital lead, under investigation, has detail',
    );
    // The words are read, not shown.
    expect(card(record)).not.toHaveTextContent('has detail');
  });

  it('marks the expanded card at level 3 in its header, and names it with it', () => {
    render(<GridLevel {...expandedRecord({ details })} />);

    expect(card(record)).toHaveAttribute('role', 'group');
    expect(card(record)).toHaveAccessibleName('System: Open the shared care record, has detail');
    const header = card(record).querySelector('.jm-card__header');
    const marker = header?.querySelector(':scope > .jm-detail-tag');
    expect(marker).not.toBeNull();
    expect(marker?.querySelector('.jm-detail-tag__word')?.getAttribute('data-word')).toBe('Detail');
    expect(marker).toHaveAttribute('aria-hidden', 'true');
    expect(card(record).querySelectorAll('.jm-detail-tag')).toHaveLength(1);
    expect(document.querySelectorAll('.jm-detail-tag')).toHaveLength(1);
  });

  it('draws no marker and says nothing by default, for an empty set, or for ids the journey does not hold', () => {
    const { container, rerender } = render(<GridLevel {...expandedRecord()} />);
    expect(container.querySelector('.jm-detail-tag')).toBeNull();
    expect(card(record)).toHaveAccessibleName('System: Open the shared care record');

    rerender(<GridLevel {...expandedRecord({ details: new Set() })} />);
    expect(container.querySelector('.jm-detail-tag')).toBeNull();

    rerender(<GridLevel {...expandedRecord({ details: new Set(['not-an-element']) })} />);
    expect(container.querySelector('.jm-detail-tag, .jm-card--has-detail')).toBeNull();
  });

  it('keeps it in the name beside marks, but never on a ghost', () => {
    const GHOST: Id = '0000000000GHST0000000000D1';
    const frontstage = laneNamed('Frontstage');
    const display: JourneySnapshot = {
      ...draft,
      elements: {
        ...draft.elements,
        [GHOST]: {
          id: GHOST,
          stageId: accessCare.id,
          laneId: frontstage.id,
          slot: 0,
          type: record.type,
          title: record.title,
          freshness: record.freshness,
        },
      },
    };
    const marks: CanvasMarks = {
      ...NO_MARKS,
      moved: new Set([record.id]),
      ghosts: new Map([[GHOST, record.id]]),
    };
    render(
      <GridLevel
        {...propsFor(1, { details: new Set([record.id, GHOST]), marks, readOnly: true }, display)}
      />,
    );

    expect(card(record)).toHaveAccessibleName(
      'System: Open the shared care record, Digital lead, moved, has detail',
    );
    const ghost = byEntity({ kind: 'element', elementId: GHOST });
    expect(ghost).toHaveAccessibleName('Open the shared care record, moved from here');
    expect(ghost).not.toHaveClass('jm-card--has-detail');
  });

  it.each([1, 2, 3] as const)(
    'keeps every box where the level %i layout puts it, with detail or without',
    (level) => {
      for (const props of [propsFor(level), expandedRecord()].slice(0, level === 3 ? 2 : 1)) {
        const plain = render(<GridLevel {...props} />);
        const before = boxes(plain.container);
        plain.unmount();
        render(<GridLevel {...props} details={details} />);

        expect(before.length).toBeGreaterThan(10);
        expect(boxes(document.body)).toStrictEqual(before);
        // The record's card is exactly the layout's box, relative to its cell.
        const box = props.layout.cards.find((candidate) => candidate.elementId === record.id);
        const cell = props.layout.cells.find(
          (candidate) => candidate.stageId === box?.stageId && candidate.laneId === box.laneId,
        );
        if (box === undefined || cell === undefined) throw new Error('Expected the card’s box.');
        expect(card(record)).toHaveStyle({
          left: `${box.rect.x - cell.rect.x}px`,
          top: `${box.rect.y - cell.rect.y}px`,
          width: `${box.rect.width}px`,
          height: `${box.rect.height}px`,
        });
        cleanup();
      }
    },
  );
});

// The child journey drawn at level 4 (DEPTH-CONTRACT 6.2) is there to be seen: nothing in it takes
// focus or is selected.
describe('GridLevel that takes no focus', () => {
  it('gives no item a tabindex or a selection, whatever is selected', () => {
    const { container } = render(
      <GridLevel {...propsFor(1, { focusable: false, selection: element('Ask for help') })} />,
    );

    const items = container.querySelectorAll('[data-entity]');
    expect(items.length).toBeGreaterThan(20);
    expect(container.querySelectorAll('[tabindex]')).toHaveLength(0);
    expect(container.querySelectorAll('[aria-current], .jm-selected')).toHaveLength(0);
    // Every item keeps its id and kind.
    for (const item of items) {
      expect(item.id).not.toBe('');
    }
  });

  it('takes focus as before by default', () => {
    const { container } = render(<GridLevel {...propsFor(1)} />);
    expect(tabStops(container)).toHaveLength(1);
  });
});

// The lines, the dividers and the two rows under the lanes (VISUAL-CONTRACT 5.2), on the frailty
// journey dressed with feelings and touchpoints.
describe('GridLevel lines and rows (VISUAL-CONTRACT 5.2)', () => {
  const dressedDraft = dressedJourney().draft;

  it.each([1, 2, 3] as const)(
    'gives each band a track of its own, the rows among the lanes, at level %i',
    (level) => {
      const layout = layoutFor(level, dressedDraft);
      render(<GridLevel {...propsFor(level, { layout }, dressedDraft)} />);
      const grid = screen.getByRole('grid');

      const bands = gridBands(layout);
      expect(bands.map((band) => band.kind)).toContain('feeling');
      expect(bands.map((band) => band.kind)).toContain('touchpoints');
      const rows = grid.style.gridTemplateRows.split(' ').map((row) => Number.parseFloat(row));
      expect(rows).toStrictEqual([
        layout.metrics.stageHeaderHeight,
        ...bands.map((band) => band.height),
      ]);
      // Each track starts where its band does, so each lane's header and cells sit on its row.
      const gap = layout.metrics.gutter;
      const startOf = (index: number): number =>
        rows.slice(0, index).reduce((sum, size) => sum + size, 0) + index * gap;
      bands.forEach((band, index) => {
        expect(startOf(index + 1)).toBe(band.y);
      });
      for (const lane of layout.lanes) {
        const header = byEntity({ kind: 'lane', laneId: lane.laneId });
        const row = Number(header.style.gridRowStart || header.style.gridRow);
        expect(startOf(row - 1)).toBe(lane.header.y);
      }
      for (const cell of layout.cells) {
        const node = byEntity({ kind: 'cell', stageId: cell.stageId, laneId: cell.laneId });
        expect(startOf(Number(node.style.gridRowStart || node.style.gridRow) - 1)).toBe(
          cell.rect.y,
        );
      }
      // The rows sit outside the ARIA grid: it still has a row for each lane and the header's.
      expect(within(grid).getAllByRole('row')).toHaveLength(1 + layout.lanes.length);
    },
  );

  it('draws each line across the grid with its style and its label, hidden as decoration', () => {
    const { container } = render(<GridLevel {...propsFor(1, {}, dressedDraft)} />);
    const { layout } = propsFor(1, {}, dressedDraft);

    const lines = container.querySelector('.jm-grid-lines');
    expect(lines).toHaveAttribute('aria-hidden', 'true');
    const drawn = [...container.querySelectorAll('.jm-grid-line')];
    expect(drawn.map((line) => line.getAttribute('data-kind'))).toStrictEqual(
      layout.lines.map((line) => line.kind),
    );
    for (const [at, line] of drawn.entries()) {
      const source = layout.lines[at];
      expect(line).toHaveAttribute('y1', String(source?.y));
      expect(line).toHaveAttribute('x2', String(layout.bounds.width));
      const visibility = source?.kind === 'visibility';
      expect(line.classList.contains('jm-grid-line--strong')).toBe(visibility);
      const dashes = { visibility: null, interaction: '4 4', automation: '4 4', internal: '1 3' };
      expect(line.getAttribute('stroke-dasharray')).toBe(dashes[source?.kind ?? 'visibility']);
    }
    const labels = [...container.querySelectorAll('.jm-grid-lines__label')];
    expect(labels.map((label) => label.textContent)).toStrictEqual(
      layout.lines.map((line) => line.label),
    );
    expect(
      [...container.querySelectorAll('.jm-grid-divider')].map((line) =>
        Number(line.getAttribute('y1')),
      ),
    ).toStrictEqual(gridDividers(layout));
  });

  it('draws no lane tint: the cells and the lane headers have no background of their own', () => {
    const css = (name: string): string =>
      readFileSync(resolve(import.meta.dirname, name), 'utf8').replaceAll(/\s+/g, ' ');
    expect(css('GridLevel.css')).not.toMatch(/\.jm-cell \{[^}]*background/);
    expect(css('LaneHeader.css')).not.toMatch(/background/);
  });

  it('places the feeling row and the touchpoint row on their bands', () => {
    const { container } = render(<GridLevel {...propsFor(1, {}, dressedDraft)} />);
    const { layout } = propsFor(1, {}, dressedDraft);

    for (const [selector, rect] of [
      ['.jm-feeling-row', layout.feelingRow?.rect],
      ['.jm-touchpoint-row', layout.touchpointRow?.rect],
    ] as const) {
      expect(container.querySelector(selector)).toHaveStyle({
        left: `${rect?.x}px`,
        top: `${rect?.y}px`,
        width: `${rect?.width}px`,
        height: `${rect?.height}px`,
      });
    }
  });

  it('draws neither row for a journey without feelings or touchpoints', () => {
    const { container } = render(<GridLevel {...propsFor(1)} />);
    expect(container.querySelector('.jm-feeling-row, .jm-touchpoint-row')).toBeNull();
  });

  it('paints the grid, the lines, the rows and then the connectors', () => {
    const { container } = render(<GridLevel {...propsFor(1, {}, dressedDraft)} />);
    const root = container.firstElementChild;
    expect(
      [...(root?.children ?? [])].map((child) => child.classList[0]).slice(0, 5),
    ).toStrictEqual([
      'jm-grid',
      'jm-grid-lines',
      'jm-feeling-row',
      'jm-touchpoint-row',
      'jm-connectors',
    ]);
  });
});

describe('GridLevel feeling row (VISUAL-CONTRACT 5.2)', () => {
  const dressedDraft = dressedJourney().draft;
  const titles = [STEPS.routines, STEPS.ask, STEPS.matters, STEPS.harder];
  const idOf = (title: string): Id => stepTitled(dressedWorkspace, FRAILTY_ID, title).id;

  it('is a toolbar named Feeling, described by the row as one sentence', () => {
    render(<GridLevel {...propsFor(1, { onSelectStep: vi.fn() }, dressedDraft)} />);

    const row = screen.getByRole('toolbar', { name: 'Feeling' });
    expect(row).toHaveAccessibleDescription(
      `How Person feels: Content at "${STEPS.routines}", then Anxious at "${STEPS.ask}", then ` +
        `Listened to at "${STEPS.matters}" (assumed), then Worried at "${STEPS.harder}".`,
    );
    // The label beside it is for the eye; the toolbar's name and description say it.
    const label = row.querySelector('.jm-feeling-row__label');
    expect(label).toHaveAttribute('aria-hidden', 'true');
    expect(label).toHaveTextContent('FeelingHow Person feels');
  });

  it('draws a face and its word for each step with a feeling, in reading order', () => {
    render(<GridLevel {...propsFor(1, { onSelectStep: vi.fn() }, dressedDraft)} />);

    const faces = within(screen.getByRole('toolbar', { name: 'Feeling' })).getAllByRole('button');
    expect(faces.map((face) => face.getAttribute('data-element-id'))).toStrictEqual(
      titles.map(idOf),
    );
    expect(faces.map((face) => face.getAttribute('aria-label'))).toStrictEqual([
      `Content, at ${STEPS.routines}`,
      `Anxious, at ${STEPS.ask}`,
      `Listened to, assumed, at ${STEPS.matters}`,
      `Worried, at ${STEPS.harder}`,
    ]);
    expect(faces.map((face) => face.getAttribute('data-score'))).toStrictEqual([
      '1',
      '-2',
      '1',
      '-1',
    ]);
    const words = faces.map((face) => face.querySelector('.jm-face-mark__word'));
    expect(words.map((word) => word?.textContent)).toStrictEqual([
      'Content',
      'Anxious',
      'Listened to',
      'Worried',
    ]);
    // Low feelings are red; an assumed one is drawn hollow.
    expect(words.map((word) => word?.classList.contains('jm-face-mark__word--low'))).toStrictEqual([
      false,
      true,
      false,
      true,
    ]);
    expect(
      faces.map((face) => face.querySelector('.jm-face')?.classList.contains('jm-face--filled')),
    ).toStrictEqual([true, true, false, true]);
    // 24 px faces at level 1.
    expect(faces[0]?.querySelector('.jm-face')).toHaveAttribute('width', '24');
  });

  it('centres each face on its card, high or low by its score', () => {
    const props = propsFor(1, { onSelectStep: vi.fn() }, dressedDraft);
    render(<GridLevel {...props} />);
    const { layout } = props;
    const rect = layout.feelingRow?.rect;
    if (rect === undefined) throw new Error('Expected a feeling row.');

    const faces = feelingFaces(layout, dressedDraft);
    for (const face of faces) {
      const button = document.querySelector<HTMLElement>(
        `.jm-face-mark[data-element-id="${face.elementId}"]`,
      );
      expect(button).toHaveStyle({ left: `${face.x - 12}px`, top: `${face.y - rect.y - 12}px` });
      expect(button).toHaveAttribute('data-word-level', 'on');
    }
    // Over the row's whole height (B107): 120 px, 24 px a point from its middle, so Anxious (-2)
    // touches the row's bottom, and +1 sits a point above the middle.
    expect(rect.height).toBe(120);
    expect(faces.map((face) => [face.feeling.score, face.y - rect.y - 12])).toStrictEqual([
      [1, 24],
      [-2, 96],
      [1, 24],
      [-1, 72],
    ]);
  });

  it('draws the dashed baseline and a curve through the faces in order', () => {
    const props = propsFor(1, { onSelectStep: vi.fn() }, dressedDraft);
    const { container } = render(<GridLevel {...props} />);
    const { layout } = props;
    const rect = layout.feelingRow?.rect;
    if (rect === undefined) throw new Error('Expected a feeling row.');

    const faces = feelingFaces(layout, dressedDraft);
    const d = feelingCurve(
      faces.map((face) => ({ x: face.x, y: face.y - rect.y, reach: face.reach })),
    );
    expect(container.querySelector('.jm-feeling-row__path')).toHaveAttribute('d', d);
    // Level behind each word, to its end, before it turns to the next face (B107).
    for (const face of faces.slice(0, -1)) {
      expect(d).toContain(` L${Math.round(face.reach.right * 100) / 100} ${face.y - rect.y} C`);
    }
    const baseline = container.querySelector('.jm-feeling-row__baseline');
    expect(baseline).toHaveAttribute('y1', String(rect.height / 2));
    expect(baseline).toHaveAttribute(
      'x1',
      String(layout.metrics.laneHeaderWidth + layout.metrics.gutter),
    );
    expect(container.querySelector('.jm-feeling-row__curve')).toHaveAttribute(
      'aria-hidden',
      'true',
    );
  });

  it('selects a face’s step when it is pressed', () => {
    const onSelectStep = vi.fn();
    render(<GridLevel {...propsFor(1, { onSelectStep }, dressedDraft)} />);

    fireEvent.click(screen.getByRole('button', { name: `Anxious, at ${STEPS.ask}` }));

    expect(onSelectStep).toHaveBeenCalledExactlyOnceWith(idOf(STEPS.ask));
  });

  it('is one tab stop, with the arrows, Home and End between its faces', () => {
    render(<GridLevel {...propsFor(1, { onSelectStep: vi.fn() }, dressedDraft)} />);
    const row = screen.getByRole('toolbar', { name: 'Feeling' });
    const faces = within(row).getAllByRole('button');
    const stops = () => faces.filter((face) => face.tabIndex === 0);

    expect(stops()).toStrictEqual([faces[0]]);
    act(() => {
      faces[0]?.focus();
    });
    fireEvent.keyDown(faces[0] as HTMLElement, { key: 'ArrowRight' });
    expect(faces[1]).toHaveFocus();
    expect(stops()).toStrictEqual([faces[1]]);
    fireEvent.keyDown(faces[1] as HTMLElement, { key: 'End' });
    expect(faces[3]).toHaveFocus();
    fireEvent.keyDown(faces[3] as HTMLElement, { key: 'ArrowRight' });
    expect(faces[3]).toHaveFocus();
    fireEvent.keyDown(faces[3] as HTMLElement, { key: 'ArrowLeft' });
    expect(faces[2]).toHaveFocus();
    fireEvent.keyDown(faces[2] as HTMLElement, { key: 'Home' });
    expect(faces[0]).toHaveFocus();
    fireEvent.keyDown(faces[0] as HTMLElement, { key: 'ArrowLeft' });
    expect(faces[0]).toHaveFocus();
  });

  it('keeps Up and Down in the row, and leaves other keys and modified arrows to the canvas', () => {
    render(<GridLevel {...propsFor(1, { onSelectStep: vi.fn() }, dressedDraft)} />);
    const [face] = within(screen.getByRole('toolbar', { name: 'Feeling' })).getAllByRole('button');
    if (face === undefined) throw new Error('Expected a face.');
    act(() => {
      face.focus();
    });

    expect(fireEvent.keyDown(face, { key: 'ArrowDown' })).toBe(false);
    expect(fireEvent.keyDown(face, { key: 'ArrowUp' })).toBe(false);
    expect(face).toHaveFocus();
    expect(fireEvent.keyDown(face, { key: 'Escape' })).toBe(true);
    expect(fireEvent.keyDown(face, { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(face, { key: 'ArrowRight', shiftKey: true })).toBe(true);
    expect(face).toHaveFocus();
  });

  it.each([
    ['without a way to select', { onSelectStep: undefined }],
    ['when the grid takes no focus', { onSelectStep: vi.fn(), focusable: false }],
  ] as const)('draws static faces, hidden from assistive technology, %s', (_name, overrides) => {
    const { container } = render(<GridLevel {...propsFor(1, overrides, dressedDraft)} />);

    const row = container.querySelector('.jm-feeling-row');
    expect(row).toHaveAttribute('aria-hidden', 'true');
    expect(row).not.toHaveAttribute('role');
    expect(row?.querySelectorAll('button')).toHaveLength(0);
    expect(row?.querySelectorAll('.jm-face-mark')).toHaveLength(4);
  });
});

describe('GridLevel touchpoint row (VISUAL-CONTRACT 5.2)', () => {
  const dressedDraft = dressedJourney().draft;
  const idOf = (title: string): Id => stepTitled(dressedWorkspace, FRAILTY_ID, title).id;
  const cardOf = (title: string): HTMLElement =>
    byEntity({ kind: 'element', elementId: idOf(title) });
  const chips = (): HTMLElement[] =>
    within(screen.getByRole('toolbar', { name: 'Touchpoints' })).getAllByRole('button');

  it('is a toolbar of chips grouped by stage, each a toggle named by its touchpoint', () => {
    render(<GridLevel {...propsFor(1, { onChooseTouchpoint: vi.fn() }, dressedDraft)} />);

    const row = screen.getByRole('toolbar', { name: 'Touchpoints' });
    const groups = within(row).getAllByRole('group');
    expect(groups.map((group) => group.getAttribute('aria-label'))).toStrictEqual([
      'Stay well',
      'Access care',
      'Return home',
    ]);
    expect(
      groups.map((group) =>
        within(group)
          .getAllByRole('button')
          .map((b) => b.title),
      ),
    ).toStrictEqual([
      ['Home (Place)'],
      ['Shared care record (System)', 'GP phone line (Channel)'],
      ['Shared care record (System)', 'Care plan (Document)'],
    ]);
    expect(chips().map((chip) => chip.getAttribute('data-touchpoint-id'))).toStrictEqual([
      HOME.id,
      RECORD.id,
      PHONE_LINE.id,
      RECORD.id,
      PLAN.id,
    ]);
    for (const chip of chips()) {
      expect(chip).toHaveAttribute('aria-pressed', 'false');
      expect(chip).toHaveAccessibleName(
        [HOME, RECORD, PHONE_LINE, PLAN].find(
          (touchpoint) => touchpoint.id === chip.getAttribute('data-touchpoint-id'),
        )?.name,
      );
    }
  });

  it('places each stage’s chips in its column, and shows the icons alone where names don’t fit', () => {
    const props = propsFor(1, { onChooseTouchpoint: vi.fn() }, dressedDraft);
    const { container } = render(<GridLevel {...props} />);
    const { layout } = props;
    const rect = layout.touchpointRow?.rect;
    if (rect === undefined) throw new Error('Expected a touchpoint row.');

    const cells = [...container.querySelectorAll<HTMLElement>('.jm-touchpoint-row__cell')];
    const expected = touchpointCells(layout, dressedDraft);
    expect(cells).toHaveLength(expected.length);
    for (const [at, cell] of expected.entries()) {
      expect(cells[at]).toHaveStyle({
        left: `${cell.rect.x - rect.x + layout.metrics.cellPadding}px`,
        width: `${cell.rect.width - 2 * layout.metrics.cellPadding}px`,
      });
      expect(cells[at]?.classList.contains('jm-touchpoint-row__cell--compact')).toBe(cell.compact);
    }
    // Two named chips crowd a level 1 column; at level 2 they fit.
    expect(expected.map((cell) => cell.compact)).toStrictEqual([false, true, false, false, true]);
    cleanup();
    const wide = propsFor(2, { onChooseTouchpoint: vi.fn() }, dressedDraft);
    const level2 = render(<GridLevel {...wide} />);
    expect(level2.container.querySelector('.jm-touchpoint-row__cell--compact')).toBeNull();
  });

  it('chooses a touchpoint from its chip, and lets it go from a pressed one', () => {
    const onChooseTouchpoint = vi.fn();
    const { rerender } = render(
      <GridLevel {...propsFor(1, { onChooseTouchpoint }, dressedDraft)} />,
    );

    fireEvent.click(chips()[1] as HTMLElement);
    expect(onChooseTouchpoint).toHaveBeenLastCalledWith(RECORD.id);

    rerender(
      <GridLevel {...propsFor(1, { onChooseTouchpoint, touchpointId: RECORD.id }, dressedDraft)} />,
    );
    expect(chips().map((chip) => chip.getAttribute('aria-pressed'))).toStrictEqual([
      'false',
      'true',
      'false',
      'true',
      'false',
    ]);
    fireEvent.click(chips()[3] as HTMLElement);
    expect(onChooseTouchpoint).toHaveBeenLastCalledWith(null);
    fireEvent.click(chips()[0] as HTMLElement);
    expect(onChooseTouchpoint).toHaveBeenLastCalledWith(HOME.id);
  });

  it.each([1, 2, 3] as const)(
    'outlines every card whose step places the chosen touchpoint, and says so, at level %i',
    (level) => {
      const layout = layoutGrid(dressedDraft, { metrics: LEVEL_METRICS[level] });
      const props = propsFor(level, { layout, touchpointId: RECORD.id }, dressedDraft);
      const { container } = render(<GridLevel {...props} />);

      const placing = [STEPS.firstCall, STEPS.record, STEPS.family];
      const outlined = [...container.querySelectorAll('.jm-card--uses-touchpoint')];
      expect(outlined.map((card) => card.id).toSorted()).toStrictEqual(
        placing.map((title) => cardOf(title).id).toSorted(),
      );
      for (const title of placing) {
        expect(cardOf(title)).toHaveAccessibleName(/, uses Shared care record$/);
      }
      expect(cardOf(STEPS.routines)).not.toHaveAccessibleName(/uses/);
    },
  );

  it('outlines nothing without a chosen touchpoint, or one the journey doesn’t hold', () => {
    const { container, rerender } = render(<GridLevel {...propsFor(1, {}, dressedDraft)} />);
    expect(container.querySelector('.jm-card--uses-touchpoint')).toBeNull();

    rerender(<GridLevel {...propsFor(1, { touchpointId: 'gone' }, dressedDraft)} />);
    expect(container.querySelector('.jm-card--uses-touchpoint')).toBeNull();
    expect(cardOf(STEPS.firstCall)).not.toHaveAccessibleName(/uses/);
  });

  it('makes the chosen chip the tab stop, and moves along the row with the arrows', () => {
    const { rerender } = render(
      <GridLevel {...propsFor(1, { onChooseTouchpoint: vi.fn() }, dressedDraft)} />,
    );
    const stops = () => chips().filter((chip) => chip.tabIndex === 0);
    expect(stops()).toStrictEqual([chips()[0]]);

    rerender(
      <GridLevel
        {...propsFor(1, { onChooseTouchpoint: vi.fn(), touchpointId: PLAN.id }, dressedDraft)}
      />,
    );
    expect(stops()).toStrictEqual([chips()[4]]);

    const last = chips()[4] as HTMLElement;
    act(() => {
      last.focus();
    });
    fireEvent.keyDown(last, { key: 'ArrowLeft' });
    // Across the stages: the arrows run along the whole row.
    expect(chips()[3]).toHaveFocus();
    fireEvent.keyDown(chips()[3] as HTMLElement, { key: 'Home' });
    expect(chips()[0]).toHaveFocus();
    expect(stops()).toStrictEqual([chips()[0]]);
  });

  it('draws static chips, hidden from assistive technology, when the grid takes no focus', () => {
    const { container } = render(
      <GridLevel
        {...propsFor(1, { onChooseTouchpoint: vi.fn(), focusable: false }, dressedDraft)}
      />,
    );

    const row = container.querySelector('.jm-touchpoint-row');
    expect(row).toHaveAttribute('aria-hidden', 'true');
    expect(row?.querySelectorAll('button, [role="group"]')).toHaveLength(0);
    expect(row?.querySelectorAll('.jm-touchpoint-chip')).toHaveLength(5);
  });
});
