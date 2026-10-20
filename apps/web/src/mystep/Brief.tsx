import type { MyStepBrief } from '@journeymapper/model';
import { useId } from 'react';
import type { ReactNode } from 'react';

import {
  accountableText,
  agentText,
  AGENTS_HEADING,
  ESCALATE_HEADING,
  ESCALATES_TO_TEXT,
  GOOD_HEADING,
  HAPPENS_HEADING,
  inStageText,
  NOTHING_MAPPED_TEXT,
  outcomeText,
} from './words.js';

// The brief (BRANCH-CONTRACT 2.7 and 6.2): what should happen in the picked stage, or for the
// picked role, in the official version. Four parts, each under its own heading, and a part with
// nothing in it is left out rather than shown empty.

/** One part of the brief, a region named by its heading. */
function Part({
  heading,
  focusKey,
  children,
}: {
  heading: string;
  focusKey?: string;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section className="jm-mystep-section" aria-labelledby={headingId}>
      <h2
        id={headingId}
        className="jm-mystep-section__heading"
        tabIndex={focusKey === undefined ? undefined : -1}
        data-focus={focusKey}
      >
        {heading}
      </h2>
      {children}
    </section>
  );
}

/** Who an agent works with: its step's owner, else the role accountable for it. */
function personFor(owner: string | undefined, accountableRole: string): string {
  const trimmed = owner?.trim() ?? '';
  return trimmed === '' ? accountableRole : trimmed;
}

export interface BriefProps {
  brief: MyStepBrief;
}

/** The brief's four parts, in order, with the first one ready to take focus after a pick. */
export function Brief({ brief }: BriefProps) {
  const roleFocus = brief.focus.kind === 'role';
  const stageNames = new Map(brief.stages.map((stage) => [stage.id, stage.name]));
  // An agent works with the person who owns its step, else the role that answers for it.
  const owners = new Map(
    brief.lanes.flatMap((lane) => lane.elements.map((element) => [element.id, element.ownerRole])),
  );

  const good = brief.stages.filter(
    (stage) => stage.intendedOutcome.trim() !== '' || stage.outcomes.length > 0,
  );
  const parts: { key: string; render: (focusKey?: string) => ReactNode }[] = [];

  if (good.length > 0) {
    parts.push({
      key: 'good',
      render: (focusKey) => (
        <Part key="good" heading={GOOD_HEADING} focusKey={focusKey}>
          {good.map((stage) => (
            <div key={stage.id} className="jm-mystep-group">
              <h3 className="jm-mystep-group__heading">{stage.name}</h3>
              {stage.intendedOutcome.trim() !== '' && (
                <p className="jm-mystep-text">{stage.intendedOutcome}</p>
              )}
              {stage.outcomes.length > 0 && (
                <ul className="jm-mystep-list">
                  {stage.outcomes.map((outcome, index) => (
                    <li key={index}>{outcomeText(outcome.level, outcome.statement)}</li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </Part>
      ),
    });
  }

  if (brief.lanes.length > 0) {
    parts.push({
      key: 'happens',
      render: (focusKey) => (
        <Part key="happens" heading={HAPPENS_HEADING} focusKey={focusKey}>
          {brief.lanes.map((lane) => (
            <div key={lane.id} className="jm-mystep-group">
              <h3 className="jm-mystep-group__heading">{lane.name}</h3>
              <ul className="jm-mystep-steps">
                {lane.elements.map((element) => {
                  const stageName = stageNames.get(element.stageId);
                  const meta = [
                    element.ownerRole?.trim() ?? '',
                    roleFocus && stageName !== undefined ? inStageText(stageName) : '',
                  ].filter((part) => part !== '');
                  return (
                    <li key={element.id} className="jm-mystep-step">
                      <span className="jm-mystep-step__title">{element.title}</span>
                      {meta.length > 0 && (
                        <span className="jm-mystep-step__meta">{meta.join(', ')}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </Part>
      ),
    });
  }

  if (brief.agents.length > 0) {
    parts.push({
      key: 'agents',
      render: (focusKey) => (
        <Part key="agents" heading={AGENTS_HEADING} focusKey={focusKey}>
          <ul className="jm-mystep-steps">
            {brief.agents.map((agent) => (
              <li key={agent.elementId} className="jm-mystep-step">
                <span className="jm-mystep-step__title">{agent.title}</span>
                <span className="jm-mystep-step__body">
                  {agentText(
                    agent.agentName,
                    agent.authority,
                    personFor(owners.get(agent.elementId), agent.accountableRole),
                  )}{' '}
                  {accountableText(agent.accountableRole)}
                </span>
              </li>
            ))}
          </ul>
        </Part>
      ),
    });
  }

  if (brief.escalations.length > 0) {
    parts.push({
      key: 'escalate',
      render: (focusKey) => (
        <Part key="escalate" heading={ESCALATE_HEADING} focusKey={focusKey}>
          <ul className="jm-mystep-steps">
            {brief.escalations.map((line, index) => (
              <li key={index} className="jm-mystep-step jm-mystep-step--escalation">
                <span className="jm-mystep-step__title">{line.fromTitle}</span>{' '}
                <span className="jm-mystep-step__body">{ESCALATES_TO_TEXT}</span>{' '}
                <span className="jm-mystep-step__title">{line.toTitle}</span>
              </li>
            ))}
          </ul>
        </Part>
      ),
    });
  }

  if (parts.length === 0) {
    return (
      <p className="jm-mystep-text" tabIndex={-1} data-focus="brief">
        {NOTHING_MAPPED_TEXT}
      </p>
    );
  }
  return <>{parts.map((part, index) => part.render(index === 0 ? 'brief' : undefined))}</>;
}
