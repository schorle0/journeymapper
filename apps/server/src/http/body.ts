import type { IncomingMessage } from 'node:http';

import { HttpError } from './respond.js';

// Reading POST bodies (contract 3.3): JSON only, at most 1 MiB. The picture routes read raw bytes
// instead (VISUAL-CONTRACT 4.2), each with its own limit.

/** The largest request body the server reads, in bytes. */
export const MAX_BODY_BYTES = 1024 * 1024;

/** Thrown when the client goes away before it has sent the whole body; nobody is left to answer. */
export class ClientGoneError extends Error {
  constructor() {
    super('The client closed the connection before it sent the whole request body.');
    this.name = 'ClientGoneError';
  }
}

/** Whether the request carries a body at all. */
export function hasBody(req: IncomingMessage): boolean {
  const length = req.headers['content-length'];
  return req.headers['transfer-encoding'] !== undefined || (length !== undefined && length !== '0');
}

/** The request's media type: its `Content-Type` without parameters, in lower case; '' if none. */
export function mediaTypeOf(req: IncomingMessage): string {
  return (req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

/** Throws `415 UNSUPPORTED_MEDIA_TYPE` unless the request says its body is JSON. */
export function requireJsonContentType(req: IncomingMessage): void {
  if (mediaTypeOf(req) !== 'application/json') {
    throw new HttpError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Send the request body as JSON, with the header Content-Type: application/json.',
    );
  }
}

/**
 * Reads the request body, keeping at most `limit` bytes. A body over the limit is read to its end
 * and thrown away as it arrives, so memory never holds more than `limit` bytes and the client
 * finishes sending and gets the answer; `size` is then over `limit` and `chunks` is empty.
 */
export function collectBody(
  req: IncomingMessage,
  limit: number,
): Promise<{ chunks: Buffer[]; size: number }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let ended = false;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size <= limit) {
        chunks.push(chunk);
      } else {
        chunks.length = 0;
      }
    });
    req.on('end', () => {
      ended = true;
      resolve({ chunks, size });
    });
    req.on('error', () => {
      reject(new ClientGoneError());
    });
    req.on('close', () => {
      if (!ended) {
        reject(new ClientGoneError());
      }
    });
  });
}

/**
 * Reads the whole body as UTF-8 text. A body over 1 MiB is read to its end and thrown away, so
 * the client finishes sending and gets the answer, then this throws `413 PAYLOAD_TOO_LARGE`.
 */
export async function readBodyText(req: IncomingMessage): Promise<string> {
  const { chunks, size } = await collectBody(req, MAX_BODY_BYTES);
  if (size > MAX_BODY_BYTES) {
    throw new HttpError(
      413,
      'PAYLOAD_TOO_LARGE',
      `The request body is larger than 1 MiB (${MAX_BODY_BYTES} bytes). ` +
        'Send fewer commands at a time.',
    );
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Reads the whole body as bytes, for an image or a drawing (VISUAL-CONTRACT 4.2). A body over
 * `limit` is read to its end and thrown away as it arrives, never held in memory, then this
 * throws `413 PAYLOAD_TOO_LARGE` with `tooLarge` as its message.
 */
export async function readBodyBytes(
  req: IncomingMessage,
  limit: number,
  tooLarge: string,
): Promise<Buffer> {
  const { chunks, size } = await collectBody(req, limit);
  if (size > limit) {
    throw new HttpError(413, 'PAYLOAD_TOO_LARGE', tooLarge);
  }
  return Buffer.concat(chunks);
}

/** Reads the body and parses it as JSON, or throws `400 BAD_REQUEST`. */
export async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  requireJsonContentType(req);
  const text = await readBodyText(req);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(400, 'BAD_REQUEST', "The request body isn't valid JSON.");
  }
}
