import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { mainActionOf } from './OfficialLine';
import type { OfficialLineProps } from './OfficialLine';
import { TopBar } from './TopBar';
import type { TopBarProps } from './TopBar';

// The top bar as round 4 draws it (VISUAL-CONTRACT 5.3): where you are at the left, the actions
// at the right with one primary button, and the quiet row of the official line and the links.

function line(overrides: Partial<OfficialLineProps> = {}): OfficialLineProps {
  return {
    official: { number: 2, releasedAt: '2026-10-20T09:00:00.000Z' },
    unreleased: 3,
    onShowChanges: vi.fn(),
    onProposeRelease: vi.fn(),
    onRelease: vi.fn(),
    releasing: false,
    ...overrides,
  };
}

function props(overrides: Partial<TopBarProps> = {}): TopBarProps {
  const panel = (id: string) => ({ open: false, panelId: id, onToggle: vi.fn() });
  return {
    crumbs: [
      { level: 0, name: 'Frailty service' },
      { level: 1, name: 'Frailty pathway' },
    ],
    onGo: vi.fn(),
    canUndo: true,
    canRedo: false,
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    canExport: true,
    exporting: false,
    onExport: vi.fn(),
    backingUp: false,
    onBackup: vi.fn(),
    suggestions: { ...panel('s'), waiting: 2 },
    branches: { ...panel('b'), shared: 0 },
    decisions: { ...panel('d'), waiting: 1 },
    audit: { ...panel('a'), first: 4 },
    boardHref: '/board',
    live: 'open',
    ...overrides,
  };
}

const bar = () => screen.getByRole('banner');

describe('TopBar', () => {
  it('says where you are at the left: the mark, the name, the breadcrumb and the Blueprint tag', () => {
    render(<TopBar {...props()} />);

    const where = bar().querySelector('.jm-topbar__where');
    expect(where?.querySelector('.jm-topbar__mark')).toHaveAttribute('aria-hidden', 'true');
    expect(within(bar()).getByRole('heading', { level: 1 })).toHaveTextContent(/^journeymapper$/);
    expect(
      within(where as HTMLElement).getByRole('navigation', { name: 'Zoom levels' }),
    ).toBeInTheDocument();
    expect(where?.lastElementChild).toHaveTextContent(/^Blueprint$/);
    expect(where?.lastElementChild).toHaveClass('jm-topbar__tag');
  });

  it('holds Undo, Redo, the four panels, Export and the main action at the right, in order', () => {
    render(<TopBar {...props({ line: line() })} />);

    const actions = bar().querySelector<HTMLElement>('.jm-topbar__actions');
    if (actions === null) throw new Error('Expected the actions.');
    expect(
      within(actions)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label') ?? button.textContent),
    ).toStrictEqual([
      'Undo',
      'Redo',
      'Suggestions, 2 waiting',
      'Branches',
      'Decisions, 1 waiting',
      expect.stringMatching(/^Audit/),
      'Export',
      'Propose release',
    ]);
    const main = within(actions).getByRole('button', { name: 'Propose release' });
    expect(main).toHaveClass('jm-button--primary', 'jm-topbar__main');
    // The one primary button in the bar; the panels' buttons are ghosts with grey counts.
    expect(bar().querySelectorAll('.jm-button--primary')).toHaveLength(1);
    for (const name of [/^Suggestions/, /^Branches/, /^Decisions/, /^Audit/]) {
      expect(within(actions).getByRole('button', { name })).toHaveClass('jm-button--ghost');
    }
    expect(within(actions).getByRole('button', { name: 'Export' })).not.toHaveClass(
      'jm-button--ghost',
      'jm-button--primary',
    );
    // Audit's count is red; the others' are grey.
    expect(actions.querySelectorAll('.jm-suggestions-button__badge--fix')).toHaveLength(1);
    expect(
      within(actions)
        .getByRole('button', { name: /^Audit/ })
        .querySelector('.jm-suggestions-button__badge--fix'),
    ).not.toBeNull();
  });

  it('undoes and redoes from its icon buttons, and says when there is nothing to redo', async () => {
    const user = userEvent.setup();
    const given = props();
    render(<TopBar {...given} />);

    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(given.onUndo).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Redo' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveAttribute(
      'aria-keyshortcuts',
      'Control+Z Meta+Z',
    );
  });

  it('puts the official line, My step, Board and the live status on the quiet row', () => {
    render(<TopBar {...props({ line: line() })} />);

    const quiet = bar().querySelector<HTMLElement>('.jm-topbar__row--quiet');
    if (quiet === null) throw new Error('Expected the quiet row.');
    const official = within(quiet).getByRole('region', { name: 'Official version' });
    expect(official).toHaveTextContent(/^Official: version 2/);
    expect(within(official).getByRole('button', { name: 'Show changes' })).toHaveClass(
      'jm-button--link',
    );
    // Its action is the bar's primary button, not a button of its own.
    expect(within(official).queryByRole('button', { name: 'Propose release' })).toBeNull();
    expect(
      within(quiet)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toStrictEqual(['My step', 'Board']);
    expect(quiet.querySelector('.jm-live')).not.toBeNull();
  });

  it('keeps the links on the quiet row without an official line', () => {
    render(<TopBar {...props()} />);

    expect(screen.queryByRole('region', { name: 'Official version' })).toBeNull();
    expect(bar().querySelector('.jm-topbar__main')).toBeNull();
    const quiet = bar().querySelector<HTMLElement>('.jm-topbar__row--quiet');
    expect(within(quiet as HTMLElement).getAllByRole('link')).toHaveLength(2);
  });

  it('runs the main action from its button', async () => {
    const user = userEvent.setup();
    const given = line({ official: null, unreleased: 0 });
    render(<TopBar {...props({ line: given })} />);

    await user.click(screen.getByRole('button', { name: 'Release version 1' }));

    expect(given.onRelease).toHaveBeenCalledTimes(1);
  });

  it('gives way in the breadcrumb’s levels above first, from the stylesheets', () => {
    // jsdom does no layout, so this reads the rules that set the order; a browser check measured
    // it at 1024 to 1440 px (the current name whole up to its cap, every name in its title).
    const read = (name: string) =>
      readFileSync(resolve(import.meta.dirname, name), 'utf8').replaceAll(/\s+/g, ' ');
    const crumbs = read('Breadcrumb.css');
    /** The declarations of the rule with exactly this selector, comments aside. */
    const rule = (selector: string): string => {
      for (const block of crumbs.split('}')) {
        const [head = '', body = ''] = block.split('{');
        if (head.replace(/^.*\*\//, '').trim() === selector) {
          return body;
        }
      }
      throw new Error(`Expected the rule ${selector}.`);
    };
    // The levels above shrink first, by far: each down to its padding and an ellipsis, with the
    // separator before it after the first.
    const above = rule('.jm-breadcrumb__item:not(:last-child)');
    expect(above).toContain('flex-shrink: 100000;');
    expect(above).toContain('min-width: calc(2 * var(--jm-space-2) + 1em);');
    expect(rule('.jm-breadcrumb__item:not(:first-child, :last-child)')).toContain(
      'min-width: calc(2 * var(--jm-space-1) + 0.5em + 2 * var(--jm-space-2) + 1em);',
    );
    // The current level shrinks only after them, and never past its cap.
    expect(rule('.jm-breadcrumb__item:last-child')).toContain('flex-shrink: 1;');
    expect(rule('.jm-breadcrumb__button, .jm-breadcrumb__current')).toContain('max-width: 280px;');
    expect(rule('.jm-breadcrumb__button, .jm-breadcrumb__current')).toContain(
      'text-overflow: ellipsis;',
    );
    // In the bar it takes no more room than its names need, and the tag gives its room below
    // 1366 px.
    const bar = read('TopBar.css');
    expect(bar).toMatch(/\.jm-topbar__where > \.jm-breadcrumb \{ flex: 0 1 auto; min-width: 0; \}/);
    expect(bar).toContain('@media (max-width: 1365.98px) { .jm-topbar__tag { display: none; } }');
  });

  it('keeps every name of the breadcrumb whole in its title', () => {
    render(
      <TopBar
        {...props({
          crumbs: [
            { level: 0, name: 'Frailty pathway (demo)' },
            { level: 1, name: 'Frailty pathway, end to end (demo)' },
            { level: 2, name: 'Access care' },
            { level: 3, name: 'Ask for help' },
          ],
        })}
      />,
    );

    const crumbs = bar().querySelectorAll('.jm-breadcrumb__button, .jm-breadcrumb__current');
    expect(
      [...crumbs].map((crumb) => [crumb.className, crumb.getAttribute('title')]),
    ).toStrictEqual([
      ['jm-breadcrumb__button', 'Frailty pathway (demo)'],
      ['jm-breadcrumb__button', 'Frailty pathway, end to end (demo)'],
      ['jm-breadcrumb__button', 'Access care'],
      ['jm-breadcrumb__current', 'Ask for help'],
    ]);
  });

  it('wraps rather than cuts anything off, from the stylesheet', () => {
    const css = readFileSync(resolve(import.meta.dirname, 'TopBar.css'), 'utf8').replaceAll(
      /\s+/g,
      ' ',
    );
    expect(css).toMatch(/\.jm-topbar__row \{[^}]*flex-wrap: wrap;/);
    expect(css).toMatch(/\.jm-topbar__actions \{[^}]*flex-wrap: wrap;/);
    expect(css).not.toMatch(/\.jm-topbar[^{]*\{[^}]*overflow: hidden/);
  });

  it('lets its buttons wrap among themselves on a window narrower than they are, from the stylesheet', () => {
    // jsdom does no layout, so this reads the rule; a browser check measured 768 to 1920 px, with
    // nothing past the window, and the bar unchanged wherever the buttons fit (B82, M8-30).
    const css = readFileSync(resolve(import.meta.dirname, 'TopBar.css'), 'utf8').replaceAll(
      /\s+/g,
      ' ',
    );
    const actions = /\.jm-topbar__actions \{([^}]*)\}/.exec(css)?.[1] ?? '';
    // They may give way to the row's width, never below their widest button, and wrap there,
    // right-aligned under where you are.
    expect(actions).toContain('flex: 0 1 auto;');
    expect(actions).toContain('flex-wrap: wrap;');
    expect(actions).toContain('justify-content: flex-end;');
    expect(actions).not.toContain('flex: none;');
    expect(actions).not.toContain('min-width: 0;');
  });
});

describe('mainActionOf', () => {
  it('is none without an official line', () => {
    expect(mainActionOf(null)).toBeNull();
  });

  it('releases version 1 while the journey has no official version', () => {
    const given = line({ official: null, unreleased: 0 });
    expect(mainActionOf(given)).toStrictEqual({
      label: 'Release version 1',
      onClick: given.onRelease,
      unavailable: false,
    });
    expect(mainActionOf({ ...given, releasing: true })).toMatchObject({
      label: 'Releasing…',
      unavailable: true,
    });
  });

  it('proposes a release while the draft holds changes not released, and is none after', () => {
    const given = line();
    expect(mainActionOf(given)).toStrictEqual({
      label: 'Propose release',
      onClick: given.onProposeRelease,
      unavailable: false,
    });
    expect(mainActionOf({ ...given, unreleased: 0 })).toBeNull();
  });
});
