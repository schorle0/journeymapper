import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent, SubmitEvent } from 'react';
import type {
  CastMember,
  Element as BlueprintElement,
  JourneySnapshot,
  SceneRecipe,
} from '@journeymapper/model';

import { PictureFrame, usePictureServices } from '../pictures';
import { ConfirmDialog } from './ConfirmDialog';
import { Button, FormError, PanelSection, TextAreaField } from './controls';
import { MoreMenu } from './MoreMenu';
import type { PanelSend } from './types';
import { pendingText, useSubmit } from './use-submit';
import {
  checkRecipe,
  describePictureCommand,
  IMAGE_TYPES,
  imageFileCheck,
  pictureDescriptionProblem,
  recipeText,
  removePictureCommand,
  setPictureCommand,
  starterRecipe,
} from './visual';
import './PictureSection.css';

// The element panel's Picture (VISUAL-CONTRACT 5.5): the step's picture with its description, a
// way to add an image or write a scene, and to take the picture off. Each change is one
// `updateElement` through the panel's `send`, so undo takes it back. Uploading an image is not a
// change to the blueprint: the image is stored first, and only the description the person then
// writes sets it on the step.

export const PICTURE_HEADING = 'Picture';
export const CLAUDE_CAN_DRAW = 'Claude can draw one: ask it to use the draw_pictures prompt.';

/** What the section is doing besides showing the picture. */
type Phase =
  | { kind: 'idle' }
  | { kind: 'uploading' }
  | { kind: 'describing'; imageId: string }
  | { kind: 'scene' }
  | { kind: 'description' };

export interface PictureSectionProps {
  element: BlueprintElement;
  snapshot: JourneySnapshot;
  send: PanelSend;
  /** Shows the picture and its description with nothing to change. */
  readOnly?: boolean;
}

/** The words under a picture, saying where it came from. */
function originText(element: BlueprintElement): string {
  return element.picture?.kind === 'scene' ? 'Drawn from a scene.' : 'An image someone added.';
}

export function PictureSection({ element, snapshot, send, readOnly = false }: PictureSectionProps) {
  const services = usePictureServices();
  const { picture } = element;
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [confirming, setConfirming] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const removal = useSubmit(send);
  const fileInput = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  // After a form closes or the picture goes, the focus would be left nowhere: it moves to the
  // section's first action instead (Edit the scene, Use another image, or Add an image), or back
  // to the `···` menu when the form came from there.
  const refocus = useRef<'actions' | 'more' | null>(null);
  const cast: CastMember[] = Object.values(snapshot.cast ?? {});
  const busy = removal.pending || phase.kind === 'uploading';

  useEffect(() => {
    const target = refocus.current;
    if (target === null || phase.kind !== 'idle' || removal.pending) {
      return;
    }
    refocus.current = null;
    const active = document.activeElement;
    if (active === null || active === document.body || !active.isConnected) {
      const section = root.current?.closest('section');
      (
        (target === 'more' ? section?.querySelector<HTMLElement>('.jm-more__button') : undefined) ??
        section?.querySelector<HTMLElement>('.jm-picture-panel__actions button')
      )?.focus();
    }
  });

  function finish(): void {
    refocus.current = 'actions';
    setPhase({ kind: 'idle' });
  }

  function chooseImage(): void {
    setUploadError(null);
    fileInput.current?.click();
  }

  async function upload(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    // The same file can be chosen again after a failure.
    event.target.value = '';
    if (file === undefined) {
      return;
    }
    const check = imageFileCheck(file);
    if (!check.ok) {
      setUploadError(check.message);
      return;
    }
    setPhase({ kind: 'uploading' });
    const result = await services.uploadPicture(file, check.type);
    if (!result.ok) {
      setUploadError(result.error.message);
      setPhase({ kind: 'idle' });
      return;
    }
    setPhase({ kind: 'describing', imageId: result.value.id });
  }

  if (readOnly) {
    return (
      <PanelSection title={PICTURE_HEADING}>
        {picture === undefined ? (
          <p className="jm-panel__note">No picture yet.</p>
        ) : (
          <>
            <div className="jm-picture-panel__frame">
              <PictureFrame element={element} snapshot={snapshot} framing="frame" />
            </div>
            <p className="jm-picture-panel__description">{picture.description}</p>
          </>
        )}
      </PanelSection>
    );
  }

  // A picture's secondary actions, behind the section's `···` (round 4).
  const more =
    picture === undefined ? undefined : (
      <MoreMenu
        label="More for the picture"
        disabled={busy || phase.kind !== 'idle'}
        items={[
          {
            text: 'Edit the description',
            action: 'describe',
            onSelect: () => {
              setPhase({ kind: 'description' });
            },
          },
          {
            text: 'Remove the picture',
            action: 'remove',
            onSelect: () => {
              setConfirming(true);
            },
          },
        ]}
      />
    );

  return (
    <PanelSection title={PICTURE_HEADING} action={more}>
      <div ref={root} className="jm-picture-panel">
        {picture === undefined ? (
          <>
            <div className="jm-picture-panel__empty">
              <span className="jm-picture-panel__empty-text">No picture</span>
              <span className="jm-picture-panel__links jm-picture-panel__actions">
                <Button variant="link" disabled={busy} onClick={chooseImage}>
                  {phase.kind === 'uploading' ? 'Adding…' : 'Add an image'}
                </Button>
                <Button
                  variant="link"
                  disabled={busy}
                  aria-expanded={phase.kind === 'scene'}
                  onClick={() => {
                    setPhase({ kind: 'scene' });
                  }}
                >
                  Describe a scene
                </Button>
              </span>
            </div>
            <p className="jm-panel__note">{CLAUDE_CAN_DRAW}</p>
          </>
        ) : (
          <>
            <div className="jm-picture-panel__frame">
              <PictureFrame element={element} snapshot={snapshot} framing="frame" />
            </div>
            {phase.kind === 'description' ? (
              <DescriptionForm
                element={element}
                send={send}
                onDone={() => {
                  refocus.current = 'more';
                  setPhase({ kind: 'idle' });
                }}
              />
            ) : (
              <p className="jm-picture-panel__description">{picture.description}</p>
            )}
            <p className="jm-picture-panel__origin jm-picture-panel__actions">
              {originText(element)}{' '}
              {picture.kind === 'scene' && (
                <>
                  <Button
                    variant="link"
                    disabled={busy}
                    aria-expanded={phase.kind === 'scene'}
                    onClick={() => {
                      setPhase({ kind: 'scene' });
                    }}
                  >
                    Edit the scene
                  </Button>
                  <span aria-hidden="true"> · </span>
                </>
              )}
              <Button variant="link" disabled={busy} onClick={chooseImage}>
                {phase.kind === 'uploading'
                  ? 'Adding…'
                  : picture.kind === 'scene'
                    ? 'Use an image instead'
                    : 'Use another image'}
              </Button>
            </p>
          </>
        )}
        <input
          ref={fileInput}
          className="jm-visually-hidden"
          type="file"
          accept={IMAGE_TYPES.join(',')}
          tabIndex={-1}
          aria-hidden="true"
          data-testid="picture-file"
          onChange={(event) => {
            void upload(event);
          }}
        />
        <FormError message={uploadError ?? removal.error} />
        {phase.kind === 'describing' && (
          <ImageDescriptionForm
            element={element}
            imageId={phase.imageId}
            send={send}
            onDone={finish}
          />
        )}
        {phase.kind === 'scene' && (
          <SceneForm element={element} cast={cast} send={send} onDone={finish} />
        )}
      </div>
      <ConfirmDialog
        open={confirming}
        title="Remove the picture?"
        message={`This takes the picture off "${element.title}". You can undo this.`}
        confirmLabel="Remove picture"
        onConfirm={() => {
          setConfirming(false);
          refocus.current = 'actions';
          void removal.run([removePictureCommand(element.id)], 'remove');
        }}
        onCancel={() => {
          setConfirming(false);
        }}
      />
    </PanelSection>
  );
}

// --- The description of the picture the step has ----------------------------------------------

/**
 * The picture's description, edited in place of the words under the picture. Save sends only a
 * description that differs and closes the form; Cancel and Esc close it with nothing sent.
 */
function DescriptionForm({
  element,
  send,
  onDone,
}: {
  element: BlueprintElement;
  send: PanelSend;
  onDone: () => void;
}) {
  const [text, setText] = useState(element.picture?.description ?? '');
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const save = useSubmit(send);

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const found = pictureDescriptionProblem(text);
    setProblem(found);
    if (found !== undefined) {
      return;
    }
    const command = describePictureCommand(element, text);
    if (command === null || (await save.run([command]))) {
      onDone();
    }
  }

  return (
    <form
      className="jm-picture-panel__form"
      aria-label="Picture description"
      noValidate
      onSubmit={(event) => {
        void submit(event);
      }}
      onKeyDown={(event) => {
        closeOnEscape(event, save.pending, onDone);
      }}
    >
      <TextAreaField
        label="Picture description"
        value={text}
        rows={3}
        face="prose"
        required
        autoFocus
        problem={problem}
        hint="What the picture shows, for people who can't see it."
        onChange={(value) => {
          setText(value);
          setProblem(undefined);
          save.setError(null);
        }}
      />
      <FormError message={save.error} />
      <div className="jm-panel__actions">
        <Button type="submit" variant="primary" disabled={save.pending}>
          {pendingText(save, 'save', 'Save description')}
        </Button>
        <Button disabled={save.pending} onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Esc closes the form it is on, and not while its send is on its way. */
function closeOnEscape(event: KeyboardEvent, pending: boolean, close: () => void): void {
  if (event.key === 'Escape') {
    // The canvas treats Esc as "zoom out"; here it only closes this form.
    event.stopPropagation();
    if (!pending) {
      close();
    }
  }
}

// --- An uploaded image, waiting for its description ------------------------------------------

function ImageDescriptionForm({
  element,
  imageId,
  send,
  onDone,
}: {
  element: BlueprintElement;
  imageId: string;
  send: PanelSend;
  onDone: () => void;
}) {
  const services = usePictureServices();
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const save = useSubmit(send);
  const field = useRef<HTMLTextAreaElement>(null);
  const focusProblem = useRef(false);

  useEffect(() => {
    if (focusProblem.current) {
      focusProblem.current = false;
      field.current?.focus();
    }
  });

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const found = pictureDescriptionProblem(text);
    setProblem(found);
    if (found !== undefined) {
      focusProblem.current = true;
      return;
    }
    const command = setPictureCommand(element.id, { kind: 'image', imageId, description: text });
    if (await save.run([command])) {
      onDone();
    }
  }

  return (
    <form
      className="jm-picture-panel__form"
      aria-label="Describe the image"
      noValidate
      onSubmit={(event) => {
        void submit(event);
      }}
      onKeyDown={(event) => {
        closeOnEscape(event, save.pending, onDone);
      }}
    >
      <div className="jm-picture-panel__frame">
        {/* The description is being written below; until then the image has none to give. */}
        <img className="jm-picture-panel__preview" src={services.pictureUrl(imageId)} alt="" />
      </div>
      <TextAreaField
        label="Picture description"
        value={text}
        rows={3}
        face="prose"
        required
        problem={problem}
        hint="Say what the image shows, for people who can't see it. It is added once it has one."
        autoFocus
        textareaRef={field}
        onChange={(value) => {
          setText(value);
          setProblem(undefined);
          save.setError(null);
        }}
      />
      <FormError message={save.error} />
      <div className="jm-panel__actions">
        <Button type="submit" variant="primary" disabled={save.pending}>
          {pendingText(save, 'save', 'Use this image')}
        </Button>
        <Button disabled={save.pending} onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

// --- The scene's recipe --------------------------------------------------------------------------

/**
 * The scene's recipe as JSON in a code field, checked by the kit as it is typed against the
 * journey's cast, with the picture's description. Saved only when the kit can draw it and the
 * blueprint can keep it; until then the problems show under the field and Save is disabled.
 */
function SceneForm({
  element,
  cast,
  send,
  onDone,
}: {
  element: BlueprintElement;
  cast: readonly CastMember[];
  send: PanelSend;
  onDone: () => void;
}) {
  const scene = element.picture?.kind === 'scene' ? element.picture : undefined;
  const initialRecipe: SceneRecipe = scene?.recipe ?? starterRecipe(cast);
  const [text, setText] = useState(() => recipeText(initialRecipe));
  const [description, setDescription] = useState(scene?.description ?? '');
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const save = useSubmit(send);
  const check = checkRecipe(text, cast);
  const canDraw = check.recipe !== null;

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const found = pictureDescriptionProblem(description);
    setProblem(found);
    if (found !== undefined || check.recipe === null) {
      return;
    }
    const unchanged =
      scene !== undefined &&
      JSON.stringify(scene.recipe) === JSON.stringify(check.recipe) &&
      scene.description === description.trim();
    if (unchanged) {
      onDone();
      return;
    }
    const command = setPictureCommand(element.id, {
      kind: 'scene',
      recipe: check.recipe,
      description,
    });
    if (await save.run([command])) {
      onDone();
    }
  }

  return (
    <form
      className="jm-picture-panel__form"
      aria-label={scene === undefined ? 'Describe a scene' : 'Edit the scene'}
      noValidate
      onSubmit={(event) => {
        void submit(event);
      }}
      onKeyDown={(event) => {
        closeOnEscape(event, save.pending, onDone);
      }}
    >
      <TextAreaField
        label="Recipe (JSON)"
        value={text}
        rows={14}
        face="code"
        autoFocus
        hint="The picture kit's recipe, as JSON."
        onChange={(value) => {
          setText(value);
          save.setError(null);
        }}
      />
      {/* Read out as it changes, so a person typing hears whether the kit can draw it. */}
      <div className="jm-scene-check" aria-live="polite" data-ok={canDraw}>
        {canDraw ? (
          <p className="jm-scene-check__ok">The kit can draw this scene.</p>
        ) : (
          <>
            <p className="jm-scene-check__title">The kit can&apos;t draw this yet:</p>
            <ul className="jm-scene-check__list">
              {check.problems.slice(0, 3).map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </>
        )}
      </div>
      <TextAreaField
        label="Picture description"
        value={description}
        rows={3}
        face="prose"
        required
        problem={problem}
        hint="What the picture shows, for people who can't see it."
        onChange={(value) => {
          setDescription(value);
          setProblem(undefined);
          save.setError(null);
        }}
      />
      <FormError message={save.error} />
      <div className="jm-panel__actions">
        <Button type="submit" variant="primary" disabled={save.pending || !canDraw}>
          {pendingText(save, 'save', 'Save the scene')}
        </Button>
        <Button disabled={save.pending} onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
