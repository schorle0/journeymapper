import { layoutDetail } from '@journeymapper/model';
import type {
  DetailLayout,
  DetailPage,
  Element,
  Id,
  JourneySnapshot,
  JourneyState,
} from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { freshnessText } from '../../format';
import { SEED_NOW, seedWorkspace } from '../../test/seed-state';
import { childGridPrefix, entityDomId } from '../dom-ids';
import { DETAIL_BOX_ATTRIBUTE, DetailLevel } from './DetailLevel';
import type { DetailLevelProps } from './DetailLevel';

// Zoom level 4 (DEPTH-CONTRACT 2.2 and 6.2) on the frailty demo: the shared care record step and
// its technical page, and "Reconcile the medicines list" with the medicines journey as its child.
// jsdom loads no CSS, so these tests read the inline boxes and the markup.

const workspace = seedWorkspace(SEED_NOW);
const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');

function journeyOf(journeyId: Id): JourneyState {
  const journey = workspace.journeys[journeyId];
  if (journey === undefined) throw new Error(`Expected the journey ${journeyId}.`);
  return journey;
}
const frailty = journeyOf(FRAILTY);
const medicines = journeyOf(MEDICINES);
const draft = frailty.draft;

function titled(title: string, snapshot: JourneySnapshot = draft): Element {
  const found = Object.values(snapshot.elements).find((element) => element.title === title);
  if (found === undefined) throw new Error(`Expected the element ${title}.`);
  return found;
}
const record = titled('Open the shared care record');
const reconcile = titled('Reconcile the medicines list');
const technicalPage = Object.values(draft.detailPages).find(
  (page) => page.title === 'How the shared care record connects',
);
if (technicalPage === undefined) throw new Error('Expected the seed’s technical page.');

function layoutFor(element: Element, snapshot: JourneySnapshot = draft): DetailLayout {
  const child =
    element.childJourneyId === undefined
      ? undefined
      : workspace.journeys[element.childJourneyId]?.draft;
  const layout = layoutDetail(snapshot, element.id, child);
  if (layout === null) throw new Error(`Expected ${element.title} to have detail.`);
  return layout;
}

function propsFor(
  element: Element,
  overrides: Partial<DetailLevelProps> = {},
  snapshot: JourneySnapshot = draft,
): DetailLevelProps {
  return {
    layout: layoutFor(element, snapshot),
    snapshot,
    ...(element.childJourneyId === MEDICINES ? { child: medicines } : {}),
    selection: { kind: 'element', elementId: element.id },
    now: SEED_NOW,
    onOpenJourney: vi.fn(),
    ...overrides,
  };
}

/** The snapshot with one detail page added to (or changed on) the shared care record step. */
function withPage(page: DetailPage, snapshot: JourneySnapshot = draft): JourneySnapshot {
  const owner = snapshot.elements[page.elementId];
  if (owner === undefined) throw new Error('Expected the page’s element.');
  const detailIds = owner.detailIds ?? [];
  return {
    ...snapshot,
    detailPages: { ...snapshot.detailPages, [page.id]: page },
    elements: {
      ...snapshot.elements,
      [owner.id]: {
        ...owner,
        detailIds: detailIds.includes(page.id) ? detailIds : [...detailIds, page.id],
      },
    },
  };
}

function pageBox(title: string): HTMLElement {
  return screen.getByRole('article', { name: title });
}

/** An item's text with its runs of white space collapsed, as the page shows it. */
function collapsed(node: Node): string {
  return (node.textContent ?? '').replaceAll(/\s+/g, ' ').trim();
}

/** Every id in the subtree, in document order. */
function idsIn(root: ParentNode): string[] {
  return [...root.querySelectorAll('[id]')].map((node) => node.id);
}

let consoleError: MockInstance<typeof console.error>;
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  // React reports bad props, keys and nesting through console.error.
  expect(consoleError).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

describe('DetailLevel root', () => {
  it.each([
    ['the shared care record step', record],
    ['Reconcile the medicines list', reconcile],
  ])('is a level 4 root the size of the layout bounds for %s', (_name, element) => {
    const props = propsFor(element);
    const { container } = render(<DetailLevel {...props} />);

    const root = container.firstElementChild;
    expect(root).toHaveClass('jm-level', 'jm-level--4');
    expect(root).toHaveAttribute('data-level', '4');
    expect(root).toHaveStyle({
      width: `${props.layout.bounds.width}px`,
      height: `${props.layout.bounds.height}px`,
    });
  });

  it('draws nothing for an element the snapshot does not hold', () => {
    const props = propsFor(record);
    const { container } = render(
      <DetailLevel {...props} layout={{ ...props.layout, elementId: 'not-an-element' }} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe('DetailLevel header', () => {
  it('shows the step’s title as a heading and where the step is, at the header’s box', () => {
    const props = propsFor(record);
    render(<DetailLevel {...props} />);

    const header = document.getElementById(entityDomId({ kind: 'element', elementId: record.id }));
    expect(header).not.toBeNull();
    expect(
      within(header as HTMLElement).getByRole('heading', { level: 2, name: record.title }),
    ).toBeInTheDocument();
    expect(header).toHaveTextContent('Detail of "Open the shared care record" in Access care.');
    const { header: box } = props.layout;
    expect(header).toHaveStyle({
      left: `${box.x}px`,
      top: `${box.y}px`,
      width: `${box.width}px`,
      height: `${box.height}px`,
    });
  });

  it('stands for the step: the element’s id, a named group, and the level’s one tab stop', () => {
    const { container, rerender } = render(<DetailLevel {...propsFor(record)} />);

    const header = screen.getByRole('group', { name: 'System: Open the shared care record' });
    expect(header).toHaveAttribute('id', entityDomId({ kind: 'element', elementId: record.id }));
    expect(header).toHaveAttribute('data-entity', 'element');
    expect(header).toHaveAttribute('tabindex', '0');
    expect(header).toHaveAttribute('aria-current', 'true');
    expect(header).toHaveAttribute(DETAIL_BOX_ATTRIBUTE, 'header');
    // The one tab stop of the level's own: the pages' text regions are the scroll stops.
    expect(container.querySelectorAll('[data-entity][tabindex="0"]')).toHaveLength(1);

    // Nothing selected (a click on empty canvas), it is still the tab stop.
    rerender(<DetailLevel {...propsFor(record, { selection: null })} />);
    expect(header).toHaveAttribute('tabindex', '0');
    expect(header).not.toHaveAttribute('aria-current');
    // No ring marks the selection: the whole frame is the step's.
    expect(header).not.toHaveClass('jm-selected');
  });

  it('leaves the stage out of the line when it has no name', () => {
    const stage = draft.stages[record.stageId];
    if (stage === undefined) throw new Error('Expected the step’s stage.');
    const snapshot = { ...draft, stages: { ...draft.stages, [stage.id]: { ...stage, name: ' ' } } };
    render(<DetailLevel {...propsFor(record, {}, snapshot)} />);

    expect(screen.getByText('Detail of "Open the shared care record".')).toBeInTheDocument();
  });
});

describe('DetailLevel pages', () => {
  it('shows the technical page at its box: title, kind, audience, freshness, references, body', () => {
    const props = propsFor(record);
    render(<DetailLevel {...props} />);

    const page = pageBox('How the shared care record connects');
    expect(
      within(page).getByRole('heading', { level: 3, name: 'How the shared care record connects' }),
    ).toBeInTheDocument();
    expect(within(page).getByText('Technical')).toBeInTheDocument();
    expect(
      within(page).getByText('For: Digital lead and Integration engineer'),
    ).toBeInTheDocument();
    expect(page.querySelector('.jm-freshness')).toHaveTextContent(
      freshnessText(technicalPage.freshness, SEED_NOW),
    );
    // The references, each with its label and its system.
    const references = within(page).getByRole('list', { name: 'References' });
    expect(within(references).getAllByRole('listitem').map(collapsed)).toStrictEqual([
      'Shared care record · Shared care record (demo)',
      'Frailty register export · Frailty register (demo)',
    ]);
    // The body: a paragraph, then the list, which renders as a list.
    expect(
      within(page).getByText(/^The shared care record gives whoever answers the call/),
    ).toBeInTheDocument();
    const body = within(page).getByRole('region', {
      name: 'Text of How the shared care record connects',
    });
    const lists = within(body).getAllByRole('list');
    expect(lists).toHaveLength(2);
    expect(
      within(lists[1] as HTMLElement)
        .getAllByRole('listitem')
        .map(collapsed),
    ).toStrictEqual([
      'Call handlers can read the record but not change it.',
      'Each service sends its updates every night.',
      'Every time someone opens a record, it is logged against their name.',
    ]);
    const [box] = props.layout.pages;
    if (box === undefined) throw new Error('Expected the page’s box.');
    expect(page).toHaveStyle({
      left: `${box.rect.x}px`,
      top: `${box.rect.y}px`,
      width: `${box.rect.width}px`,
      height: `${box.rect.height}px`,
    });
    expect(page).toHaveAttribute(DETAIL_BOX_ATTRIBUTE, technicalPage.id);
  });

  it('keeps the kind and the audience apart in what is read, though the dot is skipped', () => {
    render(<DetailLevel {...propsFor(record)} />);

    const meta = pageBox('How the shared care record connects').querySelector(
      '.jm-detail-page__meta',
    );
    expect(meta).toHaveTextContent('Technical · For: Digital lead and Integration engineer');
    expect(meta?.querySelector('[aria-hidden="true"]')).toHaveTextContent('·');
  });

  it('puts the references and the body in a region that takes focus, so it can scroll', () => {
    render(<DetailLevel {...propsFor(record)} />);

    const body = screen.getByRole('region', {
      name: 'Text of How the shared care record connects',
    });
    expect(body).toHaveClass('jm-detail-page__body');
    expect(body).toHaveAttribute('tabindex', '0');
    expect(within(body).getByRole('list', { name: 'References' })).toBeInTheDocument();
    expect(within(body).getByText(/^The shared care record gives/)).toBeInTheDocument();
  });

  it('draws the body’s headings one level below the page’s title', () => {
    const snapshot = withPage({ ...technicalPage, body: '# First\n\n## Second\n\n### Third' });
    render(<DetailLevel {...propsFor(record, {}, snapshot)} />);

    const page = pageBox('How the shared care record connects');
    expect(within(page).getByRole('heading', { level: 4, name: 'First' })).toBeInTheDocument();
    expect(within(page).getByRole('heading', { level: 5, name: 'Second' })).toBeInTheDocument();
    expect(within(page).getByRole('heading', { level: 6, name: 'Third' })).toBeInTheDocument();
  });

  it('says "For everyone" for a page addressed to nobody, or only to blank roles', () => {
    for (const audienceRoles of [[], [' ', '']]) {
      const snapshot = withPage({ ...technicalPage, audienceRoles });
      const { unmount } = render(<DetailLevel {...propsFor(record, {}, snapshot)} />);

      const page = pageBox('How the shared care record connects');
      expect(within(page).getByText('For everyone')).toBeInTheDocument();
      expect(within(page).queryByText(/^For:/)).not.toBeInTheDocument();
      unmount();
    }
  });

  it('lists three roles as a sentence does', () => {
    const snapshot = withPage({
      ...technicalPage,
      audienceRoles: ['Digital lead', 'Integration engineer', 'Duty nurse'],
    });
    render(<DetailLevel {...propsFor(record, {}, snapshot)} />);

    expect(
      screen.getByText('For: Digital lead, Integration engineer and Duty nurse'),
    ).toBeInTheDocument();
  });

  it('shows no references for a page without any, and the label alone for a bare reference', () => {
    const { unmount } = render(
      <DetailLevel {...propsFor(record, {}, withPage({ ...technicalPage, refs: [] }))} />,
    );
    const page = pageBox('How the shared care record connects');
    expect(within(page).queryByText('References')).not.toBeInTheDocument();
    expect(within(page).queryByRole('list', { name: 'References' })).not.toBeInTheDocument();
    // The body is still there.
    expect(within(page).getByText(/^The shared care record gives/)).toBeInTheDocument();
    unmount();

    const refs = [
      { label: 'Runbook' },
      { label: 'API', url: 'https://example.com/api' },
      { label: 'Feed', system: 'Register', url: 'https://example.com/feed' },
    ];
    render(<DetailLevel {...propsFor(record, {}, withPage({ ...technicalPage, refs }))} />);
    expect(
      within(screen.getByRole('list', { name: 'References' }))
        .getAllByRole('listitem')
        .map(collapsed),
    ).toStrictEqual([
      'Runbook',
      'API · https://example.com/api',
      'Feed · Register, https://example.com/feed',
    ]);
    // An address is shown as text: only the page's body makes links.
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('says so for a page with no text', () => {
    render(
      <DetailLevel
        {...propsFor(record, {}, withPage({ ...technicalPage, body: '  \n ', refs: [] }))}
      />,
    );
    expect(
      within(pageBox('How the shared care record connects')).getByText('No text yet.'),
    ).toBeInTheDocument();
  });

  it('draws each page in the step’s order, each at its own box', () => {
    const second: DetailPage = {
      ...technicalPage,
      id: 'second-page',
      kind: 'manual',
      title: 'How to read the record',
      refs: [],
      audienceRoles: ['Duty nurse'],
      body: 'Open it from the call screen.',
    };
    const snapshot = withPage(second);
    const props = propsFor(record, {}, snapshot);
    render(<DetailLevel {...props} />);

    const pages = screen.getAllByRole('article');
    expect(pages.map((page) => page.getAttribute('aria-labelledby'))).toHaveLength(2);
    expect(pages.map((page) => within(page).getByRole('heading').textContent)).toStrictEqual([
      'How the shared care record connects',
      'How to read the record',
    ]);
    expect(within(pages[1] as HTMLElement).getByText('Manual')).toBeInTheDocument();
    expect(within(pages[1] as HTMLElement).getByText('For: Duty nurse')).toBeInTheDocument();
    expect(props.layout.pages).toHaveLength(2);
    props.layout.pages.forEach((box, index) => {
      expect(pages[index]).toHaveStyle({ top: `${box.rect.y}px`, height: `${box.rect.height}px` });
    });
  });

  it('draws no page and no child journey for a step that has only pages', () => {
    const { container } = render(<DetailLevel {...propsFor(record)} />);

    expect(container.querySelector('.jm-detail-child')).toBeNull();
    expect(container.querySelector('[role="grid"]')).toBeNull();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('DetailLevel child journey', () => {
  const name = medicines.draft.journey.name;

  it('shows the heading and Open this journey for a step with a child journey and no pages', () => {
    const props = propsFor(reconcile);
    const { container } = render(<DetailLevel {...props} />);

    expect(screen.queryByRole('article')).not.toBeInTheDocument();
    const heading = screen.getByRole('heading', {
      level: 3,
      name: `Blueprinted in detail: ${name}`,
    });
    const band = heading.parentElement;
    expect(band).toHaveAttribute(DETAIL_BOX_ATTRIBUTE, 'child');
    const child = props.layout.child;
    if (child === undefined) throw new Error('Expected the child journey’s boxes.');
    expect(band).toHaveStyle({
      left: `${child.heading.x}px`,
      top: `${child.heading.y}px`,
      width: `${child.heading.width}px`,
      height: `${child.heading.height}px`,
    });
    expect(
      within(band as HTMLElement).getByRole('button', { name: 'Open this journey' }),
    ).toHaveAttribute('type', 'button');
    // The grid sits at the child journey's origin.
    expect(container.querySelector('.jm-detail-child__grid')).toHaveStyle({
      left: `${child.origin.x}px`,
      top: `${child.origin.y}px`,
    });
  });

  it('goes to the child journey with Open this journey', async () => {
    const user = userEvent.setup();
    const onOpenJourney = vi.fn();
    render(<DetailLevel {...propsFor(reconcile, { onOpenJourney })} />);

    await user.click(screen.getByRole('button', { name: 'Open this journey' }));

    expect(onOpenJourney).toHaveBeenCalledExactlyOnceWith(MEDICINES);
  });

  it('draws the child journey’s grid read-only at level 1, with every card at its box', () => {
    const props = propsFor(reconcile);
    const { container } = render(<DetailLevel {...props} />);

    const grid = screen.getByRole('grid', { name: `${name} blueprint` });
    expect(grid).toHaveAttribute('aria-readonly', 'true');
    expect(container.querySelector('.jm-detail-child__grid > .jm-level')).toHaveClass(
      'jm-level--1',
    );
    const cards = grid.querySelectorAll('.jm-card');
    const boxes = props.layout.child?.grid.cards ?? [];
    expect(boxes.length).toBeGreaterThan(3);
    expect(cards).toHaveLength(boxes.length);
    for (const card of cards) {
      expect(card).toHaveClass('jm-card--level-1');
      expect(card).toHaveStyle({ width: '184px', height: '48px' });
    }
    const first = medicines.draft.elements[boxes[0]?.elementId ?? ''];
    expect(first).toBeDefined();
    expect(within(grid).getByText(first?.title ?? '')).toBeInTheDocument();
  });

  it('lets nothing in the child journey’s grid take focus or be selected', () => {
    const { container } = render(
      <DetailLevel
        {...propsFor(reconcile, {
          // Even were the selection one of its cards, it is not selected here.
          selection: {
            kind: 'element',
            elementId: Object.keys(medicines.draft.elements)[0] ?? '',
          },
        })}
      />,
    );

    const grid = container.querySelector('.jm-detail-child__grid');
    expect(grid?.querySelectorAll('[data-entity]').length).toBeGreaterThan(10);
    expect(grid?.querySelectorAll('[tabindex]')).toHaveLength(0);
    expect(grid?.querySelectorAll('[aria-current], .jm-selected')).toHaveLength(0);
  });

  it('gives the child journey’s grid its own prefix, so no id repeats one of the canvas', () => {
    const { container } = render(<DetailLevel {...propsFor(reconcile)} />);

    const ids = idsIn(container.querySelector('.jm-detail-child__grid') ?? document);
    expect(ids.length).toBeGreaterThan(10);
    for (const id of ids) {
      expect(id.startsWith(childGridPrefix())).toBe(true);
    }
    // No card of the child journey answers to the plain id the canvas looks the selection up by.
    for (const elementId of Object.keys(medicines.draft.elements)) {
      expect(document.getElementById(entityDomId({ kind: 'element', elementId }))).toBeNull();
    }
  });

  it('marks the child journey’s cards with detail or under investigation', () => {
    const [first = '', second = ''] = Object.keys(medicines.draft.elements);
    render(
      <DetailLevel
        {...propsFor(reconcile, {
          childDetails: new Set([first]),
          investigations: new Set([second]),
        })}
      />,
    );

    const card = (elementId: Id) =>
      document.getElementById(entityDomId({ kind: 'element', elementId }, childGridPrefix()));
    expect(card(first)).toHaveClass('jm-card--has-detail');
    expect(card(first)).toHaveAccessibleName(/, has detail$/);
    expect(card(second)).toHaveClass('jm-card--investigating');
  });
});

describe('DetailLevel ids', () => {
  it.each([
    ['the shared care record step', record],
    ['Reconcile the medicines list', reconcile],
  ])('writes no id twice for %s, even with the fading layer beside it', (_name, element) => {
    const { container } = render(
      <>
        <DetailLevel {...propsFor(element)} />
        <DetailLevel {...propsFor(element, { idSuffix: '-out' })} />
      </>,
    );

    const ids = idsIn(container);
    expect(ids.length).toBeGreaterThan(element === record ? 4 : 20);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('puts the prefix before and the suffix after every id', () => {
    const snapshot = withPage({ ...technicalPage, id: 'extra', title: 'Another page' }, draft);
    const element = snapshot.elements[record.id] ?? record;
    const both = { ...element, childJourneyId: MEDICINES };
    const withChild = { ...snapshot, elements: { ...snapshot.elements, [record.id]: both } };
    const { container } = render(
      <DetailLevel
        {...propsFor(both, { idPrefix: 'left-', idSuffix: '-out' }, withChild)}
        child={medicines}
      />,
    );

    const ids = idsIn(container);
    expect(ids.length).toBeGreaterThan(20);
    for (const id of ids) {
      expect(id.startsWith('left-')).toBe(true);
      expect(id.endsWith('-out')).toBe(true);
    }
    // Every aria-labelledby points at an id in the level.
    for (const node of container.querySelectorAll('[aria-labelledby]')) {
      const target = node.getAttribute('aria-labelledby') ?? '';
      expect(ids).toContain(target);
    }
  });
});
