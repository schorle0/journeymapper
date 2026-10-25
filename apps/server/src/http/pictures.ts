import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  imageMimeOf,
  isHash,
  isPictureMime,
  isPng,
  kitVersionProblem,
  MAX_KIT_VERSION_LENGTH,
  MAX_PICTURE_BYTES,
  MAX_RENDER_BYTES,
} from '../store/index.js';
import { param } from './api.js';
import type { Handler } from './api.js';
import { mediaTypeOf, readBodyBytes } from './body.js';
import { HttpError, sendJson } from './respond.js';

// The picture routes (VISUAL-CONTRACT 4.2, B90): the images people add and the drawings the app
// makes of scene recipes, as raw bytes in the request body and in the answer.
//
//   POST /api/pictures       an image of type PNG, JPEG or WebP, at most 5 MiB; answers { id }
//   GET  /api/pictures/:id   the image
//   PUT  /api/renders/:key   a PNG drawing of at most 2 MiB, with the kit version in X-Kit-Version
//   GET  /api/renders/:key   the drawing; 204 if none is made yet under a well-formed key (B102)
//
// The writes pass the same Host and Origin checks as every other write (`server.ts`). Everything
// that can be checked without the body is checked before it is read; a body over the limit is
// read to its end and thrown away as it arrives (`readBodyBytes`), never held in memory. A picture
// or drawing never changes under its name, a hash, so the browser keeps it for a year.

/** The `Cache-Control` of an image or a drawing: its address is a hash of what it holds. */
export const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable';

/** The header that says which version of the picture kit drew a PNG. */
export const KIT_VERSION_HEADER = 'x-kit-version';

/** Sends the bytes with their type, the exact length and the year-long cache. HEAD gets no body. */
function sendBytes(res: ServerResponse, type: string, bytes: Uint8Array): void {
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': bytes.length,
    'Cache-Control': IMMUTABLE_CACHE,
  });
  res.end(bytes);
}

/** `POST /api/pictures`: stores an image under the SHA-256 of its bytes and answers `{ id }`. */
const postPicture: Handler = async ({ context, req, res }) => {
  const mime = mediaTypeOf(req);
  if (!isPictureMime(mime)) {
    throw new HttpError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Send the image as the request body, with the header Content-Type: image/png, ' +
        'image/jpeg or image/webp.',
    );
  }
  const bytes = await readBodyBytes(
    req,
    MAX_PICTURE_BYTES,
    `The image is larger than 5 MiB (${MAX_PICTURE_BYTES} bytes). Add a smaller one.`,
  );
  if (bytes.length === 0) {
    throw new HttpError(400, 'BAD_REQUEST', "The request body is empty. Send the image's bytes.");
  }
  const actual = imageMimeOf(bytes);
  if (actual !== mime) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `The request says the image is ${mime}, but its bytes are ` +
        `${actual === undefined ? 'not a PNG, JPEG or WebP image' : actual}. ` +
        'Send the type the image really is.',
    );
  }
  const id = context.store.putPicture(mime, bytes, context.now());
  sendJson(res, 200, { id });
};

/** `GET /api/pictures/:id`: the image, or `404 NOT_FOUND`. */
const getPicture: Handler = (request) => {
  const id = param(request, 'id');
  const picture = request.context.store.getPicture(id);
  if (picture === undefined) {
    throw new HttpError(
      404,
      'NOT_FOUND',
      `There is no picture with the id ${id}. Check the id and try again.`,
    );
  }
  sendBytes(request.res, picture.mime, picture.bytes);
};

/** The kit version the request names, or `400` when it names none that can be stored. */
function kitVersionOf(req: IncomingMessage): string {
  // Node joins a header sent twice into one string, so only a missing header isn't text.
  const kitVersion = req.headers[KIT_VERSION_HEADER];
  if (typeof kitVersion !== 'string') {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      'The request needs an X-Kit-Version header with the version of the picture kit that ' +
        'drew the picture.',
    );
  }
  const problem = kitVersionProblem(kitVersion);
  if (problem !== undefined) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `The X-Kit-Version header ${problem}. Send the picture kit's version, ` +
        `not blank and at most ${MAX_KIT_VERSION_LENGTH} characters.`,
    );
  }
  return kitVersion;
}

/** `PUT /api/renders/:key`: stores a drawing under its render key, replacing the one there. */
const putRender: Handler = async (request) => {
  const { context, req, res } = request;
  const key = param(request, 'key');
  if (!isHash(key)) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      'A render key is exactly 64 lower-case hex characters (0 to 9 and a to f).',
    );
  }
  if (mediaTypeOf(req) !== 'image/png') {
    throw new HttpError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Send the drawing as a PNG, with the header Content-Type: image/png.',
    );
  }
  const kitVersion = kitVersionOf(req);
  const png = await readBodyBytes(
    req,
    MAX_RENDER_BYTES,
    `The drawing is larger than 2 MiB (${MAX_RENDER_BYTES} bytes).`,
  );
  if (!isPng(png)) {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      "The request says the drawing is a PNG, but its bytes aren't. Send a PNG file.",
    );
  }
  context.store.putRender(key, png, kitVersion, context.now());
  sendJson(res, 200, { key });
};

/**
 * `GET /api/renders/:key`: the drawing. A well-formed key (64 lower-case hex characters) with no
 * drawing answers `204 No Content` with no body and no cache, since a scene's first showing asks
 * for a drawing that isn't made yet and a `404` there would read as a fault (B102). A key that
 * isn't well formed is `404 NOT_FOUND`, as nothing could ever be stored under it.
 */
const getRender: Handler = (request) => {
  const key = param(request, 'key');
  if (!isHash(key)) {
    throw new HttpError(
      404,
      'NOT_FOUND',
      `There is no drawing with the key ${key}. Check the key and try again.`,
    );
  }
  const render = request.context.store.getRender(key);
  if (render === undefined) {
    request.res.writeHead(204, { 'Cache-Control': 'no-store' });
    request.res.end();
    return;
  }
  sendBytes(request.res, 'image/png', render.png);
};

/** The picture handlers, for the route table. */
export const pictureHandlers = { post: postPicture, get: getPicture } as const satisfies Record<
  string,
  Handler
>;

/** The drawing handlers, for the route table. */
export const renderHandlers = { put: putRender, get: getRender } as const satisfies Record<
  string,
  Handler
>;
