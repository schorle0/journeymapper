import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { isTextField, undoKeyAction, useUndoKeys } from './use-undo-keys';
import type { UndoKeyPress } from './use-undo-keys';

const none: UndoKeyPress = {
  key: '',
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
};
function keys(key: string, modifiers: Partial<UndoKeyPress> = {}): UndoKeyPress {
  return { ...none, key, ...modifiers };
}

describe('undoKeyAction', () => {
  it.each([
    [keys('z', { ctrlKey: true }), 'undo'],
    [keys('z', { metaKey: true }), 'undo'],
    [keys('Z', { ctrlKey: true, shiftKey: true }), 'redo'],
    [keys('Z', { metaKey: true, shiftKey: true }), 'redo'],
    [keys('y', { ctrlKey: true }), 'redo'],
    [keys('Y', { ctrlKey: true }), 'redo'],
  ] as const)('reads %o as %s', (press, action) => {
    expect(undoKeyAction(press)).toBe(action);
  });

  it.each([
    keys('z'),
    keys('Z', { shiftKey: true }),
    keys('y'),
    keys('y', { metaKey: true }),
    keys('Y', { ctrlKey: true, shiftKey: true }),
    // Ctrl + Alt is AltGr on many keyboards.
    keys('z', { ctrlKey: true, altKey: true }),
    keys('x', { ctrlKey: true }),
  ])('leaves %o alone', (press) => {
    expect(undoKeyAction(press)).toBeNull();
  });
});

describe('isTextField', () => {
  it('is true for inputs, text areas, selects and editable text', () => {
    render(
      <div>
        <input aria-label="input" />
        <textarea aria-label="textarea" />
        <select aria-label="select" />
        <div contentEditable suppressContentEditableWarning>
          <span>inside editable</span>
        </div>
      </div>,
    );

    expect(isTextField(screen.getByLabelText('input'))).toBe(true);
    expect(isTextField(screen.getByLabelText('textarea'))).toBe(true);
    expect(isTextField(screen.getByLabelText('select'))).toBe(true);
    expect(isTextField(screen.getByText('inside editable'))).toBe(true);
  });

  it('is false for buttons, plain elements, the window and nothing', () => {
    render(
      <div>
        <button type="button">A button</button>
        <div contentEditable={false}>
          <span>not editable</span>
        </div>
      </div>,
    );

    expect(isTextField(screen.getByRole('button'))).toBe(false);
    expect(isTextField(screen.getByText('not editable'))).toBe(false);
    expect(isTextField(window)).toBe(false);
    expect(isTextField(null)).toBe(false);
  });
});

function Listener(props: { enabled: boolean; onUndo: () => void; onRedo: () => void }) {
  useUndoKeys(props);
  return <input aria-label="Field" />;
}

describe('useUndoKeys', () => {
  it('calls undo and redo for presses anywhere but a text field, and cancels them', () => {
    const onUndo = vi.fn();
    const onRedo = vi.fn();
    render(<Listener enabled onUndo={onUndo} onRedo={onRedo} />);

    expect(fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true })).toBe(false);
    fireEvent.keyDown(document.body, { key: 'y', ctrlKey: true });
    fireEvent.keyDown(screen.getByLabelText('Field'), { key: 'z', ctrlKey: true });

    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onRedo).toHaveBeenCalledTimes(1);
  });

  it('ignores held keys’ repeats, presses already handled, and everything while disabled', () => {
    const onUndo = vi.fn();
    const onRedo = vi.fn();
    const { rerender } = render(<Listener enabled onUndo={onUndo} onRedo={onRedo} />);

    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true, repeat: true });
    const handled = new KeyboardEvent('keydown', {
      key: 'z',
      ctrlKey: true,
      cancelable: true,
      bubbles: true,
    });
    handled.preventDefault();
    document.body.dispatchEvent(handled);
    expect(onUndo).not.toHaveBeenCalled();

    rerender(<Listener enabled={false} onUndo={onUndo} onRedo={onRedo} />);
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: 'Z', ctrlKey: true, shiftKey: true });
    expect(onUndo).not.toHaveBeenCalled();
    expect(onRedo).not.toHaveBeenCalled();
  });

  it('stops listening when unmounted', () => {
    const onUndo = vi.fn();
    const { unmount } = render(<Listener enabled onUndo={onUndo} onRedo={vi.fn()} />);

    unmount();
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });

    expect(onUndo).not.toHaveBeenCalled();
  });
});
