import type { SceneInput } from '@journeymapper/scenes/recipe';

// What the page and the drawing worker say to each other (VISUAL-CONTRACT 5.4). The page sends
// one request at a time; the worker answers each by its id with a PNG or the reason it has none.

/** A drawing to make: the kit's input, and an id the answer carries back. */
export interface DrawRequest {
  id: number;
  input: SceneInput;
}

/** Why a drawing didn't come back. */
export type DrawFailure =
  /** The kit can't draw the recipe; `message` is its first issue. */
  | 'refused'
  /** The browser can't draw at all: no worker, no `OffscreenCanvas` or no WebGL2. */
  | 'unsupported'
  /** Something else went wrong while drawing. */
  | 'failed'
  /** Nobody wanted the drawing any more before it started, so it was never made. */
  | 'cancelled';

/** The answer to one request, or what the queue settles a request with. */
export type DrawOutcome =
  { ok: true; png: Blob } | { ok: false; reason: DrawFailure; message: string };

/** The worker's answer, with the id of the request it answers. */
export type DrawReply = DrawOutcome & { id: number };

/** The words for a browser that can't draw pictures (VISUAL-CONTRACT 5.4). */
export const UNSUPPORTED_MESSAGE = "Pictures can't be drawn in this browser";

/** The words for a recipe the kit refuses, with its first issue as the box's title. */
export const REFUSED_MESSAGE = "Can't draw this scene";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Whether a message to the worker is a request it can act on: an id and an input with a recipe
 * object, a cast list and a framing. The kit checks the recipe itself before it draws.
 */
export function isDrawRequest(value: unknown): value is DrawRequest {
  return (
    isRecord(value) &&
    typeof value.id === 'number' &&
    isRecord(value.input) &&
    isRecord(value.input.recipe) &&
    Array.isArray(value.input.cast) &&
    (value.input.framing === 'frame' || value.input.framing === 'thumb')
  );
}

const FAILURES: readonly unknown[] = ['refused', 'unsupported', 'failed', 'cancelled'];

/** Whether a message from the worker is a reply the page can read. */
export function isDrawReply(value: unknown): value is DrawReply {
  if (!isRecord(value) || typeof value.id !== 'number') {
    return false;
  }
  return value.ok === true
    ? value.png instanceof Blob
    : value.ok === false && FAILURES.includes(value.reason) && typeof value.message === 'string';
}
