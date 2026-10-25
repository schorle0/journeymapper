import { useEffect, useMemo, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import type { Id, WorkspaceState } from '@journeymapper/model';

import { findingsByElement, NO_FINDINGS } from '../canvas/levels/visual';
import type { ExpandedCardHistory } from '../details';
import { Breadcrumb } from '../shell/Breadcrumb';
import type { Crumb } from '../shell/crumbs';
import { APP_NAME } from '../shell/words';
import type { Focus, Level, ViewState } from '../view';
import { phoneCrumbs, phoneShown, stagesOf } from './model';
import { PhoneMenu } from './PhoneMenu';
import type { PhoneMenuProps } from './PhoneMenu';
import { StageTabs } from './StageTabs';
import { StageView } from './StageView';
import { StepSheet } from './StepSheet';
import { JOURNEYS_HEADING, NO_JOURNEYS_TEXT, NO_STAGES_TEXT } from './words';
import './Phone.css';
import './Sheet.css';

export interface PhoneViewProps {
  /** What the grid would show: the workspace, or the preview of a suggestion or a branch. */
  state: WorkspaceState;
  /** The shell's view; `null` until the shell has made it. */
  view: ViewState | null;
  now: string;
  /** The breadcrumb's levels, from the service down to the view's. */
  crumbs: readonly Crumb[];
  /** Goes to a level above, as the breadcrumb does on the grid. */
  onGo: (level: Level) => void;
  /** Goes to a level and focus, fitted as the breadcrumb goes: the tabs, journeys and steps. */
  onGoTo: (level: Level, focus: Partial<Focus>) => void;
  /** What the menu holds. */
  menu: Omit<PhoneMenuProps, 'buttonRef'>;
  /** The history of the step in focus, for its sheet. */
  history: ExpandedCardHistory;
  /** Whether one of the shell's panels covers the view as a sheet. */
  covered: boolean;
  /** The shell measures this, the view's scrolling area, to make its first view. */
  mainRef: RefObject<HTMLElement | null>;
  /** The shell's status area, under the top bar. */
  status?: ReactNode;
  /** The banners of a review, a branch or a decision mode, over the stage. */
  banners?: ReactNode;
}

/** The DOM id of a stage's tab. */
export function phoneTabId(stageId: Id): string {
  return `jm-phone-tab-${stageId}`;
}

/** The DOM id of a step's card button. */
export function phoneCardId(elementId: Id): string {
  return `jm-phone-step-${elementId}`;
}

/** The DOM id of the stage the tabs control. */
export const PHONE_STAGE_ID = 'jm-phone-stage';

/**
 * The journey view below 768 px (VISUAL-CONTRACT 7, D44): a reading view, one stage at a time, as
 * the round 6 mock-up's fifth screen draws it. At the top the breadcrumb and a menu; then the
 * stages as tabs that scroll sideways in their own strip; then the chosen stage, its lanes stacked
 * with the lines between them and its steps as full-width cards. Tapping a step opens its panel,
 * read-only, in a bottom sheet. Nothing here edits the journey: editing stays on the grid.
 *
 * It reads the shell's view state and changes it only through `onGoTo`: choosing a tab moves the
 * stage focus to level 2, and a step's sheet is level 3 of that step, so the URL keeps the place
 * in the app's own format, and a reload or a wider window lands on the same stage and step. At
 * level 0 it lists the service's journeys to choose from.
 */
export function PhoneView({
  state,
  view,
  now,
  crumbs,
  onGo,
  onGoTo,
  menu,
  history,
  covered,
  mainRef,
  status,
  banners,
}: PhoneViewProps) {
  const menuButton = useRef<HTMLButtonElement>(null);
  const shown = view === null ? null : phoneShown(state, view);
  const journey = shown?.kind === 'journey' ? state.journeys[shown.journeyId] : undefined;
  const snapshot = journey?.draft;
  const records = journey?.records;
  const stages = useMemo(() => (snapshot === undefined ? [] : stagesOf(snapshot)), [snapshot]);
  const stageId = shown?.kind === 'journey' ? shown.stageId : null;
  const stage = stageId === null ? undefined : snapshot?.stages[stageId];
  const findings = useMemo(
    () =>
      snapshot === undefined || records === undefined
        ? NO_FINDINGS
        : findingsByElement(snapshot, records, now),
    [snapshot, records, now],
  );
  const elementId = shown?.kind === 'journey' ? shown.elementId : null;
  const sheetElement = elementId === null ? undefined : snapshot?.elements[elementId];
  const sheetId = sheetElement === undefined ? null : sheetElement.id;

  // When a step's sheet closes, focus goes back to its card, if the sheet had it.
  const lastSheet = useRef<Id | null>(null);
  useEffect(() => {
    const before = lastSheet.current;
    lastSheet.current = sheetId;
    if (before === null || sheetId !== null || !focusLost()) {
      return;
    }
    const card = document.getElementById(phoneCardId(before));
    (card ?? document.getElementById(PHONE_STAGE_ID))?.focus();
  }, [sheetId]);

  // When a panel the menu opened closes, the menu has closed too: focus goes to its button.
  const wasCovered = useRef(covered);
  useEffect(() => {
    const before = wasCovered.current;
    wasCovered.current = covered;
    if (before && !covered && focusLost()) {
      menuButton.current?.focus();
    }
  }, [covered]);

  const behind = covered || sheetElement !== undefined;
  const journeyId = shown?.kind === 'journey' ? shown.journeyId : null;

  return (
    <div className="jm-phone">
      <div className="jm-phone__page" inert={behind}>
        <header className="jm-phone-bar">
          <h1 className="jm-visually-hidden">{APP_NAME}</h1>
          <Breadcrumb crumbs={phoneCrumbs(crumbs)} onGo={onGo} />
          <PhoneMenu {...menu} buttonRef={menuButton} />
        </header>
        {status}
        {banners}
        {journeyId !== null && stages.length > 0 && (
          <StageTabs
            stages={stages}
            selectedId={stageId}
            onChoose={(id) => {
              onGoTo(2, { journeyId, stageId: id });
            }}
            tabId={phoneTabId}
            panelId={PHONE_STAGE_ID}
          />
        )}
        <main
          ref={mainRef}
          className={behind ? 'jm-phone__main jm-phone__main--still' : 'jm-phone__main'}
        >
          {shown?.kind === 'service' && (
            <section className="jm-phone-journeys" aria-labelledby="jm-phone-journeys">
              <h2 id="jm-phone-journeys" className="jm-phone-journeys__heading">
                {JOURNEYS_HEADING}
              </h2>
              {shown.journeys.length === 0 ? (
                <p className="jm-phone__note">{NO_JOURNEYS_TEXT}</p>
              ) : (
                <ul className="jm-phone-journeys__list">
                  {shown.journeys.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        className="jm-phone-journeys__item"
                        onClick={() => {
                          onGoTo(1, { journeyId: item.id });
                        }}
                      >
                        {item.name}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
          {snapshot !== undefined && stages.length === 0 && (
            <p className="jm-phone__note">{NO_STAGES_TEXT}</p>
          )}
          {journeyId !== null &&
            snapshot !== undefined &&
            records !== undefined &&
            stage !== undefined && (
              <div
                id={PHONE_STAGE_ID}
                className="jm-phone__stage"
                role="tabpanel"
                aria-labelledby={phoneTabId(stage.id)}
                tabIndex={-1}
              >
                <StageView
                  stage={stage}
                  snapshot={snapshot}
                  records={records}
                  findings={findings}
                  cardId={phoneCardId}
                  onOpenStep={(id) => {
                    onGoTo(3, { journeyId, stageId: stage.id, elementId: id });
                  }}
                />
              </div>
            )}
        </main>
      </div>
      {snapshot !== undefined && records !== undefined && sheetElement !== undefined && (
        <StepSheet
          element={sheetElement}
          snapshot={snapshot}
          records={records}
          history={history}
          now={now}
          onClose={() => {
            onGoTo(2, {});
          }}
        />
      )}
    </div>
  );
}

/** Whether focus has gone with what held it: nothing, or the page itself, has it now. */
function focusLost(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body;
}
