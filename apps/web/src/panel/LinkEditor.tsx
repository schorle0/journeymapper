import { useState } from 'react';
import type { SubmitEvent } from 'react';
import type { Element as BlueprintElement, Id, JourneySnapshot, Link } from '@journeymapper/model';

import { linkCommand, unlinkCommand } from '../editing/commands';
import { LINK_KIND_LABELS } from '../labels';
import { Button, FormError, SelectField } from './controls';
import { elementLinks, linkTargetGroups } from './links';
import type { PanelSend } from './types';
import { pendingText, useSubmit } from './use-submit';
import { LINK_KINDS, pick } from './words';
import './LinkEditor.css';

export interface LinkEditorProps {
  element: BlueprintElement;
  snapshot: JourneySnapshot;
  send: PanelSend;
  newId: () => Id;
}

/**
 * An element's links in and out, each with a button to remove it, and a form to add one. A
 * failed removal shows its message under the list, a failed add inside the form.
 */
export function LinkEditor({ element, snapshot, send, newId }: LinkEditorProps) {
  const links = elementLinks(snapshot, element);
  const groups = linkTargetGroups(snapshot, element);
  const removal = useSubmit(send);
  const addition = useSubmit(send);
  const [target, setTarget] = useState('');
  const [kind, setKind] = useState<Link['kind']>('flow');
  const busy = removal.pending || addition.pending;
  // The chosen element may have been deleted since, and then there is nothing chosen.
  const chosen = groups.some((group) => group.targets.some((other) => other.id === target))
    ? target
    : '';

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (chosen === '') {
      return;
    }
    const added = await addition.run([
      linkCommand({ from: element.id, to: chosen, kind, id: newId() }),
    ]);
    if (added) {
      setTarget('');
    }
  }

  return (
    <div className="jm-links">
      {links.length === 0 ? (
        <p className="jm-links__empty">No links yet.</p>
      ) : (
        <ul className="jm-links__list" aria-label="Links">
          {links.map(({ link, direction, other, stage }) => {
            const removing = removal.pendingKey === link.id;
            const preposition = direction === 'out' ? 'to' : 'from';
            return (
              <li key={link.id} className="jm-links__item">
                <div className="jm-links__text">
                  <span className="jm-links__what">
                    {`${LINK_KIND_LABELS[link.kind]} ${preposition} ${other.title}`}
                  </span>
                  <span className="jm-links__where">{`Stage: ${stage.name}`}</span>
                </div>
                <Button
                  disabled={busy}
                  aria-label={removing ? undefined : `Remove link ${preposition} ${other.title}`}
                  onClick={() => {
                    void removal.run([unlinkCommand(link.id)], link.id);
                  }}
                >
                  {removing ? 'Saving…' : 'Remove'}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <FormError message={removal.error} />
      <form
        className="jm-links__form"
        aria-label="Add link"
        noValidate
        onSubmit={(event) => {
          void submit(event);
        }}
      >
        <SelectField
          label="Link to"
          value={chosen}
          onChange={(value) => {
            setTarget(value);
            addition.setError(null);
          }}
        >
          <option value="">Choose an element</option>
          {groups.map((group) => (
            <optgroup key={group.stage.id} label={group.stage.name}>
              {group.targets.map((other) => (
                <option key={other.id} value={other.id}>
                  {group.labels[other.id]}
                </option>
              ))}
            </optgroup>
          ))}
        </SelectField>
        <SelectField
          label="Kind"
          value={kind}
          onChange={(value) => {
            setKind(pick(LINK_KINDS, value) ?? 'flow');
            addition.setError(null);
          }}
        >
          {LINK_KINDS.map((option) => (
            <option key={option} value={option}>
              {LINK_KIND_LABELS[option]}
            </option>
          ))}
        </SelectField>
        <FormError message={addition.error} />
        <div>
          <Button type="submit" variant="primary" disabled={busy || chosen === ''}>
            {pendingText(addition, 'save', 'Add link')}
          </Button>
        </div>
      </form>
    </div>
  );
}
