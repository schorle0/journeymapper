// A fixture for hook.test.mjs, run in a child process with the hook loaded. It tries every way
// out of a process the hook wraps, one after the other, and prints one JSON line with what each
// attempt did: { name, code, ms, entries }. `code` is the error code the attempt failed with
// (or `connected`, `sent`, `response`, `no error`), `ms` how long it took, and `entries` the
// lines the hook added to its log meanwhile.
//
// Only addresses in 192.0.2.0/24 (TEST-NET-1, never routed) and `.invalid` names (never
// resolved) are used, so nothing real can be reached.
//
//   attempts.mjs wait   waits for each attempt to end (for a run with blocking on)
//   attempts.mjs fire   starts each attempt and moves on, then stops the process (for a run
//                       with blocking off, where an attempt may hang or fail by itself)

import dgram from 'node:dgram';
import dns, { lookup as namedLookup } from 'node:dns';
import { lookup as namedPromisesLookup } from 'node:dns/promises';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net, { connect as namedConnect } from 'node:net';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { setTimeout } from 'node:timers';
import tls from 'node:tls';
import { promisify } from 'node:util';

const NOWHERE = '192.0.2.1';
const INVALID = 'example.invalid';
const waiting = process.argv[2] === 'wait';
const logFile = process.env.JOURNEYMAPPER_NETWORK_LOG;

/** How long an attempt gets: to end, or to show in the log (an attempt is logged as it starts). */
const PATIENCE_MS = waiting ? 2000 : 20;

let linesSeen = 0;
/** The log lines written since this was last called. */
function newEntries() {
  const lines = readFileSync(logFile, 'utf8')
    .split('\n')
    .filter((line) => line !== '');
  const added = lines.slice(linesSeen);
  linesSeen = lines.length;
  return added.map((line) => JSON.parse(line));
}

/** How a socket ends: the error's code, or `connected`. */
function socketOutcome(socket, connectEvent = 'connect') {
  return new Promise((resolve) => {
    socket.once('error', (error) => {
      resolve(error.code ?? error.message);
    });
    socket.once(connectEvent, () => {
      resolve('connected');
      socket.destroy();
    });
  });
}

/** How a request made with `http.get` or `https.get` ends. */
function requestOutcome(client, url) {
  return new Promise((resolve) => {
    client
      .get(url, () => {
        resolve('response');
      })
      .on('error', (error) => {
        resolve(error.code ?? error.message);
      });
  });
}

/** How a fetch ends: the code of the error behind `fetch failed`. */
function fetchOutcome(url) {
  return globalThis.fetch(url).then(
    () => 'response',
    (error) => error.cause?.code ?? String(error),
  );
}

/** Gives `act` a new UDP socket and ends with the error it gets, or what `act` passes to `done`. */
function udpOutcome(act) {
  const socket = dgram.createSocket('udp4');
  return new Promise((resolve) => {
    socket.once('error', (error) => {
      resolve(error.code ?? error.message);
    });
    act(socket, resolve);
  }).finally(() => {
    socket.close();
  });
}

const cases = [
  ['net.connect', () => socketOutcome(net.connect(80, NOWHERE))],
  ['net.connect by name', () => socketOutcome(net.connect(80, INVALID))],
  ['http.get', () => requestOutcome(http, `http://${NOWHERE}/`)],
  ['https.get', () => requestOutcome(https, `https://${NOWHERE}/`)],
  ['fetch http', () => fetchOutcome(`http://${NOWHERE}/`)],
  ['fetch https', () => fetchOutcome(`https://${NOWHERE}/`)],
  ['tls.connect', () => socketOutcome(tls.connect({ host: NOWHERE, port: 443 }), 'secureConnect')],
  [
    'udp send with a callback',
    () =>
      udpOutcome((socket, done) => {
        socket.send('x', 53, NOWHERE, (error) => {
          done(error?.code ?? 'sent');
        });
      }),
  ],
  [
    'udp send without a callback',
    () =>
      udpOutcome((socket) => {
        socket.send('x', 53, NOWHERE);
      }),
  ],
  [
    'udp connect',
    () =>
      udpOutcome((socket, done) => {
        socket.connect(53, NOWHERE, () => {
          done('connected');
        });
      }),
  ],
  // Code that imports a function by name gets it as the hook left it.
  ['net.connect (named import)', () => socketOutcome(namedConnect(80, NOWHERE))],
  [
    'dns.lookup (named import)',
    () =>
      new Promise((resolve) => {
        namedLookup(INVALID, (error) => {
          resolve(error?.code ?? 'no error');
        });
      }),
  ],
  [
    'dns/promises lookup (named import)',
    () =>
      namedPromisesLookup(INVALID).then(
        () => 'no error',
        (error) => error.code ?? String(error),
      ),
  ],
  [
    'util.promisify(dns.lookup)',
    () =>
      promisify(dns.lookup)(INVALID).then(
        () => 'no error',
        (error) => error.code ?? String(error),
      ),
  ],
];

// Every dns function that looks something up, in each of the four places Node keeps them.
const DNS_FUNCTION = /^(lookup|lookupService|reverse|resolve.*)$/;

/** The arguments each kind of dns function needs, without its callback. */
function dnsArguments(name) {
  if (name === 'reverse') {
    return [NOWHERE];
  }
  return name === 'lookupService' ? [NOWHERE, 80] : [INVALID];
}

const dnsPlaces = [
  ['dns.', dns, dns, false],
  ['dns.Resolver#', new dns.Resolver(), dns.Resolver.prototype, false],
  ['dns.promises.', dns.promises, dns.promises, true],
  ['dns.promises.Resolver#', new dns.promises.Resolver(), dns.promises.Resolver.prototype, true],
];
for (const [prefix, owner, source, promises] of dnsPlaces) {
  for (const name of Object.getOwnPropertyNames(source)) {
    if (!DNS_FUNCTION.test(name) || typeof source[name] !== 'function') {
      continue;
    }
    cases.push([
      `${prefix}${name}`,
      () =>
        promises
          ? owner[name](...dnsArguments(name)).then(
              () => 'no error',
              (error) => error.code ?? String(error),
            )
          : new Promise((resolve) => {
              owner[name](...dnsArguments(name), (error) => {
                resolve(error?.code ?? 'no error');
              });
            }),
    ]);
  }
}

const results = [];
for (const [name, run] of cases) {
  const started = performance.now();
  const timer = new Promise((resolve) => {
    setTimeout(resolve, PATIENCE_MS, 'unfinished');
  });
  const code = await Promise.race([run(), timer]);
  const ms = Math.round(performance.now() - started);
  results.push({ name, code, ms, entries: newEntries() });
}

// An attempt that was only started may still be writing its line.
await new Promise((resolve) => {
  setTimeout(resolve, waiting ? 0 : 200);
});
process.stdout.write(`${JSON.stringify(results)}\n`, () => {
  // Attempts that were only started are still pending, and would keep the process alive.
  process.exit(0);
});
