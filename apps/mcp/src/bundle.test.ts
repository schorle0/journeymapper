import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

// The MCP server and `three` (VISUAL-CONTRACT 6, B93). The picture kit has two halves: `/recipe`
// is pure and the MCP server imports it to check recipes and work out render keys, and `/render`
// draws with `three`, which belongs in the browser. The bundled server (CONTEXT-CONTRACT 4.1,
// `plugins/journeymapper/server/journeymapper-mcp.mjs`) has every dependency inlined, so a single
// import of the wrong half would put all of `three` into the file Claude Code and Claude Desktop
// run. The first test guards the source and always runs; the last two look inside the bundle
// `pnpm build` writes, and run when it has been built.

const SOURCE_DIR = dirname(fileURLToPath(import.meta.url));
const MCP_DIR = join(SOURCE_DIR, '..');
const BUNDLE = join(
  MCP_DIR,
  '..',
  '..',
  'plugins',
  'journeymapper',
  'server',
  'journeymapper-mcp.mjs',
);

/** Every TypeScript file under `src`, as paths relative to it with forward slashes. */
function sourceFiles(dir = SOURCE_DIR): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(path);
    }
    return entry.name.endsWith('.ts') ? [relative(SOURCE_DIR, path).replaceAll('\\', '/')] : [];
  });
}

/** The module specifiers a file imports or re-exports from, or loads with `import()`. */
function importedFrom(text: string): string[] {
  const specifiers = text.matchAll(
    /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"]([^'"]+)['"]/gu,
  );
  return Array.from(specifiers, (match) => match[1] ?? '');
}

describe('the MCP server and the picture kit', () => {
  const files = sourceFiles();

  it('imports only the kit’s pure half, @journeymapper/scenes/recipe, and never three', () => {
    const imports = files.flatMap((file) =>
      importedFrom(readFileSync(join(SOURCE_DIR, file), 'utf8')).map((specifier) => ({
        file,
        specifier,
      })),
    );

    const fromScenes = imports.filter(({ specifier }) =>
      specifier.startsWith('@journeymapper/scenes'),
    );
    expect(fromScenes.length).toBeGreaterThan(0);
    expect([...new Set(fromScenes.map(({ specifier }) => specifier))]).toStrictEqual([
      '@journeymapper/scenes/recipe',
    ]);
    expect(imports.filter(({ specifier }) => /^three(\/|$)/u.test(specifier))).toStrictEqual([]);
    // Tests are no exception: a test that loads the drawing half would load three in the run.
    expect(files.filter((file) => file.endsWith('.test.ts')).length).toBeGreaterThan(10);
  });

  it('declares the kit as a dependency and three as none', () => {
    const manifest = JSON.parse(readFileSync(join(MCP_DIR, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(manifest.dependencies['@journeymapper/scenes']).toBe('workspace:*');
    expect(Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })).not.toContain(
      'three',
    );
  });
});

describe.skipIf(!existsSync(BUNDLE))('the bundled server', () => {
  const bundle = existsSync(BUNDLE) ? readFileSync(BUNDLE, 'utf8') : '';

  it('holds the kit’s pure half and none of three', () => {
    const regions = Array.from(
      bundle.matchAll(/^\/\/#region (\.\.\/\.\.\/packages\/scenes\/dist\/[^\n]+)$/gmu),
      (match) => match[1],
    );
    expect(regions).toStrictEqual([
      '../../packages/scenes/dist/recipe/types.js',
      '../../packages/scenes/dist/recipe/vocabulary.js',
      '../../packages/scenes/dist/recipe/expression.js',
      '../../packages/scenes/dist/recipe/validate.js',
      '../../packages/scenes/dist/recipe/describe.js',
      '../../packages/scenes/dist/recipe/key.js',
    ]);
    // Names that only three has: its renderer, geometry and scene graph, and its version marker.
    for (const marker of [
      'WebGLRenderer',
      'WebGL2RenderingContext',
      'BufferGeometry',
      'Object3D',
      'PerspectiveCamera',
      'OrthographicCamera',
      'RoundedBoxGeometry',
      '__THREE__',
      'node_modules/three',
    ]) {
      expect(bundle, marker).not.toContain(marker);
    }
    expect(bundle).not.toMatch(/^\s*(?:import|export)\b[^\n]*['"]three(?:\/[^'"]*)?['"]/mu);
  });
});
