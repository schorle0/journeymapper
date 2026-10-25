import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { TOOLBAR_ROOM } from '../view';
import type { Level } from '../view';
import { Toolbar } from './Toolbar';
import type { ToolbarProps } from './Toolbar';
import { ToolbarMenu } from './ToolbarMenu';

// The canvas toolbar (VISUAL-CONTRACT 5.3): its tools, its one tab stop, and its menus, which
// follow the menu button pattern.

function propsWith(overrides: Partial<ToolbarProps> = {}): ToolbarProps {
  const levels = ([0, 1, 2, 3, 4] as const).map((level) => ({
    level,
    enabled: level <= 2,
    go: vi.fn(),
  }));
  return {
    level: 1,
    scale: 0.72,
    levels,
    onZoomOut: vi.fn(),
    onZoomIn: vi.fn(),
    filter: 'everything',
    onFilter: vi.fn(),
    add: { step: vi.fn(), stage: vi.fn(), lane: null },
    link: vi.fn(),
    ...overrides,
  };
}

const toolbar = () => screen.getByRole('toolbar', { name: 'Canvas tools' });
/** The toolbar's own controls, in order (not a menu's items). */
const tools = () => [...toolbar().querySelectorAll<HTMLElement>('[data-tool]')];
const button = (name: string | RegExp) => within(toolbar()).getByRole('button', { name });

describe('Toolbar', () => {
  it('holds Add, Link, the zoom level, zoom out, the amount, zoom in and the filter, in order', () => {
    render(<Toolbar {...propsWith()} />);

    expect(tools().map((tool) => tool.getAttribute('aria-label'))).toStrictEqual([
      'Add',
      'Link to another step',
      'Zoom level: Journey',
      'Zoom out',
      'Zoom in',
      'Show: Everything',
    ]);
    expect(button('Zoom level: Journey')).toHaveTextContent('Journey');
    expect(button('Show: Everything')).toHaveTextContent('Everything');
    // The amount is read with its word, and shows the percentage alone.
    const amount = toolbar().querySelector('.jm-toolbar__zoom');
    expect(amount).toHaveTextContent(/^Zoom: 72%$/);
    expect(amount?.querySelector('.jm-visually-hidden')).toHaveTextContent('Zoom:');
    expect(button('Zoom out')).toHaveAttribute('aria-keyshortcuts', '-');
    expect(button('Zoom in')).toHaveAttribute('aria-keyshortcuts', '+');
  });

  it('names the level menu and the filter menu by what they show', () => {
    render(<Toolbar {...propsWith({ level: 3, filter: 'todayAndPlanned', scale: 1.5 })} />);

    expect(button('Zoom level: Step')).toBeInTheDocument();
    expect(button('Show: Today and planned')).toHaveTextContent('Today and planned');
    expect(toolbar().querySelector('.jm-toolbar__zoom')).toHaveTextContent('150%');
  });

  it('zooms out and in, and links, from its buttons', async () => {
    const user = userEvent.setup();
    const props = propsWith();
    render(<Toolbar {...props} />);

    await user.click(button('Zoom out'));
    await user.click(button('Zoom in'));
    await user.click(button('Zoom in'));
    await user.click(button('Link to another step'));

    expect(props.onZoomOut).toHaveBeenCalledTimes(1);
    expect(props.onZoomIn).toHaveBeenCalledTimes(2);
    expect(props.link).toHaveBeenCalledTimes(1);
  });

  it('shows Link as unavailable, and does nothing, while no step can be linked', async () => {
    const user = userEvent.setup();
    render(<Toolbar {...propsWith({ link: null })} />);

    const link = button('Link to another step');
    expect(link).toHaveAttribute('aria-disabled', 'true');
    // It stays in the toolbar's order, so the arrows can still reach it.
    expect(link).toHaveAttribute('data-tool');
    await user.click(link);
  });

  it('is one tab stop, with the arrows, Home and End between its controls', async () => {
    const user = userEvent.setup();
    render(
      <>
        <button type="button">Before</button>
        <Toolbar {...propsWith()} />
        <button type="button">After</button>
      </>,
    );

    expect(tools().filter((tool) => tool.tabIndex === 0)).toStrictEqual([tools()[0]]);
    await user.tab();
    await user.tab();
    expect(button('Add')).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(button('Link to another step')).toHaveFocus();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(button('Zoom out')).toHaveFocus();
    await user.keyboard('{End}');
    expect(button('Show: Everything')).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(button('Show: Everything')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(button('Add')).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(button('Add')).toHaveFocus();
    // The tab stop follows the focus: Tab leaves the toolbar, Shift+Tab comes back to it.
    await user.keyboard('{ArrowRight}{ArrowRight}');
    await user.tab();
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(button(/^Zoom level/)).toHaveFocus();
  });

  it('leaves the arrows with a modifier, and other keys, to the page', () => {
    render(<Toolbar {...propsWith()} />);
    const add = button('Add');
    act(() => {
      add.focus();
    });

    expect(fireEvent.keyDown(add, { key: 'ArrowRight', shiftKey: true })).toBe(true);
    expect(fireEvent.keyDown(add, { key: 'ArrowRight', altKey: true })).toBe(true);
    expect(fireEvent.keyDown(add, { key: 'a' })).toBe(true);
    expect(add).toHaveFocus();
    expect(fireEvent.keyDown(add, { key: 'ArrowRight' })).toBe(false);
  });

  describe('Add', () => {
    it('offers a step (as N does), a stage and a lane, each only where it can be added', async () => {
      const user = userEvent.setup();
      const props = propsWith();
      render(<Toolbar {...props} />);

      await user.click(button('Add'));

      const menu = screen.getByRole('menu', { name: 'Add' });
      const items = within(menu).getAllByRole('menuitem');
      expect(items.map((item) => item.textContent)).toStrictEqual(['StepN', 'Stage', 'Lane']);
      expect(items[0]).toHaveAttribute('aria-keyshortcuts', 'N');
      expect(items[0]).toHaveAccessibleName('Step');
      expect(items.map((item) => item.getAttribute('aria-disabled'))).toStrictEqual([
        null,
        null,
        'true',
      ]);
      expect(items[0]).toHaveFocus();

      await user.click(items[1] as HTMLElement);
      expect(props.add.stage).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('menu')).toBeNull();
      expect(button('Add')).toHaveFocus();

      await user.click(button('Add'));
      await user.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Lane' }));
      // A disabled item does nothing and leaves the menu open.
      expect(screen.getByRole('menu')).toBeInTheDocument();
      await user.keyboard('{Enter}');
      expect(screen.getByRole('menu')).toBeInTheDocument();
      await user.keyboard('{Home}{Enter}');
      expect(props.add.step).toHaveBeenCalledTimes(1);
      expect(props.add.stage).toHaveBeenCalledTimes(1);
    });
  });

  describe('the zoom level menu', () => {
    it('lists the five levels, checks the one on screen, and goes to the one chosen', async () => {
      const user = userEvent.setup();
      const props = propsWith({ level: 2 });
      render(<Toolbar {...props} />);

      await user.click(button('Zoom level: Stage'));

      const menu = screen.getByRole('menu', { name: 'Zoom level: Stage' });
      const items = within(menu).getAllByRole('menuitemradio');
      expect(items.map((item) => item.textContent)).toStrictEqual([
        'Service',
        'Journey',
        '✓Stage',
        'Step',
        'Detail',
      ]);
      expect(items.map((item) => item.getAttribute('aria-checked'))).toStrictEqual([
        'false',
        'false',
        'true',
        'false',
        'false',
      ]);
      expect(items.map((item) => item.getAttribute('aria-disabled'))).toStrictEqual([
        null,
        null,
        null,
        'true',
        'true',
      ]);
      // The menu opens on the checked level.
      expect(items[2]).toHaveFocus();

      await user.keyboard('{ArrowUp}{Enter}');
      expect(props.levels[1]?.go).toHaveBeenCalledTimes(1);
      expect(button('Zoom level: Stage')).toHaveFocus();
    });
  });

  describe('the filter menu', () => {
    it.each(['everything', 'todayAndPlanned', 'today'] as const)(
      'checks %s and sets the one chosen',
      async (filter) => {
        const user = userEvent.setup();
        const props = propsWith({ filter });
        render(<Toolbar {...props} />);

        await user.click(button(/^Show: /));

        const items = within(screen.getByRole('menu')).getAllByRole('menuitemradio');
        expect(
          items.map((item) => item.querySelector('.jm-toolbar-menu__text')?.textContent),
        ).toStrictEqual(['Everything', 'Today and planned', 'Today']);
        const checked = items.filter((item) => item.getAttribute('aria-checked') === 'true');
        expect(checked).toHaveLength(1);
        expect(checked[0]).toHaveFocus();
        await user.click(items[2] as HTMLElement);
        expect(props.onFilter).toHaveBeenCalledExactlyOnceWith('today');
      },
    );
  });

  it('takes the room at the foot of the canvas that a fit leaves it', () => {
    const read = (path: string) =>
      readFileSync(resolve(import.meta.dirname, path), 'utf8').replaceAll(/\s+/g, ' ');
    const css = read('Toolbar.css');
    const tokens = read('../styles/tokens.css');
    const token = (name: string): number => {
      const match = new RegExp(`--${name}: (\\d+)px;`).exec(tokens);
      if (match === null) throw new Error(`Expected the token --${name}.`);
      return Number(match[1]);
    };
    const toolbar = /\.jm-toolbar \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(toolbar).toContain('bottom: var(--jm-space-4);');
    expect(toolbar).toContain('padding: var(--jm-space-1);');
    expect(toolbar).toContain('border: 1px solid var(--jm-color-border);');
    expect(css).toMatch(/\.jm-toolbar__button \{[^}]*height: 44px;/);
    // A 44 px control, the padding and a hairline above and below it, and the gap under it.
    expect(44 + 2 * token('jm-space-1') + 2 * 1 + token('jm-space-4')).toBe(TOOLBAR_ROOM);
  });

  it('makes every control a 44 px target, from the stylesheet', () => {
    const css = readFileSync(resolve(import.meta.dirname, 'Toolbar.css'), 'utf8').replaceAll(
      /\s+/g,
      ' ',
    );
    expect(css).toMatch(/\.jm-toolbar__button \{[^}]*min-width: 44px;[^}]*height: 44px;/);
    expect(css).toMatch(/\.jm-toolbar__button--icon \{[^}]*width: 44px;/);
    expect(css).toMatch(/\.jm-toolbar-menu__item \{[^}]*min-height: 44px;/);
    // The press's scale is motion, so it waits for no reduced-motion preference.
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: no-preference\) \{ \.jm-toolbar__button:active[^}]*transform: scale/,
    );
  });
});

describe('ToolbarMenu', () => {
  const items = (onSelect = vi.fn()) => [
    { text: 'One', onSelect },
    { text: 'Two', onSelect, disabled: true },
    { text: 'Three', onSelect },
    { text: 'Four', onSelect },
  ];

  function renderMenu(onSelect = vi.fn()) {
    render(
      <>
        <ToolbarMenu label="Things" items={items(onSelect)} itemAttribute="data-tool">
          Things
        </ToolbarMenu>
        <button type="button">Elsewhere</button>
      </>,
    );
    return screen.getByRole('button', { name: 'Things' });
  }

  it('says it opens a menu, and whether it is open', async () => {
    const user = userEvent.setup();
    const trigger = renderMenu();
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).not.toHaveAttribute('aria-controls');

    await user.click(trigger);

    const menu = screen.getByRole('menu', { name: 'Things' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(trigger).toHaveAttribute('aria-controls', menu.id);
    await user.click(trigger);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it('opens on the first item with Down and Enter, and on the last with Up', async () => {
    const user = userEvent.setup();
    const trigger = renderMenu();
    act(() => {
      trigger.focus();
    });

    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'One' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(trigger).toHaveFocus();

    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('menuitem', { name: 'Four' })).toHaveFocus();
    await user.keyboard('{Escape}{Enter}');
    expect(screen.getByRole('menuitem', { name: 'One' })).toHaveFocus();
  });

  it('moves between the items it can choose with the arrows, round the ends, and Home and End', async () => {
    const user = userEvent.setup();
    const trigger = renderMenu();
    await user.click(trigger);
    const item = (name: string) => screen.getByRole('menuitem', { name });

    await user.keyboard('{ArrowDown}');
    // Two can't be chosen, so the arrows pass over it.
    expect(item('Three')).toHaveFocus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(item('One')).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(item('Four')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(item('One')).toHaveFocus();
    await user.keyboard('{End}');
    expect(item('Four')).toHaveFocus();
  });

  it('keeps its keys from the toolbar around it', async () => {
    const user = userEvent.setup();
    const outer = vi.fn();
    render(
      <div onKeyDown={outer}>
        <ToolbarMenu label="Things" items={items()} itemAttribute="data-tool">
          Things
        </ToolbarMenu>
      </div>,
    );
    await user.click(screen.getByRole('button', { name: 'Things' }));
    outer.mockClear();

    await user.keyboard('{ArrowDown}{End}{Escape}');

    expect(outer).not.toHaveBeenCalled();
  });

  it('chooses an item with Enter and closes, giving the focus back', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const trigger = renderMenu(onSelect);
    await user.click(trigger);

    await user.keyboard('{End}{Enter}');

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it('closes with Tab and moves on, and with a press outside', async () => {
    const user = userEvent.setup();
    const trigger = renderMenu();
    await user.click(trigger);

    await user.tab();
    expect(screen.queryByRole('menu')).toBeNull();

    await user.click(trigger);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByRole('button', { name: 'Elsewhere' })).toHaveFocus();
  });

  it('marks a choice’s items as radios, the current one checked', async () => {
    const user = userEvent.setup();
    render(
      <ToolbarMenu
        label="Pick"
        itemAttribute="data-tool"
        items={[
          { text: 'A', onSelect: vi.fn(), checked: false },
          { text: 'B', onSelect: vi.fn(), checked: true },
        ]}
      >
        Pick
      </ToolbarMenu>,
    );
    await user.click(screen.getByRole('button', { name: 'Pick' }));

    expect(screen.queryAllByRole('menuitem')).toHaveLength(0);
    const radios = screen.getAllByRole('menuitemradio');
    expect(radios.map((radio) => radio.getAttribute('aria-checked'))).toStrictEqual([
      'false',
      'true',
    ]);
    expect(radios[1]).toHaveFocus();
  });
});

describe('Toolbar level names', () => {
  it.each([
    [0, 'Service'],
    [1, 'Journey'],
    [2, 'Stage'],
    [3, 'Step'],
    [4, 'Detail'],
  ] as const satisfies readonly (readonly [Level, string])[])(
    'names level %i %s',
    (level, name) => {
      render(<Toolbar {...propsWith({ level })} />);
      expect(button(`Zoom level: ${name}`)).toHaveTextContent(name);
    },
  );
});
