import type { ServerResponse } from 'node:http';

// The server's locks (contract 3.3, B20): it listens on loopback only, answers only requests
// addressed to loopback (against DNS rebinding), and takes writes only from the app's own
// origin or the Vite dev server. It never sends CORS headers. Accepting and rejecting a
// suggestion go further: they need the app's Origin, not just no foreign one (B39).

/** The hosts the server may listen on. */
export const LOOPBACK_HOSTS: readonly string[] = ['127.0.0.1', '::1', 'localhost'];

/** The Content Security Policy on every HTML response; it also stops the page calling out. */
export const CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; " +
  "base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

/** Throws a plain error unless `host` is one the server may listen on. */
export function assertLoopbackHost(host: string): void {
  if (!LOOPBACK_HOSTS.includes(host)) {
    throw new Error(
      `The server only listens on loopback, so the host must be 127.0.0.1, ::1 or localhost, ` +
        `not ${JSON.stringify(host)}.`,
    );
  }
}

/** The base URL for a host and port, with IPv6 addresses in brackets. */
export function baseUrl(host: string, port: number): string {
  return `http://${host.includes(':') ? `[${host}]` : host}:${port}`;
}

/** The `Host` header values the server answers: loopback at its own port. */
export function allowedHosts(port: number): string[] {
  return [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`];
}

/** Whether a request's `Host` header is loopback at the server's port. Host names ignore case. */
export function isAllowedHost(host: string | undefined, port: number): boolean {
  return host !== undefined && allowedHosts(port).includes(host.toLowerCase());
}

/** The `Origin` values a write may come from: the app itself and any extra origins. */
export function allowedOrigins(port: number, extraOrigins: readonly string[]): string[] {
  return [
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    `http://[::1]:${port}`,
    ...extraOrigins,
  ];
}

/** Whether a write may proceed: it has no `Origin` header, or an allowed one. */
export function isAllowedOrigin(
  origin: string | undefined,
  port: number,
  extraOrigins: readonly string[],
): boolean {
  return origin === undefined || allowedOrigins(port, extraOrigins).includes(origin);
}

/**
 * Whether a request comes from the app: it has an `Origin` header, and an allowed one. Accepting
 * and rejecting a suggestion need it (MCP contract 5.4, B39). A browser always sends `Origin` on
 * those requests; the MCP server's client never does.
 */
export function isAppOrigin(
  origin: string | undefined,
  port: number,
  extraOrigins: readonly string[],
): boolean {
  return origin !== undefined && allowedOrigins(port, extraOrigins).includes(origin);
}

/** Sets the headers every response carries. */
export function setBaseHeaders(res: ServerResponse): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
}
