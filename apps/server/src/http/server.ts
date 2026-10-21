import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';

import { ExportsWriter } from '../exports/writer.js';
import type { BlueprintStore } from '../store/index.js';
import type { ApiContext } from './api.js';
import { ClientGoneError } from './body.js';
import { HttpError, sendError } from './respond.js';
import { handleApi } from './routes.js';
import {
  allowedHosts,
  assertLoopbackHost,
  baseUrl,
  isAllowedHost,
  isAllowedOrigin,
  setBaseHeaders,
} from './security.js';
import { DEFAULT_PING_MS, DEFAULT_POLL_MS, LiveUpdates } from './sse.js';
import { serveStatic } from './static.js';

// The local server (contract 3, B20): plain `node:http` on loopback, the JSON API under
// `/api/`, live updates, and the built web app for everything else.

export interface ServerOptions {
  store: BlueprintStore;
  /** 0 picks a free port. */
  port: number;
  /** Default '127.0.0.1'; only '127.0.0.1', '::1' or 'localhost', else it throws. */
  host?: string;
  /** The built web app; null or missing serves the "not built" page. */
  webDir?: string | null;
  /** More allowed Origins, for the Vite dev server. */
  extraOrigins?: string[];
  /** ISO datetime clock, for tests; default `new Date().toISOString()`. */
  now?: () => string;
  /** How often to look for log entries written elsewhere, in milliseconds; default 250. */
  pollMs?: number;
  /**
   * Where each released version's exports are written (DEPTH-CONTRACT 4.1); null or missing
   * writes no files. `GET /api/versions/:id/exports` works either way.
   */
  exportsDir?: string | null;
}

export interface RunningServer {
  url: string;
  port: number;
  /** Stops the timers, ends the live streams and closes every connection. */
  close(): Promise<void>;
}

/** Timings the public options don't expose, so tests can shorten them. */
export interface ServerTimings {
  /** How often to send a `: ping` comment on the live streams; default 15 seconds. */
  pingMs: number;
}

/** The API's context, which holds the port and the extra origins, plus the web app's folder. */
interface RequestContext extends ApiContext {
  webDir: string | null;
}

/** Answers one request, or throws `HttpError` for what it turns down. */
async function route(context: RequestContext, req: IncomingMessage, res: ServerResponse) {
  const method = req.method ?? 'GET';
  if (!isAllowedHost(req.headers.host, context.port)) {
    throw new HttpError(
      403,
      'FORBIDDEN',
      `The server only answers requests addressed to ${allowedHosts(context.port).join(', ')}.`,
    );
  }
  const { origin } = req.headers;
  if (
    method !== 'GET' &&
    method !== 'HEAD' &&
    !isAllowedOrigin(origin, context.port, context.extraOrigins)
  ) {
    throw new HttpError(
      403,
      'FORBIDDEN',
      `The server doesn't take requests from pages at ${origin ?? 'another origin'}. ` +
        `Open the app at http://127.0.0.1:${context.port} instead.`,
    );
  }

  const target = req.url ?? '/';
  if (!target.startsWith('/')) {
    throw new HttpError(400, 'BAD_REQUEST', 'The request must name a path, such as /api/state.');
  }
  const queryAt = target.indexOf('?');
  const rawPath = queryAt === -1 ? target : target.slice(0, queryAt);
  const query = new URLSearchParams(queryAt === -1 ? '' : target.slice(queryAt + 1));

  if (rawPath === '/api' || rawPath.startsWith('/api/')) {
    await handleApi(context, req, res, rawPath, query);
    return;
  }
  if (method !== 'GET' && method !== 'HEAD') {
    throw new HttpError(
      405,
      'METHOD_NOT_ALLOWED',
      `The web app only answers GET and HEAD requests, not ${method}.`,
      { headers: { Allow: 'GET, HEAD' } },
    );
  }
  await serveStatic(res, method, context.webDir, rawPath);
}

/** Answers one request and turns every failure into a JSON error. Never rejects. */
async function handleRequest(
  context: RequestContext,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  try {
    setBaseHeaders(res);
    await route(context, req, res);
  } catch (error) {
    if (error instanceof ClientGoneError) {
      res.destroy();
      return;
    }
    let answer: HttpError;
    if (error instanceof HttpError) {
      answer = error;
    } else {
      console.error(`The server failed to answer ${req.method ?? ''} ${req.url ?? ''}:`, error);
      answer = new HttpError(
        500,
        'INTERNAL',
        'Something went wrong inside the server. Its log has the details.',
      );
    }
    if (res.headersSent) {
      res.destroy();
    } else {
      sendError(res, answer);
    }
  }
}

function listen(server: Server, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => {
      reject(error);
    };
    server.once('error', onError);
    server.listen(port, host, () => {
      server.off('error', onError);
      resolve();
    });
  });
}

/**
 * Starts the local server on a loopback host. Rejects for any other host, a port outside 0 to
 * 65535, or a port that is already in use. The url uses the host it listens on, for example
 * `http://127.0.0.1:4280`.
 */
export function startServer(options: ServerOptions): Promise<RunningServer> {
  return startServerWithTimings(options, { pingMs: DEFAULT_PING_MS });
}

/** `startServer` with timings the public options don't expose. For tests. */
export async function startServerWithTimings(
  options: ServerOptions,
  timings: ServerTimings,
): Promise<RunningServer> {
  const host = options.host ?? '127.0.0.1';
  assertLoopbackHost(host);
  const { port: requestedPort } = options;
  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
    throw new Error(`The port must be a whole number from 0 to 65535, not ${requestedPort}.`);
  }
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  for (const [name, value] of [
    ['pollMs', pollMs],
    ['pingMs', timings.pingMs],
  ] as const) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error(`${name} must be a number of milliseconds above 0, not ${value}.`);
    }
  }

  const writer =
    options.exportsDir === undefined || options.exportsDir === null
      ? null
      : new ExportsWriter(options.store, options.exportsDir);
  const live = new LiveUpdates(
    options.store,
    { pollMs, pingMs: timings.pingMs },
    {
      afterSync: () => {
        writer?.sync();
      },
    },
  );
  const context: RequestContext = {
    store: options.store,
    live,
    now: options.now ?? (() => new Date().toISOString()),
    webDir: options.webDir ?? null,
    extraOrigins: [...(options.extraOrigins ?? [])],
    port: requestedPort,
  };
  const server = createServer((req, res) => {
    void handleRequest(context, req, res);
  });
  try {
    await listen(server, requestedPort, host);
  } catch (error) {
    live.close();
    throw error;
  }
  server.on('error', (error) => {
    console.error('The server hit an error:', error);
  });

  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('The server is listening but has no TCP address.');
  }
  context.port = address.port;
  // Every version released so far gets its files now; later ones in every live-updates sync.
  writer?.sync();

  let closing: Promise<void> | undefined;
  return {
    url: baseUrl(host, address.port),
    port: address.port,
    close() {
      closing ??= new Promise<void>((resolve, reject) => {
        live.close();
        server.close((error) => {
          if (error === undefined) {
            resolve();
          } else {
            reject(error);
          }
        });
        // Live streams and idle keep-alive connections would hold `close` open; end them now.
        server.closeAllConnections();
      });
      return closing;
    },
  };
}
