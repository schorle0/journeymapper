// Tests for scripts/network/hook.mjs (docs/PACKAGING-CONTRACT.md 5.1, B80).
//
// The hook changes the process it is loaded into, so what matters runs in child processes, each
// started the way the network check starts journeymapper's own: `node --import <file URL>`, or
// NODE_OPTIONS=--import=<file URL>, which is how a child process gets it. The fixtures in
// ./fixtures make the attempts and print what happened; every expectation is here.
//
// Nothing real can be reached. Every attempt to somewhere else is aimed at an address in
// 192.0.2.0/24 (TEST-NET-1, never routed) or a `.invalid` name (never resolved). Blocking is on for
// nearly all of them; the runs without it (one that shows attempts are still logged, and the ones
// that show the hook does nothing without a log) only start them and stop. Logs go to a
// temporary folder that is removed afterwards.

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isLocalHost } from './hook.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const HOOK_URL = pathToFileURL(join(HERE, 'hook.mjs')).href;
const ATTEMPTS = resolve(HERE, 'fixtures', 'attempts.mjs');
const LOCAL = resolve(HERE, 'fixtures', 'local.mjs');
const CONNECT_EACH = resolve(HERE, 'fixtures', 'connect-each.mjs');
const UNTOUCHED = resolve(HERE, 'fixtures', 'untouched.mjs');

const BLOCKED = 'EJOURNEYMAPPER_BLOCKED';
const NOWHERE = '192.0.2.1';
const INVALID = 'example.invalid';

/** The two ways the network check loads the hook. */
const VIAS = ['--import', 'NODE_OPTIONS'];

/** How long a blocked attempt may take: well under a second. */
const QUICK_MS = 500;
const CHILD_TIMEOUT_MS = 20_000;

/** Whether this machine has an IPv6 loopback: whether it can listen on ::1. */
const hasIpv6Loopback = await new Promise((resolveListening) => {
  const server = net.createServer();
  server.once('error', () => {
    resolveListening(false);
  });
  server.listen(0, '::1', () => {
    server.close();
    resolveListening(true);
  });
});

// --- Running a child process -------------------------------------------------------------------

let folder;
let runs = 0;

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'journeymapper-network-hook-'));
});

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

/** This process's environment without what would change a child's network behaviour. */
function baseEnvironment() {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    // A proxy setting would send a fetch to the proxy; the hook's settings are each test's to give.
    if (!/^(NODE_OPTIONS|JOURNEYMAPPER_NETWORK_.*|.*_proxy)$/i.test(key)) {
      env[key] = value;
    }
  }
  return env;
}

/** The lines of a log file, parsed. */
function readEntries(file) {
  if (!existsSync(file)) {
    return [];
  }
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line));
}

/**
 * Runs `node` with `args` and resolves to { status, stdout, stderr, pid, entries }, `entries` being
 * the hook's log. `via` is how the hook is loaded (`--import`, `NODE_OPTIONS`, or `none`); `log`
 * whether JOURNEYMAPPER_NETWORK_LOG is given (`env` can still set it or take it away).
 */
function runNode({ via, args, env = {}, log = true }) {
  runs += 1;
  const logFile = join(folder, `${runs}.log`);
  const environment = baseEnvironment();
  if (log) {
    environment.JOURNEYMAPPER_NETWORK_LOG = logFile;
  }
  const nodeArgs = via === '--import' ? ['--import', HOOK_URL, ...args] : args;
  if (via === 'NODE_OPTIONS') {
    environment.NODE_OPTIONS = `--import=${HOOK_URL}`;
  }
  Object.assign(environment, env);
  return new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, nodeArgs, {
      env: environment,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
    }, CHILD_TIMEOUT_MS);
    child.once('error', reject);
    child.once('close', (status) => {
      clearTimeout(timer);
      resolveRun({ status, stdout, stderr, pid: child.pid, entries: readEntries(logFile) });
    });
  });
}

/** What a fixture printed: its one JSON line, or [] when it didn't run to the end. */
function resultsOf(run) {
  return run.status === 0 ? JSON.parse(run.stdout) : [];
}

/** The log lines without the process they came from. */
function shape(entries) {
  return entries.map(({ kind, host, port, local }) => ({ kind, host, port, local }));
}

/** A line's kind, host and port as one sortable string. */
function key({ kind, host, port }) {
  return `${kind} ${host} ${String(port)}`;
}

/** A tcp or udp line has a port, an ipc line has none, and a dns line has one only for lookupService. */
function portIsRight(entry) {
  if (entry.kind === 'tcp' || entry.kind === 'udp') {
    return Number.isInteger(entry.port);
  }
  return entry.kind === 'dns'
    ? entry.port === null || Number.isInteger(entry.port)
    : entry.port === null;
}

/** Says what is wrong with each line of a log: its keys and their types (docs 5.1). */
function problemsWithLines(run, script) {
  const problems = [];
  for (const entry of run.entries) {
    const text = JSON.stringify(entry);
    const keys = Object.keys(entry).join(',');
    if (keys !== 'pid,script,kind,host,port,local') {
      problems.push(`keys of ${text}`);
    }
    if (entry.pid !== run.pid) {
      problems.push(`pid of ${text}`);
    }
    if (script === null ? entry.script !== null : entry.script !== script) {
      problems.push(`script of ${text}`);
    }
    if (!['tcp', 'udp', 'dns', 'ipc'].includes(entry.kind)) {
      problems.push(`kind of ${text}`);
    }
    if (typeof entry.host !== 'string' || entry.host === '') {
      problems.push(`host of ${text}`);
    }
    if (!portIsRight(entry)) {
      problems.push(`port of ${text}`);
    }
    if (typeof entry.local !== 'boolean' || (entry.kind === 'ipc' && !entry.local)) {
      problems.push(`local of ${text}`);
    }
  }
  return problems;
}

// --- What each attempt is expected to log ------------------------------------------------------

const TCP80 = { kind: 'tcp', host: NOWHERE, port: 80 };
const TCP443 = { kind: 'tcp', host: NOWHERE, port: 443 };
const UDP53 = { kind: 'udp', host: NOWHERE, port: 53 };
const DNS_INVALID = { kind: 'dns', host: INVALID, port: null };

/** Each attempt the contract names, then others like them: [what it is, its name in attempts.mjs, its log lines]. */
const ATTEMPTS_LOGGED = [
  ['a TCP connect to 192.0.2.1:80', 'net.connect', [TCP80]],
  ['https.get to https://192.0.2.1/', 'https.get', [TCP443]],
  ["fetch('http://192.0.2.1/')", 'fetch http', [TCP80]],
  ['tls.connect to 192.0.2.1:443', 'tls.connect', [TCP443]],
  ['a UDP send to 192.0.2.1:53 with a callback', 'udp send with a callback', [UDP53]],
  ["dns.lookup('example.invalid')", 'dns.lookup', [DNS_INVALID]],
  ["dns.promises.resolve4('example.invalid')", 'dns.promises.resolve4', [DNS_INVALID]],
  ['a Resolver call', 'dns.Resolver#resolve4', [DNS_INVALID]],
  ['http.get to http://192.0.2.1/', 'http.get', [TCP80]],
  ["fetch('https://192.0.2.1/')", 'fetch https', [TCP443]],
  ['a UDP send with no callback (an error event)', 'udp send without a callback', [UDP53]],
  ['a UDP connect', 'udp connect', [UDP53]],
  [
    'a TCP connect to a name, blocked before the name is looked up',
    'net.connect by name',
    [{ kind: 'tcp', host: INVALID, port: 80 }],
  ],
  ['util.promisify(dns.lookup)', 'util.promisify(dns.lookup)', [DNS_INVALID]],
  ['net.connect imported by name', 'net.connect (named import)', [TCP80]],
  ['dns.lookup imported by name', 'dns.lookup (named import)', [DNS_INVALID]],
  ['dns/promises lookup imported by name', 'dns/promises lookup (named import)', [DNS_INVALID]],
];

/** The lookups of attempts.mjs that aren't about example.invalid. */
function expectedDns(name) {
  const fn = name.replace(/^dns\.(?:promises\.)?(?:Resolver#)?/, '');
  if (fn === 'reverse') {
    return { kind: 'dns', host: NOWHERE, port: null };
  }
  return fn === 'lookupService' ? { kind: 'dns', host: NOWHERE, port: 80 } : DNS_INVALID;
}

/** The lines an attempt of attempts.mjs makes, which depend on whether blocking stops it early. */
function expectedEntries(name, blocking) {
  if (name === 'net.connect by name' && !blocking) {
    // Not blocked, a connection to a name goes on to look it up.
    return [{ kind: 'tcp', host: INVALID, port: 80 }, DNS_INVALID];
  }
  const known = ATTEMPTS_LOGGED.find(([, candidate]) => candidate === name);
  return known === undefined ? [expectedDns(name)] : known[2];
}

/** Every dns function the contract lists (and lookupService, which is a lookup too), in the four places Node keeps them. */
const DNS_FUNCTIONS = [
  'resolve',
  'resolve4',
  'resolve6',
  'resolveAny',
  'resolveMx',
  'resolveTxt',
  'resolveSrv',
  'resolveNs',
  'resolveCname',
  'resolvePtr',
  'resolveNaptr',
  'resolveSoa',
  'resolveCaa',
  'reverse',
];
const DNS_SETS = [
  ['dns.', ['lookup', 'lookupService', ...DNS_FUNCTIONS]],
  ['dns.Resolver#', DNS_FUNCTIONS],
  ['dns.promises.', ['lookup', 'lookupService', ...DNS_FUNCTIONS]],
  ['dns.promises.Resolver#', DNS_FUNCTIONS],
];

// --- With blocking on --------------------------------------------------------------------------

describe.each(VIAS)('blocking on, the hook loaded with %s', (via) => {
  let run;
  let results;

  beforeAll(async () => {
    run = await runNode({
      via,
      args: [ATTEMPTS, 'wait'],
      env: { JOURNEYMAPPER_NETWORK_BLOCK: '1' },
    });
    results = resultsOf(run);
  }, 30_000);

  it('runs the attempts to the end', () => {
    expect(run.status, run.stderr).toBe(0);
    expect(run.stderr).toBe('');
  });

  it.each(ATTEMPTS_LOGGED)(
    '%s is logged as not local and fails with EJOURNEYMAPPER_BLOCKED, quickly',
    (_description, name) => {
      const result = results.find((candidate) => candidate.name === name);
      expect(result, `no result for ${name}`).toBeDefined();
      expect(result.code).toBe(BLOCKED);
      expect(result.ms).toBeLessThan(QUICK_MS);
      expect(shape(result.entries)).toEqual(
        expectedEntries(name, true).map((entry) => ({ ...entry, local: false })),
      );
    },
  );

  it.each(DNS_SETS)(
    'every dns function in %s fails with EJOURNEYMAPPER_BLOCKED and is logged once, as not local',
    (prefix, functions) => {
      const problems = [];
      for (const fn of functions) {
        const name = `${prefix}${fn}`;
        const result = results.find((candidate) => candidate.name === name);
        if (result === undefined) {
          problems.push(`${name}: no result`);
          continue;
        }
        const logged = shape(result.entries);
        const expected = [{ ...expectedDns(name), local: false }];
        if (result.code !== BLOCKED || result.ms >= QUICK_MS) {
          problems.push(`${name}: ${result.code} after ${String(result.ms)} ms`);
        } else if (JSON.stringify(logged) !== JSON.stringify(expected)) {
          problems.push(`${name}: logged ${JSON.stringify(logged)}`);
        }
      }
      expect(problems).toEqual([]);
    },
  );

  it('logs nothing but those attempts', () => {
    const total = results.reduce((sum, result) => sum + result.entries.length, 0);
    expect(run.entries).toHaveLength(total);
  });

  it('writes lines with exactly the stated keys and types', () => {
    expect(run.entries.length).toBeGreaterThan(0);
    expect(problemsWithLines(run, ATTEMPTS)).toEqual([]);
  });
});

// --- With blocking off -------------------------------------------------------------------------

describe('blocking off, the attempts are still logged', () => {
  let run;
  let results;

  beforeAll(async () => {
    run = await runNode({ via: '--import', args: [ATTEMPTS, 'fire'] });
    results = resultsOf(run);
  }, 30_000);

  it('starts every attempt and stops by itself', () => {
    expect(run.status, run.stderr).toBe(0);
    expect(results.length).toBeGreaterThan(DNS_SETS.length * DNS_FUNCTIONS.length);
  });

  it('blocks none of them', () => {
    expect(results.filter((result) => result.code === BLOCKED)).toEqual([]);
  });

  it('logs each of them, all as not local', () => {
    expect(run.entries.every((entry) => !entry.local)).toBe(true);
    const expected = results.flatMap((result) => expectedEntries(result.name, false));
    expect(run.entries.map(key).sort()).toEqual(expected.map(key).sort());
  });

  it('writes lines with exactly the stated keys and types', () => {
    expect(problemsWithLines(run, ATTEMPTS)).toEqual([]);
  });
});

// --- Local connections -------------------------------------------------------------------------

describe.each(VIAS)('local connections, blocking on, the hook loaded with %s', (via) => {
  let run;
  let results;
  const valueOf = (name) => results.find((candidate) => candidate.name === name);

  beforeAll(async () => {
    run = await runNode({
      via,
      args: [LOCAL, folder],
      env: { JOURNEYMAPPER_NETWORK_BLOCK: '1' },
    });
    results = resultsOf(run);
  }, 30_000);

  it('runs to the end', () => {
    expect(run.status, run.stderr).toBe(0);
    expect(run.stderr).toBe('');
  });

  it('answers a fetch to 127.0.0.1 and logs it as local', () => {
    expect(valueOf('fetch 127.0.0.1').value).toBe('ok');
    expect(shape(valueOf('fetch 127.0.0.1').entries)).toEqual([
      { kind: 'tcp', host: '127.0.0.1', port: expect.any(Number), local: true },
    ]);
  });

  it('answers an http.get to localhost and logs it as local', () => {
    const result = valueOf('http.get localhost');
    expect(result.value).toBe('ok');
    expect(result.entries.map((entry) => entry.kind)).toContain('tcp');
    expect(result.entries.every((entry) => entry.local)).toBe(true);
    expect(result.entries.find((entry) => entry.kind === 'tcp').host).toBe('localhost');
  });

  it.skipIf(!hasIpv6Loopback)(
    'answers a fetch and an http.get to ::1 and logs them as local (skipped when the machine has no IPv6 loopback)',
    () => {
      for (const name of ['fetch ::1', 'http.get ::1']) {
        expect(valueOf(name).value).toBe('ok');
        expect(shape(valueOf(name).entries)).toEqual([
          { kind: 'tcp', host: '::1', port: expect.any(Number), local: true },
        ]);
      }
    },
  );

  it('lets a TLS attempt to 127.0.0.1 go on (it fails on its own: the server speaks plain HTTP)', () => {
    const result = valueOf('https.get 127.0.0.1');
    expect(result.value).not.toBe(BLOCKED);
    expect(shape(result.entries)).toEqual([
      { kind: 'tcp', host: '127.0.0.1', port: expect.any(Number), local: true },
    ]);
  });

  it('answers the lookups of localhost, keeping util.promisify(dns.lookup) working', () => {
    expect(valueOf('dns.lookup localhost').value).toBe('string');
    expect(valueOf('dns.promises.lookup localhost').value).toBe('string');
    expect(valueOf('util.promisify(dns.lookup) localhost').value).toBe('stringnumber');
    for (const name of ['dns.lookup localhost', 'dns.promises.lookup localhost']) {
      expect(shape(valueOf(name).entries)).toEqual([
        { kind: 'dns', host: 'localhost', port: null, local: true },
      ]);
    }
  });

  it('delivers UDP to 127.0.0.1, once logged per send, even from a socket that binds first', () => {
    const send = valueOf('udp send to 127.0.0.1');
    expect(send.value).toBe('hello');
    expect(shape(send.entries)).toEqual([
      { kind: 'udp', host: '127.0.0.1', port: expect.any(Number), local: true },
    ]);
    const connected = valueOf('udp connect and send to 127.0.0.1');
    expect(connected.value).toBe('connected');
    // The connect, then the send on the connected socket.
    expect(shape(connected.entries)).toEqual([
      { kind: 'udp', host: '127.0.0.1', port: expect.any(Number), local: true },
      { kind: 'udp', host: '127.0.0.1', port: expect.any(Number), local: true },
    ]);
  });

  it('connects to a pipe or Unix socket and logs it as ipc, local', () => {
    const result = valueOf('net.connect to a pipe');
    expect(result.value).toBe('pong');
    expect(shape(result.entries)).toEqual([
      { kind: 'ipc', host: expect.any(String), port: null, local: true },
    ]);
  });

  it('logs every one of them as local and blocks none', () => {
    expect(run.entries.length).toBeGreaterThan(0);
    expect(run.entries.every((entry) => entry.local)).toBe(true);
    expect(results.filter((result) => result.value === BLOCKED)).toEqual([]);
  });

  it('writes lines with exactly the stated keys and types', () => {
    expect(problemsWithLines(run, LOCAL)).toEqual([]);
  });
});

// --- Which hosts are local ---------------------------------------------------------------------

describe('which hosts are local', () => {
  const LOCAL_HOSTS = [
    'localhost',
    'LOCALHOST',
    'LocalHost',
    '127.0.0.1',
    '127.0.0.0',
    '127.1.2.3',
    '127.255.255.255',
    '::1',
    '[::1]',
    '::ffff:127.0.0.1',
    '::FFFF:127.0.0.1',
    '[::ffff:127.0.0.1]',
    '::ffff:127.5.6.7',
  ];
  const NOT_LOCAL_HOSTS = [
    '10.0.0.1',
    '192.168.1.1',
    '172.16.0.1',
    NOWHERE,
    '128.0.0.1',
    '126.255.255.255',
    '0.0.0.0',
    '::',
    '::2',
    'fe80::1',
    '::ffff:10.0.0.1',
    '::ffff:128.0.0.1',
    '::ffff:localhost',
    '127.0.0.256',
    '127.0.0.1.example.com',
    'localhost.example.com',
    'notlocalhost',
    'example.com',
    INVALID,
    '',
  ];

  it.each(LOCAL_HOSTS)('%s is local', (host) => {
    expect(isLocalHost(host)).toBe(true);
  });

  it.each(NOT_LOCAL_HOSTS)('%j is not local', (host) => {
    expect(isLocalHost(host)).toBe(false);
  });

  it('is what blocks a real connection: loopback goes on, anything else is blocked', async () => {
    const local = [
      'localhost',
      '127.0.0.1',
      '127.1.2.3',
      '::1',
      '::ffff:127.0.0.1',
      '::FFFF:127.0.0.1',
    ];
    const elsewhere = [NOWHERE, '198.51.100.7', '203.0.113.9', INVALID];
    const run = await runNode({
      via: '--import',
      args: [CONNECT_EACH, JSON.stringify([...local, ...elsewhere])],
      env: { JOURNEYMAPPER_NETWORK_BLOCK: '1' },
    });
    expect(run.status, run.stderr).toBe(0);
    const results = resultsOf(run);
    expect(results.map((result) => result.host)).toEqual([...local, ...elsewhere]);
    for (const result of results) {
      const isLocal = local.includes(result.host);
      expect(result.code === BLOCKED, result.host).toBe(!isLocal);
      expect(result.entries.find((entry) => entry.kind === 'tcp').local, result.host).toBe(isLocal);
      expect(result.entries.find((entry) => entry.kind === 'tcp').host).toBe(result.host);
    }
  }, 30_000);
});

// --- Without JOURNEYMAPPER_NETWORK_LOG ---------------------------------------------------------

describe('without JOURNEYMAPPER_NETWORK_LOG the hook does nothing', () => {
  let bare;
  let unset;
  let empty;
  let active;

  beforeAll(async () => {
    const block = { JOURNEYMAPPER_NETWORK_BLOCK: '1' };
    [bare, unset, empty, active] = await Promise.all([
      runNode({ via: 'none', args: [UNTOUCHED], log: false }),
      runNode({ via: '--import', args: [UNTOUCHED], log: false, env: block }),
      runNode({
        via: 'NODE_OPTIONS',
        args: [UNTOUCHED],
        log: false,
        env: { ...block, JOURNEYMAPPER_NETWORK_LOG: '' },
      }),
      // The same run with the log given: the hook is there, so every function is another one.
      runNode({ via: '--import', args: [UNTOUCHED], env: block }),
    ]);
  }, 30_000);

  it('runs', () => {
    for (const run of [bare, unset, empty, active]) {
      expect(run.status, run.stderr).toBe(0);
      expect(run.stderr).toBe('');
    }
  });

  it('leaves net.Socket.prototype.connect and every other function it wraps as Node made them', () => {
    const original = JSON.parse(bare.stdout).sources;
    expect(Object.keys(original)).toContain('net.Socket.prototype.connect');
    expect(JSON.parse(unset.stdout).sources).toEqual(original);
    expect(JSON.parse(empty.stdout).sources).toEqual(original);
  });

  it('would have changed every one of them with the log given (so the comparison can tell)', () => {
    const original = JSON.parse(bare.stdout).sources;
    const wrapped = JSON.parse(active.stdout).sources;
    const unchanged = Object.keys(original).filter((name) => original[name] === wrapped[name]);
    expect(unchanged).toEqual([]);
  });

  it('blocks nothing, even with JOURNEYMAPPER_NETWORK_BLOCK=1', () => {
    expect(JSON.parse(unset.stdout).blocked).toBe(false);
    expect(JSON.parse(empty.stdout).blocked).toBe(false);
    expect(JSON.parse(active.stdout).blocked).toBe(true);
  });
});

// --- The rest ----------------------------------------------------------------------------------

describe('the hook in other situations', () => {
  it('names no script when there is none (node -e)', async () => {
    const run = await runNode({
      via: '--import',
      args: [
        '-e',
        "require('node:net').connect({ host: '127.0.0.1', port: 9 }).on('error', () => {})",
      ],
    });
    expect(run.status, run.stderr).toBe(0);
    expect(shape(run.entries)).toEqual([{ kind: 'tcp', host: '127.0.0.1', port: 9, local: true }]);
    expect(problemsWithLines(run, null)).toEqual([]);
  });

  it('wraps once however many times it is loaded', async () => {
    // A query on the URL makes a second module of it, so only the hook's own guard can stop it wrapping
    // twice. Blocking is off: a wrapper that blocks never reaches the one under it.
    const run = await runNode({
      via: 'NODE_OPTIONS',
      args: [
        '--import',
        `${HOOK_URL}?again`,
        '-e',
        "require('node:net').connect({ host: '127.0.0.1', port: 9 }).on('error', () => {})",
      ],
    });
    expect(run.status, run.stderr).toBe(0);
    expect(shape(run.entries)).toEqual([{ kind: 'tcp', host: '127.0.0.1', port: 9, local: true }]);
  });

  it('stops at the start when the log can not be written, instead of going on unlogged', async () => {
    const run = await runNode({
      via: '--import',
      args: ['-e', '0'],
      env: { JOURNEYMAPPER_NETWORK_LOG: join(folder, 'no such folder', 'network.log') },
    });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain('ENOENT');
  });
});
