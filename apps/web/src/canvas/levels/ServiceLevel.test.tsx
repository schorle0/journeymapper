import { emptySnapshot, journeyHealth, layoutService, LEVEL_METRICS } from '@journeymapper/model';
import type { Id, LayoutEntity, ServiceLayout, WorkspaceState } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { seedWorkspace } from '../../test/seed-state';
import { entityDomId } from '../dom-ids';
import type { CanvasMarks, MarksContext } from '../marks';
import { ServiceLevel } from './ServiceLevel';
import type { ServiceLevelProps } from './ServiceLevel';
import { HEALTH_WORDS } from './words';

// Zoom level 0 on the frailty demo's service: two journeys, one a step of the other (contract
// 4.4 and 9.2). jsdom loads no CSS, so these tests read the inline boxes and the markup.

const state = seedWorkspace();
const SERVICE_ID = Object.keys(state.services)[0] ?? '';
const service = state.services[SERVICE_ID];
if (service === undefined) {
  throw new Error('Expected the seed workspace to hold a service.');
}
const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');
const FRAILTY_NAME = 'Frailty pathway, end to end (demo)';
const MEDICINES_NAME = 'Medication reconciliation (demo)';

function layoutOf(workspace: WorkspaceState): ServiceLayout {
  const journeys = (workspace.services[SERVICE_ID]?.journeyIds ?? []).flatMap((id) => {
    const journey = workspace.journeys[id];
    return journey === undefined ? [] : [journey.draft.journey];
  });
  return layoutService(journeys, LEVEL_METRICS[0]);
}

function propsFor(
  overrides: Partial<ServiceLevelProps> = {},
  workspace: WorkspaceState = state,
): ServiceLevelProps {
  return {
    layout: layoutOf(workspace),
    state: workspace,
    serviceId: SERVICE_ID,
    selection: null,
    ...overrides,
  };
}

function byId(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`Expected the page to hold an element with the id ${id}.`);
  return found;
}
/** A journey's name block: the button that takes focus, with the journey's id. */
function button(journeyId: Id, suffix = ''): HTMLElement {
  return byId(entityDomId({ kind: 'journey', journeyId }) + suffix);
}
/** A journey's row: the list item at the layout's rect, which holds the button, strip and summary. */
function row(journeyId: Id, suffix = ''): HTMLElement {
  const found = button(journeyId, suffix).parentElement;
  if (found === null) throw new Error('Expected the journey’s button to sit in a row.');
  return found;
}
function stageId(journeyId: Id, name: string): Id {
  const draft = state.journeys[journeyId]?.draft;
  const stage = Object.values(draft?.stages ?? {}).find((item) => item.name === name);
  if (stage === undefined) throw new Error(`Expected the journey to hold the stage ${name}.`);
  return stage.id;
}

/** Text as a pattern that matches only that text. */
function literal(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function tabStops(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[data-entity][tabindex="0"]')];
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

describe('ServiceLevel root and list', () => {
  it('is a level 0 root the size of the layout bounds', () => {
    const props = propsFor();
    const { container } = render(<ServiceLevel {...props} />);

    const root = container.firstElementChild;
    expect(root).toHaveClass('jm-level', 'jm-level--0');
    expect(root).toHaveAttribute('data-level', '0');
    expect(root).toHaveStyle({
      width: `${props.layout.bounds.width}px`,
      height: `${props.layout.bounds.height}px`,
    });
  });

  it('is a list named for the service, with an item for each journey', () => {
    render(<ServiceLevel {...propsFor()} />);

    const list = screen.getByRole('list', { name: 'Journeys in Frailty pathway (demo)' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
  });

  it('draws one row for each journey, in the service’s order, at the layout’s rect', () => {
    const props = propsFor();
    render(<ServiceLevel {...props} />);

    expect(service.journeyIds).toStrictEqual([FRAILTY, MEDICINES]);
    expect(props.layout.rows.map((item) => item.journeyId)).toStrictEqual(service.journeyIds);
    const rows = screen
      .getAllByRole('button')
      .filter((item) => item.dataset['entity'] === 'journey');
    expect(rows.map((item) => item.id)).toStrictEqual([
      `jm-journey-${FRAILTY}`,
      `jm-journey-${MEDICINES}`,
    ]);
    for (const { journeyId, row: rect } of props.layout.rows) {
      expect(row(journeyId)).toHaveClass('jm-service-row');
      expect(row(journeyId)).toHaveStyle({
        left: `${rect.x}px`,
        top: `${rect.y}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
      });
    }
  });

  it('makes each row a plain list item of its own, in the list', () => {
    render(<ServiceLevel {...propsFor()} />);

    const list = screen.getByRole('list');
    for (const journeyId of service.journeyIds) {
      expect(row(journeyId)).toHaveAttribute('role', 'listitem');
      expect(row(journeyId).parentElement).toBe(list);
      // The row takes no focus and carries nothing of the journey's item: that is the button's.
      for (const name of ['id', 'tabindex', 'data-entity', 'aria-current', 'aria-label']) {
        expect(row(journeyId)).not.toHaveAttribute(name);
      }
    }
  });

  it('lays the name, strip and summary at the layout’s boxes, relative to the row', () => {
    const props = propsFor();
    render(<ServiceLevel {...props} />);

    const first = props.layout.rows[0];
    if (first === undefined) throw new Error('Expected a row.');
    const parts = row(first.journeyId);
    const box = (rect: { x: number; y: number; width: number; height: number }) => ({
      left: `${rect.x - first.row.x}px`,
      top: `${rect.y - first.row.y}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });
    expect(parts.querySelector('.jm-service-name')).toHaveStyle(box(first.name));
    expect(parts.querySelector('.jm-service-strip')).toHaveStyle(box(first.strip));
    expect(parts.querySelector('.jm-service-summary')).toHaveStyle(box(first.summary));
  });
});

describe('ServiceLevel rows', () => {
  it('makes the name block the button that takes focus, with the journey’s id and kind', () => {
    render(<ServiceLevel {...propsFor()} />);

    for (const journeyId of service.journeyIds) {
      expect(button(journeyId)).toHaveAttribute('role', 'button');
      expect(button(journeyId)).toHaveAttribute('data-entity', 'journey');
      expect(button(journeyId)).toHaveClass('jm-service-name');
      expect(button(journeyId)).toHaveAttribute('tabindex');
    }
    const buttons = screen.getAllByRole('button');
    expect(buttons).toStrictEqual([button(FRAILTY), button(MEDICINES)]);
  });

  it('names the button by its content, with no label of its own', () => {
    render(<ServiceLevel {...propsFor()} />);

    // A label would have to hold every word the button shows (WCAG 2.5.3, Label in Name).
    for (const journeyId of service.journeyIds) {
      expect(button(journeyId)).not.toHaveAttribute('aria-label');
      expect(button(journeyId)).not.toHaveAttribute('aria-labelledby');
    }
    expect(button(FRAILTY)).toHaveAccessibleName(
      new RegExp(`^${literal(FRAILTY_NAME)}.*5 stages · 28 elements$`),
    );
    expect(button(MEDICINES)).toHaveAccessibleName(
      new RegExp(
        `^${literal(MEDICINES_NAME)}.*3 stages · 9 elements.*` +
          `Blueprints one step of ${literal(FRAILTY_NAME)}$`,
      ),
    );
    expect(screen.getByRole('button', { name: new RegExp(`^${literal(FRAILTY_NAME)}`) })).toBe(
      button(FRAILTY),
    );
  });

  it('holds only the name block in the button, not the strip or the summary', () => {
    render(<ServiceLevel {...propsFor()} />);

    for (const journeyId of service.journeyIds) {
      const name = button(journeyId);
      expect(name.querySelector('.jm-service-strip')).toBeNull();
      expect(name.querySelector('.jm-service-summary')).toBeNull();
      expect(name.querySelector('[data-entity="segment"]')).toBeNull();
      expect(name).not.toHaveTextContent(/Gaps|Decisions waiting|On target|Off target|No data/);
      // The strip and the summary follow it in the row, as plain content.
      const parts = [...row(journeyId).children];
      expect(parts.map((part) => part.className.split(' ')[0])).toStrictEqual([
        'jm-service-name',
        'jm-service-strip',
        'jm-service-summary',
      ]);
    }
  });

  it('shows the summary’s health in the words HealthBadge uses', () => {
    render(<ServiceLevel {...propsFor()} />);

    for (const journeyId of service.journeyIds) {
      const draft = state.journeys[journeyId]?.draft;
      const records = state.journeys[journeyId]?.records;
      if (draft === undefined || records === undefined) throw new Error('Expected the journey.');
      const word = HEALTH_WORDS[journeyHealth(draft, records).status];
      const summary = row(journeyId).querySelector<HTMLElement>('.jm-service-summary');
      expect(summary).not.toBeNull();
      expect(summary).toHaveTextContent(word);
    }
  });

  it('shows the name, the counts and, for a top level journey, no note', () => {
    render(<ServiceLevel {...propsFor()} />);

    const name = row(FRAILTY).querySelector('.jm-service-name');
    expect(name).toHaveTextContent(`${FRAILTY_NAME}5 stages · 28 elements`);
    expect(within(row(FRAILTY)).queryByText(/Blueprints one step of/)).not.toBeInTheDocument();
  });

  it('says which journey a child journey is a step of', () => {
    render(<ServiceLevel {...propsFor()} />);

    expect(
      within(row(MEDICINES)).getByText(`Blueprints one step of ${FRAILTY_NAME}`),
    ).toBeInTheDocument();
    // Eight in version 1, and the seed's past release added one.
    expect(within(row(MEDICINES)).getByText('3 stages · 9 elements')).toBeInTheDocument();
  });

  it('shows the journey’s health, gaps and decisions in the summary', () => {
    render(<ServiceLevel {...propsFor()} />);

    const summary = (journeyId: Id): HTMLElement => {
      const found = row(journeyId).querySelector<HTMLElement>('.jm-service-summary');
      if (found === null) throw new Error('Expected a summary.');
      return found;
    };
    expect(within(summary(FRAILTY)).getByText('Off target')).toBeInTheDocument();
    expect(within(summary(MEDICINES)).getByText('No data')).toBeInTheDocument();
    // With no counts given, every journey has none.
    for (const journeyId of service.journeyIds) {
      expect(within(summary(journeyId)).getByText('Gaps: none')).toBeInTheDocument();
      expect(within(summary(journeyId)).getByText('Decisions waiting: none')).toBeInTheDocument();
    }
  });
});

// The counts on each journey's summary (DECISION-CONTRACT 6.6), in place of M1's placeholders.
describe('ServiceLevel counts', () => {
  /** The lines of a journey's summary after its health, as the row writes them. */
  function lines(journeyId: Id, suffix = ''): string[] {
    const summary = row(journeyId, suffix).querySelector<HTMLElement>('.jm-service-summary');
    if (summary === null) throw new Error('Expected a summary.');
    return [...summary.querySelectorAll('.jm-service-summary__line')].map(
      (line) => line.textContent,
    );
  }

  it('says "none" for both when the canvas has no counts', () => {
    render(<ServiceLevel {...propsFor()} />);

    for (const journeyId of service.journeyIds) {
      expect(lines(journeyId)).toStrictEqual(['Gaps: none', 'Decisions waiting: none']);
    }
    expect(document.body).not.toHaveTextContent('none yet');
  });

  it('writes each journey’s own counts, a number for one or many and "none" for 0', () => {
    const counts = new Map([
      [FRAILTY, { gaps: 3, waiting: 1 }],
      [MEDICINES, { gaps: 0, waiting: 12 }],
    ]);
    render(<ServiceLevel {...propsFor({ counts })} />);

    expect(lines(FRAILTY)).toStrictEqual(['Gaps: 3', 'Decisions waiting: 1']);
    expect(lines(MEDICINES)).toStrictEqual(['Gaps: none', 'Decisions waiting: 12']);
  });

  it.each([
    [{ gaps: 0, waiting: 0 }, ['Gaps: none', 'Decisions waiting: none']],
    [{ gaps: 1, waiting: 0 }, ['Gaps: 1', 'Decisions waiting: none']],
    [{ gaps: 0, waiting: 1 }, ['Gaps: none', 'Decisions waiting: 1']],
    [{ gaps: 2, waiting: 2 }, ['Gaps: 2', 'Decisions waiting: 2']],
    [{ gaps: 104, waiting: 31 }, ['Gaps: 104', 'Decisions waiting: 31']],
  ])('writes %j as %j', (journeyCounts, expected) => {
    render(<ServiceLevel {...propsFor({ counts: new Map([[FRAILTY, journeyCounts]]) })} />);

    expect(lines(FRAILTY)).toStrictEqual(expected);
  });

  it('says "none" for a journey the map leaves out, and ignores ids that are no row', () => {
    const counts = new Map([
      [FRAILTY, { gaps: 4, waiting: 2 }],
      ['not-a-journey', { gaps: 9, waiting: 9 }],
    ]);
    render(<ServiceLevel {...propsFor({ counts })} />);

    expect(lines(FRAILTY)).toStrictEqual(['Gaps: 4', 'Decisions waiting: 2']);
    expect(lines(MEDICINES)).toStrictEqual(['Gaps: none', 'Decisions waiting: none']);
  });

  it('keeps the counts out of the journey’s button, where the name is', () => {
    render(
      <ServiceLevel {...propsFor({ counts: new Map([[FRAILTY, { gaps: 3, waiting: 1 }]]) })} />,
    );

    expect(button(FRAILTY)).not.toHaveTextContent(/Gaps|Decisions waiting/);
    expect(button(FRAILTY)).toHaveAccessibleName(
      new RegExp(`^${literal(FRAILTY_NAME)}.*5 stages · 28 elements$`),
    );
  });

  it('shows them after the health, in the summary', () => {
    render(
      <ServiceLevel {...propsFor({ counts: new Map([[FRAILTY, { gaps: 3, waiting: 1 }]]) })} />,
    );

    const summary = row(FRAILTY).querySelector<HTMLElement>('.jm-service-summary');
    expect(summary).toHaveTextContent(/^Off target.*Gaps: 3.*Decisions waiting: 1$/);
  });

  it('writes them in the fading layer of a cross-fade too', () => {
    const counts = new Map([[FRAILTY, { gaps: 3, waiting: 1 }]]);
    render(<ServiceLevel {...propsFor({ counts, idSuffix: '-out' })} />);

    expect(lines(FRAILTY, '-out')).toStrictEqual(['Gaps: 3', 'Decisions waiting: 1']);
  });

  it('keeps every box where the layout puts it', () => {
    const boxes = (root: ParentNode): (string | null)[] =>
      [
        ...root.querySelectorAll<HTMLElement>(
          '.jm-level, .jm-service-row, .jm-service-name, .jm-service-strip, ' +
            '.jm-service-segment, .jm-service-summary',
        ),
      ].map((item) => item.getAttribute('style'));
    const plain = render(<ServiceLevel {...propsFor()} />);
    const before = boxes(plain.container);
    plain.unmount();
    const counted = render(
      <ServiceLevel
        {...propsFor({
          counts: new Map([
            [FRAILTY, { gaps: 3, waiting: 1 }],
            [MEDICINES, { gaps: 100, waiting: 100 }],
          ]),
        })}
      />,
    );

    expect(before.length).toBeGreaterThan(10);
    expect(boxes(counted.container)).toStrictEqual(before);
  });
});

describe('ServiceLevel segments', () => {
  it('draws a segment for each stage with its id, kind, name and health, at its rect', () => {
    const props = propsFor();
    render(<ServiceLevel {...props} />);

    for (const { journeyId, strip, segments } of props.layout.rows) {
      const stages = state.journeys[journeyId]?.draft.stages ?? {};
      expect(segments.length).toBeGreaterThan(0);
      for (const segment of segments) {
        const item = byId(entityDomId({ kind: 'segment', journeyId, stageId: segment.stageId }));
        expect(item).toHaveAttribute('data-entity', 'segment');
        expect(within(item).getByText(stages[segment.stageId]?.name ?? '')).toBeInTheDocument();
        expect(item).toHaveStyle({
          left: `${segment.rect.x - strip.x}px`,
          top: `${segment.rect.y - strip.y}px`,
          width: `${segment.rect.width}px`,
          height: `${segment.rect.height}px`,
        });
        expect(item.parentElement).toBe(row(journeyId).querySelector('.jm-service-strip'));
        // Outside the journey's button, so the button holds none of their text.
        expect(button(journeyId).contains(item)).toBe(false);
      }
    }
  });

  it('shows each stage’s health as a word', () => {
    render(<ServiceLevel {...propsFor()} />);

    const word = (journeyId: Id, stage: string): string => {
      const item = byId(
        entityDomId({ kind: 'segment', journeyId, stageId: stageId(journeyId, stage) }),
      );
      return within(item).getAllByText(/^(On target|Off target|No data)$/)[0]?.textContent ?? '';
    };
    // Stay well has no metrics; Access care has one on target and one off, so it is off target.
    expect(word(FRAILTY, 'Stay well')).toBe('No data');
    expect(word(FRAILTY, 'Access care')).toBe('Off target');
    expect(word(FRAILTY, 'Return home')).toBe('Off target');
    expect(word(MEDICINES, 'Compare')).toBe('No data');
  });

  it('takes no focus: a segment has no tabindex', () => {
    render(<ServiceLevel {...propsFor()} />);

    const segments = document.querySelectorAll('[data-entity="segment"]');
    expect(segments).toHaveLength(8);
    for (const segment of segments) {
      expect(segment).not.toHaveAttribute('tabindex');
      expect(segment).not.toHaveAttribute('role');
    }
  });
});

describe('ServiceLevel roving tabindex', () => {
  it('puts the first row in the tab order when nothing is selected', () => {
    const { container } = render(<ServiceLevel {...propsFor()} />);

    expect(tabStops(container)).toStrictEqual([button(FRAILTY)]);
    expect(button(MEDICINES)).toHaveAttribute('tabindex', '-1');
    expect(container.querySelector('[aria-current]')).toBeNull();
    expect(container.querySelector('.jm-selected')).toBeNull();
  });

  it('puts the selected journey’s button in the tab order and marks it, with the ring on its row', () => {
    const { container } = render(
      <ServiceLevel {...propsFor({ selection: { kind: 'journey', journeyId: MEDICINES } })} />,
    );

    expect(tabStops(container)).toStrictEqual([button(MEDICINES)]);
    expect(button(MEDICINES)).toHaveAttribute('aria-current', 'true');
    // The outline goes around the whole row, not just the name block.
    expect(row(MEDICINES)).toHaveClass('jm-selected');
    expect(button(MEDICINES)).not.toHaveClass('jm-selected');
    expect(button(FRAILTY)).toHaveAttribute('tabindex', '-1');
    expect(row(FRAILTY)).not.toHaveClass('jm-selected');
    expect(container.querySelectorAll('[aria-current]')).toHaveLength(1);
    expect(container.querySelectorAll('.jm-selected')).toHaveLength(1);
  });

  it('puts the row of a selected segment in the tab order, and marks the segment', () => {
    const segment: LayoutEntity = {
      kind: 'segment',
      journeyId: MEDICINES,
      stageId: stageId(MEDICINES, 'Compare'),
    };
    const { container } = render(<ServiceLevel {...propsFor({ selection: segment })} />);

    expect(tabStops(container)).toStrictEqual([button(MEDICINES)]);
    expect(byId(entityDomId(segment))).toHaveClass('jm-selected');
    expect(row(MEDICINES)).not.toHaveClass('jm-selected');
    expect(button(MEDICINES)).not.toHaveAttribute('aria-current');
  });

  it.each([
    { name: 'a stage', selection: { kind: 'stage', stageId: 'elsewhere' } },
    {
      name: 'a journey that is not in the service',
      selection: { kind: 'journey', journeyId: 'x' },
    },
    {
      name: 'a segment of a journey that is not in the service',
      selection: { kind: 'segment', journeyId: 'x', stageId: 'y' },
    },
    { name: 'nothing', selection: null },
  ] as const)('falls back to the first row for $name', ({ selection }) => {
    const { container } = render(<ServiceLevel {...propsFor({ selection })} />);

    expect(tabStops(container)).toStrictEqual([button(FRAILTY)]);
    expect(container.querySelector('[aria-current]')).toBeNull();
  });

  it('moves the tab stop when the selection changes', () => {
    const { container, rerender } = render(
      <ServiceLevel {...propsFor({ selection: { kind: 'journey', journeyId: MEDICINES } })} />,
    );
    expect(tabStops(container)).toStrictEqual([button(MEDICINES)]);

    rerender(
      <ServiceLevel {...propsFor({ selection: { kind: 'journey', journeyId: FRAILTY } })} />,
    );
    expect(tabStops(container)).toStrictEqual([button(FRAILTY)]);
  });
});

describe('ServiceLevel idSuffix', () => {
  it('adds the suffix to every id: rows and segments', () => {
    const { container } = render(<ServiceLevel {...propsFor({ idSuffix: '-out' })} />);

    const ids = [...container.querySelectorAll('[id]')].map((item) => item.id);
    expect(ids).toHaveLength(2 + 8);
    for (const id of ids) {
      expect(id.endsWith('-out')).toBe(true);
    }
    expect(button(FRAILTY, '-out')).toHaveAttribute('data-entity', 'journey');
  });

  it('keeps the two layers of a cross-fade apart', () => {
    const { container } = render(
      <>
        <ServiceLevel {...propsFor()} />
        <ServiceLevel {...propsFor({ idSuffix: '-out' })} />
      </>,
    );

    const ids = [...container.querySelectorAll('[id]')].map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

// Two canvases side by side each put their own prefix before every id (BRANCH-CONTRACT 6.5).
describe('ServiceLevel idPrefix', () => {
  it('puts the prefix before every id: rows and segments', () => {
    const { container } = render(<ServiceLevel {...propsFor({ idPrefix: 'branch-' })} />);

    const ids = [...container.querySelectorAll('[id]')].map((item) => item.id);
    expect(ids).toHaveLength(2 + 8);
    for (const id of ids) {
      expect(id.startsWith('branch-jm-')).toBe(true);
    }
    expect(document.getElementById(`branch-jm-journey-${FRAILTY}`)).toHaveAttribute(
      'data-entity',
      'journey',
    );
  });

  it('keeps two canvases of the same service apart, and has no prefix by default', () => {
    const { container } = render(
      <>
        <ServiceLevel {...propsFor()} />
        <ServiceLevel {...propsFor({ idPrefix: 'branch-' })} />
      </>,
    );

    const ids = [...container.querySelectorAll('[id]')].map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(button(FRAILTY)).toHaveAttribute('id', `jm-journey-${FRAILTY}`);
  });
});

describe('ServiceLevel with little in the service', () => {
  it('renders a journey with no stages and no lanes', () => {
    const medicines = state.journeys[MEDICINES];
    if (medicines === undefined) throw new Error('Expected the medicines journey.');
    const workspace: WorkspaceState = {
      ...state,
      journeys: {
        ...state.journeys,
        [MEDICINES]: { ...medicines, draft: emptySnapshot(medicines.draft.journey) },
      },
    };
    render(<ServiceLevel {...propsFor({}, workspace)} />);

    expect(button(MEDICINES)).toHaveAccessibleName(
      new RegExp(`^${literal(MEDICINES_NAME)}.*0 stages · 0 elements`),
    );
    expect(within(row(MEDICINES)).getByText('0 stages · 0 elements')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-entity="segment"]')).toHaveLength(5);
  });

  it('writes a single stage and a single element in the singular', () => {
    const frailty = state.journeys[FRAILTY];
    if (frailty === undefined) throw new Error('Expected the frailty journey.');
    const [onlyStage] = frailty.draft.journey.stageIds;
    const [onlyElement] = Object.values(frailty.draft.elements);
    if (onlyStage === undefined || onlyElement === undefined) throw new Error('Expected content.');
    const stage = frailty.draft.stages[onlyStage];
    if (stage === undefined) throw new Error('Expected a stage.');
    const workspace: WorkspaceState = {
      ...state,
      journeys: {
        ...state.journeys,
        [FRAILTY]: {
          ...frailty,
          draft: {
            ...frailty.draft,
            journey: { ...frailty.draft.journey, stageIds: [onlyStage] },
            stages: { [onlyStage]: stage },
            elements: { [onlyElement.id]: onlyElement },
            links: {},
            outcomes: {},
          },
        },
      },
    };
    render(<ServiceLevel {...propsFor({}, workspace)} />);

    expect(button(FRAILTY)).toHaveAccessibleName(
      new RegExp(`^${literal(FRAILTY_NAME)}.*1 stage · 1 element$`),
    );
    expect(within(row(FRAILTY)).getByText('1 stage · 1 element')).toBeInTheDocument();
  });

  it('renders a service with no journeys', () => {
    const props = propsFor();
    const empty: WorkspaceState = {
      services: { [SERVICE_ID]: { ...service, journeyIds: [] } },
      journeys: {},
      versions: {},
    };
    const { container } = render(
      <ServiceLevel {...props} state={empty} layout={layoutService([], LEVEL_METRICS[0])} />,
    );

    expect(
      screen.getByRole('list', { name: 'Journeys in Frailty pathway (demo)' }),
    ).toBeEmptyDOMElement();
    expect(container.querySelectorAll('[data-entity]')).toHaveLength(0);
  });

  it('names the list "Journeys" when the service is not in the state', () => {
    const props = propsFor();
    render(<ServiceLevel {...props} serviceId="missing" />);
    expect(screen.getByRole('list', { name: 'Journeys' })).toBeInTheDocument();
  });
});

// --- A suggestion's preview (MCP contract 8.4) ------------------------------------------------

describe('ServiceLevel marks', () => {
  const marks = {
    added: new Set([FRAILTY]),
    changed: new Set([MEDICINES]),
    hovered: new Set([MEDICINES]),
  };

  it('marks each journey row by its journey id', () => {
    render(<ServiceLevel {...propsFor({ marks })} />);

    expect(row(FRAILTY)).toHaveAttribute('data-mark', 'added');
    expect(row(FRAILTY)).not.toHaveAttribute('data-hovered');
    expect(row(MEDICINES)).toHaveAttribute('data-mark', 'changed');
    expect(row(MEDICINES)).toHaveAttribute('data-hovered', 'true');
    // The row carries the mark, where the selection's ring goes; the button keeps its own marks.
    for (const journeyId of service.journeyIds) {
      expect(button(journeyId)).not.toHaveAttribute('data-mark');
      expect(button(journeyId)).not.toHaveAttribute('data-hovered');
    }
  });

  it('lets added win over changed, and marks a hovered row with no mark', () => {
    render(
      <ServiceLevel
        {...propsFor({
          marks: {
            added: new Set([MEDICINES]),
            changed: new Set([MEDICINES, FRAILTY]),
            hovered: new Set([FRAILTY]),
          },
        })}
      />,
    );
    expect(row(MEDICINES)).toHaveAttribute('data-mark', 'added');
    expect(row(FRAILTY)).toHaveAttribute('data-mark', 'changed');
    expect(row(FRAILTY)).toHaveAttribute('data-hovered', 'true');
  });

  it('ends the button’s name with the mark, after all the text it shows', () => {
    render(<ServiceLevel {...propsFor({ marks })} />);

    expect(button(FRAILTY)).not.toHaveAttribute('aria-label');
    expect(button(FRAILTY)).toHaveAccessibleName(
      new RegExp(`^${literal(FRAILTY_NAME)}.*5 stages · 28 elements, suggested$`),
    );
    expect(button(MEDICINES)).toHaveAccessibleName(
      new RegExp(
        `^${literal(MEDICINES_NAME)}.*3 stages · 9 elements.*` +
          `Blueprints one step of ${literal(FRAILTY_NAME)}, changed by the suggestion$`,
      ),
    );
    expect(within(button(FRAILTY)).getByText(', suggested')).toHaveClass('jm-visually-hidden');
  });

  it('shows the tag, as decoration, in the button of the marked row', () => {
    render(<ServiceLevel {...propsFor({ marks })} />);

    const wordOf = (tag: Element | null): string | null | undefined =>
      tag?.querySelector('.jm-review-tag__word')?.getAttribute('data-word');
    const added = button(FRAILTY).querySelector(':scope > .jm-review-tag');
    expect(wordOf(added)).toBe('New');
    expect(added).toHaveAttribute('aria-hidden', 'true');
    const changed = button(MEDICINES).querySelector(':scope > .jm-review-tag');
    expect(wordOf(changed)).toBe('Changed');
    expect(changed?.querySelector('.jm-review-tag__dot')).not.toBeNull();
    expect(document.querySelectorAll('.jm-review-tag')).toHaveLength(2);
  });

  it('marks the fading layer of a cross-fade too', () => {
    render(<ServiceLevel {...propsFor({ marks, idSuffix: '-out' })} />);
    expect(row(FRAILTY, '-out')).toHaveAttribute('data-mark', 'added');
    expect(row(MEDICINES, '-out')).toHaveAttribute('data-hovered', 'true');
  });

  it('marks nothing by default', () => {
    const { container } = render(<ServiceLevel {...propsFor()} />);
    expect(container.querySelector('[data-mark], [data-hovered], .jm-review-tag')).toBeNull();
    expect(button(FRAILTY)).toHaveAccessibleName(
      new RegExp(`^${literal(FRAILTY_NAME)}.*5 stages · 28 elements$`),
    );
  });

  it('keeps every box where the layout puts it, marked or not', () => {
    const boxes = (root: ParentNode): (string | null)[] =>
      [
        ...root.querySelectorAll<HTMLElement>(
          '.jm-level, .jm-service-row, .jm-service-name, .jm-service-strip, ' +
            '.jm-service-segment, .jm-service-summary',
        ),
      ].map((item) => item.getAttribute('style'));
    const plain = render(<ServiceLevel {...propsFor()} />);
    const before = boxes(plain.container);
    plain.unmount();
    const marked = render(<ServiceLevel {...propsFor({ marks })} />);

    expect(before.length).toBeGreaterThan(10);
    expect(boxes(marked.container)).toStrictEqual(before);
  });
});

// A branch's overlay on the journey rows (BRANCH-CONTRACT 6.4): removed and moved, and added and
// changed in the branch's words when the context says so.
describe('ServiceLevel overlay marks', () => {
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
  const overlay: CanvasMarks = {
    added: new Set(),
    changed: new Set(),
    hovered: new Set(),
    removed: new Set([FRAILTY]),
    moved: new Set([MEDICINES]),
    ghosts: new Map(),
  };
  const wordOf = (journeyId: Id): string | null | undefined =>
    button(journeyId)
      .querySelector(':scope > .jm-review-tag .jm-review-tag__word')
      ?.getAttribute('data-word');

  it('marks a removed row and a moved row, with their tags', () => {
    render(<ServiceLevel {...propsFor({ marks: overlay })} />);

    expect(row(FRAILTY)).toHaveAttribute('data-mark', 'removed');
    expect(row(MEDICINES)).toHaveAttribute('data-mark', 'moved');
    expect(wordOf(FRAILTY)).toBe('Removed');
    expect(wordOf(MEDICINES)).toBe('Moved');
    expect(button(FRAILTY).querySelector('.jm-review-tag')).toHaveAttribute('aria-hidden', 'true');
    // The row carries the mark; the button keeps its own attributes.
    expect(button(FRAILTY)).not.toHaveAttribute('data-mark');
  });

  it.each(['suggestion', 'branch', 'proposal', 'version'] as const)(
    'ends the names of removed and moved rows the same for a %s',
    (context) => {
      render(<ServiceLevel {...propsFor({ marks: overlay, marksContext: context })} />);

      expect(button(FRAILTY)).toHaveAccessibleName(
        new RegExp(`^${literal(FRAILTY_NAME)}.*5 stages · 28 elements, removed$`),
      );
      expect(button(MEDICINES)).toHaveAccessibleName(
        new RegExp(`^${literal(MEDICINES_NAME)}.*${literal(FRAILTY_NAME)}, moved$`),
      );
      expect(within(button(FRAILTY)).getByText(', removed')).toHaveClass('jm-visually-hidden');
    },
  );

  it.each(['suggestion', 'branch', 'proposal', 'version'] as const)(
    'ends the names of added and changed rows in the words of a %s',
    (context) => {
      const marks: CanvasMarks = {
        ...overlay,
        added: new Set([FRAILTY]),
        changed: new Set([MEDICINES]),
        removed: new Set(),
        moved: new Set(),
      };
      render(<ServiceLevel {...propsFor({ marks, marksContext: context })} />);

      expect(button(FRAILTY)).toHaveAccessibleName(
        new RegExp(`5 stages · 28 elements${literal(ADDED[context])}$`),
      );
      expect(button(MEDICINES)).toHaveAccessibleName(
        new RegExp(`${literal(FRAILTY_NAME)}${literal(CHANGED[context])}$`),
      );
    },
  );

  it('applies the precedence added, removed, moved, changed', () => {
    const { rerender } = render(
      <ServiceLevel
        {...propsFor({
          marks: {
            ...overlay,
            added: new Set([FRAILTY]),
            changed: new Set([FRAILTY, MEDICINES]),
            removed: new Set([FRAILTY, MEDICINES]),
            moved: new Set([FRAILTY, MEDICINES]),
          },
          marksContext: 'branch',
        })}
      />,
    );
    expect(row(FRAILTY)).toHaveAttribute('data-mark', 'added');
    expect(button(FRAILTY)).toHaveAccessibleName(/, added in this branch$/);
    expect(row(MEDICINES)).toHaveAttribute('data-mark', 'removed');

    rerender(
      <ServiceLevel
        {...propsFor({
          marks: { ...overlay, removed: new Set(), changed: new Set([MEDICINES]) },
          marksContext: 'branch',
        })}
      />,
    );
    expect(row(MEDICINES)).toHaveAttribute('data-mark', 'moved');
    expect(document.querySelectorAll('.jm-review-tag')).toHaveLength(1);
  });

  it('keeps every box where the layout puts it', () => {
    const boxes = (root: ParentNode): (string | null)[] =>
      [
        ...root.querySelectorAll<HTMLElement>(
          '.jm-level, .jm-service-row, .jm-service-name, .jm-service-strip, ' +
            '.jm-service-segment, .jm-service-summary',
        ),
      ].map((item) => item.getAttribute('style'));
    const plain = render(<ServiceLevel {...propsFor()} />);
    const before = boxes(plain.container);
    plain.unmount();
    const marked = render(
      <ServiceLevel {...propsFor({ marks: overlay, marksContext: 'branch' })} />,
    );

    expect(boxes(marked.container)).toStrictEqual(before);
  });
});
