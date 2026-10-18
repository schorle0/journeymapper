import type { ServerResponse } from 'node:http';

import type { CommandError } from '@journeymapper/model';

// Writing JSON responses and errors (contract 3.4). Every error is
// `{ error: { code, message, index? } }` with a plain-words message.

/** The error codes the HTTP layer adds to the model's own. */
export type HttpErrorCode =
  | 'BAD_REQUEST'
  | 'FORBIDDEN'
  | 'NO_ROUTE'
  | 'METHOD_NOT_ALLOWED'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'INTERNAL';

export interface ErrorBody {
  error: { code: string; message: string; index?: number };
}

/** A request the server turns down, as the status and error it answers with. */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly index: number | undefined;
  readonly headers: Readonly<Record<string, string>>;

  /** `code` is one of the HTTP layer's codes, or the model's code for a rejected command. */
  constructor(
    status: number,
    code: HttpErrorCode | CommandError['code'],
    message: string,
    options: { index?: number; headers?: Record<string, string> } = {},
  ) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.index = options.index;
    this.headers = options.headers ?? {};
  }

  /** The JSON body: the index only when there is one. */
  body(): ErrorBody {
    return {
      error:
        this.index === undefined
          ? { code: this.code, message: this.message }
          : { code: this.code, message: this.message, index: this.index },
    };
  }
}

/** Sends a JSON response that no cache keeps. A HEAD request gets the headers only. */
export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Readonly<Record<string, string>> = {},
): void {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    ...headers,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(json),
    'Cache-Control': 'no-store',
  });
  res.end(json);
}

/** Sends an `HttpError` as its JSON error. */
export function sendError(res: ServerResponse, error: HttpError): void {
  sendJson(res, error.status, error.body(), error.headers);
}
