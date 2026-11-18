// Builds the hosted demo's page (demo/artifact/README.md):
//
//   node demo/artifact/build.mjs
//
// It bundles src/main.ts with the repo's own Vite (the web app's copy) into one IIFE, compiling
// the model's and the app's TypeScript source straight in; and the app's drawing worker
// (apps/web/src/pictures/draw.worker.ts) with the picture kit's render half and three into a
// second one, which the page starts from a blob URL. It writes:
//
//   dist/index.html    the page content, with its stylesheet, the script and the worker's script
//                      (as text, in #jm-draw-worker) inlined: no <!doctype>, <html>, <head> or
//                      <body>, which the Artifact adds at publish
//   dist/pictures/     the seven drawings, which the page loads by relative URL
//
// The page reaches nothing but its own files and Google Fonts. The data comes in the bundle.

import { Buffer } from 'node:buffer';
import { cpSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DEMO = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(DEMO, '..', '..');
const DIST = join(DEMO, 'dist');
const VITE = join(ROOT, 'apps', 'web', 'node_modules', 'vite', 'dist', 'node', 'index.js');

/** The workspace packages export their TypeScript source under this condition (B1). */
const SOURCE_CONDITION = '@journeymapper/source';

function say(line) {
  process.stderr.write(`${line}\n`);
}

/**
 * The app's components import their stylesheets for their side effects. The page uses only
 * pure functions from those modules and has its own stylesheet, so each import becomes an empty
 * module with no side effects, and the bundler drops what nothing uses.
 */
function noComponentCss() {
  const PREFIX = '\0demo-empty-css:';
  return {
    name: 'demo-no-component-css',
    enforce: 'pre',
    resolveId(source) {
      // The id must not end in ".css", or Vite's own stylesheet handling takes it back.
      return source.endsWith('.css')
        ? { id: `${PREFIX}${source.replace(/\.css$/, '')}`, moduleSideEffects: false }
        : null;
    },
    load(id) {
      return id.startsWith(PREFIX) ? 'export default undefined;' : null;
    },
  };
}

/** Bundles one entry into a minified IIFE, in memory, and returns its code. */
async function bundle(entry, name) {
  const vite = await import(pathToFileURL(VITE).href);
  const output = await vite.build({
    configFile: false,
    root: DEMO,
    logLevel: 'warn',
    plugins: [noComponentCss()],
    resolve: {
      alias: {
        '@journeymapper/model': join(ROOT, 'packages', 'model', 'src', 'index.ts'),
        '@journeymapper/scenes/recipe': join(
          ROOT,
          'packages',
          'scenes',
          'src',
          'recipe',
          'index.ts',
        ),
      },
      conditions: [SOURCE_CONDITION, ...vite.defaultClientConditions],
    },
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: {
      write: false,
      target: 'es2022',
      minify: true,
      sourcemap: false,
      reportCompressedSize: false,
      chunkSizeWarningLimit: 2048,
      lib: { entry, formats: ['iife'], name, fileName: () => `${name}.js` },
    },
  });
  const results = Array.isArray(output) ? output : [output];
  const chunk = results
    .flatMap((result) => result.output)
    .find((item) => item.type === 'chunk' && item.isEntry);
  if (chunk === undefined) {
    throw new Error(`Vite wrote no entry chunk for ${entry}.`);
  }
  return chunk.code;
}

/** Text that can sit inside a <script> element: nothing in it may close or comment it. */
function scriptSafe(code) {
  return code.replaceAll('</script', '<\\/script').replaceAll('<!--', '<\\!--');
}

async function main() {
  const code = await bundle(join(DEMO, 'src', 'main.ts'), 'journeymapperDemo');
  const worker = await bundle(
    join(ROOT, 'apps', 'web', 'src', 'pictures', 'draw.worker.ts'),
    'journeymapperDrawWorker',
  );
  const template = readFileSync(join(DEMO, 'src', 'page.html'), 'utf8');
  const css = readFileSync(join(DEMO, 'src', 'page.css'), 'utf8');
  const style = '/*STYLE*/';
  const script = '/*SCRIPT*/';
  const drawing = '/*WORKER*/';
  if (![style, script, drawing].every((placeholder) => template.includes(placeholder))) {
    throw new Error('src/page.html has lost its /*STYLE*/, /*SCRIPT*/ or /*WORKER*/ placeholder.');
  }
  const page = template
    .replace(style, () => css.replaceAll('</style', '<\\/style'))
    .replace(drawing, () => scriptSafe(worker))
    .replace(script, () => scriptSafe(code));

  rmSync(DIST, { recursive: true, force: true });
  mkdirSync(DIST, { recursive: true });
  writeFileSync(join(DIST, 'index.html'), page);
  cpSync(join(DEMO, 'pictures'), join(DIST, 'pictures'), { recursive: true });
  const kb = (bytes) => `${Math.round(bytes / 1024)} KB`;
  say(
    `Wrote dist/index.html (${kb(statSync(join(DIST, 'index.html')).size)}, of which the script ` +
      `is ${kb(Buffer.byteLength(code))} and the drawing worker ${kb(Buffer.byteLength(worker))}) ` +
      'and dist/pictures/.',
  );
}

await main();
