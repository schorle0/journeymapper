// Export as PNG (contract 10, B27). The browser draws the SVG itself: an <img> loads it, a canvas
// takes a picture of it, and the canvas hands back the PNG. No server and no rasteriser.

/** What `svgToPng` needs to build an image and a canvas; replaced in tests, since jsdom can't draw. */
export interface RasterFactories {
  createImage: () => HTMLImageElement;
  createCanvas: () => HTMLCanvasElement;
}

const DEFAULT_FACTORIES: RasterFactories = {
  createImage: () => new Image(),
  createCanvas: () => document.createElement('canvas'),
};

/** The width and height the SVG states on its root, which is how large it draws. */
function readSvgSize(svg: string): { width: number; height: number } {
  // Only the root tag is read, so the pattern can't pick up a width from further down. The
  // leading space stops "stroke-width" matching.
  const root = /<svg\b[^>]*>/.exec(svg)?.[0] ?? '';
  const read = (name: string): number => {
    const match = new RegExp(`\\s${name}=["']([0-9.]+)["']`).exec(root);
    return match?.[1] === undefined ? Number.NaN : Number(match[1]);
  };
  const width = read('width');
  const height = read('height');
  if (!(width > 0) || !(height > 0)) {
    throw new Error("The SVG doesn't state a width and height, so it can't be drawn as a PNG.");
  }
  return { width, height };
}

function loadImage(image: HTMLImageElement, url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    image.onload = () => {
      resolve(image);
    };
    image.onerror = () => {
      reject(new Error("The browser couldn't draw the SVG as an image, so no PNG was made."));
    };
    image.src = url;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob === null) {
        reject(new Error("The browser couldn't turn the drawing into a PNG."));
      } else {
        resolve(blob);
      }
    }, 'image/png');
  });
}

/**
 * Draws `svg` onto a canvas `scale` times its stated width and height and returns it as a PNG.
 * The default scale of 2 keeps text sharp on dense screens. Rejects with a plain error when the
 * browser can't load the SVG or can't make the PNG. `factories` is for tests only.
 */
export async function svgToPng(
  svg: string,
  scale = 2,
  factories: Partial<RasterFactories> = {},
): Promise<Blob> {
  const { createImage, createCanvas } = { ...DEFAULT_FACTORIES, ...factories };
  const { width, height } = readSvgSize(svg);
  if (!(scale > 0) || !Number.isFinite(scale)) {
    throw new RangeError(`Expected a scale above zero, but got ${scale}.`);
  }

  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const image = await loadImage(createImage(), url);
    const canvas = createCanvas();
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext('2d');
    if (context === null) {
      throw new Error("The browser couldn't make a canvas to draw on, so no PNG was made.");
    }
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await canvasToBlob(canvas);
  } finally {
    URL.revokeObjectURL(url);
  }
}
