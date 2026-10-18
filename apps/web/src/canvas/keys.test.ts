import { describe, expect, it } from 'vitest';

import type { Level } from '../view';
import { canvasKeyAction } from './keys';
import type { KeyPress } from './keys';

// The canvas's key map (contract 8.1, B25).

const LEVELS: readonly Level[] = [0, 1, 2, 3];

function press(key: string, modifiers: Partial<Omit<KeyPress, 'key'>> = {}): KeyPress {
  return { key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...modifiers };
}

describe('canvasKeyAction', () => {
  it.each([
    ['ArrowUp', 'up'],
    ['ArrowDown', 'down'],
    ['ArrowLeft', 'left'],
    ['ArrowRight', 'right'],
  ] as const)('maps %s to a selection move %s, and with Alt to an element move', (key, dir) => {
    for (const level of LEVELS) {
      expect(canvasKeyAction(press(key), level)).toStrictEqual({ kind: 'select', direction: dir });
      expect(canvasKeyAction(press(key, { altKey: true }), level)).toStrictEqual({
        kind: 'move',
        direction: dir,
      });
    }
  });

  it('leaves arrows with Ctrl, Cmd or Shift to the browser', () => {
    expect(canvasKeyAction(press('ArrowUp', { ctrlKey: true }), 1)).toBeNull();
    expect(canvasKeyAction(press('ArrowUp', { metaKey: true }), 1)).toBeNull();
    expect(canvasKeyAction(press('ArrowUp', { shiftKey: true }), 1)).toBeNull();
    expect(canvasKeyAction(press('ArrowUp', { altKey: true, shiftKey: true }), 1)).toBeNull();
  });

  it('maps Enter and Esc at every level', () => {
    for (const level of LEVELS) {
      expect(canvasKeyAction(press('Enter'), level)).toStrictEqual({ kind: 'enter' });
      expect(canvasKeyAction(press('Escape'), level)).toStrictEqual({ kind: 'escape' });
    }
    expect(canvasKeyAction(press('Enter', { shiftKey: true }), 1)).toBeNull();
  });

  it('maps +, = and - to zooms by 1.25 and 0.8, Shift allowed for +', () => {
    expect(canvasKeyAction(press('+'), 1)).toStrictEqual({ kind: 'zoom', factor: 1.25 });
    expect(canvasKeyAction(press('+', { shiftKey: true }), 0)).toStrictEqual({
      kind: 'zoom',
      factor: 1.25,
    });
    expect(canvasKeyAction(press('='), 2)).toStrictEqual({ kind: 'zoom', factor: 1.25 });
    expect(canvasKeyAction(press('-'), 3)).toStrictEqual({ kind: 'zoom', factor: 0.8 });
    // Ctrl or Cmd with + and - is the browser's page zoom, not the canvas's.
    expect(canvasKeyAction(press('+', { ctrlKey: true }), 1)).toBeNull();
    expect(canvasKeyAction(press('-', { metaKey: true }), 1)).toBeNull();
  });

  it('maps N to adding at levels 1 and 2 only', () => {
    expect(canvasKeyAction(press('n'), 1)).toStrictEqual({ kind: 'add' });
    expect(canvasKeyAction(press('N', { shiftKey: true }), 2)).toStrictEqual({ kind: 'add' });
    expect(canvasKeyAction(press('n'), 0)).toBeNull();
    expect(canvasKeyAction(press('n'), 3)).toBeNull();
    expect(canvasKeyAction(press('n', { ctrlKey: true }), 1)).toBeNull();
    expect(canvasKeyAction(press('n', { altKey: true }), 1)).toBeNull();
  });

  it('maps Delete and Backspace to deleting', () => {
    for (const level of LEVELS) {
      expect(canvasKeyAction(press('Delete'), level)).toStrictEqual({ kind: 'delete' });
      expect(canvasKeyAction(press('Backspace'), level)).toStrictEqual({ kind: 'delete' });
    }
  });

  it('leaves undo and redo, and every other key, alone', () => {
    expect(canvasKeyAction(press('z', { ctrlKey: true }), 1)).toBeNull();
    expect(canvasKeyAction(press('Z', { metaKey: true, shiftKey: true }), 1)).toBeNull();
    expect(canvasKeyAction(press('y', { ctrlKey: true }), 1)).toBeNull();
    expect(canvasKeyAction(press('Tab'), 1)).toBeNull();
    expect(canvasKeyAction(press(' '), 1)).toBeNull();
    expect(canvasKeyAction(press('a'), 1)).toBeNull();
  });
});
