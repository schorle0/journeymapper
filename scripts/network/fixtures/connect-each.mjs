// A fixture for hook.test.mjs, run in a child process with the hook loaded and blocking on. It
// starts a TCP connection to each host given and prints one JSON line with how each ended:
// { host, code, entries }. `code` is the error code, or `connected`, and `entries` the lines
// the hook added to its log meanwhile.
//
//   connect-each.mjs '["localhost", "192.0.2.1"]'
//
// Port 9 (discard) is used: nothing listens there, so a connection that isn't blocked is
// refused, or fails by itself, and one that is still going after a moment is given up.

import { readFileSync } from 'node:fs';
import net from 'node:net';
import process from 'node:process';

const logFile = process.env.JOURNEYMAPPER_NETWORK_LOG;
const hosts = JSON.parse(process.argv[2]);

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

const results = [];
for (const host of hosts) {
  const socket = net.connect({ host, port: 9 });
  const code = await new Promise((resolve) => {
    socket.setTimeout(400, () => {
      resolve('unfinished');
    });
    socket.once('error', (error) => {
      resolve(error.code ?? error.message);
    });
    socket.once('connect', () => {
      resolve('connected');
    });
  });
  socket.destroy();
  results.push({ host, code, entries: newEntries() });
}

process.stdout.write(`${JSON.stringify(results)}\n`, () => {
  process.exit(0);
});
