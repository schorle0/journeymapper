import { describe, expect, it } from 'vitest';

import { DEFAULT_SERVER_URL, LOOPBACK_ONLY_MESSAGE, parseConfig } from './config.js';

// The MCP server's configuration (MCP-CONTRACT 7.2): loopback `http:` addresses only.

const REFUSAL =
  "journeymapper's MCP server only talks to a journeymapper server on this computer. Use an address like http://127.0.0.1:4280.";

describe('parseConfig', () => {
  it('uses http://127.0.0.1:4280 when nothing says otherwise', () => {
    expect(DEFAULT_SERVER_URL).toBe('http://127.0.0.1:4280');
    expect(parseConfig([], {})).toStrictEqual({ ok: true, baseUrl: 'http://127.0.0.1:4280' });
    expect(parseConfig([], { JOURNEYMAPPER_URL: '' })).toStrictEqual({
      ok: true,
      baseUrl: 'http://127.0.0.1:4280',
    });
  });

  it('takes --server <url> and --server=<url>', () => {
    expect(parseConfig(['--server', 'http://127.0.0.1:5000'], {})).toStrictEqual({
      ok: true,
      baseUrl: 'http://127.0.0.1:5000',
    });
    expect(parseConfig(['--server=http://localhost:5001'], {})).toStrictEqual({
      ok: true,
      baseUrl: 'http://localhost:5001',
    });
  });

  it('takes JOURNEYMAPPER_URL, and --server wins over it', () => {
    const env = { JOURNEYMAPPER_URL: 'http://localhost:6000' };
    expect(parseConfig([], env)).toStrictEqual({ ok: true, baseUrl: 'http://localhost:6000' });
    expect(parseConfig(['--server', 'http://127.0.0.1:7000'], env)).toStrictEqual({
      ok: true,
      baseUrl: 'http://127.0.0.1:7000',
    });
    // --server is checked on its own: a bad one is refused even when the variable is fine.
    expect(parseConfig(['--server', 'http://example.com'], env)).toStrictEqual({
      ok: false,
      message: REFUSAL,
    });
  });

  it('takes the last --server when there are several, and ignores other arguments', () => {
    expect(
      parseConfig(
        ['--verbose', '--server', 'http://127.0.0.1:1', 'extra', '--server=http://[::1]:2'],
        {},
      ),
    ).toStrictEqual({ ok: true, baseUrl: 'http://[::1]:2' });
  });

  it.each([
    ['http://127.0.0.1:4280', 'http://127.0.0.1:4280'],
    ['http://127.0.0.1:4280/', 'http://127.0.0.1:4280'],
    ['http://localhost:4280/', 'http://localhost:4280'],
    ['http://LOCALHOST:4280', 'http://localhost:4280'],
    ['http://[::1]:4280', 'http://[::1]:4280'],
    ['http://[0:0:0:0:0:0:0:1]:4280', 'http://[::1]:4280'],
    ['HTTP://127.0.0.1:9', 'http://127.0.0.1:9'],
    ['http://127.0.0.1', 'http://127.0.0.1'],
    ['http://127.0.0.1:65535', 'http://127.0.0.1:65535'],
    ['  http://127.0.0.1:4280  ', 'http://127.0.0.1:4280'],
  ])('accepts %s as %s', (raw, baseUrl) => {
    expect(parseConfig(['--server', raw], {})).toStrictEqual({ ok: true, baseUrl });
    expect(parseConfig([], { JOURNEYMAPPER_URL: raw })).toStrictEqual({ ok: true, baseUrl });
  });

  it.each([
    ['another host', 'http://example.com:4280'],
    ['a public address', 'https://example.com'],
    ['https on loopback', 'https://127.0.0.1:4280'],
    ['another scheme', 'ws://127.0.0.1:4280'],
    ['a file URL', 'file:///C:/journeymapper'],
    ['another loopback address', 'http://127.0.0.2:4280'],
    ['the any address', 'http://0.0.0.0:4280'],
    ['a name that only starts like localhost', 'http://localhost.example.com:4280'],
    ['a path', 'http://127.0.0.1:4280/api'],
    ['a path with a trailing slash', 'http://127.0.0.1:4280/app/'],
    ['a double slash path', 'http://127.0.0.1:4280//'],
    ['a query', 'http://127.0.0.1:4280/?x=1'],
    ['an empty query', 'http://127.0.0.1:4280/?'],
    ['a fragment', 'http://127.0.0.1:4280/#top'],
    ['an empty fragment', 'http://127.0.0.1:4280#'],
    ['a user name', 'http://me@127.0.0.1:4280'],
    ['a user name and password', 'http://me:secret@127.0.0.1:4280'],
    ['a host disguised by credentials', 'http://127.0.0.1:4280@example.com'],
    ['a bad port', 'http://127.0.0.1:99999'],
    ['no scheme', '127.0.0.1:4280'],
    ['not a URL', 'journeymapper'],
    ['nothing', ''],
  ])('refuses %s (%s) with the contract message', (_what, raw) => {
    expect(parseConfig(['--server', raw], {})).toStrictEqual({ ok: false, message: REFUSAL });
    expect(parseConfig([`--server=${raw}`], {})).toStrictEqual({ ok: false, message: REFUSAL });
  });

  it.each([
    ['another host', 'http://example.com:4280'],
    ['a path', 'http://127.0.0.1:4280/api'],
    ['credentials', 'http://me:secret@localhost:4280'],
  ])('refuses %s in JOURNEYMAPPER_URL', (_what, raw) => {
    expect(parseConfig([], { JOURNEYMAPPER_URL: raw })).toStrictEqual({
      ok: false,
      message: REFUSAL,
    });
  });

  it('refuses --server with no address after it', () => {
    expect(parseConfig(['--server'], {})).toStrictEqual({ ok: false, message: REFUSAL });
    expect(parseConfig(['--server', '--verbose'], {})).toStrictEqual({
      ok: false,
      message: REFUSAL,
    });
  });

  it('uses the contract wording', () => {
    expect(LOOPBACK_ONLY_MESSAGE).toBe(REFUSAL);
  });
});
