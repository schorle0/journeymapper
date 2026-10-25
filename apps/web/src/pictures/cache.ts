// Object URLs for drawings (VISUAL-CONTRACT 5.4): one per render key, shared by every frame that
// shows it, and revoked once no frame has shown it for a while. The wait keeps a picture from
// being fetched again when a frame unmounts and another mounts straight after, as when the grid
// changes level or the panel shows the next step.

export interface ObjectUrls {
  create: (blob: Blob) => string;
  revoke: (url: string) => void;
}

/** The browser's own, looked up when used, so a test can replace them. */
const BROWSER_URLS: ObjectUrls = {
  create: (blob) => URL.createObjectURL(blob),
  revoke: (url) => {
    URL.revokeObjectURL(url);
  },
};

/** How long a drawing's URL outlives the last frame that showed it. */
export const REVOKE_AFTER_MS = 30_000;

interface Entry {
  url: string;
  users: number;
  timer: ReturnType<typeof setTimeout> | null;
}

export class ObjectUrlCache {
  readonly #urls: ObjectUrls;
  readonly #delayMs: number;
  readonly #entries = new Map<string, Entry>();

  constructor(urls: ObjectUrls = BROWSER_URLS, delayMs = REVOKE_AFTER_MS) {
    this.#urls = urls;
    this.#delayMs = delayMs;
  }

  /** How many keys have a URL now. */
  get size(): number {
    return this.#entries.size;
  }

  /**
   * A URL for the key, counting one more user: the one already made, else one made from `blob`,
   * else undefined (nothing to show yet). Each URL it gives out needs one `release`.
   */
  acquire(key: string, blob?: Blob): string | undefined {
    const known = this.#entries.get(key);
    if (known !== undefined) {
      known.users += 1;
      if (known.timer !== null) {
        clearTimeout(known.timer);
        known.timer = null;
      }
      return known.url;
    }
    if (blob === undefined) {
      return undefined;
    }
    const url = this.#urls.create(blob);
    this.#entries.set(key, { url, users: 1, timer: null });
    return url;
  }

  /** One user fewer. When none is left, the URL is revoked after the wait, unless used again. */
  release(key: string): void {
    const entry = this.#entries.get(key);
    if (entry === undefined || entry.users === 0) {
      return;
    }
    entry.users -= 1;
    if (entry.users > 0) {
      return;
    }
    entry.timer = setTimeout(() => {
      if (entry.users === 0 && this.#entries.get(key) === entry) {
        this.#entries.delete(key);
        this.#urls.revoke(entry.url);
      }
    }, this.#delayMs);
  }
}
