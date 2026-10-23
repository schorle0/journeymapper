import {
  apply,
  LOCAL_USER,
  MAX_SOURCE_LABEL_LENGTH,
  MAX_SOURCE_SYSTEM_LENGTH,
  MAX_SOURCE_URL_LENGTH,
  SourceSchema,
} from '@journeymapper/model';
import type { Source } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { seedWorkspace } from '../test/seed-state';
import {
  addSourceCommand,
  checkSourceCommand,
  NO_SOURCE_FIELDS,
  removeSourceCommand,
  sourceFields,
  sourceProblems,
  sourceRemoval,
  updateSourceCommand,
} from './sources';
import { elementTitled, idFactory, journeyOf, NOW, rejection, withCommands } from './test-kit';

// The commands and checks behind the element panel's Sources (CONTEXT-CONTRACT 2.2, 2.7), on the
// frailty demo. Every command is also put to the model, so what the panel sends is what it takes.

const state = seedWorkspace();
const journeyId = seedId('journey.frailty');
const { draft } = journeyOf(state, journeyId);
const ready = elementTitled(draft, 'Decide if they are ready to go home');
const ids = idFactory();
const POLICY = ids();
const AGREEMENT = ids();
const NEW_ID = ids();

const policy: Source = {
  id: POLICY,
  label: 'Discharge policy',
  url: 'https://example.org/sharepoint/discharge-policy',
  system: 'SharePoint',
  freshness: { verifiedAt: '2026-10-01T09:00:00.000Z', verifiedBy: LOCAL_USER },
};
const agreement: Source = {
  id: AGREEMENT,
  label: 'Information-sharing agreement',
  freshness: {
    verifiedAt: '2026-05-01T12:00:00.000Z',
    verifiedBy: { kind: 'assistant', client: 'claude-code' },
  },
};
const sourced = journeyOf(
  withCommands(state, journeyId, [
    { type: 'addSource', elementId: ready.id, source: policy },
    { type: 'addSource', elementId: ready.id, source: agreement },
  ]),
  journeyId,
).draft;

/** The line breaks the model's one-line rule refuses, each written as its code. */
const LINE_BREAKS = [0x0a, 0x0d, 0x0b, 0x0c, 0x85, 0x2028, 0x2029].map((code) =>
  String.fromCharCode(code),
);

describe('addSourceCommand', () => {
  it('adds the source at the end, trimmed, checked now by the actor', () => {
    const command = addSourceCommand({
      elementId: ready.id,
      id: NEW_ID,
      fields: {
        label: '  Ward discharge checklist ',
        url: ' C:\\Ward\\checklist.docx ',
        system: ' Shared drive ',
      },
      now: NOW,
      actor: LOCAL_USER,
    });

    expect(command).toStrictEqual({
      type: 'addSource',
      elementId: ready.id,
      source: {
        id: NEW_ID,
        label: 'Ward discharge checklist',
        url: 'C:\\Ward\\checklist.docx',
        system: 'Shared drive',
        freshness: { verifiedAt: NOW, verifiedBy: LOCAL_USER },
      },
    });
    expect(rejection(sourced, [command])).toBeNull();
  });

  it('leaves out a link or system that is empty or only spaces', () => {
    const command = addSourceCommand({
      elementId: ready.id,
      id: NEW_ID,
      fields: { label: 'Checklist', url: '   ', system: '' },
      now: NOW,
      actor: LOCAL_USER,
    });

    expect(command).toStrictEqual({
      type: 'addSource',
      elementId: ready.id,
      source: {
        id: NEW_ID,
        label: 'Checklist',
        freshness: { verifiedAt: NOW, verifiedBy: LOCAL_USER },
      },
    });
    expect(rejection(draft, [command])).toBeNull();
  });
});

describe('updateSourceCommand', () => {
  it('sends only the label when only the label changed', () => {
    expect(
      updateSourceCommand(policy, { ...sourceFields(policy), label: ' Discharge policy v4 ' }),
    ).toStrictEqual({
      type: 'updateSource',
      sourceId: POLICY,
      patch: { label: 'Discharge policy v4' },
    });
  });

  it('sends only the link when only the link changed', () => {
    const command = updateSourceCommand(policy, {
      ...sourceFields(policy),
      url: 'SharePoint > Policies > Discharge',
    });

    expect(command).toStrictEqual({
      type: 'updateSource',
      sourceId: POLICY,
      patch: { url: 'SharePoint > Policies > Discharge' },
    });
    expect(rejection(sourced, command === null ? [] : [command])).toBeNull();
  });

  it('sends only the system when only the system changed', () => {
    expect(
      updateSourceCommand(policy, { ...sourceFields(policy), system: 'Intranet' }),
    ).toStrictEqual({ type: 'updateSource', sourceId: POLICY, patch: { system: 'Intranet' } });
  });

  it('removes an emptied link or system with null, never with ""', () => {
    const command = updateSourceCommand(policy, { label: policy.label, url: ' ', system: '' });

    expect(command).toStrictEqual({
      type: 'updateSource',
      sourceId: POLICY,
      patch: { url: null, system: null },
    });
    expect(rejection(sourced, command === null ? [] : [command])).toBeNull();
  });

  it('adds a link and a system a source didn’t have', () => {
    const command = updateSourceCommand(agreement, {
      label: agreement.label,
      url: 'Shared care record > Governance > Agreement v3',
      system: 'Shared care record',
    });

    expect(command).toStrictEqual({
      type: 'updateSource',
      sourceId: AGREEMENT,
      patch: {
        url: 'Shared care record > Governance > Agreement v3',
        system: 'Shared care record',
      },
    });
    expect(rejection(sourced, command === null ? [] : [command])).toBeNull();
  });

  it('is null when nothing differs, spaces at either end aside', () => {
    expect(updateSourceCommand(policy, sourceFields(policy))).toBeNull();
    expect(
      updateSourceCommand(policy, {
        label: ` ${policy.label} `,
        url: `${policy.url ?? ''} `,
        system: ` ${policy.system ?? ''}`,
      }),
    ).toBeNull();
    expect(
      updateSourceCommand(agreement, { label: agreement.label, url: '', system: ' ' }),
    ).toBeNull();
    // A label stored with spaces around it isn't changed by a form that only shows it.
    const spaced = { ...agreement, label: ' Agreement ' };
    expect(updateSourceCommand(spaced, sourceFields(spaced))).toBeNull();
  });

  it('never changes when the source was checked', () => {
    const command = updateSourceCommand(policy, {
      label: 'A',
      url: 'B',
      system: 'C',
    });

    expect(command).toStrictEqual({
      type: 'updateSource',
      sourceId: POLICY,
      patch: { label: 'A', url: 'B', system: 'C' },
    });
  });
});

describe('checkSourceCommand and removeSourceCommand', () => {
  it('marks a source checked now by the actor, and nothing else', () => {
    const command = checkSourceCommand(AGREEMENT, NOW, LOCAL_USER);

    expect(command).toStrictEqual({
      type: 'updateSource',
      sourceId: AGREEMENT,
      patch: { freshness: { verifiedAt: NOW, verifiedBy: LOCAL_USER } },
    });
    expect(rejection(sourced, [command])).toBeNull();
  });

  it('removes a source by its id', () => {
    const command = removeSourceCommand(POLICY);

    expect(command).toStrictEqual({ type: 'removeSource', sourceId: POLICY });
    expect(rejection(sourced, [command])).toBeNull();
  });

  it('asks before removing in plain words', () => {
    expect(sourceRemoval(policy, ready)).toStrictEqual({
      title: 'Remove "Discharge policy"?',
      message:
        'This removes the source "Discharge policy" from "Decide if they are ready to go home". ' +
        'You can undo this.',
      confirmLabel: 'Remove source',
    });
  });
});

describe('sourceFields', () => {
  it('shows an absent link or system as empty', () => {
    expect(sourceFields(policy)).toStrictEqual({
      label: 'Discharge policy',
      url: 'https://example.org/sharepoint/discharge-policy',
      system: 'SharePoint',
    });
    expect(sourceFields(agreement)).toStrictEqual({
      label: 'Information-sharing agreement',
      url: '',
      system: '',
    });
  });
});

describe('sourceProblems', () => {
  const fine = { label: 'Discharge policy', url: '', system: '' };

  it('finds nothing wrong with a label alone, or with every field at its longest', () => {
    expect(sourceProblems(fine)).toStrictEqual({});
    expect(
      sourceProblems({
        label: 'l'.repeat(MAX_SOURCE_LABEL_LENGTH),
        url: 'u'.repeat(MAX_SOURCE_URL_LENGTH),
        system: 's'.repeat(MAX_SOURCE_SYSTEM_LENGTH),
      }),
    ).toStrictEqual({});
  });

  it('asks for a label when it is empty or only spaces', () => {
    expect(sourceProblems(NO_SOURCE_FIELDS)).toStrictEqual({ label: 'Give the source a label.' });
    expect(sourceProblems({ ...fine, label: '   ' })).toStrictEqual({
      label: 'Give the source a label.',
    });
  });

  it('says how long each field may be, once trimmed', () => {
    expect(
      sourceProblems({
        label: 'l'.repeat(201),
        url: 'u'.repeat(2_001),
        system: 's'.repeat(101),
      }),
    ).toStrictEqual({
      label: 'Keep the label to 200 characters or fewer.',
      url: 'Keep the link or location to 2,000 characters or fewer.',
      system: 'Keep the system to 100 characters or fewer.',
    });
    // Spaces at either end are trimmed before they are counted.
    expect(sourceProblems({ ...fine, label: ` ${'l'.repeat(200)} ` })).toStrictEqual({});
  });

  it.each(LINE_BREAKS.map((text) => [text.charCodeAt(0).toString(16), text]))(
    'keeps the label and system on one line: U+%s',
    (_code, lineBreak) => {
      expect(
        sourceProblems({
          label: `Discharge${lineBreak}policy`,
          url: '',
          system: `Share${lineBreak}Point`,
        }),
      ).toStrictEqual({
        label: 'Keep the label on one line.',
        system: 'Keep the system on one line.',
      });
      // The model refuses the same.
      expect(SourceSchema.shape.label.safeParse(`Discharge${lineBreak}policy`).success).toBe(false);
    },
  );

  it('lets a link or location hold a line break, as the model does', () => {
    const url = `First line${String.fromCharCode(0x2028)}second line`;

    expect(sourceProblems({ ...fine, url })).toStrictEqual({});
    expect(
      rejection(draft, [
        addSourceCommand({
          elementId: ready.id,
          id: NEW_ID,
          fields: { ...fine, url },
          now: NOW,
          actor: LOCAL_USER,
        }),
      ]),
    ).toBeNull();
  });

  it('finds a problem exactly when the model would refuse the source', () => {
    // Text near each limit, with spaces and line breaks of every kind mixed in.
    const char = fc.constantFrom('a', 'b', ' ', ...LINE_BREAKS);
    const text = (max: number) =>
      fc.oneof(
        fc.string({ unit: char, maxLength: 6 }),
        fc
          .tuple(
            fc.string({ unit: char, maxLength: 3 }),
            fc.integer({ min: max - 2, max: max + 2 }),
            fc.string({ unit: char, maxLength: 3 }),
          )
          .map(([before, length, after]) => `${before}${'x'.repeat(length)}${after}`),
      );
    fc.assert(
      fc.property(
        text(MAX_SOURCE_LABEL_LENGTH),
        text(MAX_SOURCE_URL_LENGTH),
        text(MAX_SOURCE_SYSTEM_LENGTH),
        (label, url, system) => {
          const fields = { label, url, system };
          const command = addSourceCommand({
            elementId: ready.id,
            id: NEW_ID,
            fields,
            now: NOW,
            actor: LOCAL_USER,
          });
          const accepted = apply(draft, command, LOCAL_USER).ok;
          expect(Object.keys(sourceProblems(fields)).length === 0).toBe(accepted);
        },
      ),
      { numRuns: 400 },
    );
  });
});
