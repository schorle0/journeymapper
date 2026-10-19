import { describe, expect, it } from 'vitest';

import {
  assertLoopbackHost,
  baseUrl,
  isAllowedHost,
  isAllowedOrigin,
  isAppOrigin,
  LOOPBACK_HOSTS,
} from './security.js';

// The Host and Origin rules on their own (contract 3.3). server.test.ts checks them end to end.

describe('the loopback lock', () => {
  it('allows only the three loopback hosts', () => {
    expect(LOOPBACK_HOSTS).toStrictEqual(['127.0.0.1', '::1', 'localhost']);
    for (const host of LOOPBACK_HOSTS) {
      expect(() => {
        assertLoopbackHost(host);
      }).not.toThrow();
    }
    for (const host of ['0.0.0.0', '::', '127.0.0.2', 'LOCALHOST', ' localhost', '10.0.0.1']) {
      expect(() => {
        assertLoopbackHost(host);
      }, host).toThrow(/only listens on loopback/);
    }
  });

  it('writes IPv6 hosts in brackets in the url', () => {
    expect(baseUrl('127.0.0.1', 4280)).toBe('http://127.0.0.1:4280');
    expect(baseUrl('localhost', 4280)).toBe('http://localhost:4280');
    expect(baseUrl('::1', 4280)).toBe('http://[::1]:4280');
  });
});

describe('the Host check', () => {
  it('answers loopback at the port, in any case, and nothing else', () => {
    for (const host of ['127.0.0.1:4280', 'localhost:4280', '[::1]:4280', 'LocalHost:4280']) {
      expect(isAllowedHost(host, 4280), host).toBe(true);
    }
    for (const host of [
      undefined,
      '',
      'localhost',
      '127.0.0.1',
      '127.0.0.1:4281',
      'evil.example',
      'evil.example:4280',
      'localhost.evil.example:4280',
      '::1:4280',
      '127.0.0.1:4280.evil.example',
    ]) {
      expect(isAllowedHost(host, 4280), String(host)).toBe(false);
    }
  });
});

describe('the Origin check', () => {
  const extra = ['http://localhost:5173', 'http://127.0.0.1:5173'];

  it('allows no Origin, the app itself and the extra origins', () => {
    for (const origin of [
      undefined,
      'http://127.0.0.1:4280',
      'http://localhost:4280',
      'http://[::1]:4280',
      'http://localhost:5173',
      'http://127.0.0.1:5173',
    ]) {
      expect(isAllowedOrigin(origin, 4280, extra), String(origin)).toBe(true);
    }
  });

  it('refuses every other Origin', () => {
    for (const origin of [
      '',
      'null',
      'https://evil.example',
      'http://127.0.0.1:4281',
      'https://127.0.0.1:4280',
      'http://localhost:5174',
      'http://127.0.0.1:4280/',
    ]) {
      expect(isAllowedOrigin(origin, 4280, extra), origin).toBe(false);
    }
    expect(isAllowedOrigin('http://localhost:5173', 4280, [])).toBe(false);
  });
});

describe('the app Origin check, for accepting and rejecting suggestions', () => {
  const extra = ['http://localhost:5173', 'http://127.0.0.1:5173'];

  it('allows the app itself and the extra origins', () => {
    for (const origin of [
      'http://127.0.0.1:4280',
      'http://localhost:4280',
      'http://[::1]:4280',
      'http://localhost:5173',
      'http://127.0.0.1:5173',
    ]) {
      expect(isAppOrigin(origin, 4280, extra), origin).toBe(true);
    }
  });

  it('refuses no Origin at all, and every other Origin', () => {
    for (const origin of [
      undefined,
      '',
      'null',
      'https://evil.example',
      'http://127.0.0.1:4281',
      'https://127.0.0.1:4280',
      'http://127.0.0.1:4280/',
    ]) {
      expect(isAppOrigin(origin, 4280, extra), String(origin)).toBe(false);
    }
    expect(isAppOrigin('http://localhost:5173', 4280, [])).toBe(false);
  });
});
