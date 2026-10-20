import { officialVersion } from '@journeymapper/model';
import type { Id, JourneySnapshot, WorkspaceState } from '@journeymapper/model';
import { useId } from 'react';
import type { MouseEvent, ReactNode } from 'react';

import { myStepHref } from './url.js';
import type { MyStepUrl } from './url.js';
import {
  BY_ROLE_LABEL,
  BY_STAGE_LABEL,
  CHANGE_JOURNEY_LABEL,
  CHANGE_STEP_LABEL,
  CHOOSE_BY_LABEL,
  JOURNEY_HEADING,
  NO_JOURNEYS_TEXT,
  NO_ROLES_TEXT,
  NO_STAGES_TEXT,
  NO_VERSION_TEXT,
  RELEASE_LABEL,
  RELEASING_LABEL,
  ROLES_LABEL,
  STAGES_LABEL,
  STEP_HEADING,
  STEP_HINT,
  versionText,
} from './words.js';

// Picking (BRANCH-CONTRACT 6.2): a journey, listed by service, then a stage or a role in its
// official version. Every choice is a link to its own URL, so it can be opened in a new tab and
// Back goes back a pick; a plain click moves within the page instead of loading it again.

/** A plain click: the page handles it. Anything else (a new tab, a download) is the browser's. */
function isPlainClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

export interface PickLinkProps {
  to: MyStepUrl;
  onPick: (to: MyStepUrl) => void;
  className: string;
  focusKey?: string;
  current?: boolean;
  children: ReactNode;
}

/** A link to a pick that moves within the page on a plain click. */
export function PickLink({ to, onPick, className, focusKey, current, children }: PickLinkProps) {
  return (
    <a
      className={className}
      href={myStepHref(to)}
      data-focus={focusKey}
      aria-current={current === true ? 'true' : undefined}
      onClick={(event) => {
        if (isPlainClick(event)) {
          event.preventDefault();
          onPick(to);
        }
      }}
    >
      {children}
    </a>
  );
}

// --- The journey ---------------------------------------------------------------------------------

export interface JourneyPickerProps {
  state: WorkspaceState;
  /** The picked journey, or `null` to list them all. */
  journeyId: Id | null;
  /** The journey whose version 1 is being released. */
  releasing: Id | null;
  onPick: (to: MyStepUrl) => void;
  onRelease: (journeyId: Id) => void;
  /** The section's messages. */
  messages: ReactNode;
}

/** The journey's version in words, or the button that releases version 1. */
function VersionOrRelease({
  state,
  journeyId,
  releasing,
  onRelease,
}: {
  state: WorkspaceState;
  journeyId: Id;
  releasing: Id | null;
  onRelease: (journeyId: Id) => void;
}) {
  const version = officialVersion(state, journeyId);
  if (version !== undefined) {
    return <span className="jm-mystep-choice__meta">{versionText(version.number)}</span>;
  }
  return (
    <>
      <span className="jm-mystep-choice__meta">{NO_VERSION_TEXT}</span>
      <button
        type="button"
        className="jm-mystep-button jm-mystep-target"
        data-focus={`release:${journeyId}`}
        disabled={releasing !== null}
        onClick={() => {
          onRelease(journeyId);
        }}
      >
        {releasing === journeyId ? RELEASING_LABEL : RELEASE_LABEL}
      </button>
    </>
  );
}

/** "Your journey": the journeys by service, or the one picked with a link to change it. */
export function JourneyPicker({
  state,
  journeyId,
  releasing,
  onPick,
  onRelease,
  messages,
}: JourneyPickerProps) {
  const headingId = useId();
  const picked = journeyId === null ? undefined : state.journeys[journeyId]?.draft.journey;
  const services = Object.values(state.services).sort((a, b) =>
    a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
  );
  const hasJourneys = services.some((service) =>
    service.journeyIds.some((id) => state.journeys[id] !== undefined),
  );

  return (
    <section className="jm-mystep-section" aria-labelledby={headingId}>
      <h2 id={headingId} className="jm-mystep-section__heading" tabIndex={-1} data-focus="journeys">
        {JOURNEY_HEADING}
      </h2>
      {picked !== undefined ? (
        <div className="jm-mystep-picked">
          <p className="jm-mystep-picked__text">
            <span className="jm-mystep-picked__name">{picked.name}</span>
          </p>
          <div className="jm-mystep-picked__row">
            <VersionOrRelease
              state={state}
              journeyId={picked.id}
              releasing={releasing}
              onRelease={onRelease}
            />
            <PickLink
              to={{ journeyId: null, focus: null, branchId: null }}
              onPick={onPick}
              className="jm-mystep-link jm-mystep-target"
            >
              {CHANGE_JOURNEY_LABEL}
            </PickLink>
          </div>
        </div>
      ) : !hasJourneys ? (
        <p className="jm-mystep-text">{NO_JOURNEYS_TEXT}</p>
      ) : (
        services.map((service) => {
          const journeys = service.journeyIds.flatMap((id) => {
            const journey = state.journeys[id]?.draft.journey;
            return journey === undefined ? [] : [journey];
          });
          if (journeys.length === 0) {
            return null;
          }
          return (
            <div key={service.id} className="jm-mystep-group">
              <h3 className="jm-mystep-group__heading">{service.name}</h3>
              <ul className="jm-mystep-choices">
                {journeys.map((journey) => (
                  <li key={journey.id}>
                    {officialVersion(state, journey.id) === undefined ? (
                      <div className="jm-mystep-choice jm-mystep-choice--static">
                        <span className="jm-mystep-choice__name">{journey.name}</span>{' '}
                        <VersionOrRelease
                          state={state}
                          journeyId={journey.id}
                          releasing={releasing}
                          onRelease={onRelease}
                        />
                      </div>
                    ) : (
                      <PickLink
                        to={{ journeyId: journey.id, focus: null, branchId: null }}
                        onPick={onPick}
                        className="jm-mystep-choice jm-mystep-target"
                        focusKey={`journey:${journey.id}`}
                      >
                        <span className="jm-mystep-choice__name">{journey.name}</span>{' '}
                        <VersionOrRelease
                          state={state}
                          journeyId={journey.id}
                          releasing={releasing}
                          onRelease={onRelease}
                        />
                      </PickLink>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          );
        })
      )}
      {messages}
    </section>
  );
}

// --- The stage or role ---------------------------------------------------------------------------

export interface StepPickerProps {
  journeyId: Id;
  /** The official version's snapshot. */
  snapshot: JourneySnapshot;
  roles: readonly string[];
  /** How the person is choosing. */
  mode: 'stage' | 'role';
  onMode: (mode: 'stage' | 'role') => void;
  /** What is picked, in words ("Stage: Access care"), or `null` to show the choices. */
  pickedText: string | null;
  onPick: (to: MyStepUrl) => void;
  /** Why the URL's stage or role couldn't be shown, in the model's words. */
  problem: string | null;
}

/** "Your step": by stage or by role, or what was picked with a link to change it. */
export function StepPicker({
  journeyId,
  snapshot,
  roles,
  mode,
  onMode,
  pickedText,
  onPick,
  problem,
}: StepPickerProps) {
  const headingId = useId();
  const hintId = useId();
  const stages = snapshot.journey.stageIds.flatMap((id) => {
    const stage = snapshot.stages[id];
    return stage === undefined ? [] : [stage];
  });

  return (
    <section className="jm-mystep-section" aria-labelledby={headingId}>
      <h2 id={headingId} className="jm-mystep-section__heading" tabIndex={-1} data-focus="step">
        {STEP_HEADING}
      </h2>
      {pickedText !== null ? (
        <div className="jm-mystep-picked">
          <div className="jm-mystep-picked__row">
            <p className="jm-mystep-picked__text">
              <span className="jm-mystep-picked__name">{pickedText}</span>
            </p>
            <PickLink
              to={{ journeyId, focus: null, branchId: null }}
              onPick={onPick}
              className="jm-mystep-link jm-mystep-target"
            >
              {CHANGE_STEP_LABEL}
            </PickLink>
          </div>
        </div>
      ) : (
        <>
          <p id={hintId} className="jm-mystep-hint">
            {STEP_HINT}
          </p>
          {problem !== null && (
            <p className="jm-mystep-problem" role="alert">
              {problem}
            </p>
          )}
          <div
            className="jm-mystep-toggle"
            role="group"
            aria-label={CHOOSE_BY_LABEL}
            aria-describedby={hintId}
          >
            <button
              type="button"
              className="jm-mystep-toggle__button jm-mystep-target"
              aria-pressed={mode === 'stage'}
              onClick={() => {
                onMode('stage');
              }}
            >
              {BY_STAGE_LABEL}
            </button>
            <button
              type="button"
              className="jm-mystep-toggle__button jm-mystep-target"
              aria-pressed={mode === 'role'}
              onClick={() => {
                onMode('role');
              }}
            >
              {BY_ROLE_LABEL}
            </button>
          </div>
          {mode === 'stage' ? (
            stages.length === 0 ? (
              <p className="jm-mystep-text">{NO_STAGES_TEXT}</p>
            ) : (
              <ul className="jm-mystep-choices" aria-label={STAGES_LABEL}>
                {stages.map((stage) => (
                  <li key={stage.id}>
                    <PickLink
                      to={{
                        journeyId,
                        focus: { kind: 'stage', stageId: stage.id },
                        branchId: null,
                      }}
                      onPick={onPick}
                      className="jm-mystep-choice jm-mystep-target"
                    >
                      <span className="jm-mystep-choice__name">{stage.name}</span>
                    </PickLink>
                  </li>
                ))}
              </ul>
            )
          ) : roles.length === 0 ? (
            <p className="jm-mystep-text">{NO_ROLES_TEXT}</p>
          ) : (
            <ul className="jm-mystep-choices" aria-label={ROLES_LABEL}>
              {roles.map((role) => (
                <li key={role}>
                  <PickLink
                    to={{ journeyId, focus: { kind: 'role', role }, branchId: null }}
                    onPick={onPick}
                    className="jm-mystep-choice jm-mystep-target"
                  >
                    <span className="jm-mystep-choice__name">{role}</span>
                  </PickLink>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
