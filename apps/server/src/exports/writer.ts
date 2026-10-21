import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { exportVersion, slug } from '@journeymapper/exports';
import type { Id, Version, WorkspaceState } from '@journeymapper/model';

import type { BlueprintStore } from '../store/index.js';

// Writing each released version's exports to files beside the database (DEPTH-CONTRACT 4.1, B70).
// A released version never changes (B47), so its files are written once, to
// `<exportsDir>/<journey slug>/version-<n>/`, through a sibling folder that is renamed into place:
// a `version-<n>` folder that exists is complete and is never touched again. The writer looks at
// the store's versions in every live-updates sync, so a version released by another process, such
// as `pnpm seed`, is written too.

/** Where a database's exports go: an `exports` folder beside it, so `data/exports/` by default. */
export function exportsDirOf(db: string): string {
  return join(dirname(db), 'exports');
}

/** Orders ids and slugs by code unit, so the same ids always sort the same way. */
function compare(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

/** One version with the folder its files go in, under the exports folder. */
export interface PlacedVersion {
  version: Version;
  folder: string;
}

/**
 * The folder each version's files go in. A version's folder is the slug of the journey's name in
 * the version's own snapshot, so a later rename never moves it. A journey holds a claim on each
 * slug its versions carry, and claims are served in the order of their first release (the
 * earliest `releasedAt` among the claim's versions), then by journey id, then by slug: the first
 * claim on a slug gets it, the next `<slug>-2`, then `-3`, and so on. So a journey released for
 * the first time under a slug always gets the next free folder, and one that exists never changes
 * hands, whatever the journey ids are (B77). That depends on the versions alone, so a restart
 * picks the same folders. The result is in journey id order, then version number.
 */
export function placeVersions(versions: readonly Version[]): PlacedVersion[] {
  // A journey's versions share a claim on a slug; a journey renamed between versions has two.
  const claims = new Map<
    string,
    { journeyId: Id; base: string; firstReleasedAt: string; versions: Version[] }
  >();
  for (const version of versions) {
    const base = slug(version.snapshot.journey.name);
    const key = `${version.journeyId}\n${base}`;
    const claim = claims.get(key) ?? {
      journeyId: version.journeyId,
      base,
      firstReleasedAt: version.releasedAt,
      versions: [],
    };
    if (version.releasedAt < claim.firstReleasedAt) {
      claim.firstReleasedAt = version.releasedAt;
    }
    claim.versions.push(version);
    claims.set(key, claim);
  }
  const taken = new Set<string>();
  const placed: PlacedVersion[] = [];
  const inOrder = [...claims.values()].sort(
    (left, right) =>
      compare(left.firstReleasedAt, right.firstReleasedAt) ||
      compare(left.journeyId, right.journeyId) ||
      compare(left.base, right.base),
  );
  for (const claim of inOrder) {
    let folder = claim.base;
    for (let count = 2; taken.has(folder); count += 1) {
      folder = `${claim.base}-${count}`;
    }
    taken.add(folder);
    placed.push(...claim.versions.map((version) => ({ version, folder })));
  }
  return placed.sort(
    (left, right) =>
      compare(left.version.journeyId, right.version.journeyId) ||
      left.version.number - right.version.number,
  );
}

/** Whether `path` is `root` or something inside it. */
function isInside(root: string, path: string): boolean {
  const from = relative(root, path);
  return from !== '..' && !from.startsWith(`..${sep}`) && !isAbsolute(from);
}

export interface ExportsWriterOptions {
  /** Writes one file; default `writeFileSync`. A test swaps it to make a write fail. */
  writeFile?: (path: string, text: string) => void;
}

export class ExportsWriter {
  readonly #store: BlueprintStore;
  readonly #dir: string;
  readonly #writeFile: (path: string, text: string) => void;
  /** The versions whose folder is known to be in place, so a sync skips them without a look. */
  readonly #written = new Set<Id>();
  /** The versions whose failure has been logged, so a lasting problem is logged once. */
  readonly #reported = new Set<Id>();
  #lastReadError: string | undefined;

  constructor(store: BlueprintStore, dir: string, options: ExportsWriterOptions = {}) {
    this.#store = store;
    this.#dir = resolve(dir);
    this.#writeFile =
      options.writeFile ??
      ((path, text) => {
        writeFileSync(path, text, 'utf8');
      });
  }

  /** The exports folder, as an absolute path. */
  get dir(): string {
    return this.#dir;
  }

  /**
   * Writes the exports of every version that has no folder yet. A version already seen to be
   * written costs nothing; a new one costs a look for its folder, and a write when it has none.
   * Never throws: a read or a write that fails is logged to stderr once and tried again at the
   * next sync.
   */
  sync(): void {
    let state: WorkspaceState;
    try {
      state = this.#store.state();
      this.#lastReadError = undefined;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message !== this.#lastReadError) {
        this.#lastReadError = message;
        console.error(`The exports couldn't read the released versions: ${message}`);
      }
      return;
    }
    const versions = Object.values(state.versions);
    if (versions.every((version) => this.#written.has(version.id))) {
      return;
    }
    for (const { version, folder } of placeVersions(versions)) {
      if (!this.#written.has(version.id)) {
        this.#writeVersion(state, version, folder);
      }
    }
  }

  #writeVersion(state: WorkspaceState, version: Version, folder: string): void {
    const target = join(this.#dir, folder, `version-${version.number}`);
    try {
      if (!existsSync(target)) {
        this.#build(state, version.id, target);
      }
      this.#written.add(version.id);
    } catch (error) {
      if (!this.#reported.has(version.id)) {
        this.#reported.add(version.id);
        const message = error instanceof Error ? error.message : String(error);
        console.error(
          `The exports of version ${version.number} of "${version.snapshot.journey.name}" ` +
            `couldn't be written to ${target} (${message}). The server tries again at the next sync.`,
        );
      }
    }
  }

  /**
   * Writes the version's files to `<target>.partial-<pid>`, then renames that folder to `target`.
   * A partial folder of this process left by an earlier failure is removed first; those of other
   * processes are left alone. A failed write leaves the partial folder where it is and `target`
   * absent.
   */
  #build(state: WorkspaceState, versionId: Id, target: string): void {
    const built = exportVersion(state, versionId);
    if (!built.ok) {
      throw new Error(built.error.message);
    }
    const partial = `${target}.partial-${process.pid}`;
    rmSync(partial, { recursive: true, force: true });
    for (const file of built.files) {
      const path = resolve(partial, ...file.path.split('/'));
      if (!isInside(partial, path)) {
        throw new Error(`The export file ${file.path} is outside its folder.`);
      }
      mkdirSync(dirname(path), { recursive: true });
      this.#writeFile(path, file.text);
    }
    try {
      renameSync(partial, target);
    } catch (error) {
      // Another process got there first: its folder is complete too, so ours is not needed.
      if (existsSync(target)) {
        rmSync(partial, { recursive: true, force: true });
        return;
      }
      throw error;
    }
  }
}
