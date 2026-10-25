import type { Element, JourneySnapshot, WorkspaceState } from '@journeymapper/model';
import { renderKey } from '@journeymapper/scenes/recipe';
import type { SceneInput } from '@journeymapper/scenes/recipe';
import { seedId } from '@journeymapper/seed';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AMARA,
  fakePictures,
  GRACE,
  IMAGE_ID,
  pngBlob,
  ROUTINES_DESCRIPTION,
  routinesRecipe,
  settlePictures,
  watchDigests,
  withVisual,
} from '../panel/visual-test-kit';
import type { FakePictureOptions } from '../panel/visual-test-kit';
import { seedWorkspace } from '../test/seed-state';
import { PictureFrame, PictureServicesProvider } from './index';
import type { PictureFrameProps } from './index';

// A step's picture (VISUAL-CONTRACT 5.4), with the server and the worker stubbed: an image from
// the server; a scene's drawing from the server's cache under its render key, or drawn and kept
// when there is none; a recipe the kit refuses; a browser that can't draw; and the alt text, the
// cards' decorative frames and the object URLs.

watchDigests();

const FRAILTY = seedId('journey.frailty');
const ROUTINES = seedId('element.keep-up-daily-routines');
const ASK = seedId('element.ask-for-help');
const URGENT = seedId('element.decide-how-urgent-it-is');

function pictured(extra: Parameters<typeof withVisual>[2] = []): WorkspaceState {
  return withVisual(seedWorkspace(), FRAILTY, [
    { type: 'addCastMember', member: GRACE },
    { type: 'addCastMember', member: AMARA },
    {
      type: 'updateElement',
      elementId: ROUTINES,
      patch: {
        picture: { kind: 'scene', recipe: routinesRecipe(), description: ROUTINES_DESCRIPTION },
        feeling: { score: 1, word: 'Content', basis: 'qualitative' },
      },
    },
    {
      type: 'updateElement',
      elementId: ASK,
      patch: {
        picture: { kind: 'image', imageId: IMAGE_ID, description: 'Grace on the phone.' },
      },
    },
    ...extra,
  ]);
}

function draftOf(state: WorkspaceState): JourneySnapshot {
  const journey = state.journeys[FRAILTY];
  if (journey === undefined) throw new Error('Expected the frailty journey.');
  return journey.draft;
}

function elementOf(snapshot: JourneySnapshot, id: string): Element {
  const element = snapshot.elements[id];
  if (element === undefined) throw new Error(`Expected the element ${id}.`);
  return element;
}

/** What the frame draws for the routines step: its recipe, Grace's look and "content". */
function routinesInput(framing: SceneInput['framing'] = 'frame'): SceneInput {
  // The model's recipe is the kit's once the kit has passed it, as the frame reads it.
  const recipe = routinesRecipe() as unknown as SceneInput['recipe'];
  return { recipe, cast: [GRACE], framing, expression: 'content' };
}

/** Lets the frames finish: their render keys, then the server, the queue and the drawing. */
async function flush(): Promise<void> {
  await act(async () => {
    await settlePictures();
  });
}

function show(
  props: Partial<PictureFrameProps> & { elementId?: string; state?: WorkspaceState } = {},
  options: FakePictureOptions = {},
) {
  const { elementId = ROUTINES, state = pictured(), ...rest } = props;
  const snapshot = draftOf(state);
  const fake = fakePictures(options);
  const frameProps: PictureFrameProps = {
    element: elementOf(snapshot, elementId),
    snapshot,
    framing: 'frame',
    ...rest,
  };
  const view = render(
    <PictureServicesProvider services={fake.services}>
      <PictureFrame {...frameProps} />
    </PictureServicesProvider>,
  );
  const box = () => {
    const found = view.container.querySelector('.jm-picture');
    if (!(found instanceof HTMLElement)) throw new Error('Expected the picture box.');
    return found;
  };
  return {
    ...fake,
    ...view,
    box,
    rerenderWith: (next: Partial<PictureFrameProps>) => {
      view.rerender(
        <PictureServicesProvider services={fake.services}>
          <PictureFrame {...frameProps} {...next} />
        </PictureServicesProvider>,
      );
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('PictureFrame: no picture', () => {
  it.each(['frame', 'thumb'] as const)(
    'is an empty muted box hidden from assistive technology, framed as %s',
    (framing) => {
      const { box } = show({ elementId: URGENT, framing });

      expect(box()).toHaveAttribute('aria-hidden', 'true');
      expect(box()).toHaveAttribute('data-framing', framing);
      expect(box()).toHaveAttribute('data-state', 'empty');
      expect(box()).toBeEmptyDOMElement();
    },
  );
});

describe('PictureFrame: an image', () => {
  it('shows the stored image, with its description as the text alternative', () => {
    const { box, fetched, drawn } = show({ elementId: ASK });

    const image = screen.getByRole('img', { name: 'Grace on the phone.' });
    expect(image).toHaveAttribute('src', `/api/pictures/${IMAGE_ID}`);
    expect(image).toHaveClass('jm-picture__image');
    expect(box()).toHaveAttribute('data-state', 'ready');
    expect(fetched).toStrictEqual([]);
    expect(drawn).toStrictEqual([]);
  });

  it('inside a card, has an empty alt and is hidden: the card reads the step', () => {
    const { box } = show({ elementId: ASK, decorative: true });

    expect(screen.queryByRole('img')).toBeNull();
    expect(box().querySelector('img')).toHaveAttribute('alt', '');
    expect(box()).toHaveAttribute('aria-hidden', 'true');
  });

  it('says so when the server has no such image', () => {
    const { box } = show({ elementId: ASK });

    const image = box().querySelector('img');
    if (image === null) throw new Error('Expected the image.');
    fireEvent.error(image);

    expect(box()).toHaveAttribute('data-state', 'missing');
    expect(box()).toHaveTextContent("Can't show this image");
    // A reader still hears what it shows.
    expect(box()).toHaveTextContent('Grace on the phone.');
  });

  it('still shows images when the browser can’t draw', () => {
    show({ elementId: ASK }, { unsupported: true });
    expect(screen.getByRole('img', { name: 'Grace on the phone.' })).toBeInTheDocument();
  });

  it('is not dragged by the browser, so a press on it can drag its card', () => {
    show({ elementId: ASK });

    expect(screen.getByRole('img', { name: 'Grace on the phone.' })).toHaveAttribute(
      'draggable',
      'false',
    );
  });
});

describe('PictureFrame: a scene the server has drawn', () => {
  it('asks the server under the render key, and shows its drawing without drawing', async () => {
    const key = await renderKey(routinesInput());
    const { box, fetched, drawn, created } = show({}, { renders: { [key]: pngBlob('kept') } });

    // Muted, and read by its description, while it is fetched.
    expect(box()).toHaveAttribute('data-state', 'drawing');
    expect(screen.getByRole('img', { name: ROUTINES_DESCRIPTION })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    await flush();

    expect(fetched).toStrictEqual([key]);
    expect(drawn).toStrictEqual([]);
    const image = screen.getByRole('img', { name: ROUTINES_DESCRIPTION });
    expect(image.tagName).toBe('IMG');
    expect(image).toHaveAttribute('src', created[0]);
    expect(box()).toHaveAttribute('data-state', 'ready');
  });

  it('keys the thumbnail apart from the frame', async () => {
    const frameKey = await renderKey(routinesInput('frame'));
    const thumbKey = await renderKey(routinesInput('thumb'));
    expect(thumbKey).not.toBe(frameKey);

    const { fetched } = show({ framing: 'thumb' });
    await flush();
    expect(fetched).toStrictEqual([thumbKey]);
  });

  it('is not dragged by the browser once it is drawn, so a press on it can drag its card', async () => {
    const key = await renderKey(routinesInput());
    show({}, { renders: { [key]: pngBlob('kept') } });
    await flush();

    expect(screen.getByRole('img', { name: ROUTINES_DESCRIPTION })).toHaveAttribute(
      'draggable',
      'false',
    );
  });
});

describe('PictureFrame: a scene not drawn yet', () => {
  it('draws it with the feeling’s expression, keeps it on the server, and shows it', async () => {
    const key = await renderKey(routinesInput());
    const { fetched, drawn, stored, created, box } = show();
    await flush();

    expect(fetched).toStrictEqual([key]);
    expect(drawn).toStrictEqual([routinesInput()]);
    expect(stored.map((entry) => entry.key)).toStrictEqual([key]);
    expect(screen.getByRole('img', { name: ROUTINES_DESCRIPTION })).toHaveAttribute(
      'src',
      created[0],
    );
    expect(box()).toHaveAttribute('data-state', 'ready');
  });

  it('shows the muted box until the drawing is ready', async () => {
    const { box, held } = show({}, { draw: 'hold' });
    await flush();

    expect(box()).toHaveAttribute('data-state', 'drawing');
    expect(box()).toHaveAttribute('aria-busy', 'true');
    expect(box().querySelector('img')).toBeNull();

    await act(async () => {
      held[0]?.({ ok: true, png: pngBlob() });
      await Promise.resolve();
    });
    await flush();
    expect(box()).toHaveAttribute('data-state', 'ready');
  });

  it('draws again, under a new key, when the step’s feeling changes', async () => {
    const view = show();
    await flush();
    const before = await renderKey(routinesInput());
    const next = pictured([
      {
        type: 'updateElement',
        elementId: ROUTINES,
        patch: { feeling: { score: -2, word: 'Upset', basis: 'anecdote' } },
      },
    ]);
    const snapshot = draftOf(next);
    view.rerenderWith({ element: elementOf(snapshot, ROUTINES), snapshot });
    await flush();

    const after = await renderKey({ ...routinesInput(), expression: 'upset' });
    expect(after).not.toBe(before);
    expect(view.fetched).toStrictEqual([before, after]);
    expect(view.drawn.map((input) => input.expression)).toStrictEqual(['content', 'upset']);
  });

  it('asks the server once and draws once for two frames of the same picture', async () => {
    const state = pictured();
    const snapshot = draftOf(state);
    const element = elementOf(snapshot, ROUTINES);
    const fake = fakePictures();
    render(
      <PictureServicesProvider services={fake.services}>
        <PictureFrame element={element} snapshot={snapshot} framing="frame" />
        <PictureFrame element={element} snapshot={snapshot} framing="frame" decorative />
      </PictureServicesProvider>,
    );
    await flush();

    expect(fake.fetched).toHaveLength(1);
    expect(fake.drawn).toHaveLength(1);
    expect(fake.created).toHaveLength(1);
    expect(screen.getByRole('img', { name: ROUTINES_DESCRIPTION })).toHaveAttribute(
      'src',
      'blob:test/1',
    );
  });

  it('draws it when the server can’t be asked', async () => {
    const view = show();
    view.services.fetchRender = () => Promise.reject(new Error('Offline.'));
    view.unmount();
    render(
      <PictureServicesProvider services={view.services}>
        <PictureFrame
          element={elementOf(draftOf(pictured()), ROUTINES)}
          snapshot={draftOf(pictured())}
          framing="thumb"
        />
      </PictureServicesProvider>,
    );
    await flush();
    expect(view.drawn.map((input) => input.framing)).toStrictEqual(['thumb']);
    expect(screen.getByRole('img', { name: ROUTINES_DESCRIPTION })).toHaveAttribute('src');
  });

  it('asks the server once while its answer is slow to come, for every frame that wants it', async () => {
    const fake = fakePictures();
    const answers: ((value: Awaited<ReturnType<typeof fake.services.fetchRender>>) => void)[] = [];
    fake.services.fetchRender = (key) => {
      fake.fetched.push(key);
      return new Promise((resolve) => {
        answers.push(resolve);
      });
    };
    const snapshot = draftOf(pictured());
    const element = elementOf(snapshot, ROUTINES);
    render(
      <PictureServicesProvider services={fake.services}>
        <PictureFrame element={element} snapshot={snapshot} framing="frame" />
        <PictureFrame element={element} snapshot={snapshot} framing="frame" decorative />
      </PictureServicesProvider>,
    );
    await flush();
    expect(fake.fetched).toHaveLength(1);

    await act(async () => {
      answers[0]?.({ ok: true, value: pngBlob('kept') });
      await Promise.resolve();
    });
    await flush();
    expect(fake.drawn).toHaveLength(0);
    expect(fake.created).toHaveLength(1);
  });

  it('inside a card, hides the muted box while it draws', async () => {
    const { box } = show({ decorative: true }, { draw: 'hold' });
    await flush();

    expect(box()).toHaveAttribute('data-state', 'drawing');
    expect(box()).toHaveAttribute('aria-hidden', 'true');
    expect(box()).not.toHaveAttribute('role');
    expect(box()).not.toHaveAttribute('aria-label');
  });

  it('says it can’t be drawn in this browser when there is no WebGL2', async () => {
    const { box } = show({}, { unsupported: true });
    await flush();

    expect(box()).toHaveAttribute('data-state', 'unsupported');
    expect(box()).toHaveTextContent("Pictures can't be drawn in this browser");
    expect(box()).toHaveTextContent(ROUTINES_DESCRIPTION);
  });

  it('says it couldn’t draw it when drawing fails, with the reason as its title', async () => {
    const { box } = show(
      {},
      { draw: { ok: false, reason: 'failed', message: 'The drawing worker stopped.' } },
    );
    await flush();

    expect(box()).toHaveAttribute('data-state', 'failed');
    expect(box()).toHaveTextContent("Couldn't draw this scene");
    expect(box()).toHaveAttribute('title', 'The drawing worker stopped.');
  });

  it('shows the kit’s refusal from the worker as a refused recipe', async () => {
    const { box } = show(
      {},
      { draw: { ok: false, reason: 'refused', message: 'Unknown pose "fly".' } },
    );
    await flush();

    expect(box()).toHaveAttribute('data-state', 'refused');
    expect(box()).toHaveTextContent("Can't draw this scene");
    expect(box()).toHaveAttribute('title', 'Unknown pose "fly".');
  });
});

describe('PictureFrame: a recipe the kit refuses', () => {
  const refused = () =>
    pictured([
      {
        type: 'updateElement',
        elementId: ROUTINES,
        patch: {
          picture: {
            kind: 'scene',
            recipe: { ...routinesRecipe(), setting: { kind: 'moon' } },
            description: 'Grace on the moon.',
          },
        },
      },
    ]);

  it('says it can’t draw this scene, with the kit’s first issue as its title, and asks no one', async () => {
    const { box, fetched, drawn } = show({ state: refused() });
    await flush();

    expect(box()).toHaveAttribute('data-state', 'refused');
    expect(box()).toHaveTextContent("Can't draw this scene");
    expect(box().getAttribute('title')).toMatch(/^Unknown setting "moon"\. The kit knows: /);
    expect(box()).toHaveTextContent('Grace on the moon.');
    expect(fetched).toStrictEqual([]);
    expect(drawn).toStrictEqual([]);
  });

  it('inside a card, keeps the words on screen but hides them from readers', () => {
    const { box } = show({ state: refused(), decorative: true });

    expect(box()).toHaveAttribute('aria-hidden', 'true');
    expect(box()).not.toHaveTextContent('Grace on the moon.');
    expect(box()).toHaveTextContent("Can't draw this scene");
  });
});

/**
 * A stand-in for the browser's IntersectionObserver: it remembers what each observer watches,
 * and `report` tells every observer about each node it watches, as the browser does after a
 * layout: a node in the page is on screen, and one taken out of it is not.
 */
class FakeObserver {
  static made: FakeObserver[] = [];
  readonly #callback: IntersectionObserverCallback;
  readonly watched = new Set<HTMLElement>();

  constructor(callback: IntersectionObserverCallback) {
    this.#callback = callback;
    FakeObserver.made.push(this);
  }

  observe(node: HTMLElement): void {
    this.watched.add(node);
  }

  unobserve(node: HTMLElement): void {
    this.watched.delete(node);
  }

  disconnect(): void {
    this.watched.clear();
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  static report(): void {
    for (const observer of FakeObserver.made) {
      for (const node of observer.watched) {
        const inPage: boolean = node.isConnected;
        const entry = {
          target: node,
          isIntersecting: inPage,
        } as unknown as IntersectionObserverEntry;
        observer.#callback([entry], observer as unknown as IntersectionObserver);
      }
    }
  }
}

describe('PictureFrame: on screen first', () => {
  afterEach(() => {
    FakeObserver.made = [];
    vi.unstubAllGlobals();
  });

  it('follows its box from view to view, so a redraw after an edit is asked for on screen', async () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    const fake = fakePictures();
    const asked: { key: string; onScreen: boolean | undefined }[] = [];
    const request = fake.services.queue.request.bind(fake.services.queue);
    fake.services.queue.request = (key, input, onScreen) => {
      asked.push({ key, onScreen });
      return request(key, input, onScreen);
    };
    const frame = (state: WorkspaceState) => {
      const snapshot = draftOf(state);
      return (
        <PictureServicesProvider services={fake.services}>
          <PictureFrame
            element={elementOf(snapshot, ROUTINES)}
            snapshot={snapshot}
            framing="frame"
          />
        </PictureServicesProvider>
      );
    };
    const view = render(frame(pictured()));
    const box = () => view.container.querySelector('.jm-picture');

    // 1. The scene, on screen, is drawn and reaches ready.
    act(() => {
      FakeObserver.report();
    });
    await flush();
    expect(box()).toHaveAttribute('data-state', 'ready');
    expect(asked.map((each) => each.onScreen)).toStrictEqual([true]);
    // The ready box is a new element; the browser reports again after the layout.
    act(() => {
      FakeObserver.report();
    });

    // 2. Its recipe changes, so it is drawn again, in a muted box that is a new element again.
    const evening = pictured([
      {
        type: 'updateElement',
        elementId: ROUTINES,
        patch: {
          picture: {
            kind: 'scene',
            recipe: { ...routinesRecipe(), setting: { kind: 'kitchen', light: 'evening' } },
            description: ROUTINES_DESCRIPTION,
          },
        },
      },
    ]);
    view.rerender(frame(evening));
    expect(box()).toHaveAttribute('data-state', 'drawing');
    act(() => {
      FakeObserver.report();
    });
    await flush();

    // 3. The new drawing is asked for on screen, because the box on screen is the one observed.
    expect(asked).toHaveLength(2);
    expect(asked[1]?.key).not.toBe(asked[0]?.key);
    expect(asked[1]?.onScreen).toBe(true);
    expect(box()).toHaveAttribute('data-state', 'ready');
    // Only the box in the page is watched.
    const watched = FakeObserver.made.flatMap((observer) => [...observer.watched]);
    expect(watched).toStrictEqual([box()]);
  });

  it('stops watching when it goes', async () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    const view = show();
    await flush();
    expect(FakeObserver.made.some((observer) => observer.watched.size > 0)).toBe(true);

    view.unmount();
    expect(FakeObserver.made.every((observer) => observer.watched.size === 0)).toBe(true);
  });
});

describe('PictureFrame: alt text and object URLs', () => {
  it('inside a card, gives the drawing an empty alt and hides it', async () => {
    const { box } = show({ decorative: true });
    await flush();

    expect(screen.queryByRole('img')).toBeNull();
    expect(box().querySelector('img')).toHaveAttribute('alt', '');
    expect(box()).toHaveAttribute('aria-hidden', 'true');
  });

  it('shares a drawing’s URL, and revokes it once no frame has shown it for a while', async () => {
    const view = show({}, { revokeAfterMs: 50 });
    await flush();
    const [url] = view.created;

    // A second frame of the same picture reuses the URL rather than fetching again.
    const second = render(
      <PictureServicesProvider services={view.services}>
        <PictureFrame
          element={elementOf(draftOf(pictured()), ROUTINES)}
          snapshot={draftOf(pictured())}
          framing="frame"
        />
      </PictureServicesProvider>,
    );
    await flush();
    expect(view.created).toHaveLength(1);
    expect(view.fetched).toHaveLength(1);
    expect(second.container.querySelector('img')).toHaveAttribute('src', url);

    vi.useFakeTimers();
    view.unmount();
    vi.advanceTimersByTime(100);
    expect(view.revoked).toStrictEqual([]);
    second.unmount();
    vi.advanceTimersByTime(49);
    expect(view.revoked).toStrictEqual([]);
    vi.advanceTimersByTime(1);
    expect(view.revoked).toStrictEqual([url]);
  });

  it('drops its claim on a drawing when it goes before the drawing starts', async () => {
    const snapshot = draftOf(pictured());
    const fake = fakePictures({ draw: 'hold' });
    const other = { ...routinesInput(), framing: 'thumb' as const };
    // Something else is drawing, so the frame's drawing waits in the queue.
    fake.services.queue.request('busy', other);
    const view = render(
      <PictureServicesProvider services={fake.services}>
        <PictureFrame element={elementOf(snapshot, ROUTINES)} snapshot={snapshot} framing="frame" />
      </PictureServicesProvider>,
    );
    await flush();
    expect(fake.services.queue.waiting).toHaveLength(1);

    view.unmount();
    expect(fake.services.queue.waiting).toStrictEqual([]);
    expect(fake.drawn).toHaveLength(1);
  });
});
