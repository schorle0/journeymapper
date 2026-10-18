import { request } from 'node:http';
import type { IncomingHttpHeaders, OutgoingHttpHeaders } from 'node:http';

// Helpers for the HTTP tests. Nothing at runtime imports this file. Every request goes to
// 127.0.0.1 only.

export interface RawResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

/**
 * Sends one request with `node:http`, which sends the path and the headers exactly as given:
 * `fetch` normalises `..` out of paths and won't set `Host`.
 */
export function rawRequest(
  port: number,
  options: { method?: string; path: string; headers?: OutgoingHttpHeaders; body?: string },
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        method: options.method ?? 'GET',
        path: options.path,
        headers: options.headers,
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
        });
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    req.end(options.body);
  });
}

/** Sends JSON with `fetch`, as the web app does, and returns the status and the parsed body. */
export async function postJson(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: unknown; headers: Headers }> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json(), headers: response.headers };
}

/** GETs JSON with `fetch`. */
export async function getJson(url: string): Promise<{ status: number; body: unknown }> {
  const response = await fetch(url);
  return { status: response.status, body: await response.json() };
}

/** One server-sent event or comment, as read from the stream. */
export interface Frame {
  /** The raw text of the frame, without the blank line that ends it. */
  text: string;
  event?: string;
  id?: string;
  data?: unknown;
  /** When it arrived, from `performance.now()`. */
  at: number;
}

function parseFrame(text: string, at: number): Frame {
  const frame: Frame = { text, at };
  for (const line of text.split('\n')) {
    const colon = line.indexOf(': ');
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? '' : line.slice(colon + 2);
    if (field === 'event') {
      frame.event = value;
    } else if (field === 'id') {
      frame.id = value;
    } else if (field === 'data') {
      frame.data = JSON.parse(value) as unknown;
    }
  }
  return frame;
}

export interface EventStream {
  status: number;
  headers: Headers;
  /** Every frame so far, in order. */
  frames: Frame[];
  /** Waits for the first frame after those already taken that matches, and takes it. */
  next(match?: (frame: Frame) => boolean, timeoutMs?: number): Promise<Frame>;
  /** Resolves when the server ends the stream. */
  ended: Promise<void>;
  close(): Promise<void>;
}

/** Opens `GET /api/events` with `fetch` and reads it in the background. */
export async function openEvents(url: string): Promise<EventStream> {
  const response = await fetch(`${url}/api/events`);
  const body = response.body;
  if (body === null) {
    throw new Error('The event stream has no body.');
  }
  const reader: ReadableStreamDefaultReader<Uint8Array> = body.getReader();
  const decoder = new TextDecoder();
  const frames: Frame[] = [];
  let taken = 0;
  const waiters = new Set<() => void>();
  const wake = (): void => {
    for (const waiter of waiters) {
      waiter();
    }
  };

  let finished = false;
  const ended = (async () => {
    let buffer = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          return;
        }
        buffer += decoder.decode(value, { stream: true });
        for (let end = buffer.indexOf('\n\n'); end !== -1; end = buffer.indexOf('\n\n')) {
          frames.push(parseFrame(buffer.slice(0, end), performance.now()));
          buffer = buffer.slice(end + 2);
        }
        wake();
      }
    } catch {
      // Cancelled by `close()`, or the connection went away.
    } finally {
      finished = true;
      wake();
    }
  })();

  return {
    status: response.status,
    headers: response.headers,
    frames,
    ended,
    next(match = () => true, timeoutMs = 2000) {
      return new Promise<Frame>((resolve, reject) => {
        const check = (): void => {
          for (let index = taken; index < frames.length; index += 1) {
            const frame = frames[index];
            if (frame !== undefined && match(frame)) {
              taken = index + 1;
              stop();
              resolve(frame);
              return;
            }
          }
          if (finished) {
            stop();
            reject(new Error('The event stream ended before the frame arrived.'));
          }
        };
        const timer = setTimeout(() => {
          stop();
          reject(new Error(`No matching frame arrived within ${timeoutMs} ms.`));
        }, timeoutMs);
        function stop(): void {
          clearTimeout(timer);
          waiters.delete(check);
        }
        waiters.add(check);
        check();
      });
    },
    async close() {
      await reader.cancel().catch(() => undefined);
      await ended;
    },
  };
}
