import type { GridLayout, Id, JourneySnapshot } from '@journeymapper/model';
import { expressionFor, renderKey, validateRecipe } from '@journeymapper/scenes/recipe';
import type { CastMember, SceneInput, SceneRecipe } from '@journeymapper/scenes/recipe';

import { fetchRender, pictureUrl } from '../api/client';
import type { ApiResult } from '../api/types';

// The pictures an exported grid embeds (VISUAL-CONTRACT 5.6): each step's picture, as the grid
// shows it, read from the local server and written into the file as a data URL. A scene's drawing
// is found by its render key, worked out as `PictureFrame` works it out, so the file shows the
// drawing the grid shows; an image comes as it was added. A drawing not made yet, a recipe the
// kit refuses or a request that fails leaves the picture's muted box. Every request is to the
// app's own origin.

/** What `loadPictures` needs from the server, so a test can hand it fakes. */
export interface PictureSource {
  /** The drawing kept under a render key; `null` when there is none yet (B102). */
  fetchRender: (key: string) => Promise<ApiResult<Blob | null>>;
  /** An image someone added, by its id; `null` when it can't be had. */
  fetchImage: (imageId: string) => Promise<Blob | null>;
}

/** Throws unless `url` is on the page's own origin; a picture from anywhere else is never fetched. */
function assertSameOrigin(url: string): void {
  const { origin, href } = globalThis.location;
  if (new URL(url, href).origin !== origin) {
    throw new Error(`The picture ${url} is not on this app's own origin, so it was not loaded.`);
  }
}

/** The app's own: the server's routes on the page's origin. */
export const SERVER_PICTURES: PictureSource = {
  fetchRender,
  fetchImage: async (imageId) => {
    const url = pictureUrl(imageId);
    assertSameOrigin(url);
    try {
      const response = await fetch(url);
      return response.ok ? await response.blob() : null;
    } catch {
      return null;
    }
  },
};

// btoa takes a binary string, and spreading a whole picture into String.fromCharCode would
// overflow the call stack, so convert in slices.
const SLICE = 0x8000;

/** A blob as a `data:` URL of its own type. */
export async function dataUrl(blob: Blob, fallbackType = 'image/png'): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let start = 0; start < bytes.length; start += SLICE) {
    binary += String.fromCharCode(...bytes.subarray(start, start + SLICE));
  }
  const type = blob.type === '' ? fallbackType : blob.type;
  return `data:${type};base64,${btoa(binary)}`;
}

/** The cast members a recipe names, in the cast's order: all that changes how it is drawn. */
function namedMembers(recipe: SceneRecipe, cast: readonly CastMember[]): CastMember[] {
  const named = new Set(recipe.people.map((person) => person.who));
  return cast.filter((member) => named.has(member.id));
}

/**
 * The render key of a step's scene in a framing, as `PictureFrame` works it out: the recipe, the
 * cast members it names, the framing and the expression the step's feeling gives. `null` for a
 * step without a scene, or one the kit refuses to draw.
 */
export async function sceneKey(
  snapshot: JourneySnapshot,
  elementId: Id,
  framing: 'frame' | 'thumb',
): Promise<string | null> {
  const element = snapshot.elements[elementId];
  const picture = element?.picture;
  if (element === undefined || picture?.kind !== 'scene') {
    return null;
  }
  // The kit reads the model's recipe as its own once `validateRecipe` has passed it.
  const recipe = picture.recipe as unknown as SceneRecipe;
  const cast: CastMember[] = Object.values(snapshot.cast ?? {});
  if (validateRecipe(recipe, cast).length > 0) {
    return null;
  }
  const expression =
    element.feeling === undefined ? undefined : expressionFor(element.feeling.score);
  const input: SceneInput = {
    recipe,
    cast: namedMembers(recipe, cast),
    framing,
    ...(expression === undefined ? {} : { expression }),
  };
  return renderKey(input);
}

/**
 * Each shown step's picture as a data URL, by element id, in the framing the layout gives its
 * card: a frame in a person lane, a thumbnail elsewhere. Steps whose picture can't be had are
 * left out, and keep their muted box.
 */
export async function loadPictures(
  snapshot: JourneySnapshot,
  layout: GridLayout,
  source: PictureSource = SERVER_PICTURES,
): Promise<Map<Id, string>> {
  const found = await Promise.all(
    layout.cards.map(async (card): Promise<[Id, string] | null> => {
      const picture = snapshot.elements[card.elementId]?.picture;
      if (card.picture === undefined || picture === undefined) {
        return null;
      }
      try {
        if (picture.kind === 'image') {
          const blob = await source.fetchImage(picture.imageId);
          return blob === null ? null : [card.elementId, await dataUrl(blob)];
        }
        const key = await sceneKey(snapshot, card.elementId, card.picture.kind);
        if (key === null) {
          return null;
        }
        const stored = await source.fetchRender(key);
        return !stored.ok || stored.value === null
          ? null
          : [card.elementId, await dataUrl(stored.value)];
      } catch {
        return null;
      }
    }),
  );
  return new Map(found.filter((entry): entry is [Id, string] => entry !== null));
}
