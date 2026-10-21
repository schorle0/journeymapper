// A fixture for hook.test.mjs, run in a child process with the hook loaded and blocking on. It
// uses this computer's own loopback and a pipe or Unix socket the way journeymapper does, and
// prints one JSON line with what each attempt did: { name, value, entries }. `value` is what came
// back, and `entries` the lines the hook added to its log meanwhile.
//
//   local.mjs <folder>   the folder is where the Unix socket goes (a named pipe on Windows)
//
// The ::1 cases are left out when this machine has no IPv6 loopback.

import dgram from 'node:dgram';
import dns from 'node:dns';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { join } from 'node:path';
import process from 'node:process';
import { promisify } from 'node:util';

const logFile = process.env.JOURNEYMAPPER_NETWORK_LOG;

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

/** A web server that answers `ok`, listening on `host` (port 0 is any free one). Resolves to null if it can't. */
function serve(host) {
  const server = http.createServer((request, response) => {
    response.end('ok');
  });
  return new Promise((resolve) => {
    server.once('error', () => {
      resolve(null);
    });
    server.listen(0, host, () => {
      resolve(server);
    });
  });
}

/** What `http.get` (or `https.get`) comes back with, as text, or the error's code. */
function getText(client, options) {
  return new Promise((resolve) => {
    client
      .get(options, (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          body += chunk;
        });
        response.on('end', () => {
          resolve(body);
        });
      })
      .on('error', (error) => {
        resolve(error.code ?? error.message);
      });
  });
}

function fetchText(url) {
  return globalThis.fetch(url).then(
    (response) => response.text(),
    (error) => error.cause?.code ?? String(error),
  );
}

const v4 = await serve('127.0.0.1');
const v6 = await serve('::1');
const v4Port = v4.address().port;

const cases = [
  ['fetch 127.0.0.1', () => fetchText(`http://127.0.0.1:${v4Port}/`)],
  ['http.get localhost', () => getText(http, { host: 'localhost', port: v4Port })],
  // The server speaks plain HTTP, so the handshake fails; what counts is that it isn't blocked.
  ['https.get 127.0.0.1', () => getText(https, { host: '127.0.0.1', port: v4Port })],
  [
    'dns.lookup localhost',
    () =>
      new Promise((resolve) => {
        dns.lookup('localhost', (error, address) => {
          resolve(error === null ? typeof address : error.code);
        });
      }),
  ],
  [
    'dns.promises.lookup localhost',
    () => dns.promises.lookup('localhost').then(({ address }) => typeof address),
  ],
  // `util.promisify` reads a symbol off dns.lookup to know it passes two values.
  [
    'util.promisify(dns.lookup) localhost',
    () =>
      promisify(dns.lookup)('localhost').then(
        ({ address, family }) => typeof address + typeof family,
      ),
  ],
];

if (v6 !== null) {
  const v6Port = v6.address().port;
  cases.push(
    ['fetch ::1', () => fetchText(`http://[::1]:${v6Port}/`)],
    ['http.get ::1', () => getText(http, { host: '::1', port: v6Port })],
  );
}

// UDP between two sockets of this process: a send on a socket that isn't bound yet (which binds
// first and sends after), and a connected socket.
const receiver = dgram.createSocket('udp4');
await new Promise((resolve) => {
  receiver.bind(0, '127.0.0.1', resolve);
});
const udpPort = receiver.address().port;
const nextMessage = () =>
  new Promise((resolve) => {
    receiver.once('message', (message) => {
      resolve(String(message));
    });
  });
cases.push(
  [
    'udp send to 127.0.0.1',
    () => {
      const message = nextMessage();
      dgram.createSocket('udp4').send('hello', udpPort, '127.0.0.1');
      return message;
    },
  ],
  [
    'udp connect and send to 127.0.0.1',
    () => {
      const message = nextMessage();
      const sender = dgram.createSocket('udp4');
      sender.connect(udpPort, '127.0.0.1', () => {
        sender.send('connected');
      });
      return message;
    },
  ],
);

// A pipe on Windows, a Unix socket elsewhere.
const pipePath =
  process.platform === 'win32'
    ? `\\\\.\\pipe\\journeymapper-network-hook-${process.pid}`
    : join(process.argv[2], 'ipc.sock');
const pipeServer = net.createServer((socket) => {
  socket.end('pong');
});
await new Promise((resolve) => {
  pipeServer.listen(pipePath, resolve);
});
cases.push([
  'net.connect to a pipe',
  () =>
    new Promise((resolve) => {
      let body = '';
      const socket = net.connect(pipePath);
      socket.on('data', (chunk) => {
        body += chunk;
      });
      socket.on('end', () => {
        resolve(body);
      });
      socket.on('error', (error) => {
        resolve(error.code ?? error.message);
      });
    }),
]);

// The servers and sockets above only listen: nothing in the log yet but what they cost.
newEntries();

const results = [];
for (const [name, run] of cases) {
  const value = await run();
  results.push({ name, value, entries: newEntries() });
}

// Closing the server is what removes the socket file.
pipeServer.close();
process.stdout.write(`${JSON.stringify(results)}\n`, () => {
  process.exit(0);
});
