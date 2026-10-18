import type { IncomingMessage } from 'node:http';

import { HttpError } from './respond.js';

// Reading POST bodies (contract 3.3): JSON only, at most 1 MiB.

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

/** Throws `415 UNSUPPORTED_MEDIA_TYPE` unless the request says its body is JSON. */
export function requireJsonContentType(req: IncomingMessage): void {
  const mediaType = (req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase();
  if (mediaType !== 'application/json') {
    throw new HttpError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Send the request body as JSON, with the header Content-Type: application/json.',
    );
  }
}

/**
 * Reads the whole body as UTF-8 text. A body over 1 MiB is read to its end and thrown away, so
 * the client finishes sending and gets the answer, then this throws `413 PAYLOAD_TOO_LARGE`.
 */
export function readBodyText(req: IncomingMessage): Promise<string> {
  const limit = MAX_BODY_BYTES;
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
      if (size > limit) {
        reject(
          new HttpError(
            413,
            'PAYLOAD_TOO_LARGE',
            `The request body is larger than 1 MiB (${MAX_BODY_BYTES} bytes). ` +
              'Send fewer commands at a time.',
          ),
        );
      } else {
        resolve(Buffer.concat(chunks).toString('utf8'));
      }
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
