import { describe, expect, it } from 'vitest';

import { DEFAULT_PORT, parseCliArgs, USAGE } from './cli-args.js';
import type { CliOptions } from './cli-args.js';

// The command line of main.js (contract 3.1).

const DEFAULTS = { db: '/repo/data/blueprint.sqlite', web: '/repo/apps/web/dist' };

function options(args: string[]): CliOptions {
  const result = parseCliArgs(args, DEFAULTS);
  if (!result.ok) {
    throw new Error(`Expected options, got: ${result.message}`);
  }
  return result.options;
}

function message(args: string[]): string {
  const result = parseCliArgs(args, DEFAULTS);
  if (result.ok) {
    throw new Error(`Expected a message, got options for ${args.join(' ')}.`);
  }
  return result.message;
}

describe('parseCliArgs', () => {
  it('gives the defaults with no arguments', () => {
    expect(DEFAULT_PORT).toBe(4280);
    expect(options([])).toStrictEqual({
      db: DEFAULTS.db,
      port: 4280,
      seed: false,
      web: DEFAULTS.web,
    });
  });

  it('reads every option, as the next argument or after =', () => {
    expect(options(['--db', 'x.sqlite', '--port', '0', '--seed', '--web', 'dist'])).toStrictEqual({
      db: 'x.sqlite',
      port: 0,
      seed: true,
      web: 'dist',
    });
    expect(options(['--db=x.sqlite', '--port=8080', '--web=a=b'])).toStrictEqual({
      db: 'x.sqlite',
      port: 8080,
      seed: false,
      web: 'a=b',
    });
  });

  it('keeps the last value of a repeated option', () => {
    expect(options(['--port', '1', '--port', '2']).port).toBe(2);
  });

  it.each(['65535', '0', '00080'])('takes the port %s', (port) => {
    expect(options(['--port', port]).port).toBe(Number(port));
  });

  it.each(['-1', '65536', '1.5', 'abc', '1e3', ' 80', '0x50'])(
    'refuses the port %j with a plain message',
    (port) => {
      expect(message(['--port', port])).toMatch(/^--port must be a whole number from 0 to 65535/);
    },
  );

  it.each([
    [['--db'], '--db needs a value: --db <path>.'],
    [['--db='], '--db needs a value: --db <path>.'],
    [['--port', '--seed'], '--port needs a value: --port <n>.'],
    [['--web'], '--web needs a value: --web <dir>.'],
  ])('refuses %j for its missing value', (args, expected) => {
    expect(message(args).split('\n')[0]).toBe(expected);
  });

  it.each([
    [['--help'], 'Unknown option: --help.'],
    [['--host', '0.0.0.0'], 'Unknown option: --host.'],
    [['serve'], 'Unknown option: serve.'],
    [['-p', '80'], 'Unknown option: -p.'],
    [['--seed=yes'], '--seed takes no value.'],
  ])('refuses %j with a plain message and the usage', (args, expected) => {
    const text = message(args);
    expect(text.split('\n')[0]).toBe(expected);
    expect(text.endsWith(USAGE)).toBe(true);
  });
});
