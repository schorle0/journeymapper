import { useCallback, useEffect, useRef, useState } from 'react';
import type { Ref } from 'react';
import type { Element as BlueprintElement, JourneySnapshot } from '@journeymapper/model';
import { expressionFor, renderKey, validateRecipe } from '@journeymapper/scenes/recipe';
import type { CastMember, SceneInput, SceneRecipe } from '@journeymapper/scenes/recipe';

import { REFUSED_MESSAGE, UNSUPPORTED_MESSAGE } from './protocol';
import type { DrawTicket } from './queue';
import { usePictureServices } from './services';
import type { PictureServices } from './services';
import './PictureFrame.css';

// A step's picture, filling its box (VISUAL-CONTRACT 5.4). An image comes from the server as it
// is. A scene is drawn on this computer: its render key is worked out from everything that changes
// the drawing, the server is asked for a drawing under that key, and only when it has none does
// the drawing queue draw one, which the queue then keeps on the server. Until then the box is the
// muted canvas colour.

export interface PictureFrameProps {
  /** The step whose picture this shows. */
  element: BlueprintElement;
  /** The journey's snapshot, for the cast and the feeling that set a scene's look. */
  snapshot: JourneySnapshot;
  /** `frame` on top of a card or in its body; `thumb` for the square thumbnail beside a card. */
  framing: 'frame' | 'thumb';
  /**
   * Inside a card, which already reads its step (VISUAL-CONTRACT 5.4): the picture is hidden from
   * assistive technology and its image has an empty `alt`. Elsewhere (the panel, the expanded
   * card's body) the description is the picture's text alternative.
   */
  decorative?: boolean;
}

/** What a scene's box shows. */
type SceneView =
  | { kind: 'drawing' }
  | { kind: 'ready'; src: string }
  | { kind: 'refused'; message: string }
  | { kind: 'unsupported' }
  | { kind: 'failed'; message: string };

/** The words for a drawing that failed for another reason than the recipe; the reason is its title. */
export const FAILED_MESSAGE = "Couldn't draw this scene";

/** The words for an image the server doesn't have. */
export const MISSING_IMAGE_MESSAGE = "Can't show this image";

/** The server's answers still on their way, by render key, for each set of services. */
const fetching = new WeakMap<
  PictureServices,
  Map<string, ReturnType<PictureServices['fetchRender']>>
>();

/**
 * Asks the server for a drawing once however many frames want it at the same time: the panel and
 * the expanded card show the same picture, and a second request would only be a second 404.
 */
function fetchOnce(
  services: PictureServices,
  key: string,
): ReturnType<PictureServices['fetchRender']> {
  let waiting = fetching.get(services);
  if (waiting === undefined) {
    waiting = new Map();
    fetching.set(services, waiting);
  }
  const known = waiting.get(key);
  if (known !== undefined) {
    return known;
  }
  // The client never throws, but a stub might: a request that fails is one with no drawing.
  const answer = services
    .fetchRender(key)
    .catch((error: unknown): Awaited<ReturnType<PictureServices['fetchRender']>> => ({
      ok: false,
      error: {
        status: 0,
        code: 'NETWORK',
        message: error instanceof Error ? error.message : 'No answer.',
      },
    }))
    .finally(() => {
      waiting.delete(key);
    });
  waiting.set(key, answer);
  return answer;
}

/** The cast members a recipe names, in the cast's order: all that changes how it is drawn. */
function namedMembers(recipe: SceneRecipe, cast: readonly CastMember[]): CastMember[] {
  const named = new Set(recipe.people.map((person) => person.who));
  return cast.filter((member) => named.has(member.id));
}

/** The box when there is nothing to show yet, or a message instead of the picture. */
function Box({
  framing,
  state,
  decorative,
  description,
  message,
  title,
  boxRef,
}: {
  framing: PictureFrameProps['framing'];
  state: string;
  decorative: boolean;
  description: string;
  message?: string;
  title?: string;
  boxRef?: Ref<HTMLDivElement>;
}) {
  if (message === undefined) {
    // Nothing on screen but the muted colour: for a reader, the description stands in.
    return (
      <div
        ref={boxRef}
        className="jm-picture"
        data-framing={framing}
        data-state={state}
        aria-hidden={decorative ? true : undefined}
        role={decorative ? undefined : 'img'}
        aria-label={decorative ? undefined : description}
        aria-busy={state === 'drawing' ? true : undefined}
      />
    );
  }
  return (
    <div
      ref={boxRef}
      className="jm-picture"
      data-framing={framing}
      data-state={state}
      title={title}
      aria-hidden={decorative ? true : undefined}
    >
      {!decorative && <span className="jm-visually-hidden">{`${description} `}</span>}
      <span className="jm-picture__message">{message}</span>
    </div>
  );
}

function ImageFrame({
  imageId,
  description,
  framing,
  decorative,
}: {
  imageId: string;
  description: string;
  framing: PictureFrameProps['framing'];
  decorative: boolean;
}) {
  const services = usePictureServices();
  // Kept with the id it is about, so a new image starts afresh.
  const [missing, setMissing] = useState<string | null>(null);
  if (missing === imageId) {
    return (
      <Box
        framing={framing}
        state="missing"
        decorative={decorative}
        description={description}
        message={MISSING_IMAGE_MESSAGE}
      />
    );
  }
  return (
    <div
      className="jm-picture"
      data-framing={framing}
      data-state="ready"
      aria-hidden={decorative ? true : undefined}
    >
      <img
        className="jm-picture__image"
        src={services.pictureUrl(imageId)}
        alt={decorative ? '' : description}
        draggable={false}
        loading="lazy"
        decoding="async"
        onError={() => {
          setMissing(imageId);
        }}
      />
    </div>
  );
}

function SceneFrame({
  recipe,
  description,
  element,
  snapshot,
  framing,
  decorative,
}: {
  recipe: SceneRecipe;
  description: string;
  element: BlueprintElement;
  snapshot: JourneySnapshot;
  framing: PictureFrameProps['framing'];
  decorative: boolean;
}) {
  const services = usePictureServices();
  const cast: CastMember[] = Object.values(snapshot.cast ?? {});
  const issues = validateRecipe(recipe, cast);
  const expression =
    element.feeling === undefined ? undefined : expressionFor(element.feeling.score);
  // Everything the drawing depends on, as text: the effect runs again only when it changes, and
  // reads its input back from it.
  const identity =
    issues.length > 0
      ? null
      : JSON.stringify({
          recipe,
          cast: namedMembers(recipe, cast),
          framing,
          ...(expression === undefined ? {} : { expression }),
        } satisfies SceneInput);
  const [shown, setShown] = useState<{ identity: string; view: SceneView } | null>(null);
  // Without an observer to say otherwise, a frame counts as on screen.
  const onScreen = useRef(typeof IntersectionObserver === 'undefined');
  const ticket = useRef<DrawTicket | null>(null);

  // On-screen frames are drawn first (VISUAL-CONTRACT 5.4). Each view of the box (drawing, ready,
  // refused, and so on) is its own element, so the observer follows whichever one is mounted: a
  // callback ref observes each element as it arrives, and lets it go as it leaves, before it can
  // be reported as off screen.
  const observe = useCallback((node: HTMLDivElement | null) => {
    if (node === null || typeof IntersectionObserver === 'undefined') {
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      const entry = entries.at(-1);
      if (entry !== undefined) {
        onScreen.current = entry.isIntersecting;
        ticket.current?.setOnScreen(entry.isIntersecting);
      }
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (identity === null) {
      return undefined;
    }
    const input = JSON.parse(identity) as SceneInput;
    let live = true;
    // A function, so each check reads the cleanup's change rather than what it was at the start.
    const gone = (): boolean => !live;
    let held: string | null = null;
    const show = (key: string | null, view: SceneView): void => {
      held = key;
      setShown({ identity, view });
    };

    void (async () => {
      const key = await renderKey(input);
      if (gone()) return;
      const known = services.urls.acquire(key);
      if (known !== undefined) {
        show(key, { kind: 'ready', src: known });
        return;
      }
      // A drawing the server can't give (none yet, or no answer) is drawn here.
      const stored = await fetchOnce(services, key);
      if (gone()) return;
      const blob = stored.ok ? stored.value : null;
      if (blob !== null) {
        const src = services.urls.acquire(key, blob);
        if (src !== undefined) show(key, { kind: 'ready', src });
        return;
      }
      const claim = services.queue.request(key, input, onScreen.current);
      ticket.current = claim;
      const outcome = await claim.result;
      if (ticket.current === claim) ticket.current = null;
      if (gone()) return;
      if (outcome.ok) {
        const src = services.urls.acquire(key, outcome.png);
        if (src !== undefined) show(key, { kind: 'ready', src });
      } else if (outcome.reason === 'refused') {
        show(null, { kind: 'refused', message: outcome.message });
      } else if (outcome.reason === 'unsupported') {
        show(null, { kind: 'unsupported' });
      } else if (outcome.reason === 'failed') {
        show(null, { kind: 'failed', message: outcome.message });
      }
    })();

    return () => {
      live = false;
      ticket.current?.release();
      ticket.current = null;
      if (held !== null) {
        services.urls.release(held);
      }
    };
  }, [identity, services]);

  const [firstIssue] = issues;
  if (firstIssue !== undefined) {
    return (
      <Box
        boxRef={observe}
        framing={framing}
        state="refused"
        decorative={decorative}
        description={description}
        message={REFUSED_MESSAGE}
        title={firstIssue.message}
      />
    );
  }
  const view: SceneView =
    shown !== null && shown.identity === identity ? shown.view : { kind: 'drawing' };
  switch (view.kind) {
    case 'ready':
      return (
        <div
          ref={observe}
          className="jm-picture"
          data-framing={framing}
          data-state="ready"
          aria-hidden={decorative ? true : undefined}
        >
          <img
            className="jm-picture__image"
            src={view.src}
            alt={decorative ? '' : description}
            draggable={false}
          />
        </div>
      );
    case 'drawing':
      return (
        <Box
          boxRef={observe}
          framing={framing}
          state="drawing"
          decorative={decorative}
          description={description}
        />
      );
    case 'refused':
      return (
        <Box
          boxRef={observe}
          framing={framing}
          state="refused"
          decorative={decorative}
          description={description}
          message={REFUSED_MESSAGE}
          title={view.message}
        />
      );
    case 'unsupported':
      return (
        <Box
          boxRef={observe}
          framing={framing}
          state="unsupported"
          decorative={decorative}
          description={description}
          message={UNSUPPORTED_MESSAGE}
        />
      );
    case 'failed':
      return (
        <Box
          boxRef={observe}
          framing={framing}
          state="failed"
          decorative={decorative}
          description={description}
          message={FAILED_MESSAGE}
          title={view.message}
        />
      );
  }
}

/**
 * A step's picture filling its box with `object-fit: cover` (VISUAL-CONTRACT 5.4): an image from
 * the server, or a scene drawn from its recipe. A recipe the kit refuses shows `Can't draw this
 * scene` with the kit's first issue as its title; a browser without WebGL2 shows `Pictures can't
 * be drawn in this browser`, while images still show. A step without a picture is the muted box,
 * hidden from assistive technology. The box fills whatever holds it; the holder sets its shape.
 */
export function PictureFrame({
  element,
  snapshot,
  framing,
  decorative = false,
}: PictureFrameProps) {
  const { picture } = element;
  if (picture === undefined) {
    return (
      <div className="jm-picture" data-framing={framing} data-state="empty" aria-hidden="true" />
    );
  }
  if (picture.kind === 'image') {
    return (
      <ImageFrame
        imageId={picture.imageId}
        description={picture.description}
        framing={framing}
        decorative={decorative}
      />
    );
  }
  return (
    <SceneFrame
      // The kit reads the model's recipe as its own once `validateRecipe` has passed it.
      recipe={picture.recipe as unknown as SceneRecipe}
      description={picture.description}
      element={element}
      snapshot={snapshot}
      framing={framing}
      decorative={decorative}
    />
  );
}
