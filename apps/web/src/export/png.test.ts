import { LEVEL_METRICS, layoutGrid, routeConnectors } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { seedWorkspace } from '../test/seed-state';
import { svgToPng } from './png';
import type { RasterFactories } from './png';
import { buildJourneySvg } from './svg';

// jsdom can't rasterise, so these tests hand svgToPng a fake image and canvas and check what it
// asks of them. That the browser really draws the file is checked end to end.

// --- Fakes -------------------------------------------------------------------------------------

type Outcome = 'load' | 'error';

class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  loadedFrom: string | undefined;
  readonly #outcome: Outcome;

  constructor(outcome: Outcome) {
    this.#outcome = outcome;
  }

  // Like a real image, load or fail some time after the source is set, never during it.
  set src(value: string) {
    this.loadedFrom = value;
    queueMicrotask(() => {
      (this.#outcome === 'load' ? this.onload : this.onerror)?.();
    });
  }
}

class FakeCanvas {
  width = 0;
  height = 0;
  readonly drawCalls: unknown[][] = [];
  requestedContext: string | undefined;
  requestedType: string | undefined;
  readonly #blob: Blob | null;
  readonly #hasContext: boolean;

  constructor(blob: Blob | null, hasContext = true) {
    this.#blob = blob;
    this.#hasContext = hasContext;
  }

  getContext(kind: string): { drawImage: (...args: unknown[]) => void } | null {
    this.requestedContext = kind;
    return this.#hasContext
      ? {
          drawImage: (...args: unknown[]) => {
            this.drawCalls.push(args);
          },
        }
      : null;
  }

  toBlob(callback: (blob: Blob | null) => void, type?: string): void {
    this.requestedType = type;
    callback(this.#blob);
  }
}

interface Rig {
  image: FakeImage;
  canvas: FakeCanvas;
  factories: RasterFactories;
  createCanvas: ReturnType<typeof vi.fn>;
}

function rig(options: { outcome?: Outcome; blob?: Blob | null; hasContext?: boolean } = {}): Rig {
  const { outcome = 'load', blob = new Blob(['png'], { type: 'image/png' }), hasContext } = options;
  const image = new FakeImage(outcome);
  const canvas = new FakeCanvas(blob, hasContext);
  const createCanvas = vi.fn(() => canvas);
  return {
    image,
    canvas,
    createCanvas,
    factories: {
      createImage: () => image as unknown as HTMLImageElement,
      createCanvas: createCanvas as unknown as () => HTMLCanvasElement,
    },
  };
}

// jsdom has no object URLs, so install fakes for the length of each test and take them away.
const createObjectURL = vi.fn<(blob: Blob) => string>();
const revokeObjectURL = vi.fn<(url: string) => void>();

beforeEach(() => {
  createObjectURL.mockReset().mockReturnValue('blob:fake-svg');
  revokeObjectURL.mockReset();
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
});
afterEach(() => {
  Reflect.deleteProperty(URL, 'createObjectURL');
  Reflect.deleteProperty(URL, 'revokeObjectURL');
});

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="120" viewBox="0 0 360 120"/>';

// --- svgToPng ----------------------------------------------------------------------------------

describe('svgToPng', () => {
  it('draws onto a canvas twice the size of the SVG by default', async () => {
    const { canvas, factories } = rig();
    await svgToPng(SVG, undefined, factories);
    expect(canvas.width).toBe(720);
    expect(canvas.height).toBe(240);
  });

  it('draws onto a canvas of width and height times the scale it is given', async () => {
    for (const [scale, width, height] of [
      [1, 360, 120],
      [3, 1080, 360],
      [0.5, 180, 60],
      [1.5, 540, 180],
    ] as const) {
      const { canvas, factories } = rig();
      await svgToPng(SVG, scale, factories);
      expect([canvas.width, canvas.height]).toStrictEqual([width, height]);
    }
  });

  it('rounds the canvas to whole pixels', async () => {
    const { canvas, factories } = rig();
    await svgToPng(SVG.replace('width="360"', 'width="101"'), 1.5, factories);
    expect(canvas.width).toBe(152); // 151.5
    expect(canvas.height).toBe(180);
  });

  it('draws the loaded image across the whole canvas, in 2d', async () => {
    const { canvas, image, factories } = rig();
    await svgToPng(SVG, 2, factories);
    expect(canvas.requestedContext).toBe('2d');
    expect(canvas.drawCalls).toStrictEqual([[image, 0, 0, 720, 240]]);
  });

  it('asks the canvas for a PNG and returns that blob', async () => {
    const png = new Blob(['the picture'], { type: 'image/png' });
    const { canvas, factories } = rig({ blob: png });
    await expect(svgToPng(SVG, 2, factories)).resolves.toBe(png);
    expect(canvas.requestedType).toBe('image/png');
  });

  it('loads the SVG through an object URL of an image/svg+xml blob', async () => {
    const { image, factories } = rig();
    await svgToPng(SVG, 2, factories);
    expect(createObjectURL).toHaveBeenCalledOnce();
    const blob = createObjectURL.mock.calls[0]?.[0];
    expect(blob?.type).toBe('image/svg+xml');
    expect(blob?.size).toBe(new TextEncoder().encode(SVG).length);
    expect(image.loadedFrom).toBe('blob:fake-svg');
  });

  it('revokes the object URL once the picture is made', async () => {
    const { factories } = rig();
    await svgToPng(SVG, 2, factories);
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:fake-svg');
  });

  it('does not revoke the URL before the image has loaded', async () => {
    const { image, factories } = rig();
    const pending = svgToPng(SVG, 2, factories);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    await pending;
    expect(image.loadedFrom).toBe('blob:fake-svg');
    expect(revokeObjectURL).toHaveBeenCalledOnce();
  });

  it('rejects with a plain error when the image fails to load, and still revokes the URL', async () => {
    const { createCanvas, factories } = rig({ outcome: 'error' });
    const failure = svgToPng(SVG, 2, factories);
    await expect(failure).rejects.toThrow(Error);
    await expect(failure).rejects.toThrow("couldn't draw the SVG as an image");
    expect(createCanvas).not.toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:fake-svg');
  });

  it('rejects with a plain error when the canvas gives no blob, and still revokes the URL', async () => {
    const { factories } = rig({ blob: null });
    const failure = svgToPng(SVG, 2, factories);
    await expect(failure).rejects.toThrow(Error);
    await expect(failure).rejects.toThrow("couldn't turn the drawing into a PNG");
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:fake-svg');
  });

  it('rejects with a plain error when there is no 2d context', async () => {
    const { factories } = rig({ hasContext: false });
    await expect(svgToPng(SVG, 2, factories)).rejects.toThrow("couldn't make a canvas");
    expect(revokeObjectURL).toHaveBeenCalledOnce();
  });

  it('rejects an SVG that does not state its size, without making a URL', async () => {
    const { factories } = rig();
    for (const svg of [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" viewBox="0 0 10 10"/>',
      '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="10"/>',
      // A width further down is not the SVG's, and neither is stroke-width.
      '<svg xmlns="http://www.w3.org/2000/svg" stroke-width="5" viewBox="0 0 9 9"><rect width="50" height="50"/></svg>',
      'not an svg at all',
      '',
    ]) {
      await expect(svgToPng(svg, 2, factories)).rejects.toThrow(/doesn't state a width and height/);
    }
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('reads the size from the root even when other attributes come first or use single quotes', async () => {
    const { canvas, factories } = rig();
    await svgToPng("<svg stroke-width='5' height='40' width='30.5'></svg>", 2, factories);
    expect([canvas.width, canvas.height]).toStrictEqual([61, 80]);
  });

  it.each([0, -2, Number.NaN, Number.POSITIVE_INFINITY])('rejects a scale of %s', async (scale) => {
    const { factories } = rig();
    await expect(svgToPng(SVG, scale, factories)).rejects.toThrow(RangeError);
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("reads the size of the app's own SVG, which is the layout's bounds", async () => {
    const snapshot = seedWorkspace().journeys[seedId('journey.frailty')]?.draft;
    if (snapshot === undefined) {
      throw new Error('Expected the seed workspace to hold the frailty journey.');
    }
    const layout = layoutGrid(snapshot, { metrics: LEVEL_METRICS[1] });
    const connectors = routeConnectors(layout, Object.values(snapshot.links));
    const svg = buildJourneySvg({ snapshot, layout, connectors });
    const { canvas, factories } = rig();
    await svgToPng(svg, 2, factories);
    expect(canvas.width).toBe(layout.bounds.width * 2);
    expect(canvas.height).toBe(layout.bounds.height * 2);
  });
});
