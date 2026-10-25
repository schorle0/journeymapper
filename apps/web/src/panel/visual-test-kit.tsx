import { render } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { applyAll, applyToWorkspace, encodeUlid, LOCAL_USER } from '@journeymapper/model';
import type {
  AnyCommand,
  CastMember,
  Command,
  Id,
  LayoutEntity,
  SceneRecipe,
  WorkspaceState,
} from '@journeymapper/model';
import type { SceneInput } from '@journeymapper/scenes/recipe';

import type { ApiResult, PictureMime, UploadPictureResponse, WriteResponse } from '../api/types';
import { DrawQueue, ObjectUrlCache, PictureServicesProvider } from '../pictures';
import type { DrawOutcome, PictureServices } from '../pictures';
import { createWorkspaceStore } from '../state/workspace';
import type { WorkspaceStore } from '../state/workspace';
import { useWorkspace } from '../state/use-workspace';
import { SidePanel } from './SidePanel';
import type { SidePanelProps } from './SidePanel';
import { idFactory, NO_HISTORY, NOW, panelProps } from './test-kit';

// Helpers for the tests of M8's sections and of the picture frame (VISUAL-CONTRACT 5.4, 5.5).
// Like `test-kit.tsx`, they hold no test framework code and import no seed, so the app's own
// type-check compiles this file: the fakes record what they are given in plain arrays.

/** A ULID for the tests' own records, different for each `n`. */
export function testId(n: number): Id {
  const random = new Uint8Array(10);
  random[8] = 7;
  random[9] = n;
  return encodeUlid(9_000, random);
}

/** Grace's look, from the picture tests (kit 1.2.0). */
export const GRACE_LOOK = {
  height: 0.95,
  build: 'slight',
  stoop: 0.3,
  skin: '#8D5524',
  hair: { style: 'short-curly', colour: '#E4E4EC' },
  glasses: { colour: '#0E1233' },
  top: { kind: 'cardigan', colour: '#A2A2FA' },
  bottom: { kind: 'skirt', colour: '#0E1233' },
  shoes: '#5C3A21',
} as const;

export const GRACE: CastMember = {
  id: testId(1),
  name: 'Grace',
  role: 'Older person',
  look: GRACE_LOOK,
};

export const AMARA: CastMember = {
  id: testId(2),
  name: 'Amara',
  role: 'Daughter and carer',
  look: {
    height: 1,
    build: 'medium',
    stoop: 0,
    skin: '#8D5524',
    hair: { style: 'long-tied', colour: '#2B1D14' },
    glasses: false,
    top: { kind: 'jumper', colour: '#9BEBA4' },
    bottom: { kind: 'trousers', colour: '#3D4A7A' },
    shoes: '#FFFDFD',
  },
};

/** The demo's "routines" scene (kit 1.2.0), with Grace by the tests' id. */
export function routinesRecipe(who: Id = GRACE.id): SceneRecipe {
  return {
    v: 1,
    setting: { kind: 'kitchen', light: 'morning' },
    subject: who,
    people: [
      {
        who,
        at: 'side-table.behind',
        action: 'water',
        toward: 'side-table.top',
        holds: ['walking-stick'],
      },
    ],
    props: [
      { kind: 'plant', on: 'side-table.top' },
      { kind: 'plant', on: 'window.sill' },
      { kind: 'mug', on: 'counter.top' },
    ],
  };
}

export const ROUTINES_DESCRIPTION =
  'Grace waters the plant on the stand by her kitchen window, her stick in her other hand.';

/** An image id: a SHA-256 in lower-case hex. */
export const IMAGE_ID = 'ab'.repeat(32);

/** The workspace after commands to one journey; throws if the model refuses. */
export function withVisual(
  state: WorkspaceState,
  journeyId: Id,
  commands: Command[],
): WorkspaceState {
  const result = applyToWorkspace(state, journeyId, commands, LOCAL_USER);
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return result.state;
}

// --- Picture services ----------------------------------------------------------------------------

export interface FakePictures {
  services: PictureServices;
  /** Each render key asked of the server, in order. */
  fetched: string[];
  /** Each drawing the queue made, by key, as `onDrawn` would keep them. */
  stored: { key: string; png: Blob }[];
  /** Each input the drawer was given. */
  drawn: SceneInput[];
  /** Each image uploaded, with its type. */
  uploaded: { body: Blob; type: PictureMime }[];
  /** The object URLs made and revoked. */
  created: string[];
  revoked: string[];
  /** The drawings waiting for `finish`, when the drawer holds them. */
  held: ((outcome: DrawOutcome) => void)[];
}

export interface FakePictureOptions {
  /** What the server holds under each key. */
  renders?: Record<string, Blob>;
  /** What the drawer answers; held until `held[i]` is called when 'hold'. */
  draw?: DrawOutcome | 'hold';
  /** No drawer at all: the browser can't draw. */
  unsupported?: boolean;
  /** What uploading answers. */
  upload?: ApiResult<UploadPictureResponse>;
  /** How long an unused object URL lives. */
  revokeAfterMs?: number;
}

/** A PNG's worth of bytes, for tests. */
export function pngBlob(text = 'png'): Blob {
  return new Blob([text], { type: 'image/png' });
}

/** Picture services with the server and the worker stubbed, recording what they are asked. */
export function fakePictures(options: FakePictureOptions = {}): FakePictures {
  const fake: Omit<FakePictures, 'services'> = {
    fetched: [],
    stored: [],
    drawn: [],
    uploaded: [],
    created: [],
    revoked: [],
    held: [],
  };
  let urls = 0;
  const services: PictureServices = {
    pictureUrl: (id) => `/api/pictures/${id}`,
    uploadPicture: (body, type) => {
      fake.uploaded.push({ body, type });
      return Promise.resolve(options.upload ?? { ok: true, value: { id: IMAGE_ID } });
    },
    // Like the server, it gives back what it was given and what the queue kept.
    fetchRender: (key) => {
      fake.fetched.push(key);
      const kept = fake.stored.find((entry) => entry.key === key)?.png;
      return Promise.resolve({ ok: true, value: options.renders?.[key] ?? kept ?? null });
    },
    queue: new DrawQueue({
      drawer: () =>
        options.unsupported === true
          ? null
          : {
              draw: (input) => {
                fake.drawn.push(input);
                const answer = options.draw ?? { ok: true, png: pngBlob('drawn') };
                if (answer === 'hold') {
                  return new Promise<DrawOutcome>((resolve) => {
                    fake.held.push(resolve);
                  });
                }
                return Promise.resolve(answer);
              },
            },
      onDrawn: (key, png) => {
        fake.stored.push({ key, png });
      },
    }),
    urls: new ObjectUrlCache(
      {
        create: () => {
          urls += 1;
          const url = `blob:test/${urls}`;
          fake.created.push(url);
          return url;
        },
        revoke: (url) => {
          fake.revoked.push(url);
        },
      },
      options.revokeAfterMs ?? 50,
    ),
  };
  return { ...fake, services };
}

// --- The real store, over a fake server ----------------------------------------------------------

export interface FakeServer {
  store: WorkspaceStore;
  /** Each write's commands, in order. */
  sent: AnyCommand[][];
  /** How many undos and redos were asked for. */
  undos: number;
  redos: number;
  state: () => WorkspaceState;
}

/**
 * The app's own workspace store (`createWorkspaceStore`) over a fake server that does what the
 * real one does with a journey's writes: applies them with the model (refusing what it refuses),
 * keeps each write's inverse, and undoes and redoes them as its log does. The store refetches the
 * state after each write, as it does in the app.
 */
export function fakeServer(initial: WorkspaceState): FakeServer {
  let state = initial;
  let seq = 1;
  const done: { journeyId: Id; commands: Command[]; inverse: Command[] }[] = [];
  const undone: typeof done = [];
  const server = { sent: [] as AnyCommand[][], undos: 0, redos: 0 };

  function failure(code: string, message: string): ApiResult<WriteResponse> {
    return { ok: false, error: { status: 422, code, message } };
  }

  function apply(journeyId: Id, commands: Command[]): Command[] | ApiResult<WriteResponse> {
    const journey = state.journeys[journeyId];
    if (journey === undefined) return failure('NOT_FOUND', 'There is no such journey.');
    const result = applyAll(journey.draft, commands, LOCAL_USER);
    if (!result.ok) return failure(result.error.code, result.error.message);
    state = withVisual(state, journeyId, commands);
    return result.inverse;
  }

  function written(journeyId: Id, kind: WriteResponse['kind']): ApiResult<WriteResponse> {
    seq += 1;
    return {
      ok: true,
      value: {
        seq,
        journeyId,
        kind,
        events: [],
        undo: { canUndo: done.length > 0, canRedo: undone.length > 0 },
      },
    };
  }

  const store = createWorkspaceStore({
    fetchState: () => Promise.resolve({ ok: true, value: { seq, state } }),
    postCommands: (journeyId, commands) => {
      server.sent.push(commands);
      if (journeyId === null) return Promise.resolve(failure('BAD_REQUEST', 'Journeys only.'));
      const blueprint = commands as Command[];
      const inverse = apply(journeyId, blueprint);
      if (!Array.isArray(inverse)) return Promise.resolve(inverse);
      done.push({ journeyId, commands: blueprint, inverse });
      undone.length = 0;
      return Promise.resolve(written(journeyId, 'do'));
    },
    postUndo: (journeyId) => {
      server.undos += 1;
      const entry = done.at(-1);
      if (entry === undefined) return Promise.resolve(failure('NOTHING', 'Nothing to undo.'));
      const inverse = apply(journeyId, entry.inverse);
      if (!Array.isArray(inverse)) return Promise.resolve(inverse);
      done.pop();
      undone.push(entry);
      return Promise.resolve(written(journeyId, 'undo'));
    },
    postRedo: (journeyId) => {
      server.redos += 1;
      const entry = undone.at(-1);
      if (entry === undefined) return Promise.resolve(failure('NOTHING', 'Nothing to redo.'));
      const inverse = apply(journeyId, entry.commands);
      if (!Array.isArray(inverse)) return Promise.resolve(inverse);
      undone.pop();
      done.push(entry);
      return Promise.resolve(written(journeyId, 'redo'));
    },
    fetchUndoState: () =>
      Promise.resolve({
        ok: true,
        value: { canUndo: done.length > 0, canRedo: undone.length > 0 },
      }),
    fetchHistory: () => Promise.resolve({ ok: true, value: [] }),
  });
  return {
    store,
    get sent() {
      return server.sent;
    },
    get undos() {
      return server.undos;
    },
    get redos() {
      return server.redos;
    },
    state: () => state,
  };
}

/**
 * The side panel as the shell shows it, over the real store: each send goes through
 * `store.send` and the panel shows the state the store refetched. Picture services come from
 * `pictures`, so nothing reaches a server or a worker.
 */
export function StorePanel({
  store,
  journeyId,
  selection,
  pictures,
  onSelect = () => undefined,
}: {
  store: WorkspaceStore;
  journeyId: Id;
  selection: LayoutEntity | null;
  pictures: PictureServices;
  onSelect?: (entity: LayoutEntity) => void;
}) {
  const view = useWorkspace(store);
  if (view.state === null) {
    return <p>Loading…</p>;
  }
  return (
    <PictureServicesProvider services={pictures}>
      <SidePanel
        state={view.state}
        journeyId={journeyId}
        selection={selection}
        now={NOW}
        history={NO_HISTORY}
        send={async (commands) => {
          const result = await store.send(journeyId, commands);
          return result.ok ? { ok: true } : { ok: false, message: result.error.message };
        }}
        onRequestDelete={() => undefined}
        onSelect={onSelect}
        editRequest={0}
        newId={idFactory()}
        actor={LOCAL_USER}
      />
    </PictureServicesProvider>
  );
}

/** The rendered panel inside picture services, with `update` to render it again. */
export type VisualPanelView = RenderResult & { update: (next: Partial<SidePanelProps>) => void };

/** The side panel with quiet defaults (`panelProps`), its pictures from `pictures`. */
export function renderVisualPanel(
  state: WorkspaceState,
  journeyId: Id,
  overrides: Partial<SidePanelProps>,
  pictures: PictureServices,
): VisualPanelView {
  let props = panelProps(state, journeyId, overrides);
  const view = render(
    <PictureServicesProvider services={pictures}>
      <SidePanel {...props} />
    </PictureServicesProvider>,
  );
  return {
    ...view,
    update: (next: Partial<SidePanelProps>) => {
      props = { ...props, ...next };
      view.rerender(
        <PictureServicesProvider services={pictures}>
          <SidePanel {...props} />
        </PictureServicesProvider>,
      );
    },
  };
}

// --- Waiting for pictures -------------------------------------------------------------------------

/** WebCrypto digests started and not yet answered: a render key is one. */
const digesting = new Set<Promise<unknown>>();
let watching = false;

/**
 * Counts WebCrypto's digests as they run, so `settlePictures` can wait for every render key. Node
 * answers a digest on its thread pool, later than a promise or a timer, by however long it takes.
 */
export function watchDigests(): void {
  if (watching) return;
  watching = true;
  const subtle = globalThis.crypto.subtle;
  const digest = subtle.digest.bind(subtle);
  Object.defineProperty(subtle, 'digest', {
    configurable: true,
    value: (...args: Parameters<SubtleCrypto['digest']>) => {
      const answer = digest(...args);
      digesting.add(answer);
      void answer.finally(() => digesting.delete(answer));
      return answer;
    },
  });
}

/**
 * Waits until no render key is being worked out and the work after it has had a few turns of the
 * event loop: the server's answer, the queue and the drawing are all prompt in the fakes.
 */
export async function settlePictures(): Promise<void> {
  let quiet = 0;
  for (let turn = 0; turn < 1_000 && quiet < 4; turn += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    quiet = digesting.size === 0 ? quiet + 1 : 0;
  }
}
