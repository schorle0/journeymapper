import { LEVEL_METRICS, layoutGrid } from '@journeymapper/model';
import type { Id, JourneySnapshot } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { dressed, STEPS, stepTitled } from '../canvas/levels/visual-fixture';
import { fakePictures, IMAGE_ID, pngBlob } from '../panel/visual-test-kit';
import { PictureFrame, PictureServicesProvider } from '../pictures';
import { bareSeedWorkspace } from '../test/seed-state';
import { dataUrl, loadPictures, sceneKey, SERVER_PICTURES } from './pictures';
import type { PictureSource } from './pictures';

// The pictures an exported grid embeds (VISUAL-CONTRACT 5.6): found by the key the grid's own
// frame asks for, read as data URLs, and left out (the muted box) when there is none yet.

const FRAILTY = seedId('journey.frailty');
const workspace = dressed(bareSeedWorkspace(), FRAILTY);
const draft = workspace.journeys[FRAILTY]?.draft as JourneySnapshot;
const layout = layoutGrid(draft, { metrics: LEVEL_METRICS[1] });
const routines = stepTitled(workspace, FRAILTY, STEPS.routines);
const checkIn = stepTitled(workspace, FRAILTY, STEPS.checkIn);
const ask = stepTitled(workspace, FRAILTY, STEPS.ask);

/** A source that holds drawings under the given keys and images under the given ids. */
function source(
  renders: Record<string, Blob> = {},
  images: Record<string, Blob> = {},
): PictureSource & { asked: string[]; images: string[] } {
  const asked: string[] = [];
  const imageIds: string[] = [];
  return {
    asked,
    images: imageIds,
    fetchRender: (key) => {
      asked.push(key);
      return Promise.resolve({ ok: true, value: renders[key] ?? null });
    },
    fetchImage: (id) => {
      imageIds.push(id);
      return Promise.resolve(images[id] ?? null);
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('sceneKey', () => {
  it('is the key the grid’s picture frame asks the server for, in each framing', async () => {
    for (const framing of ['frame', 'thumb'] as const) {
      const fake = fakePictures();
      render(
        <PictureServicesProvider services={fake.services}>
          <PictureFrame element={routines} snapshot={draft} framing={framing} decorative />
        </PictureServicesProvider>,
      );
      await waitFor(() => {
        expect(fake.fetched).toHaveLength(1);
      });
      expect(await sceneKey(draft, routines.id, framing)).toBe(fake.fetched[0]);
    }
  });

  it('differs by framing and follows the step’s feeling', async () => {
    const frame = await sceneKey(draft, routines.id, 'frame');
    const thumb = await sceneKey(draft, routines.id, 'thumb');
    expect(frame).toMatch(/^[0-9a-f]{64}$/);
    expect(thumb).not.toBe(frame);
    const sadder: JourneySnapshot = {
      ...draft,
      elements: {
        ...draft.elements,
        [routines.id]: { ...routines, feeling: { score: -2, word: 'Low', basis: 'anecdote' } },
      },
    };
    expect(await sceneKey(sadder, routines.id, 'frame')).not.toBe(frame);
  });

  it('is none for a step without a scene, an image, and a recipe the kit refuses', async () => {
    expect(await sceneKey(draft, stepTitled(workspace, FRAILTY, STEPS.firstCall).id, 'frame')).toBe(
      null,
    );
    expect(await sceneKey(draft, ask.id, 'frame')).toBeNull();
    const refused: JourneySnapshot = {
      ...draft,
      elements: {
        ...draft.elements,
        [routines.id]: {
          ...routines,
          picture: {
            kind: 'scene',
            recipe: { v: 1, setting: { kind: 'spaceship' }, people: [], props: [] },
            description: 'Somewhere the kit has never been.',
          },
        },
      },
    };
    expect(await sceneKey(refused, routines.id, 'frame')).toBeNull();
  });
});

describe('loadPictures', () => {
  it('reads each shown drawing and image as a data URL, by step', async () => {
    const frame = (await sceneKey(draft, routines.id, 'frame')) ?? '';
    const thumb = (await sceneKey(draft, checkIn.id, 'thumb')) ?? '';
    const server = source(
      { [frame]: pngBlob('frame'), [thumb]: pngBlob('thumb') },
      { [IMAGE_ID]: new Blob(['jpeg'], { type: 'image/jpeg' }) },
    );
    const pictures = await loadPictures(draft, layout, server);
    expect(Object.fromEntries(pictures)).toStrictEqual({
      [routines.id]: `data:image/png;base64,${btoa('frame')}`,
      [checkIn.id]: `data:image/png;base64,${btoa('thumb')}`,
      [ask.id]: `data:image/jpeg;base64,${btoa('jpeg')}`,
    });
    // The person lane's card asks for its frame, the others' for their thumbnails.
    expect(server.asked.sort()).toStrictEqual([frame, thumb].sort());
    expect(server.images).toStrictEqual([IMAGE_ID]);
  });

  it('leaves out a drawing not made yet and an image it can’t have, so their boxes stay muted', async () => {
    const pictures = await loadPictures(draft, layout, source());
    expect(pictures.size).toBe(0);
  });

  it('leaves out a picture whose request fails, and keeps the rest', async () => {
    const thumb = (await sceneKey(draft, checkIn.id, 'thumb')) ?? '';
    const failing: PictureSource = {
      fetchRender: (key) =>
        key === thumb
          ? Promise.resolve({ ok: true, value: pngBlob('thumb') })
          : Promise.resolve({ ok: false, error: { status: 500, code: 'X', message: 'Down.' } }),
      fetchImage: () => Promise.reject(new TypeError('Failed to fetch')),
    };
    const pictures = await loadPictures(draft, layout, failing);
    expect([...pictures.keys()]).toStrictEqual([checkIn.id]);
  });

  it('asks for nothing of a step the layout doesn’t show', async () => {
    const hidden = layoutGrid(draft, { metrics: LEVEL_METRICS[1], stageIds: [] });
    const server = source();
    expect((await loadPictures(draft, hidden, server)).size).toBe(0);
    expect(server.asked).toStrictEqual([]);
    expect(server.images).toStrictEqual([]);
  });
});

describe('dataUrl', () => {
  it('encodes every byte value, past the size it converts in one go', async () => {
    const bytes = Uint8Array.from({ length: 100_003 }, (_, index) => (index * 7) % 256);
    const url = await dataUrl(new Blob([bytes], { type: 'image/png' }));
    expect(url).toBe(`data:image/png;base64,${Buffer.from(bytes).toString('base64')}`);
  });

  it('calls an untyped blob a PNG', async () => {
    expect(await dataUrl(new Blob(['x']))).toBe(`data:image/png;base64,${btoa('x')}`);
  });
});

describe('SERVER_PICTURES', () => {
  it('reads an image from the app’s own origin, and nothing when the server has none', async () => {
    const fetched: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        fetched.push(url);
        return Promise.resolve(
          url.endsWith(IMAGE_ID)
            ? new Response('png', { headers: { 'content-type': 'image/png' } })
            : new Response(null, { status: 404 }),
        );
      }),
    );
    expect(await SERVER_PICTURES.fetchImage(IMAGE_ID)).not.toBeNull();
    const other: Id = 'cd'.repeat(32);
    expect(await SERVER_PICTURES.fetchImage(other)).toBeNull();
    expect(fetched).toStrictEqual([`/api/pictures/${IMAGE_ID}`, `/api/pictures/${other}`]);
  });

  it('gives nothing when there is no answer at all', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    expect(await SERVER_PICTURES.fetchImage(IMAGE_ID)).toBeNull();
  });
});
