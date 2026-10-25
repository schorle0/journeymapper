import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { MoreMenu } from './MoreMenu';
import type { MoreMenuItem } from './MoreMenu';

// The `···` menu (VISUAL-CONTRACT 5.5), as the menu button pattern asks: it says it opens a menu
// and whether it is open, the keyboard moves through it, Esc and Tab close it, and choosing an
// item closes it first and puts the focus back on the button.

function setup(extra: Partial<MoreMenuItem>[] = []) {
  const edit = vi.fn();
  const remove = vi.fn();
  const items: MoreMenuItem[] = [
    { text: 'Edit', label: 'Edit: Discharge policy', onSelect: edit },
    { text: 'Remove', label: 'Remove: Discharge policy', onSelect: remove },
    ...extra.map((item, index) => ({ text: `Extra ${index}`, onSelect: vi.fn(), ...item })),
  ];
  const onKeyDown = vi.fn();
  render(
    <div onKeyDown={onKeyDown}>
      <MoreMenu label="More for Discharge policy" items={items} action="more" />
      <button type="button">After</button>
    </div>,
  );
  const button = () => screen.getByRole('button', { name: 'More for Discharge policy' });
  const item = (name: string) => screen.getByRole('menuitem', { name });
  return { edit, remove, onKeyDown, button, item, user: userEvent.setup() };
}

describe('MoreMenu', () => {
  it('is a quiet button that says it opens a menu, closed to begin with', () => {
    const { button } = setup();

    expect(button()).toHaveAttribute('aria-haspopup', 'menu');
    expect(button()).toHaveAttribute('aria-expanded', 'false');
    expect(button()).not.toHaveAttribute('aria-controls');
    expect(button()).toHaveTextContent('···');
    expect(button()).toHaveAttribute('data-action', 'more');
    expect(button()).toHaveClass('jm-button', 'jm-button--ghost');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('opens on a click, named by its button, with the focus on the first item', async () => {
    const { button, item, user } = setup();

    await user.click(button());

    const menu = screen.getByRole('menu');
    expect(menu).toHaveAccessibleName('More for Discharge policy');
    expect(button()).toHaveAttribute('aria-expanded', 'true');
    expect(button()).toHaveAttribute('aria-controls', menu.id);
    expect(item('Edit: Discharge policy')).toHaveFocus();
    expect(screen.getAllByRole('menuitem').map((each) => each.textContent)).toStrictEqual([
      'Edit',
      'Remove',
    ]);
  });

  it('chooses an item: closes, gives the focus back, then acts', async () => {
    const { button, item, edit, remove, user } = setup();

    await user.click(button());
    await user.click(item('Remove: Discharge policy'));

    expect(remove).toHaveBeenCalledOnce();
    expect(edit).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(button()).toHaveFocus();
  });

  it('opens with Enter or Down on the first item and with Up on the last', async () => {
    const { button, item, user } = setup();
    button().focus();

    await user.keyboard('{Enter}');
    expect(item('Edit: Discharge policy')).toHaveFocus();
    await user.keyboard('{Escape}');

    await user.keyboard('{ArrowDown}');
    expect(item('Edit: Discharge policy')).toHaveFocus();
    await user.keyboard('{Escape}');

    await user.keyboard('{ArrowUp}');
    expect(item('Remove: Discharge policy')).toHaveFocus();
  });

  it('moves with the arrows, round the ends, and with Home and End', async () => {
    const { button, item, user } = setup([{ text: 'Copy' }]);
    await user.click(button());

    await user.keyboard('{ArrowDown}');
    expect(item('Remove: Discharge policy')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(item('Copy')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(item('Edit: Discharge policy')).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(item('Copy')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(item('Edit: Discharge policy')).toHaveFocus();
    await user.keyboard('{End}');
    expect(item('Copy')).toHaveFocus();
  });

  it('chooses with Enter, and acts on the item the focus is on', async () => {
    const { button, edit, remove, user } = setup();
    button().focus();

    await user.keyboard('{Enter}');
    await user.keyboard('{ArrowDown}');
    await user.keyboard('{Enter}');

    expect(remove).toHaveBeenCalledOnce();
    expect(edit).not.toHaveBeenCalled();
    expect(button()).toHaveFocus();
  });

  it('closes on Esc with the focus back on its button, keeping Esc from the canvas', async () => {
    const { button, edit, onKeyDown, user } = setup();
    await user.click(button());
    onKeyDown.mockClear();

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('menu')).toBeNull();
    expect(button()).toHaveFocus();
    expect(onKeyDown).not.toHaveBeenCalled();
    expect(edit).not.toHaveBeenCalled();
  });

  it('closes on Tab, letting the focus move on', async () => {
    const { button, user } = setup();
    await user.click(button());

    await user.tab();

    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes on a press outside it, and on a second click of its button', async () => {
    const { button, user } = setup();
    await user.click(button());
    fireEvent.pointerDown(screen.getByRole('button', { name: 'After' }));
    expect(screen.queryByRole('menu')).toBeNull();

    await user.click(button());
    await user.click(button());
    expect(screen.queryByRole('menu')).toBeNull();
    expect(button()).toHaveFocus();
  });

  it('skips a disabled item, which does nothing when chosen', async () => {
    const copy = vi.fn();
    const { button, item, user } = setup([{ text: 'Copy', disabled: true, onSelect: copy }]);
    await user.click(button());

    expect(item('Copy')).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{End}');
    expect(item('Remove: Discharge policy')).toHaveFocus();
    await user.click(item('Copy'));
    expect(copy).not.toHaveBeenCalled();
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('can’t be opened while disabled, and closes when it becomes disabled', async () => {
    const user = userEvent.setup();
    const items: MoreMenuItem[] = [{ text: 'Edit', onSelect: vi.fn() }];
    const view = render(<MoreMenu label="More" items={items} />);
    await user.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.getByRole('menu')).toBeInTheDocument();

    view.rerender(<MoreMenu label="More" items={items} disabled />);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByRole('button', { name: 'More' })).toBeDisabled();
  });
});
