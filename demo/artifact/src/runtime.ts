// The two claude.ai Artifact capabilities the page uses, typed narrowly from the runtime's own
// definitions (contract 0.2.96: claude.d.ts, dictation.d.ts, sample.d.ts). `window.claude`
// carries only `use`, may be missing altogether (a saved copy of the page), and `use` resolves
// `null` where the capability can't run. The page renders fully without either.

export type DictationState = 'idle' | 'starting' | 'listening' | 'finishing';

export type DictationEndReason =
  | 'stopped'
  | 'viewer_stopped'
  | 'hidden'
  | 'time_limit'
  | 'not_granted'
  | 'dismissed'
  | 'unavailable'
  | 'rate_limited'
  | 'upstream_error';

export interface Dictation {
  start(options?: { language?: string }): Promise<void>;
  stop(): Promise<void>;
  active(): boolean;
  onPartial(handler: (event: { text: string }) => void): () => void;
  onFinal(handler: (event: { text: string }) => void): () => void;
  onState(
    handler: (event: { state: DictationState; reason?: DictationEndReason }) => void,
  ): () => void;
}

export interface SampleTool {
  name: string;
  description: string;
  inputSchema?: { type: 'object'; properties?: Record<string, unknown>; required?: string[] };
  execute(input: Record<string, unknown>, context: { signal: AbortSignal }): unknown;
}

export interface SampleOptions {
  onText?: (update: { text: string; delta: string }) => void;
  signal?: AbortSignal;
  tools?: SampleTool[];
  cache?: boolean;
}

export interface SampleLimits {
  maxPromptBytes: number;
  tools?: { maxCount: number };
}

/** `sample` is a function with members; the page uses `json` and `limits`. */
export interface Sample {
  json(input: string, options?: SampleOptions): Promise<unknown>;
  limits(): Promise<SampleLimits>;
}

/** What `sample` rejects with: a plain object, never an Error. */
export interface SampleError {
  code: string;
  message?: string;
  text?: string;
}

interface Capabilities {
  dictation: Dictation;
  sample: Sample;
}

interface ClaudeRuntime {
  use<K extends keyof Capabilities>(name: K): Promise<Capabilities[K] | null>;
}

/** The runtime's `use`, or `null` when the page runs outside a claude.ai viewer. */
function runtime(): ClaudeRuntime | null {
  const claude = (globalThis as { claude?: Partial<ClaudeRuntime> }).claude;
  return typeof claude?.use === 'function' ? (claude as ClaudeRuntime) : null;
}

/** A capability's namespace, or `null` when this view can't run it. Never rejects. */
export async function capability<K extends keyof Capabilities>(
  name: K,
): Promise<Capabilities[K] | null> {
  const claude = runtime();
  if (claude === null) {
    return null;
  }
  try {
    return await claude.use(name);
  } catch {
    return null;
  }
}

/** The error code of a rejection from `sample`; an unknown shape counts as `upstream_error`. */
export function sampleErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const { code } = error;
    if (typeof code === 'string') {
      return code;
    }
  }
  return 'upstream_error';
}
