import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { applyAll, encodeUlid, LOCAL_USER } from '@journeymapper/model';
import type { Command, Source, WorkspaceState } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import { formatDate } from '../format';
import { seedWorkspace } from '../test/seed-state';
import { SidePanel } from './SidePanel';
import type { PanelSendResult, SidePanelProps } from './SidePanel';
import {
  elementEntity,
  elementTitled,
  idFactory,
  journeyOf,
  modelSend,
  NOW,
  panelProps,
  pendingSend,
  recordingSend,
  rejection,
  removeSourcesCommands,
  renderPanel,
  withCommands,
} from './test-kit';

// The element panel's Sources (CONTEXT-CONTRACT 2.7) on the frailty demo, with three sources on
// "Decide if they are ready to go home": a web link in SharePoint, a location that isn't a web
// address (unchecked for 91 days, so stale), and a bare label checked exactly 90 days ago (not
// stale). The seed gives that step, and "Decide how urgent it is", a source each, so the tests take
// those off first and start from steps that have none. Every command sent is put to the model as
// well.

const MS_PER_DAY = 86_400_000;
const daysBeforeNow = (days: number) => new Date(Date.parse(NOW) - days * MS_PER_DAY).toISOString();

const seeded = seedWorkspace();
const journeyId = seedId('journey.frailty');
const ready = elementTitled(
  journeyOf(seeded, journeyId).draft,
  'Decide if they are ready to go home',
);
const plain = elementTitled(journeyOf(seeded, journeyId).draft, 'Decide how urgent it is');
/** The sources' own ids: valid ULIDs that no id the panel's `newId` gives can be. */
function sourceId(n: number): string {
  const random = new Uint8Array(10);
  random[9] = n;
  return encodeUlid(5_000, random);
}

const policy: Source = {
  id: sourceId(1),
  label: 'Discharge policy',
  url: 'https://example.org/sharepoint/discharge-policy',
  system: 'SharePoint',
  freshness: { verifiedAt: '2026-10-07T09:00:00.000Z', verifiedBy: LOCAL_USER },
};
const agreement: Source = {
  id: sourceId(2),
  label: 'Information-sharing agreement',
  url: 'Shared care record > Governance > Agreement v3',
  freshness: {
    verifiedAt: daysBeforeNow(91),
    verifiedBy: { kind: 'assistant', client: 'claude-code' },
  },
};
const medicines: Source = {
  id: sourceId(3),
  label: 'Medicines reconciliation procedure',
  freshness: { verifiedAt: daysBeforeNow(90), verifiedBy: LOCAL_USER },
};
const SOURCES = [policy, agreement, medicines];

/** The seed with no source on either of the two steps the tests use. */
const cleared = withCommands(seeded, journeyId, [
  ...removeSourcesCommands(journeyOf(seeded, journeyId).draft, ready.id),
  ...removeSourcesCommands(journeyOf(seeded, journeyId).draft, plain.id),
]);
const state = withCommands(
  cleared,
  journeyId,
  SOURCES.map((source) => ({ type: 'addSource', elementId: ready.id, source })),
);
const draft = journeyOf(state, journeyId).draft;
/** A fresh id the panel's `newId` gives first, and that no source has. */
const NEW_ID = idFactory()();

// --- Queries -----------------------------------------------------------------------------------

const section = () => screen.getByRole('region', { name: 'Sources' });
const items = () => within(section()).queryAllByRole('listitem');
const names = () =>
  items().map((item) => item.querySelector('.jm-source__name')?.textContent ?? '(a form)');
const button = (name: string) => screen.getByRole('button', { name });
const checkButton = (source: Source) => button(`Mark as checked: ${source.label}`);
/** The source's `···` menu, which holds Edit and Remove (VISUAL-CONTRACT 5.5). */
const moreButton = (source: Source) => button(`More for ${source.label}`);
/** Opens the source's `···` menu and chooses Edit or Remove in it. */
async function choose(
  user: ReturnType<typeof userEvent.setup>,
  source: Source,
  action: 'Edit' | 'Remove',
): Promise<void> {
  await user.click(moreButton(source));
  await user.click(screen.getByRole('menuitem', { name: `${action}: ${source.label}` }));
}
const addButton = () => button('Add source');
const form = (name: 'Add source' | 'Edit source') => screen.getByRole('form', { name });
const field = (formName: 'Add source' | 'Edit source', label: string) =>
  within(form(formName)).getByRole('textbox', { name: label });
const dialog = () => screen.getByRole('dialog');
const headings = () =>
  screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);

function itemOf(source: Source): HTMLElement {
  const found = items().find((item) => item.getAttribute('data-source-id') === source.id);
  if (found === undefined) throw new Error(`Expected the source "${source.label}" to be listed.`);
  return found;
}

function selected(overrides: Partial<SidePanelProps> = {}) {
  return renderPanel(state, journeyId, { selection: elementEntity(ready), ...overrides });
}

async function replaceText(
  user: ReturnType<typeof userEvent.setup>,
  input: HTMLElement,
  text: string,
): Promise<void> {
  await user.clear(input);
  if (text !== '') {
    await user.type(input, text);
  }
}

// --- A panel that keeps its own journey, with undo and redo ------------------------------------

interface Entry {
  commands: Command[];
  inverse: Command[];
}

/**
 * The panel over a workspace it keeps, as the shell keeps the store's: each send applies its
 * commands (refusing what the model refuses) and the new state reaches the panel before the send
 * resolves, as the store's does. Undo applies the inverse of the last send and redo applies it
 * again, as the server's log does.
 */
function renderWithHistory(initial: WorkspaceState, overrides: Partial<SidePanelProps> = {}) {
  const sent: Command[][] = [];
  const done: Entry[] = [];
  const undone: Entry[] = [];
  let current = initial;
  let setWorkspace: (next: WorkspaceState) => void = () => undefined;

  function write(commands: Command[]): Command[] | string {
    const result = applyAll(journeyOf(current, journeyId).draft, commands, LOCAL_USER);
    if (!result.ok) {
      return result.error.message;
    }
    current = withCommands(current, journeyId, commands);
    setWorkspace(current);
    return result.inverse;
  }

  function Harness() {
    const [workspace, setState] = useState(initial);
    setWorkspace = setState;
    const send = (commands: Command[]): Promise<PanelSendResult> => {
      sent.push(commands);
      const inverse = write(commands);
      if (typeof inverse === 'string') {
        return Promise.resolve({ ok: false, message: inverse });
      }
      done.push({ commands, inverse });
      undone.length = 0;
      return Promise.resolve({ ok: true });
    };
    return (
      <SidePanel
        {...panelProps(workspace, journeyId, {
          selection: elementEntity(ready),
          newId: idFactory(),
          ...overrides,
          send,
        })}
      />
    );
  }

  render(<Harness />);
  return {
    sent,
    undo: () => {
      const entry = done.pop();
      if (entry === undefined) throw new Error('Nothing to undo.');
      act(() => {
        write(entry.inverse);
      });
      undone.push(entry);
    },
    redo: () => {
      const entry = undone.pop();
      if (entry === undefined) throw new Error('Nothing to redo.');
      act(() => {
        write(entry.commands);
      });
      done.push(entry);
    },
  };
}

// --- What it shows -----------------------------------------------------------------------------

describe('SourceEditor: what it shows', () => {
  it('sits under the element’s fields and M8’s sections, before Freshness', () => {
    selected();

    // Not a person step, so no Feeling (VISUAL-CONTRACT 5.5).
    expect(headings().slice(0, 5)).toStrictEqual([
      'Picture',
      'Status',
      'Touchpoints',
      'Sources',
      'Freshness',
    ]);
    const editForm = screen.getByRole('form', { name: 'Edit element' });
    expect(
      editForm.compareDocumentPosition(section()) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('lists each source in order: its label, link or location, system and when it was checked', () => {
    selected();

    expect(within(section()).getByRole('list', { name: 'Sources' })).toBeInTheDocument();
    expect(names()).toStrictEqual([
      'Discharge policy',
      'Information-sharing agreement Shared care record > Governance > Agreement v3',
      'Medicines reconciliation procedure',
    ]);
    const link = within(itemOf(policy)).getByRole('link', { name: 'Discharge policy' });
    expect(link).toHaveAttribute('href', policy.url);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(within(itemOf(policy)).getByText('SharePoint')).toBeInTheDocument();
    expect(
      within(itemOf(policy)).getByText(`Checked ${formatDate(policy.freshness.verifiedAt)}`),
    ).toBeInTheDocument();
    // A location that isn't a web address is text, never a link.
    expect(within(itemOf(agreement)).queryByRole('link')).not.toBeInTheDocument();
    expect(within(itemOf(medicines)).queryByRole('link')).not.toBeInTheDocument();
  });

  it('flags the source unchecked for 91 days, with an element’s words, and not the one at 90', () => {
    selected();

    expect(within(itemOf(agreement)).getByText('Not verified for 90 days')).toBeInTheDocument();
    expect(itemOf(agreement).querySelector('.jm-freshness')).toHaveClass('jm-freshness--stale');
    expect(within(itemOf(medicines)).queryByText('Not verified for 90 days')).toBeNull();
    expect(itemOf(medicines).querySelector('.jm-freshness')).not.toHaveClass('jm-freshness--stale');
    expect(within(section()).getAllByText('Not verified for 90 days')).toHaveLength(1);
  });

  it('names each button and menu item with the source it acts on', async () => {
    const user = userEvent.setup();
    selected();

    for (const source of SOURCES) {
      const actions = within(itemOf(source))
        .getAllByRole('button')
        .map((item) => item.getAttribute('aria-label'));
      // Mark as checked, and the `···` menu with Edit and Remove in it, as round 4 has them.
      expect(actions).toStrictEqual([
        `Mark as checked: ${source.label}`,
        `More for ${source.label}`,
      ]);
      expect(moreButton(source)).toHaveAttribute('aria-haspopup', 'menu');
      await user.click(moreButton(source));
      const menu = within(itemOf(source)).getByRole('menu');
      expect(menu).toHaveAccessibleName(`More for ${source.label}`);
      expect(
        within(menu)
          .getAllByRole('menuitem')
          .map((item) => item.getAttribute('aria-label')),
      ).toStrictEqual([`Edit: ${source.label}`, `Remove: ${source.label}`]);
      await user.keyboard('{Escape}');
      expect(moreButton(source)).toHaveFocus();
    }
  });

  it('says there are none, and offers Add source, for an element with no sources', () => {
    renderPanel(state, journeyId, { selection: elementEntity(plain) });

    expect(within(section()).getByText('No sources yet.')).toBeInTheDocument();
    expect(within(section()).queryByRole('list')).not.toBeInTheDocument();
    expect(within(section()).getByRole('button', { name: 'Add source' })).toBeEnabled();
  });
});

// --- Mark as checked ---------------------------------------------------------------------------

describe('SourceEditor: Mark as checked', () => {
  it('sends one updateSource with freshness now, by the local user, and nothing else', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    selected({ send });

    await user.click(checkButton(agreement));

    expect(calls).toStrictEqual([
      [
        {
          type: 'updateSource',
          sourceId: agreement.id,
          patch: { freshness: { verifiedAt: NOW, verifiedBy: LOCAL_USER } },
        },
      ],
    ]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
    expect(checkButton(agreement)).toHaveFocus();
  });

  it('marks it checked today once the change arrives, so it is no longer stale', async () => {
    const user = userEvent.setup();
    renderWithHistory(state);

    await user.click(checkButton(agreement));

    expect(within(itemOf(agreement)).getByText(`Checked ${formatDate(NOW)}`)).toBeInTheDocument();
    expect(within(itemOf(agreement)).queryByText('Not verified for 90 days')).toBeNull();
    expect(checkButton(agreement)).toHaveFocus();
  });

  it('disables every button and says "Saving…" on the one pressed while it waits', async () => {
    const user = userEvent.setup();
    const pending = pendingSend();
    selected({ send: pending.send });

    await user.click(checkButton(policy));

    const saving = within(itemOf(policy)).getByRole('button', { name: 'Saving…' });
    expect(saving).toBeDisabled();
    // Every source's buttons; Add source only opens a form, whose own button waits.
    for (const item of within(within(section()).getByRole('list')).getAllByRole('button')) {
      expect(item).toBeDisabled();
    }
    expect(addButton()).toBeEnabled();
    // A press on a disabled button sends nothing more.
    await user.click(saving);
    expect(pending.calls).toHaveLength(1);

    await act(async () => {
      pending.release();
      await Promise.resolve();
    });
    expect(checkButton(policy)).toBeEnabled();
  });

  it('shows a failure under the list and takes the focus back to the button', async () => {
    const user = userEvent.setup();
    const pending = pendingSend();
    selected({ send: pending.send });

    await user.click(checkButton(policy));
    // Where a browser leaves the focus when the focused button is disabled.
    act(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    await act(async () => {
      pending.release({ ok: false, message: 'There is no source with that id.' });
      await Promise.resolve();
    });

    const alert = within(section()).getByRole('alert');
    expect(alert).toHaveTextContent('There is no source with that id.');
    expect(within(section()).getByRole('list')).not.toContainElement(alert);
    expect(checkButton(policy)).toHaveFocus();
  });
});

// --- Edit --------------------------------------------------------------------------------------

describe('SourceEditor: Edit', () => {
  it('opens a form in the source’s place with its values, the label focused', async () => {
    const user = userEvent.setup();
    selected();

    await choose(user, policy, 'Edit');

    expect(itemOf(policy)).toContainElement(form('Edit source'));
    expect(field('Edit source', 'Label')).toHaveValue('Discharge policy');
    expect(field('Edit source', 'Label')).toBeRequired();
    expect(field('Edit source', 'Label')).toHaveFocus();
    expect(field('Edit source', 'Link or location')).toHaveValue(policy.url);
    expect(field('Edit source', 'System')).toHaveValue('SharePoint');
    expect(names()).toStrictEqual([
      '(a form)',
      'Information-sharing agreement Shared care record > Governance > Agreement v3',
      'Medicines reconciliation procedure',
    ]);
    expect(within(form('Edit source')).getByRole('button', { name: 'Save source' })).toBeEnabled();
  });

  it.each([
    ['the label', 'Label', '  Discharge policy v4 ', { label: 'Discharge policy v4' }],
    [
      'the link',
      'Link or location',
      'SharePoint > Policies > Discharge',
      { url: 'SharePoint > Policies > Discharge' },
    ],
    ['the system', 'System', 'Intranet', { system: 'Intranet' }],
    ['the link, emptied', 'Link or location', '', { url: null }],
    ['the system, emptied', 'System', '  ', { system: null }],
  ])(
    'sends only %s, then closes with the focus on its ··· menu',
    async (_what, label, text, patch) => {
      const user = userEvent.setup();
      const { send, calls } = recordingSend();
      selected({ send });

      await choose(user, policy, 'Edit');
      await replaceText(user, field('Edit source', label), text);
      await user.click(button('Save source'));

      expect(calls).toStrictEqual([[{ type: 'updateSource', sourceId: policy.id, patch }]]);
      expect(rejection(draft, calls[0] ?? [])).toBeNull();
      expect(screen.queryByRole('form', { name: 'Edit source' })).not.toBeInTheDocument();
      expect(moreButton(policy)).toHaveFocus();
    },
  );

  it('sends every field that changed in one command, and shows the edit once it arrives', async () => {
    const user = userEvent.setup();
    const { sent } = renderWithHistory(state);

    await choose(user, agreement, 'Edit');
    await replaceText(user, field('Edit source', 'Label'), 'Sharing agreement');
    await replaceText(user, field('Edit source', 'Link or location'), 'https://example.org/isa');
    await replaceText(user, field('Edit source', 'System'), 'Shared care record');
    await user.keyboard('{Enter}');

    expect(sent).toStrictEqual([
      [
        {
          type: 'updateSource',
          sourceId: agreement.id,
          patch: {
            label: 'Sharing agreement',
            url: 'https://example.org/isa',
            system: 'Shared care record',
          },
        },
      ],
    ]);
    const link = within(itemOf(agreement)).getByRole('link', { name: 'Sharing agreement' });
    expect(link).toHaveAttribute('href', 'https://example.org/isa');
    // An edit isn't a check: it is still stale.
    expect(within(itemOf(agreement)).getByText('Not verified for 90 days')).toBeInTheDocument();
    expect(moreButton({ ...agreement, label: 'Sharing agreement' })).toHaveFocus();
  });

  it('sends nothing when nothing changed, and closes', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    selected({ send });

    await choose(user, medicines, 'Edit');
    await user.type(field('Edit source', 'Label'), '  ');
    await user.click(button('Save source'));

    expect(calls).toStrictEqual([]);
    expect(screen.queryByRole('form', { name: 'Edit source' })).not.toBeInTheDocument();
    expect(moreButton(medicines)).toHaveFocus();
  });

  it('closes with Cancel or Esc, sending nothing, with the focus back on its ··· menu', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    selected({ send });

    await choose(user, policy, 'Edit');
    await user.type(field('Edit source', 'Label'), ' changed');
    await user.click(button('Cancel'));
    expect(screen.queryByRole('form', { name: 'Edit source' })).not.toBeInTheDocument();
    expect(moreButton(policy)).toHaveFocus();

    await choose(user, policy, 'Edit');
    expect(field('Edit source', 'Label')).toHaveValue('Discharge policy');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('form', { name: 'Edit source' })).not.toBeInTheDocument();
    expect(moreButton(policy)).toHaveFocus();
    expect(calls).toStrictEqual([]);
  });

  it('says what is wrong under each field before sending anything, the first one focused', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    selected({ send });

    await choose(user, policy, 'Edit');
    await user.clear(field('Edit source', 'Label'));
    fireEvent.change(field('Edit source', 'System'), { target: { value: 's'.repeat(101) } });
    await user.click(button('Save source'));

    expect(calls).toStrictEqual([]);
    const label = field('Edit source', 'Label');
    expect(label).toHaveAttribute('aria-invalid', 'true');
    expect(label).toHaveAccessibleDescription('Give the source a label.');
    expect(label).toHaveFocus();
    expect(field('Edit source', 'System')).toHaveAccessibleDescription(
      'Keep the system to 100 characters or fewer.',
    );
    expect(field('Edit source', 'Link or location')).not.toHaveAttribute('aria-invalid');

    // Typing in a field clears its own problem, and only its own.
    await user.type(label, 'Policy');
    expect(label).not.toHaveAttribute('aria-invalid');
    expect(field('Edit source', 'System')).toHaveAttribute('aria-invalid', 'true');
  });

  it('keeps the label on one line', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    selected({ send });

    await choose(user, policy, 'Edit');
    fireEvent.change(field('Edit source', 'Label'), {
      target: { value: `Discharge${String.fromCharCode(0x2028)}policy` },
    });
    await user.click(button('Save source'));

    expect(calls).toStrictEqual([]);
    expect(field('Edit source', 'Label')).toHaveAccessibleDescription(
      'Keep the label on one line.',
    );
  });

  it('shows the server’s message in the form and keeps what was typed', async () => {
    const user = userEvent.setup();
    const { send } = recordingSend({ ok: false, message: 'There is no source with that id.' });
    selected({ send });

    await choose(user, policy, 'Edit');
    await replaceText(user, field('Edit source', 'Label'), 'Discharge policy v4');
    await user.click(button('Save source'));

    const alert = within(form('Edit source')).getByRole('alert');
    expect(alert).toHaveTextContent('There is no source with that id.');
    expect(field('Edit source', 'Label')).toHaveValue('Discharge policy v4');
    expect(button('Save source')).toBeEnabled();
    expect(button('Save source')).toHaveFocus();
  });

  it('disables Save source and says "Saving…" while the edit is on its way', async () => {
    const user = userEvent.setup();
    const pending = pendingSend();
    selected({ send: pending.send });

    await choose(user, policy, 'Edit');
    await replaceText(user, field('Edit source', 'Label'), 'Discharge policy v4');
    await user.click(button('Save source'));

    expect(within(form('Edit source')).getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(within(form('Edit source')).getByRole('button', { name: 'Cancel' })).toBeDisabled();
    fireEvent.submit(form('Edit source'));
    expect(pending.calls).toHaveLength(1);
    await act(async () => {
      pending.release();
      await Promise.resolve();
    });
  });
});

// --- Remove ------------------------------------------------------------------------------------

describe('SourceEditor: Remove', () => {
  it('asks first, in the confirmation dialog, with the focus on Cancel', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    selected({ send });

    await choose(user, agreement, 'Remove');

    expect(dialog()).toHaveAccessibleName('Remove "Information-sharing agreement"?');
    expect(dialog()).toHaveAccessibleDescription(
      'This removes the source "Information-sharing agreement" from ' +
        '"Decide if they are ready to go home". You can undo this.',
    );
    expect(within(dialog()).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(within(dialog()).getByRole('button', { name: 'Remove source' })).toBeEnabled();
    expect(calls).toStrictEqual([]);
  });

  it('sends nothing on Cancel or Esc, and gives the focus back to its ··· menu', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    selected({ send });

    await choose(user, agreement, 'Remove');
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(moreButton(agreement)).toHaveFocus();

    await choose(user, agreement, 'Remove');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(moreButton(agreement)).toHaveFocus();
    expect(calls).toStrictEqual([]);
    expect(names()).toHaveLength(3);
  });

  it('removes it with one removeSource once confirmed', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    selected({ send });

    await choose(user, agreement, 'Remove');
    await user.click(within(dialog()).getByRole('button', { name: 'Remove source' }));

    expect(calls).toStrictEqual([[{ type: 'removeSource', sourceId: agreement.id }]]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('puts the focus on the ··· menu of the source that took its place once it has gone', async () => {
    const user = userEvent.setup();
    renderWithHistory(state);

    await choose(user, agreement, 'Remove');
    await user.click(within(dialog()).getByRole('button', { name: 'Remove source' }));

    expect(names()).toStrictEqual(['Discharge policy', 'Medicines reconciliation procedure']);
    expect(moreButton(medicines)).toHaveFocus();

    // The last one: the one before it takes the focus.
    await choose(user, medicines, 'Remove');
    await user.click(within(dialog()).getByRole('button', { name: 'Remove source' }));
    expect(moreButton(policy)).toHaveFocus();

    // None left: Add source.
    await choose(user, policy, 'Remove');
    await user.click(within(dialog()).getByRole('button', { name: 'Remove source' }));
    expect(within(section()).getByText('No sources yet.')).toBeInTheDocument();
    expect(addButton()).toHaveFocus();
  });

  it('keeps the source, shows why under the list and focuses its ··· menu when refused', async () => {
    const user = userEvent.setup();
    const { send } = recordingSend({ ok: false, message: 'There is no source with that id.' });
    selected({ send });

    await choose(user, policy, 'Remove');
    await user.click(within(dialog()).getByRole('button', { name: 'Remove source' }));

    expect(within(section()).getByRole('alert')).toHaveTextContent(
      'There is no source with that id.',
    );
    expect(names()).toHaveLength(3);
    expect(moreButton(policy)).toHaveFocus();
  });
});

// --- Add source --------------------------------------------------------------------------------

describe('SourceEditor: Add source', () => {
  it('opens a small form with the label focused, and closes with Cancel or Esc', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    selected({ send });

    await user.click(addButton());
    const add = form('Add source');
    expect(
      within(add)
        .getAllByRole('textbox')
        .map((input) => (input as HTMLInputElement).labels?.[0]?.textContent),
    ).toStrictEqual(['Label', 'Link or location', 'System']);
    expect(field('Add source', 'Label')).toHaveFocus();
    expect(field('Add source', 'Label')).toBeRequired();
    expect(field('Add source', 'Link or location')).not.toBeRequired();

    await user.click(within(add).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('form', { name: 'Add source' })).not.toBeInTheDocument();
    expect(addButton()).toHaveFocus();

    await user.click(addButton());
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('form', { name: 'Add source' })).not.toBeInTheDocument();
    expect(addButton()).toHaveFocus();
    expect(calls).toStrictEqual([]);
  });

  it('adds it at the end with a new id, trimmed, checked now by the local user', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    selected({ send, newId: idFactory() });

    await user.click(addButton());
    await user.type(field('Add source', 'Label'), '  Ward discharge checklist ');
    await user.type(field('Add source', 'Link or location'), ' C:\\Ward\\checklist.docx');
    await user.type(field('Add source', 'System'), 'Shared drive ');
    await user.click(within(form('Add source')).getByRole('button', { name: 'Add source' }));

    expect(calls).toStrictEqual([
      [
        {
          type: 'addSource',
          elementId: ready.id,
          source: {
            id: NEW_ID,
            label: 'Ward discharge checklist',
            url: 'C:\\Ward\\checklist.docx',
            system: 'Shared drive',
            freshness: { verifiedAt: NOW, verifiedBy: LOCAL_USER },
          },
        },
      ],
    ]);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
    expect(screen.queryByRole('form', { name: 'Add source' })).not.toBeInTheDocument();
    expect(addButton()).toHaveFocus();
  });

  it('leaves out a blank link and system, and lists the source once it arrives', async () => {
    const user = userEvent.setup();
    const { sent } = renderWithHistory(state);

    await user.click(addButton());
    await user.type(field('Add source', 'Label'), 'Ward checklist');
    await user.type(field('Add source', 'System'), '   ');
    await user.keyboard('{Enter}');

    expect(sent).toStrictEqual([
      [
        {
          type: 'addSource',
          elementId: ready.id,
          source: {
            id: NEW_ID,
            label: 'Ward checklist',
            freshness: { verifiedAt: NOW, verifiedBy: LOCAL_USER },
          },
        },
      ],
    ]);
    expect(names().at(-1)).toBe('Ward checklist');
    expect(addButton()).toHaveFocus();
  });

  it('asks for a label, sending nothing, and keeps the form', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    selected({ send });

    await user.click(addButton());
    await user.type(field('Add source', 'Label'), '   ');
    await user.click(within(form('Add source')).getByRole('button', { name: 'Add source' }));

    expect(calls).toStrictEqual([]);
    const label = field('Add source', 'Label');
    expect(label).toHaveAttribute('aria-invalid', 'true');
    expect(label).toHaveAccessibleDescription('Give the source a label.');
    expect(label).toHaveFocus();
    expect(within(form('Add source')).getByText('Give the source a label.')).toBeInTheDocument();
  });

  it.each([
    ['Label', 'l'.repeat(201), 'Keep the label to 200 characters or fewer.'],
    [
      'Link or location',
      'u'.repeat(2_001),
      'Keep the link or location to 2,000 characters or fewer.',
    ],
    ['System', 's'.repeat(101), 'Keep the system to 100 characters or fewer.'],
    ['Label', `Ward${String.fromCharCode(0x2029)}checklist`, 'Keep the label on one line.'],
    ['System', `Share${String.fromCharCode(0x0b)}Point`, 'Keep the system on one line.'],
  ])('says what is wrong with the %s before sending: "%s"', async (label, value, message) => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    selected({ send });

    await user.click(addButton());
    if (label !== 'Label') {
      await user.type(field('Add source', 'Label'), 'Ward checklist');
    }
    fireEvent.change(field('Add source', label), { target: { value } });
    await user.click(within(form('Add source')).getByRole('button', { name: 'Add source' }));

    expect(calls).toStrictEqual([]);
    expect(field('Add source', label)).toHaveAccessibleDescription(message);
    expect(field('Add source', label)).toHaveFocus();
  });

  it('accepts every field at its longest', async () => {
    const user = userEvent.setup();
    const { send, calls } = recordingSend();
    selected({ send });

    await user.click(addButton());
    fireEvent.change(field('Add source', 'Label'), { target: { value: 'l'.repeat(200) } });
    fireEvent.change(field('Add source', 'Link or location'), {
      target: { value: 'u'.repeat(2_000) },
    });
    fireEvent.change(field('Add source', 'System'), { target: { value: 's'.repeat(100) } });
    await user.click(within(form('Add source')).getByRole('button', { name: 'Add source' }));

    expect(calls).toHaveLength(1);
    expect(rejection(draft, calls[0] ?? [])).toBeNull();
  });

  it('shows the model’s message in the form and keeps what was typed', async () => {
    const user = userEvent.setup();
    const { send } = modelSend(draft);
    // An id a source already has: the model refuses it.
    selected({ send, newId: () => policy.id });

    await user.click(addButton());
    await user.type(field('Add source', 'Label'), 'Ward checklist');
    await user.click(within(form('Add source')).getByRole('button', { name: 'Add source' }));

    const alert = within(form('Add source')).getByRole('alert');
    expect(alert).toHaveTextContent(/already used/);
    expect(field('Add source', 'Label')).toHaveValue('Ward checklist');
    expect(within(form('Add source')).getByRole('button', { name: 'Add source' })).toHaveFocus();
  });

  it('disables its buttons and says "Saving…" while the source is on its way', async () => {
    const user = userEvent.setup();
    const pending = pendingSend();
    selected({ send: pending.send });

    await user.click(addButton());
    await user.type(field('Add source', 'Label'), 'Ward checklist');
    await user.click(within(form('Add source')).getByRole('button', { name: 'Add source' }));

    expect(within(form('Add source')).getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(within(form('Add source')).getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(checkButton(policy)).toBeDisabled();
    // Esc doesn't call it off either.
    await user.keyboard('{Escape}');
    expect(form('Add source')).toBeInTheDocument();
    await act(async () => {
      pending.release();
      await Promise.resolve();
    });
    expect(screen.queryByRole('form', { name: 'Add source' })).not.toBeInTheDocument();
  });
});

// --- Undo and redo -----------------------------------------------------------------------------

describe('SourceEditor: undo and redo', () => {
  it('adding: one command, undone and redone', async () => {
    const user = userEvent.setup();
    const history = renderWithHistory(state);

    await user.click(addButton());
    await user.type(field('Add source', 'Label'), 'Ward checklist');
    await user.keyboard('{Enter}');
    expect(history.sent).toHaveLength(1);
    expect(history.sent[0]).toHaveLength(1);
    expect(names()).toHaveLength(4);

    history.undo();
    expect(names()).toStrictEqual([
      'Discharge policy',
      'Information-sharing agreement Shared care record > Governance > Agreement v3',
      'Medicines reconciliation procedure',
    ]);

    history.redo();
    expect(names().at(-1)).toBe('Ward checklist');
  });

  it('editing: the old label, link and system come back, and go again', async () => {
    const user = userEvent.setup();
    const history = renderWithHistory(state);

    await choose(user, policy, 'Edit');
    await replaceText(user, field('Edit source', 'Label'), 'Policy v4');
    await replaceText(user, field('Edit source', 'Link or location'), '');
    await replaceText(user, field('Edit source', 'System'), '');
    await user.click(button('Save source'));
    expect(history.sent).toHaveLength(1);
    expect(names()[0]).toBe('Policy v4');
    expect(within(itemOf(policy)).queryByRole('link')).not.toBeInTheDocument();

    history.undo();
    expect(within(itemOf(policy)).getByRole('link', { name: 'Discharge policy' })).toHaveAttribute(
      'href',
      policy.url,
    );
    expect(within(itemOf(policy)).getByText('SharePoint')).toBeInTheDocument();

    history.redo();
    expect(names()[0]).toBe('Policy v4');
    expect(within(itemOf(policy)).queryByText('SharePoint')).not.toBeInTheDocument();
  });

  it('checking: stale again on undo, checked again on redo', async () => {
    const user = userEvent.setup();
    const history = renderWithHistory(state);

    await user.click(checkButton(agreement));
    expect(within(itemOf(agreement)).queryByText('Not verified for 90 days')).toBeNull();

    history.undo();
    expect(within(itemOf(agreement)).getByText('Not verified for 90 days')).toBeInTheDocument();
    expect(
      within(itemOf(agreement)).getByText(`Checked ${formatDate(agreement.freshness.verifiedAt)}`),
    ).toBeInTheDocument();

    history.redo();
    expect(within(itemOf(agreement)).queryByText('Not verified for 90 days')).toBeNull();
  });

  it('removing: back in its own place on undo, gone again on redo', async () => {
    const user = userEvent.setup();
    const history = renderWithHistory(state);

    await choose(user, agreement, 'Remove');
    await user.click(within(dialog()).getByRole('button', { name: 'Remove source' }));
    expect(names()).toHaveLength(2);

    history.undo();
    expect(names()).toStrictEqual([
      'Discharge policy',
      'Information-sharing agreement Shared care record > Governance > Agreement v3',
      'Medicines reconciliation procedure',
    ]);

    history.redo();
    expect(names()).toStrictEqual(['Discharge policy', 'Medicines reconciliation procedure']);
  });

  it('removing the only source: the section says none, and undo brings it back', async () => {
    const user = userEvent.setup();
    const single = withCommands(cleared, journeyId, [
      { type: 'addSource', elementId: plain.id, source: medicines },
    ]);
    const history = renderWithHistory(single, { selection: elementEntity(plain) });

    await choose(user, medicines, 'Remove');
    await user.click(within(dialog()).getByRole('button', { name: 'Remove source' }));
    expect(within(section()).getByText('No sources yet.')).toBeInTheDocument();

    history.undo();
    expect(names()).toStrictEqual(['Medicines reconciliation procedure']);
  });
});

// --- The keyboard ------------------------------------------------------------------------------

describe('SourceEditor: the keyboard alone', () => {
  it('adds, checks, edits and removes a source', async () => {
    const user = userEvent.setup();
    const { sent } = renderWithHistory(state);
    act(() => {
      addButton().focus();
    });

    // Add: Enter opens the form, Tab moves between its fields, Enter sends it.
    await user.keyboard('{Enter}');
    await user.keyboard('Ward checklist');
    await user.tab();
    await user.keyboard('https://example.org/checklist');
    await user.tab();
    await user.keyboard('Intranet{Enter}');
    expect(addButton()).toHaveFocus();
    expect(names().at(-1)).toBe('Ward checklist');

    // Back from Add source: Shift+Tab reaches the new source's ··· menu, then Mark as checked.
    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'More for Ward checklist' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'Mark as checked: Ward checklist' })).toHaveFocus();
    await user.keyboard(' ');
    expect(sent).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Mark as checked: Ward checklist' })).toHaveFocus();

    // Edit: Enter opens the menu on Edit, Enter opens the form with the label focused, and Enter
    // in a field saves.
    await user.tab();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('menuitem', { name: 'Edit: Ward checklist' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(field('Edit source', 'Label')).toHaveFocus();
    await user.keyboard(' v2{Enter}');
    expect(screen.getByRole('button', { name: 'More for Ward checklist v2' })).toHaveFocus();

    // Remove: Down opens the menu, Down again reaches Remove, Enter asks, Tab reaches the
    // dialog's Remove source, Enter removes.
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Edit: Ward checklist v2' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Remove: Ward checklist v2' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(within(dialog()).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.tab();
    expect(within(dialog()).getByRole('button', { name: 'Remove source' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(names()).toHaveLength(3);
    // It was the last source: the focus goes to the ··· menu of the one before it.
    expect(moreButton(medicines)).toHaveFocus();
    expect(sent.map((commands) => commands.map((command) => command.type))).toStrictEqual([
      ['addSource'],
      ['updateSource'],
      ['updateSource'],
      ['removeSource'],
    ]);
  });
});
