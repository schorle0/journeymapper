import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ExportMenu } from './ExportMenu';
import type { ExportMenuProps } from './ExportMenu';

// The Export menu on its own (PACKAGING-CONTRACT 3.5, B82): a disclosure, not an ARIA menu. A
// button `Export` with aria-expanded and aria-controls opens a panel of plain buttons just after
// it, so Tab goes through them. Choosing an item closes the panel, runs it and puts focus back on
// the button; Esc, a press outside and Tab past the last item close it. What the items do in the
// app, and the files they save, are in ExportInApp.test.tsx.

const SVG = 'Export as SVG';
const PNG = 'Export as PNG';
const MERMAID = 'Export as Mermaid';
const BACKUP = 'Back up everything (JSON)';
const ALL_ITEMS = [SVG, PNG, MERMAID, BACKUP];

function setup(props: Partial<ExportMenuProps> = {}) {
  const onExport = vi.fn<ExportMenuProps['onExport']>();
  const onBackup = vi.fn<ExportMenuProps['onBackup']>();
  const user = userEvent.setup();
  const view = render(
    <>
      <button type="button">Before</button>
      <ExportMenu
        canExport
        exporting={false}
        onExport={onExport}
        backingUp={false}
        onBackup={onBackup}
        {...props}
      />
      <button type="button">After</button>
      <p>Somewhere else on the page</p>
    </>,
  );
  return { user, onExport, onBackup, ...view };
}

function exportButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Export' });
}

/** The panel the button controls. */
function panel(): HTMLElement {
  const found = document.getElementById(exportButton().getAttribute('aria-controls') ?? '');
  if (found === null) throw new Error('Expected the panel to be open.');
  return found;
}

function itemNames(): (string | null)[] {
  return within(panel())
    .getAllByRole('button')
    .map((button) => button.textContent);
}

function item(name: string): HTMLElement {
  return within(panel()).getByRole('button', { name });
}

function isOpen(): boolean {
  return exportButton().getAttribute('aria-expanded') === 'true';
}

describe('ExportMenu: closed', () => {
  it('is one button, named Export, with nothing else of the menu on the page', () => {
    setup();

    expect(exportButton()).toHaveAccessibleName('Export');
    expect(exportButton()).toHaveAttribute('aria-expanded', 'false');
    expect(exportButton()).not.toHaveAttribute('aria-controls');
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toStrictEqual([
      'Before',
      'Export',
      'After',
    ]);
  });

  it('is there with no journey open, and still just the one button', () => {
    setup({ canExport: false });

    expect(exportButton()).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('ExportMenu: opening and closing', () => {
  it('opens and closes with a click, and focus stays on the button', async () => {
    const { user } = setup();

    await user.click(exportButton());

    expect(isOpen()).toBe(true);
    expect(exportButton()).toHaveFocus();
    expect(panel()).toBeInTheDocument();

    await user.click(exportButton());

    expect(isOpen()).toBe(false);
    expect(exportButton()).not.toHaveAttribute('aria-controls');
    expect(exportButton()).toHaveFocus();
    expect(screen.queryByRole('button', { name: BACKUP })).not.toBeInTheDocument();
  });

  it.each([
    ['Enter', '{Enter}'],
    ['Space', ' '],
  ])('opens and closes with %s, and focus stays on the button', async (_name, key) => {
    const { user } = setup();
    await user.tab();
    await user.tab();
    expect(exportButton()).toHaveFocus();

    await user.keyboard(key);
    expect(isOpen()).toBe(true);
    expect(exportButton()).toHaveFocus();
    expect(itemNames()).toStrictEqual(ALL_ITEMS);

    await user.keyboard(key);
    expect(isOpen()).toBe(false);
    expect(exportButton()).toHaveFocus();
  });

  it('points at its panel while open, and the panel holds the items', async () => {
    const { user } = setup();

    await user.click(exportButton());

    const controls = exportButton().getAttribute('aria-controls');
    expect(controls).toBeTruthy();
    expect(panel().id).toBe(controls);
    expect(within(panel()).getAllByRole('button')).toHaveLength(4);
  });

  it('is a disclosure of plain buttons, not an ARIA menu', async () => {
    const { user } = setup();

    await user.click(exportButton());

    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
    expect(exportButton()).not.toHaveAttribute('aria-haspopup');
    expect(panel().querySelector('[role]')).toBeNull();
  });
});

describe('ExportMenu: the items', () => {
  it('lists the four items in order with a journey open', async () => {
    const { user } = setup({ canExport: true });

    await user.click(exportButton());

    expect(itemNames()).toStrictEqual(ALL_ITEMS);
  });

  it('lists only the backup with no journey open', async () => {
    const { user } = setup({ canExport: false });

    await user.click(exportButton());

    expect(itemNames()).toStrictEqual([BACKUP]);
    for (const name of [SVG, PNG, MERMAID]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('marks the journey’s items unavailable while one is being made, and only those', async () => {
    const { user, onExport, onBackup } = setup({ exporting: true });
    await user.click(exportButton());

    for (const name of [SVG, PNG, MERMAID]) {
      expect(item(name)).toHaveAttribute('aria-disabled', 'true');
      await user.click(item(name));
    }

    expect(item(BACKUP)).not.toHaveAttribute('aria-disabled');
    expect(onExport).not.toHaveBeenCalled();
    expect(onBackup).not.toHaveBeenCalled();
    // Pressing what can't be chosen leaves the panel where it was.
    expect(isOpen()).toBe(true);
  });

  it('marks the backup unavailable while it is being fetched, and only that', async () => {
    const { user, onExport, onBackup } = setup({ backingUp: true });
    await user.click(exportButton());

    expect(item(BACKUP)).toHaveAttribute('aria-disabled', 'true');
    await user.click(item(BACKUP));

    for (const name of [SVG, PNG, MERMAID]) {
      expect(item(name)).not.toHaveAttribute('aria-disabled');
    }
    expect(onBackup).not.toHaveBeenCalled();
    expect(onExport).not.toHaveBeenCalled();
    expect(isOpen()).toBe(true);
  });
});

describe('ExportMenu: choosing an item', () => {
  it.each([
    [SVG, 'svg'],
    [PNG, 'png'],
    [MERMAID, 'mermaid'],
  ] as const)(
    '%s closes the panel, runs once and puts focus back on Export',
    async (name, format) => {
      const { user, onExport, onBackup } = setup();
      await user.click(exportButton());

      await user.click(item(name));

      expect(onExport).toHaveBeenCalledExactlyOnceWith(format);
      expect(onBackup).not.toHaveBeenCalled();
      expect(isOpen()).toBe(false);
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
      expect(exportButton()).toHaveFocus();
    },
  );

  it('Back up everything (JSON) closes the panel, runs once and puts focus back on Export', async () => {
    const { user, onExport, onBackup } = setup();
    await user.click(exportButton());

    await user.click(item(BACKUP));

    expect(onBackup).toHaveBeenCalledTimes(1);
    expect(onExport).not.toHaveBeenCalled();
    expect(isOpen()).toBe(false);
    expect(exportButton()).toHaveFocus();
  });

  it('does the same with no journey open', async () => {
    const { user, onBackup } = setup({ canExport: false });
    await user.click(exportButton());

    await user.click(item(BACKUP));

    expect(onBackup).toHaveBeenCalledTimes(1);
    expect(isOpen()).toBe(false);
    expect(exportButton()).toHaveFocus();
  });

  it.each([
    ['Enter', '{Enter}'],
    ['Space', ' '],
  ])('does the same when the item is chosen with %s', async (_name, key) => {
    const { user, onExport } = setup();
    await user.click(exportButton());
    await user.tab();
    await user.tab();
    await user.tab();
    expect(item(MERMAID)).toHaveFocus();

    await user.keyboard(key);

    expect(onExport).toHaveBeenCalledExactlyOnceWith('mermaid');
    expect(isOpen()).toBe(false);
    expect(exportButton()).toHaveFocus();
  });

  it('puts focus back on Export before it runs the item', async () => {
    const focusWhenRun: boolean[] = [];
    const { user } = setup({
      onBackup: () => {
        focusWhenRun.push(document.activeElement === exportButton());
      },
    });
    await user.click(exportButton());

    await user.click(item(BACKUP));

    expect(focusWhenRun).toStrictEqual([true]);
  });

  it('can be opened and chosen from again', async () => {
    const { user, onExport } = setup();

    await user.click(exportButton());
    await user.click(item(SVG));
    await user.click(exportButton());
    await user.click(item(PNG));

    expect(onExport.mock.calls).toStrictEqual([['svg'], ['png']]);
  });
});

describe('ExportMenu: Esc', () => {
  it('closes the panel and returns focus to Export from an item', async () => {
    const { user } = setup();
    await user.click(exportButton());
    await user.tab();
    expect(item(SVG)).toHaveFocus();

    await user.keyboard('{Escape}');

    expect(isOpen()).toBe(false);
    expect(screen.queryByRole('button', { name: SVG })).not.toBeInTheDocument();
    expect(exportButton()).toHaveFocus();
  });

  it('closes the panel from the button itself, keeping focus there', async () => {
    const { user } = setup();
    await user.click(exportButton());

    await user.keyboard('{Escape}');

    expect(isOpen()).toBe(false);
    expect(exportButton()).toHaveFocus();
  });

  it('runs nothing', async () => {
    const { user, onExport, onBackup } = setup();
    await user.click(exportButton());
    await user.tab();

    await user.keyboard('{Escape}');

    expect(onExport).not.toHaveBeenCalled();
    expect(onBackup).not.toHaveBeenCalled();
  });

  it('is taken: the key press is marked as handled while the panel is open', async () => {
    const { user } = setup();
    await user.click(exportButton());

    const press = fireEvent.keyDown(exportButton(), { key: 'Escape' });

    // `fireEvent` answers false when a handler called preventDefault.
    expect(press).toBe(false);
  });

  it('is left alone while the panel is closed, for whatever else listens for it', () => {
    setup();

    const press = fireEvent.keyDown(exportButton(), { key: 'Escape' });

    expect(press).toBe(true);
    expect(isOpen()).toBe(false);
  });
});

describe('ExportMenu: a press outside', () => {
  it('closes the panel when the page is pressed somewhere else, leaving focus alone', async () => {
    const { user } = setup();
    await user.click(exportButton());

    await user.click(screen.getByText('Somewhere else on the page'));

    expect(isOpen()).toBe(false);
    expect(screen.queryByRole('button', { name: BACKUP })).not.toBeInTheDocument();
    // Nothing took focus, and the panel didn't pull it back to Export.
    expect(exportButton()).not.toHaveFocus();
  });

  it('closes the panel when another control is pressed, which keeps the focus', async () => {
    const { user } = setup();
    await user.click(exportButton());

    await user.click(screen.getByRole('button', { name: 'After' }));

    expect(isOpen()).toBe(false);
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
  });

  it('hears the press even when what was pressed stops it going further', async () => {
    const user = userEvent.setup();
    render(
      <>
        <ExportMenu
          canExport
          exporting={false}
          onExport={vi.fn()}
          backingUp={false}
          onBackup={vi.fn()}
        />
        <div
          data-testid="stops"
          onPointerDown={(event) => {
            event.stopPropagation();
          }}
        >
          Stops presses
        </div>
      </>,
    );
    await user.click(exportButton());

    await user.click(screen.getByTestId('stops'));

    expect(isOpen()).toBe(false);
  });

  it('leaves the panel open when it is pressed inside, between the items', async () => {
    const { user } = setup();
    await user.click(exportButton());

    await user.click(panel());

    expect(isOpen()).toBe(true);
  });
});

describe('ExportMenu: Tab', () => {
  it('goes from the button through the four items in order, and back again with Shift + Tab', async () => {
    const { user } = setup();
    await user.click(exportButton());

    for (const name of ALL_ITEMS) {
      await user.tab();
      expect(item(name)).toHaveFocus();
    }
    for (const name of [MERMAID, PNG, SVG]) {
      await user.tab({ shift: true });
      expect(item(name)).toHaveFocus();
    }
    await user.tab({ shift: true });

    expect(exportButton()).toHaveFocus();
    expect(isOpen()).toBe(true);
  });

  it('closes the panel when Tab goes past the last item, and focus moves on to the next control', async () => {
    const { user } = setup();
    await user.click(exportButton());
    for (let step = 0; step < 4; step += 1) {
      await user.tab();
    }
    expect(item(BACKUP)).toHaveFocus();

    await user.tab();

    expect(isOpen()).toBe(false);
    expect(screen.queryByRole('button', { name: BACKUP })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
  });

  it('closes the panel when Shift + Tab leaves the button backwards', async () => {
    const { user } = setup();
    await user.click(exportButton());

    await user.tab({ shift: true });

    expect(isOpen()).toBe(false);
    expect(screen.getByRole('button', { name: 'Before' })).toHaveFocus();
  });

  it('with no journey open, Tab goes to the one item and then past it, closing the panel', async () => {
    const { user } = setup({ canExport: false });
    await user.click(exportButton());

    await user.tab();
    expect(item(BACKUP)).toHaveFocus();
    await user.tab();

    expect(isOpen()).toBe(false);
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
  });

  it('stays open while focus moves between the button and the items', async () => {
    const { user } = setup();
    await user.click(exportButton());

    await user.tab();
    await user.tab();
    await user.tab({ shift: true });
    await user.tab({ shift: true });

    expect(isOpen()).toBe(true);
    expect(exportButton()).toHaveFocus();
  });
});
