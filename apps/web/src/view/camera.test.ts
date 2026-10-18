import { describe, expect, it } from 'vitest';

import { screenToWorld, worldRectToScreen, worldToScreen } from './index';

// The camera maps world to screen as `screen = world × scale + (x, y)` (contract 7.1).

describe('the camera', () => {
  const camera = { scale: 2, x: 30, y: -40 };

  it('maps world points to the screen and back', () => {
    expect(worldToScreen(camera, { x: 10, y: 20 })).toStrictEqual({ x: 50, y: 0 });
    expect(screenToWorld(camera, { x: 50, y: 0 })).toStrictEqual({ x: 10, y: 20 });
  });

  it('maps world rects to the screen', () => {
    expect(worldRectToScreen(camera, { x: 10, y: 20, width: 100, height: 50 })).toStrictEqual({
      x: 50,
      y: 0,
      width: 200,
      height: 100,
    });
  });

  it('is the identity at scale 1 with no offset', () => {
    const identity = { scale: 1, x: 0, y: 0 };
    expect(worldToScreen(identity, { x: 7, y: 9 })).toStrictEqual({ x: 7, y: 9 });
    expect(screenToWorld(identity, { x: 7, y: 9 })).toStrictEqual({ x: 7, y: 9 });
  });

  it('round-trips at fractional scales', () => {
    const fractional = { scale: 0.37, x: 12.5, y: 101.25 };
    const back = screenToWorld(fractional, worldToScreen(fractional, { x: 123.4, y: -56.7 }));
    expect(back.x).toBeCloseTo(123.4, 9);
    expect(back.y).toBeCloseTo(-56.7, 9);
  });
});
