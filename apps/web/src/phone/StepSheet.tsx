import { newId } from '@journeymapper/model';
import type {
  Element as BlueprintElement,
  JourneyRecords,
  JourneySnapshot,
} from '@journeymapper/model';
import { useEffect, useRef } from 'react';
import type { KeyboardEvent } from 'react';

import {
  elementEvidence,
  EvidenceList,
  FreshnessBadge,
  HistoryList,
  isPersonStep,
  OutcomeList,
  SourceList,
  stageOutcomes,
} from '../details';
import type { ExpandedCardHistory } from '../details';
import { ELEMENT_TYPE_LABELS } from '../labels';
import { PanelSection, PanelTitle } from '../panel/controls';
import { FeelingSection } from '../panel/FeelingSection';
import { PictureSection } from '../panel/PictureSection';
import { StatusSection } from '../panel/StatusSection';
import { TouchpointsSection } from '../panel/TouchpointsSection';
import type { PanelSend } from '../panel/types';
import { SOURCES_HEADING } from '../panel/words';
import { CLOSE_LABEL, DESCRIPTION_HEADING, EDIT_ELSEWHERE_TEXT } from './words';
import '../panel/SidePanel.css';

export interface StepSheetProps {
  element: BlueprintElement;
  snapshot: JourneySnapshot;
  records: JourneyRecords;
  /** The step's history, which the shell loads for the step in focus. */
  history: ExpandedCardHistory;
  now: string;
  /** Closes the sheet: the shell takes the view back to the step's stage. */
  onClose: () => void;
}

/** The phone sends nothing: every section is read-only, so this is never called. */
const sendNothing: PanelSend = () => Promise.resolve({ ok: false, message: EDIT_ELSEWHERE_TEXT });

/**
 * A step's panel in a bottom sheet (VISUAL-CONTRACT 7): what the side panel shows, read-only, with
 * the line `Edit on a larger screen.` under the title. It is a modal dialog: focus moves to its
 * title as it opens, Esc and the Close button close it, and so does a tap on the page behind,
 * which neither takes focus nor scrolls while it is open (the view makes it inert). The sheet's
 * height is in `dvh`, so a phone's browser bars never hide its foot.
 */
export function StepSheet({ element, snapshot, records, history, now, onClose }: StepSheetProps) {
  const sheet = useRef<HTMLDivElement>(null);

  // Focus starts at the title, as the side panel's does, so the person reads from the top.
  useEffect(() => {
    const heading = sheet.current?.querySelector<HTMLElement>('h2');
    if (heading !== null && heading !== undefined) {
      heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: true });
    }
  }, [element.id]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      onClose();
    }
  };

  const lane = snapshot.lanes[element.laneId];
  const stage = snapshot.stages[element.stageId];
  const kicker = [lane?.name, stage?.name].filter((part) => part !== undefined).join(' · ');
  const meta = [ELEMENT_TYPE_LABELS[element.type], element.ownerRole]
    .filter((part) => part !== undefined && part.trim() !== '')
    .join(' · ');
  const description = element.description?.trim() ?? '';
  const sources = element.sources ?? [];
  const evidence = elementEvidence(records, element.id);
  const outcomes = stageOutcomes(snapshot, element.stageId);

  return (
    <div className="jm-step-sheet">
      <div className="jm-step-sheet__backdrop" aria-hidden="true" onClick={onClose} />
      <div
        ref={sheet}
        className="jm-step-sheet__dialog"
        role="dialog"
        aria-modal="true"
        aria-label={element.title}
        onKeyDown={onKeyDown}
      >
        <div className="jm-step-sheet__bar">
          <span className="jm-step-sheet__grip" aria-hidden="true" />
          <button
            type="button"
            className="jm-button jm-button--default jm-step-sheet__close"
            onClick={onClose}
          >
            {CLOSE_LABEL}
          </button>
        </div>
        <div className="jm-step-sheet__body">
          <PanelTitle
            kicker={kicker === '' ? undefined : kicker}
            meta={meta}
            hiddenPrefix="Element: "
          >
            {element.title}
          </PanelTitle>
          <p className="jm-step-sheet__note">{EDIT_ELSEWHERE_TEXT}</p>
          <PictureSection element={element} snapshot={snapshot} send={sendNothing} readOnly />
          {isPersonStep(snapshot, element) && (
            <FeelingSection element={element} send={sendNothing} readOnly />
          )}
          <StatusSection element={element} send={sendNothing} readOnly />
          <TouchpointsSection
            element={element}
            snapshot={snapshot}
            send={sendNothing}
            newId={newId}
            readOnly
          />
          {description !== '' && (
            <PanelSection title={DESCRIPTION_HEADING}>
              <p className="jm-step-sheet__description">{description}</p>
            </PanelSection>
          )}
          {sources.length > 0 && (
            <PanelSection title={SOURCES_HEADING}>
              <SourceList sources={sources} now={now} />
            </PanelSection>
          )}
          <PanelSection title="Freshness">
            <FreshnessBadge freshness={element.freshness} now={now} />
          </PanelSection>
          {evidence.length > 0 && (
            <PanelSection title="Evidence">
              <EvidenceList evidence={evidence} />
            </PanelSection>
          )}
          {outcomes.length > 0 && (
            <PanelSection title="Outcomes">
              <OutcomeList outcomes={outcomes} metrics={records.metrics} />
            </PanelSection>
          )}
          <PanelSection title="History">
            <HistoryList
              entries={history.entries ?? []}
              loading={history.loading}
              error={history.error}
            />
          </PanelSection>
        </div>
      </div>
    </div>
  );
}
