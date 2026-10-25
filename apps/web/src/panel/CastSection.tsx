import { useEffect, useRef, useState } from 'react';
import type { SubmitEvent } from 'react';
import type { CastMember, JourneySnapshot } from '@journeymapper/model';

import { Button, FormError, PanelSection, TextAreaField, TextField } from './controls';
import type { PanelSend } from './types';
import { pendingText, useSubmit } from './use-submit';
import { castFields, castProblems, updateCastMemberCommand } from './visual';
import type { CastFields, CastProblems } from './visual';
import './TouchpointRegistry.css';

// The journey panel's Cast (VISUAL-CONTRACT 5.5): the people who appear in the journey's
// pictures. Each one's name and role can be changed, and under `Advanced` their look, the picture
// kit's appearance fields, as JSON, checked as JSON and for its size before anything is sent.
// Save sends one `updateCastMember` with what changed.

export const CAST_HEADING = 'Cast';

export interface CastSectionProps {
  snapshot: JourneySnapshot;
  send: PanelSend;
  readOnly?: boolean;
}

/** The cast by name, then id, so the list keeps its order whatever the record's. */
function castOrder(snapshot: JourneySnapshot): CastMember[] {
  return Object.values(snapshot.cast ?? {}).toSorted(
    (a, b) => a.name.localeCompare(b.name, 'en-GB') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

export function CastSection({ snapshot, send, readOnly = false }: CastSectionProps) {
  const cast = castOrder(snapshot);
  return (
    <PanelSection title={CAST_HEADING}>
      {cast.length === 0 ? (
        <p className="jm-panel__note">
          No one is in the cast yet. Claude adds the people its pictures need.
        </p>
      ) : (
        <ul className="jm-registry__list" aria-label="The journey's cast">
          {cast.map((member) => (
            <li key={member.id} className="jm-registry__item">
              {readOnly ? (
                <div className="jm-registry__text">
                  <span className="jm-registry__name">{member.name}</span>
                  <span className="jm-registry__meta">{member.role}</span>
                </div>
              ) : (
                <>
                  <p className="jm-registry__name" aria-hidden="true">
                    {member.name}
                  </p>
                  <CastForm member={member} send={send} />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </PanelSection>
  );
}

/**
 * One cast member's name, role and look. The fields follow the member as it changes from outside
 * until a person types in one; after a save they start again from what was stored.
 */
function CastForm({ member, send }: { member: CastMember; send: PanelSend }) {
  const stored = castFields(member);
  const [fields, setFields] = useState<CastFields | null>(null);
  const [problems, setProblems] = useState<CastProblems>({});
  const save = useSubmit(send);
  const form = useRef<HTMLFormElement>(null);
  const advanced = useRef<HTMLDetailsElement>(null);
  const focusProblem = useRef(false);
  const shown = fields ?? stored;
  const command = updateCastMemberCommand(member, shown);

  useEffect(() => {
    if (focusProblem.current) {
      focusProblem.current = false;
      const invalid = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      // A problem with the look opens Advanced, so its field can take the focus.
      if (
        invalid !== null &&
        invalid !== undefined &&
        advanced.current?.contains(invalid) === true
      ) {
        advanced.current.open = true;
      }
      invalid?.focus();
    }
  });

  function change(field: keyof CastFields, value: string): void {
    setFields({ ...shown, [field]: value });
    setProblems((before) => ({ ...before, [field]: undefined }));
    save.setError(null);
  }

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const found = castProblems(shown);
    setProblems(found);
    if (Object.keys(found).length > 0) {
      focusProblem.current = true;
      return;
    }
    // Edits that come back to what is stored have nothing to send.
    if (command === null || (await save.run([command]))) {
      setFields(null);
    }
  }

  return (
    <form
      ref={form}
      className="jm-registry__form"
      aria-label={`Cast member: ${member.name}`}
      noValidate
      onSubmit={(event) => {
        void submit(event);
      }}
    >
      <TextField
        label="Name"
        value={shown.name}
        required
        problem={problems.name}
        onChange={(value) => {
          change('name', value);
        }}
      />
      <TextField
        label="Role"
        value={shown.role}
        required
        problem={problems.role}
        onChange={(value) => {
          change('role', value);
        }}
      />
      <details ref={advanced} className="jm-cast__advanced">
        <summary>Advanced</summary>
        <TextAreaField
          label="Look (JSON)"
          value={shown.look}
          rows={10}
          face="code"
          problem={problems.look}
          hint="The picture kit's appearance fields: skin, hair, glasses, clothes, build, height."
          onChange={(value) => {
            change('look', value);
          }}
        />
      </details>
      <FormError message={save.error} />
      <div className="jm-panel__actions">
        <Button type="submit" disabled={save.pending || fields === null}>
          {pendingText(save, 'save', 'Save')}
        </Button>
        {fields !== null && (
          <Button
            variant="ghost"
            disabled={save.pending}
            onClick={() => {
              setFields(null);
              setProblems({});
              save.setError(null);
            }}
          >
            Reset
          </Button>
        )}
      </div>
    </form>
  );
}
