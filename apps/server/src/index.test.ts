import { describe, expect, it } from 'vitest';

import * as server from './index.js';

describe('@journeymapper/server', () => {
  it('exports the server, the seed loader and the store, and nothing else', () => {
    expect(server.SERVER_PACKAGE).toBe('@journeymapper/server');
    expect(Object.keys(server).sort()).toStrictEqual([
      'BlueprintStore',
      'SERVER_PACKAGE',
      'loadSeed',
      'startServer',
    ]);
    expect(typeof server.startServer).toBe('function');
    expect(typeof server.loadSeed).toBe('function');
    expect(typeof server.BlueprintStore.open).toBe('function');
  });

  it('starts a server on a free loopback port and closes it', async () => {
    const store = server.BlueprintStore.open(':memory:');
    try {
      const running = await server.startServer({ store, port: 0 });
      expect(running.port).toBeGreaterThan(0);
      expect(running.url).toBe(`http://127.0.0.1:${running.port}`);
      const response = await fetch(`${running.url}/api/health`);
      expect(await response.json()).toStrictEqual({ ok: true, seq: 0 });
      await running.close();
    } finally {
      store.close();
    }
  });
});
