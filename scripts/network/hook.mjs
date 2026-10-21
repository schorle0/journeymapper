// The network hook for the network check (D37, B80, docs/PACKAGING-CONTRACT.md 5.1): a preload
// that records every network attempt a Node process makes, and can block the ones that aren't
// to this computer, so a later check can prove journeymapper makes no outbound calls.
//
//   node --import <file URL of this file> script.js
//   NODE_OPTIONS=--import=<file URL of this file> node script.js   (child processes get it too)
//
// JOURNEYMAPPER_NETWORK_LOG    A file. Every attempt is appended to it as one JSON line,
//                              { pid, script, kind, host, port, local }, written before the
//                              attempt goes on. Without it this file does nothing at all.
// JOURNEYMAPPER_NETWORK_BLOCK  `1` makes an attempt that isn't local fail at once, after it is
//                              logged, with an error whose code is EJOURNEYMAPPER_BLOCKED. The
//                              error comes the way the wrapped API reports errors (an 'error'
//                              event, a callback, a rejected promise). Local attempts never change.
//
// `kind` is `tcp` (a connection, the name or address given), `udp`, `dns` (a lookup of a name,
// or a reverse lookup of an address), or `ipc` (a pipe or Unix socket path, always local).
// `port` is a number for `tcp` and `udp`, and for a lookupService call, otherwise null.
//
// What it wraps: net.Socket.prototype.connect (which net.connect, net.createConnection, http,
// https, http2, tls and fetch all reach), tls.connect, dgram.Socket.prototype.send and connect, and
// every dns lookup and resolve function, as dns.*, dns.Resolver, dns.promises.* and
// dns.promises.Resolver. It cannot see a process that isn't Node, a native addon that opens its
// own sockets, or a worker thread (Node runs no --import preload inside a worker). Listening for
// connections is not an attempt and is left alone.
//
// Plain Node, no dependencies.

import dgram from 'node:dgram';
import dns from 'node:dns';
import { appendFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import { resolve } from 'node:path';
import process from 'node:process';
import tls from 'node:tls';

/** The `code` of the error a blocked attempt fails with. */
const BLOCKED = 'EJOURNEYMAPPER_BLOCKED';

/** Set on the global object, so that loading this file twice (two spellings of its URL) wraps once. */
const INSTALLED = Symbol.for('journeymapper.networkHook');

/**
 * Whether `host` is this computer: `localhost`, an address in 127.0.0.0/8, `::1` or an IPv4
 * address mapped into IPv6 (`::ffff:127.0.0.1`), in any case, with or without brackets. Anything
 * else is not local, including other spellings of the same address: a check should flag too much
 * rather than too little.
 */
export function isLocalHost(host) {
  let name = host.toLowerCase();
  if (name.startsWith('[') && name.endsWith(']')) {
    name = name.slice(1, -1);
  }
  const mapped = '::ffff:';
  if (name.startsWith(mapped) && net.isIPv4(name.slice(mapped.length))) {
    name = name.slice(mapped.length);
  }
  return name === 'localhost' || name === '::1' || (net.isIPv4(name) && name.startsWith('127.'));
}

/** A port as a number, or null when it isn't a valid one (Node then throws, so nothing is attempted). */
function toPort(value) {
  const port = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return Number.isInteger(port) && port >= 0 && port <= 65535 ? port : null;
}

/** What a blocked attempt fails with. */
function blockedError(kind, host, port) {
  const where = port === null ? host : `${host}:${port}`;
  const error = new Error(`journeymapper's network check blocked a ${kind} attempt to ${where}.`);
  error.code = BLOCKED;
  return error;
}

/**
 * Wraps `owner[name]` with `make(original)`, keeping what Node hangs on the original function
 * (`util.promisify` reads a symbol off `dns.lookup`), its name and its length. Does nothing if this
 * Node has no such function.
 */
function wrap(owner, name, make) {
  const descriptor = Object.getOwnPropertyDescriptor(owner, name);
  if (typeof descriptor?.value !== 'function') {
    return;
  }
  const original = descriptor.value;
  const wrapper = make(original);
  for (const key of Reflect.ownKeys(original)) {
    if (key !== 'prototype') {
      Object.defineProperty(wrapper, key, Object.getOwnPropertyDescriptor(original, key));
    }
  }
  Object.defineProperty(owner, name, { ...descriptor, value: wrapper });
}

// --- Reading what an attempt is aimed at -------------------------------------------------------

/**
 * The options of a connect call, whichever way it was called: `(options)`, `(path)`,
 * `(port[, host])`, or the `[options, callback]` pair that net.createConnection hands on.
 */
function connectOptions(args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (first !== null && typeof first === 'object') {
    return first;
  }
  // A string that isn't a number is a pipe or socket path, as in Node's own normalising.
  if (typeof first === 'string' && !(Number(first) >= 0)) {
    return { path: first };
  }
  return { port: first, host: typeof args[1] === 'string' ? args[1] : undefined };
}

/** The target of a connect, or null when it isn't an attempt (Node throws, or reuses a socket). */
function connectTarget(options) {
  if (options.path) {
    return { kind: 'ipc', host: String(options.path), port: null };
  }
  const host = options.host || 'localhost';
  const port = toPort(options.port);
  return typeof host === 'string' && port !== null ? { kind: 'tcp', host, port } : null;
}

/** The target of a tls.connect call: its options are the connect options merged with the one given after. */
function tlsTarget(args) {
  const options = { ...connectOptions(args) };
  Object.assign(
    options,
    [args[1], args[2]].find((arg) => arg !== null && typeof arg === 'object'),
  );
  // With a socket of its own, tls.connect only starts a handshake over it: no new attempt.
  return options.socket ? null : connectTarget(options);
}

/** The destination of a dgram send: the connected address, or the one given, in Node's own reading. */
function sendTarget(socket, args) {
  try {
    const remote = socket.remoteAddress();
    return { host: remote.address, port: remote.port };
  } catch {
    // Not connected: the destination is in the arguments.
  }
  // (buffer, offset, length, port, address) or, without offset and length, (buffer, port, address).
  const [port, address] =
    args[4] || (args[3] && typeof args[3] !== 'function') ? [args[3], args[4]] : [args[1], args[2]];
  if (address != null && typeof address !== 'string' && typeof address !== 'function') {
    return null;
  }
  const host = typeof address === 'string' && address !== '' ? address : '127.0.0.1';
  const to = toPort(port);
  return to === null ? null : { host, port: to };
}

/** The target of a dgram connect: (port[, address][, callback]). */
function udpConnectTarget(args) {
  const address = args[1];
  if (address != null && typeof address !== 'string' && typeof address !== 'function') {
    return null;
  }
  const host = typeof address === 'string' && address !== '' ? address : '127.0.0.1';
  const port = toPort(args[0]);
  return port === null ? null : { host, port };
}

/**
 * The target of a dns call, or null when it isn't an attempt: looking up an address (`dns.lookup`
 * of `10.1.2.3`) looks nothing up, and a call without a name is one Node throws on.
 */
function dnsTarget(name, args) {
  const host = args[0];
  if (typeof host !== 'string' || host === '' || (name === 'lookup' && net.isIP(host) !== 0)) {
    return null;
  }
  return { host, port: name === 'lookupService' ? toPort(args[1]) : null };
}

/** The dns functions that look something up, by name. */
function isDnsFunction(name) {
  return (
    name === 'lookup' || name === 'lookupService' || name === 'reverse' || /^resolve/.test(name)
  );
}

// --- Installing --------------------------------------------------------------------------------

function install(logFile, blocking) {
  /**
   * Records an attempt, then says whether it must fail. The line is written before anything else
   * happens, so even a process that dies at once has told what it tried.
   */
  function attempt(kind, host, port, { log = true } = {}) {
    const local = kind === 'ipc' || isLocalHost(host);
    if (log) {
      const line = { pid: process.pid, script: process.argv[1] ?? null, kind, host, port, local };
      appendFileSync(logFile, `${JSON.stringify(line)}\n`);
    }
    return blocking && !local;
  }

  // Creates the file now, so a path that can't be written stops the process at the start.
  appendFileSync(logFile, '');

  // tls.connect makes its socket with net's connect; its own line is the one that counts.
  let inTls = 0;

  wrap(net.Socket.prototype, 'connect', (original) => {
    return function connect(...args) {
      const target = connectTarget(connectOptions(args));
      if (target !== null && attempt(target.kind, target.host, target.port, { log: inTls === 0 })) {
        // Like a connection that fails: the socket is connecting, then it is destroyed with the error.
        this.connecting = true;
        process.nextTick(() => {
          this.destroy(blockedError(target.kind, target.host, target.port));
        });
        return this;
      }
      return original.apply(this, args);
    };
  });

  wrap(tls, 'connect', (original) => {
    return function connect(...args) {
      const target = tlsTarget(args);
      if (target === null) {
        return original.apply(this, args);
      }
      // The block itself is where the socket connects, in net's connect above.
      attempt(target.kind, target.host, target.port);
      inTls += 1;
      try {
        return original.apply(this, args);
      } finally {
        inTls -= 1;
      }
    };
  });

  wrap(dgram.Socket.prototype, 'send', (original) => {
    return function send(...args) {
      const target = sendTarget(this, args);
      if (target === null) {
        return original.apply(this, args);
      }
      if (attempt('udp', target.host, target.port)) {
        const error = blockedError('udp', target.host, target.port);
        const callback = args.findLast((arg) => typeof arg === 'function');
        process.nextTick(() => {
          if (callback === undefined) {
            this.emit('error', error);
          } else {
            callback(error);
          }
        });
        return undefined;
      }
      // A socket that isn't bound yet binds first and then calls `this.send` again with the same
      // data. That second call is the same attempt, so for this one call `this.send` is the original.
      const own = Object.getOwnPropertyDescriptor(this, 'send');
      this.send = original;
      try {
        return original.apply(this, args);
      } finally {
        if (own === undefined) {
          delete this.send;
        } else {
          Object.defineProperty(this, 'send', own);
        }
      }
    };
  });

  wrap(dgram.Socket.prototype, 'connect', (original) => {
    return function connect(...args) {
      const target = udpConnectTarget(args);
      if (target !== null && attempt('udp', target.host, target.port)) {
        const error = blockedError('udp', target.host, target.port);
        process.nextTick(() => {
          this.emit('error', error);
        });
        return undefined;
      }
      return original.apply(this, args);
    };
  });

  // dns.* and dns.Resolver take a callback, dns.promises.* and dns.promises.Resolver return a promise.
  // dns.resolve4 and the other top-level functions are not the Resolver's methods but copies of
  // them bound to a default resolver, so each of the four sets is wrapped on its own.
  const withCallback = (name) => (original) => {
    return function lookup(...args) {
      const target = dnsTarget(name, args);
      const callback = args.findLast((arg) => typeof arg === 'function');
      if (target === null || callback === undefined) {
        return original.apply(this, args);
      }
      if (attempt('dns', target.host, target.port)) {
        process.nextTick(callback, blockedError('dns', target.host, target.port));
        return {};
      }
      return original.apply(this, args);
    };
  };
  const withPromise = (name) => (original) => {
    return function lookup(...args) {
      const target = dnsTarget(name, args);
      if (target === null) {
        return original.apply(this, args);
      }
      if (attempt('dns', target.host, target.port)) {
        return Promise.reject(blockedError('dns', target.host, target.port));
      }
      return original.apply(this, args);
    };
  };
  const dnsSets = [
    [dns, withCallback],
    [dns.Resolver.prototype, withCallback],
    [dns.promises, withPromise],
    [dns.promises.Resolver.prototype, withPromise],
  ];
  for (const [owner, make] of dnsSets) {
    for (const name of Object.getOwnPropertyNames(owner)) {
      if (isDnsFunction(name)) {
        wrap(owner, name, make(name));
      }
    }
  }

  // Code that imports `{ connect } from 'node:net'` and the like now gets the wrapped functions.
  syncBuiltinESMExports();
}

const logSetting = process.env.JOURNEYMAPPER_NETWORK_LOG;
if (logSetting !== undefined && logSetting !== '' && globalThis[INSTALLED] !== true) {
  globalThis[INSTALLED] = true;
  install(resolve(logSetting), process.env.JOURNEYMAPPER_NETWORK_BLOCK === '1');
}
