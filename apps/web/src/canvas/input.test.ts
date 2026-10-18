import { describe, expect, it } from 'vitest';

import {
  centreOf,
  deeperZoomFactor,
  distance,
  DRAG_THRESHOLD,
  insideViewport,
  intoViewOffset,
  KEY_ZOOM_IN,
  KEY_ZOOM_OUT,
  midpoint,
  movedPastThreshold,
  rectInsideViewport,
  REVEAL_MARGIN,
  revealOffset,
  viewportPoint,
  WHEEL_ZOOM_RATE,
  wheelPixels,
  wheelZoomFactor,
} from './input';

// The canvas's pointer, wheel and pinch maths (contract 8.1 and 8.6).

const PAGE = { width: 1000, height: 800 };

describe('the constants', () => {
  it('are the contract numbers', () => {
    expect(DRAG_THRESHOLD).toBe(4);
    expect(REVEAL_MARGIN).toBe(24);
    expect(WHEEL_ZOOM_RATE).toBe(0.002);
    expect(KEY_ZOOM_IN).toBe(1.25);
    expect(KEY_ZOOM_OUT).toBe(0.8);
  });
});

describe('wheelZoomFactor', () => {
  it('is exp(−deltaY × 0.002)', () => {
    expect(wheelZoomFactor(100)).toBeCloseTo(Math.exp(-0.2), 12);
    expect(wheelZoomFactor(-250)).toBeCloseTo(Math.exp(0.5), 12);
    expect(wheelZoomFactor(0)).toBe(1);
  });

  it('zooms in when the wheel moves up and out when it moves down', () => {
    expect(wheelZoomFactor(-1)).toBeGreaterThan(1);
    expect(wheelZoomFactor(1)).toBeLessThan(1);
  });
});

describe('wheelPixels', () => {
  it('keeps pixel deltas as they are', () => {
    expect(wheelPixels({ deltaX: 3, deltaY: -40, deltaMode: 0 }, PAGE)).toStrictEqual({
      x: 3,
      y: -40,
    });
  });

  it('turns lines into 16 pixels each', () => {
    expect(wheelPixels({ deltaX: 1, deltaY: 3, deltaMode: 1 }, PAGE)).toStrictEqual({
      x: 16,
      y: 48,
    });
  });

  it('turns pages into the page size', () => {
    expect(wheelPixels({ deltaX: 1, deltaY: -1, deltaMode: 2 }, PAGE)).toStrictEqual({
      x: 1000,
      y: -800,
    });
  });
});

describe('deeperZoomFactor', () => {
  it('asks for just past the top of the range', () => {
    const factor = deeperZoomFactor(2, 0.8);
    expect(0.8 * factor).toBeGreaterThan(2);
    expect(0.8 * factor).toBeCloseTo(2.0002, 10);
  });
});

describe('viewportPoint', () => {
  it('measures from the viewport corner', () => {
    expect(viewportPoint({ clientX: 150, clientY: 90 }, { left: 100, top: 40 })).toStrictEqual({
      x: 50,
      y: 50,
    });
  });
});

describe('distance, midpoint and centreOf', () => {
  it('measure points and rects', () => {
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
    expect(midpoint({ x: 0, y: 10 }, { x: 4, y: 20 })).toStrictEqual({ x: 2, y: 15 });
    expect(centreOf({ x: 10, y: 20, width: 100, height: 40 })).toStrictEqual({ x: 60, y: 40 });
  });
});

describe('movedPastThreshold', () => {
  it('counts a move of 4px or more', () => {
    const start = { x: 10, y: 10 };
    expect(movedPastThreshold(start, { x: 13, y: 10 })).toBe(false);
    expect(movedPastThreshold(start, { x: 12, y: 12 })).toBe(false);
    expect(movedPastThreshold(start, { x: 14, y: 10 })).toBe(true);
    expect(movedPastThreshold(start, { x: 13, y: 13 })).toBe(true);
  });
});

describe('insideViewport', () => {
  it('includes the edges', () => {
    expect(insideViewport({ x: 0, y: 0 }, PAGE)).toBe(true);
    expect(insideViewport({ x: 1000, y: 800 }, PAGE)).toBe(true);
    expect(insideViewport({ x: -1, y: 10 }, PAGE)).toBe(false);
    expect(insideViewport({ x: 10, y: 801 }, PAGE)).toBe(false);
  });
});

describe('revealOffset', () => {
  it('is zero for a rect already inside the margin', () => {
    expect(revealOffset({ x: 24, y: 24, width: 100, height: 100 }, PAGE)).toStrictEqual({
      x: 0,
      y: 0,
    });
    expect(revealOffset({ x: 876, y: 676, width: 100, height: 100 }, PAGE)).toStrictEqual({
      x: 0,
      y: 0,
    });
  });

  it('moves the least that brings the rect inside, from either side', () => {
    expect(revealOffset({ x: -50, y: 900, width: 100, height: 50 }, PAGE)).toStrictEqual({
      x: 74,
      y: -174,
    });
    expect(revealOffset({ x: 1200, y: -10, width: 100, height: 50 }, PAGE)).toStrictEqual({
      x: -324,
      y: 34,
    });
  });

  it('makes a rect too big for the room cover it, moving the least', () => {
    // 900 tall in a room of 752: its top comes to the margin when it starts below it…
    expect(revealOffset({ x: 100, y: 100, width: 100, height: 900 }, PAGE).y).toBe(-76);
    // …its bottom comes to the margin when it ends above it…
    expect(revealOffset({ x: 100, y: -500, width: 100, height: 900 }, PAGE).y).toBe(376);
    // …and it stays when it already covers the room.
    expect(revealOffset({ x: 100, y: -50, width: 100, height: 900 }, PAGE).y).toBe(0);
  });

  it('takes another margin', () => {
    expect(revealOffset({ x: -10, y: 0, width: 10, height: 10 }, PAGE, 0)).toStrictEqual({
      x: 10,
      y: 0,
    });
  });
});

describe('rectInsideViewport', () => {
  it('is true only for a rect wholly inside, edges included', () => {
    expect(rectInsideViewport({ x: 0, y: 0, width: 1000, height: 800 }, PAGE)).toBe(true);
    expect(rectInsideViewport({ x: 10, y: 10, width: 100, height: 100 }, PAGE)).toBe(true);
    expect(rectInsideViewport({ x: -1, y: 10, width: 100, height: 100 }, PAGE)).toBe(false);
    expect(rectInsideViewport({ x: 901, y: 10, width: 100, height: 100 }, PAGE)).toBe(false);
    expect(rectInsideViewport({ x: 10, y: 701, width: 100, height: 100 }, PAGE)).toBe(false);
    expect(rectInsideViewport({ x: 10, y: -5, width: 100, height: 100 }, PAGE)).toBe(false);
  });
});

describe('intoViewOffset', () => {
  it('moves the least that leaves 24px on each side, from either side', () => {
    expect(intoViewOffset({ x: -50, y: 900, width: 100, height: 50 }, PAGE)).toStrictEqual({
      x: 74,
      y: -174,
    });
    expect(intoViewOffset({ x: 1200, y: -10, width: 100, height: 50 }, PAGE)).toStrictEqual({
      x: -324,
      y: 34,
    });
    // Already inside the margin on an axis: no move on that axis.
    expect(intoViewOffset({ x: 400, y: 900, width: 100, height: 50 }, PAGE).x).toBe(0);
  });

  it('centres a rect too big for the room on that axis', () => {
    // 900 tall in a viewport of 800: its centre comes to the viewport's centre, wherever it was.
    expect(intoViewOffset({ x: 100, y: 100, width: 100, height: 900 }, PAGE).y).toBe(-150);
    expect(intoViewOffset({ x: 100, y: -500, width: 100, height: 900 }, PAGE).y).toBe(450);
    // 980 wide fits the viewport but not the 952px between the margins: centred too.
    expect(intoViewOffset({ x: 300, y: 100, width: 980, height: 100 }, PAGE).x).toBe(-290);
  });

  it('takes another margin', () => {
    expect(intoViewOffset({ x: -10, y: 0, width: 10, height: 10 }, PAGE, 0)).toStrictEqual({
      x: 10,
      y: 0,
    });
  });
});
