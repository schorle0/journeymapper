// A fixture for hook.test.mjs, run in a child process, with the hook loaded or not. It prints one
// JSON line: { sources, blocked }. `sources` is the source text of every function the hook wraps,
// so a run can be compared with one that never loaded the hook, and `blocked` is whether a
// connection to 192.0.2.1 (TEST-NET-1, never routed) failed with the hook's error.

import dgram from 'node:dgram';
import dns from 'node:dns';
import net from 'node:net';
import process from 'node:process';
import { setTimeout } from 'node:timers';
import tls from 'node:tls';

const wrapped = {
  'net.Socket.prototype.connect': net.Socket.prototype.connect,
  'tls.connect': tls.connect,
  'dgram.Socket.prototype.send': dgram.Socket.prototype.send,
  'dgram.Socket.prototype.connect': dgram.Socket.prototype.connect,
  'dns.lookup': dns.lookup,
  'dns.lookupService': dns.lookupService,
  'dns.resolve4': dns.resolve4,
  'dns.reverse': dns.reverse,
  'dns.Resolver.prototype.resolve4': dns.Resolver.prototype.resolve4,
  'dns.promises.resolve4': dns.promises.resolve4,
  'dns.promises.Resolver.prototype.resolve4': dns.promises.Resolver.prototype.resolve4,
};
const sources = {};
for (const [name, fn] of Object.entries(wrapped)) {
  sources[name] = String(fn);
}

const socket = net.connect(80, '192.0.2.1');
socket.on('error', () => {});
const blocked = await new Promise((resolve) => {
  setTimeout(resolve, 300, false);
  socket.once('error', (error) => {
    resolve(error.code === 'EJOURNEYMAPPER_BLOCKED');
  });
});
socket.destroy();

process.stdout.write(`${JSON.stringify({ sources, blocked })}\n`, () => {
  process.exit(0);
});
