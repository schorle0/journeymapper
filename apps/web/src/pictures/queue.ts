import type { SceneInput } from '@journeymapper/scenes/recipe';

import type { DrawOutcome } from './protocol';
import { UNSUPPORTED_MESSAGE } from './protocol';

// The drawing queue (VISUAL-CONTRACT 5.4): one drawing at a time, steps on screen first, and one
// drawing per render key however many frames ask for it. The drawing itself is the `Drawer`'s:
// a Web Worker in the app (`worker-drawer.ts`), a fake in tests.

/** Draws one scene. The queue never asks for a second before the first has settled. */
export interface Drawer {
  draw: (input: SceneInput) => Promise<DrawOutcome>;
}

/** One frame's claim on a drawing. */
export interface DrawTicket {
  /** Settles once with the drawing, or with why there is none. */
  readonly result: Promise<DrawOutcome>;
  /** Whether the frame is on screen; on-screen drawings go first. */
  setOnScreen: (onScreen: boolean) => void;
  /** The frame no longer wants it. A drawing nobody wants is dropped if it hasn't started. */
  release: () => void;
}

export interface DrawQueueOptions {
  /**
   * The drawer, or `null` when this browser can't draw. Called once, when the first drawing is
   * asked for, so nothing (no worker) is made until a picture needs drawing.
   */
  drawer: () => Drawer | null;
  /** Called with each new drawing, once, even when every frame that asked has gone. */
  onDrawn?: (key: string, png: Blob) => void;
}

interface Claim {
  onScreen: boolean;
}

interface Job {
  key: string;
  input: SceneInput;
  /** The order it was first asked for in, for steps equally on or off screen. */
  order: number;
  claims: Set<Claim>;
  result: Promise<DrawOutcome>;
  settle: (outcome: DrawOutcome) => void;
}

const CANCELLED: DrawOutcome = {
  ok: false,
  reason: 'cancelled',
  message: 'Nobody needed this drawing any more.',
};

const UNSUPPORTED: DrawOutcome = { ok: false, reason: 'unsupported', message: UNSUPPORTED_MESSAGE };

function failed(error: unknown): DrawOutcome {
  return {
    ok: false,
    reason: 'failed',
    message: error instanceof Error ? error.message : 'The picture could not be drawn.',
  };
}

export class DrawQueue {
  readonly #options: DrawQueueOptions;
  /** Undefined until the first drawing is asked for; null when the browser can't draw. */
  #drawer: Drawer | null | undefined;
  readonly #waiting = new Map<string, Job>();
  #running: Job | null = null;
  #order = 0;

  constructor(options: DrawQueueOptions) {
    this.#options = options;
  }

  /** The keys waiting to be drawn, in the order they will be: for tests and for reading. */
  get waiting(): string[] {
    return this.#ordered().map((job) => job.key);
  }

  /** The key being drawn now, or null. */
  get running(): string | null {
    return this.#running?.key ?? null;
  }

  /**
   * Asks for the drawing of `input` under its render key. A drawing already waiting or under way
   * for the same key is shared: it is drawn once, and every ticket settles with it.
   */
  request(key: string, input: SceneInput, onScreen = true): DrawTicket {
    const claim: Claim = { onScreen };
    const job = this.#jobFor(key, input);
    job.claims.add(claim);
    // Waits a turn, so frames that mount together are all in the queue before it picks.
    queueMicrotask(() => {
      this.#next();
    });
    return {
      result: job.result,
      setOnScreen: (next) => {
        claim.onScreen = next;
      },
      release: () => {
        job.claims.delete(claim);
        if (job.claims.size === 0 && this.#waiting.get(key) === job) {
          this.#waiting.delete(key);
          job.settle(CANCELLED);
        }
      },
    };
  }

  #jobFor(key: string, input: SceneInput): Job {
    if (this.#running?.key === key) {
      return this.#running;
    }
    const known = this.#waiting.get(key);
    if (known !== undefined) {
      return known;
    }
    let settle: (outcome: DrawOutcome) => void = () => undefined;
    const result = new Promise<DrawOutcome>((resolve) => {
      settle = resolve;
    });
    const job: Job = { key, input, order: this.#order, claims: new Set(), result, settle };
    this.#order += 1;
    this.#waiting.set(key, job);
    return job;
  }

  /** The waiting jobs, on-screen ones first, each group in the order they were asked for. */
  #ordered(): Job[] {
    const onScreen = (job: Job): number =>
      [...job.claims].some((claim) => claim.onScreen) ? 0 : 1;
    return [...this.#waiting.values()].toSorted(
      (a, b) => onScreen(a) - onScreen(b) || a.order - b.order,
    );
  }

  #next(): void {
    if (this.#running !== null) {
      return;
    }
    const job = this.#ordered()[0];
    if (job === undefined) {
      return;
    }
    this.#waiting.delete(job.key);
    if (this.#drawer === undefined) {
      try {
        this.#drawer = this.#options.drawer();
      } catch {
        this.#drawer = null;
      }
    }
    const drawer = this.#drawer;
    if (drawer === null) {
      job.settle(UNSUPPORTED);
      this.#next();
      return;
    }
    this.#running = job;
    let drawing: Promise<DrawOutcome>;
    try {
      drawing = drawer.draw(job.input);
    } catch (error) {
      drawing = Promise.resolve(failed(error));
    }
    void drawing
      .catch(failed)
      .then((outcome) => {
        job.settle(outcome);
        if (outcome.ok) {
          try {
            this.#options.onDrawn?.(job.key, outcome.png);
          } catch {
            // Keeping the drawing is a help, not a need: the frames have it already.
          }
        }
      })
      .finally(() => {
        this.#running = null;
        this.#next();
      });
  }
}
