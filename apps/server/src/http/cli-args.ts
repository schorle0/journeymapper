// The command line of `main.js` (contract 3.1), parsed by a pure function so it can be tested
// without starting anything:
//
//   main.js [--db <path>] [--port <n>] [--seed] [--web <dir>]

export interface CliOptions {
  /** The SQLite file, as given (relative paths are the caller's to resolve). */
  db: string;
  port: number;
  /** Load the demo seed when the store holds no service. */
  seed: boolean;
  /** The built web app's folder, as given. */
  web: string;
}

export type CliArgsResult = { ok: true; options: CliOptions } | { ok: false; message: string };

export const DEFAULT_PORT = 4280;

export const USAGE =
  'Usage: main.js [--db <path>] [--port <n>] [--seed] [--web <dir>]\n' +
  '  --db    the SQLite file (default <repo>/data/blueprint.sqlite)\n' +
  '  --port  the port to listen on (default 4280; 0 picks a free port)\n' +
  '  --seed  load the frailty demo when the database holds no service\n' +
  '  --web   the built web app (default <repo>/apps/web/dist)';

const VALUE_OPTIONS = { '--db': '<path>', '--port': '<n>', '--web': '<dir>' } as const;
type ValueOption = keyof typeof VALUE_OPTIONS;

function isValueOption(name: string): name is ValueOption {
  return Object.hasOwn(VALUE_OPTIONS, name);
}

function failure(message: string): CliArgsResult {
  return { ok: false, message: `${message}\n${USAGE}` };
}

/**
 * Parses the arguments after `main.js`. Options take their value as the next argument or after
 * `=` (`--port 4280` or `--port=4280`); a repeated option keeps its last value. Anything
 * unknown, a missing value, or a port that isn't a whole number from 0 to 65535 gives a plain
 * message, with the usage, instead of options.
 */
export function parseCliArgs(
  args: readonly string[],
  defaults: { db: string; web: string },
): CliArgsResult {
  const options: CliOptions = {
    db: defaults.db,
    port: DEFAULT_PORT,
    seed: false,
    web: defaults.web,
  };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? '';
    const equals = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const name = equals === -1 ? arg : arg.slice(0, equals);
    const inline = equals === -1 ? undefined : arg.slice(equals + 1);

    if (name === '--seed') {
      if (inline !== undefined) {
        return failure('--seed takes no value.');
      }
      options.seed = true;
      continue;
    }
    if (!isValueOption(name)) {
      return failure(`Unknown option: ${arg}.`);
    }

    let value = inline;
    if (value === undefined) {
      const next = args[index + 1];
      if (next !== undefined && !next.startsWith('--')) {
        value = next;
        index += 1;
      }
    }
    if (value === undefined || value === '') {
      return failure(`${name} needs a value: ${name} ${VALUE_OPTIONS[name]}.`);
    }

    switch (name) {
      case '--db':
        options.db = value;
        break;
      case '--web':
        options.web = value;
        break;
      case '--port': {
        const port = /^\d+$/.test(value) ? Number(value) : Number.NaN;
        if (!Number.isInteger(port) || port > 65535) {
          return failure(`--port must be a whole number from 0 to 65535, not ${value}.`);
        }
        options.port = port;
        break;
      }
    }
  }
  return { ok: true, options };
}
