// Where the MCP server finds the local journeymapper server (MCP-CONTRACT 7.2). Only a loopback
// address is accepted, and the process stops before it connects otherwise: that is how the MCP
// process makes no outbound call.

/** The local server's address when nothing says otherwise. */
export const DEFAULT_SERVER_URL = 'http://127.0.0.1:4280';

/** The environment variable that sets the address when `--server` doesn't. */
export const SERVER_URL_ENV = 'JOURNEYMAPPER_URL';

/** The plain message for every address the MCP server refuses. */
export const LOOPBACK_ONLY_MESSAGE =
  "journeymapper's MCP server only talks to a journeymapper server on this computer. " +
  'Use an address like http://127.0.0.1:4280.';

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** The address to use, or the refusal to print before stopping with exit code 2. */
export type ParsedConfig = { ok: true; baseUrl: string } | { ok: false; message: string };

/**
 * The `--server` value: the last `--server <url>` or `--server=<url>` in `argv`. `null` when
 * `--server` is given without a value, `undefined` when it isn't given. Other arguments are
 * ignored.
 */
function serverArgument(argv: readonly string[]): string | null | undefined {
  let value: string | null | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? '';
    if (arg === '--server') {
      const next = argv[index + 1];
      value = next === undefined || next.startsWith('--') ? null : next;
      if (value !== null) {
        index += 1;
      }
    } else if (arg.startsWith('--server=')) {
      value = arg.slice('--server='.length);
    }
  }
  return value;
}

/**
 * The base URL for a loopback `http:` address with no path beyond `/`, no query, fragment or
 * credentials, without a trailing slash. Undefined for anything else.
 */
function loopbackBaseUrl(raw: string): string | undefined {
  if (raw.includes('?') || raw.includes('#')) {
    return undefined;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  const acceptable =
    url.protocol === 'http:' &&
    LOOPBACK_HOSTS.has(url.hostname) &&
    url.username === '' &&
    url.password === '' &&
    url.pathname === '/' &&
    url.search === '' &&
    url.hash === '';
  return acceptable ? `${url.protocol}//${url.host}` : undefined;
}

/**
 * Works out the local server's address from the command line and the environment: `--server`
 * wins over `JOURNEYMAPPER_URL`, which wins over the default. An address that isn't a loopback
 * `http:` URL is refused with the contract's message.
 */
export function parseConfig(argv: string[], env: Record<string, string | undefined>): ParsedConfig {
  const fromArgs = serverArgument(argv);
  if (fromArgs === null) {
    return { ok: false, message: LOOPBACK_ONLY_MESSAGE };
  }
  const fromEnv = env[SERVER_URL_ENV];
  const raw = fromArgs ?? (fromEnv === undefined || fromEnv === '' ? DEFAULT_SERVER_URL : fromEnv);
  const baseUrl = loopbackBaseUrl(raw);
  return baseUrl === undefined
    ? { ok: false, message: LOOPBACK_ONLY_MESSAGE }
    : { ok: true, baseUrl };
}
