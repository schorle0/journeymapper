import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from './ConfirmDialog';
import type { ConfirmDialogProps } from './ConfirmDialog';

function props(overrides: Partial<ConfirmDialogProps> = {}): ConfirmDialogProps {
  return {
    open: true,
    title: 'Delete the stage "Return home"?',
    message:
      'The stage "Return home" holds 4 elements and 1 outcome. Deleting it removes them too.',
    confirmLabel: 'Delete stage',
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  };
}

describe('ConfirmDialog: open and closed', () => {
  it('renders nothing visible while closed', () => {
    render(<ConfirmDialog {...props({ open: false })} />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText('Delete stage')).not.toBeInTheDocument();
    expect(document.body.querySelector('.jm-dialog-backdrop')).toBeNull();
  });

  it('is a modal dialog labelled by its title and described by its message', () => {
    render(<ConfirmDialog {...props()} />);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleName('Delete the stage "Return home"?');
    expect(dialog).toHaveAccessibleDescription(
      'The stage "Return home" holds 4 elements and 1 outcome. Deleting it removes them too.',
    );
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      'Delete the stage "Return home"?',
    );
  });

  it('is drawn into the page body, outside the app that rendered it', () => {
    const { container } = render(<ConfirmDialog {...props()} />);

    expect(container).toBeEmptyDOMElement();
    expect(screen.getByRole('dialog').closest('body')).toBe(document.body);
  });

  it('labels the confirm button with what it does and styles it as a danger action', () => {
    render(<ConfirmDialog {...props({ confirmLabel: 'Delete lane' })} />);

    expect(screen.getByRole('button', { name: 'Delete lane' })).toHaveClass(
      'jm-panel-button--danger',
    );
    expect(screen.getByRole('button', { name: 'Cancel' })).not.toHaveClass(
      'jm-panel-button--danger',
    );
  });

  it('opens and closes with the open prop', () => {
    const { rerender } = render(<ConfirmDialog {...props({ open: false })} />);
    rerender(<ConfirmDialog {...props()} />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    rerender(<ConfirmDialog {...props({ open: false })} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('ConfirmDialog: focus', () => {
  it('puts the focus on Cancel when it opens', () => {
    render(<ConfirmDialog {...props()} />);

    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });

  it('puts the focus on Cancel when it opens after being closed', () => {
    const { rerender } = render(<ConfirmDialog {...props({ open: false })} />);
    expect(document.body).toHaveFocus();

    rerender(<ConfirmDialog {...props()} />);

    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });

  it('keeps Tab inside, going round from Cancel to the confirm button and back', async () => {
    const user = userEvent.setup();
    render(<ConfirmDialog {...props()} />);
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    const confirm = screen.getByRole('button', { name: 'Delete stage' });

    await user.tab();
    expect(confirm).toHaveFocus();
    await user.tab();
    expect(cancel).toHaveFocus();
    await user.tab({ shift: true });
    expect(confirm).toHaveFocus();
    await user.tab({ shift: true });
    expect(cancel).toHaveFocus();
  });

  it('brings the focus back in when Tab is pressed after it left the dialog', async () => {
    const user = userEvent.setup();
    render(
      <>
        <button type="button">Outside</button>
        <ConfirmDialog {...props()} />
      </>,
    );
    screen.getByRole('button', { name: 'Outside' }).focus();

    await user.tab();

    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });

  it('gives the focus back to where it was when it closes', () => {
    const { rerender } = render(
      <>
        <button type="button">Delete element</button>
        <ConfirmDialog {...props({ open: false })} />
      </>,
    );
    const opener = screen.getByRole('button', { name: 'Delete element' });
    opener.focus();

    rerender(
      <>
        <button type="button">Delete element</button>
        <ConfirmDialog {...props()} />
      </>,
    );
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    rerender(
      <>
        <button type="button">Delete element</button>
        <ConfirmDialog {...props({ open: false })} />
      </>,
    );

    expect(opener).toHaveFocus();
  });
});

describe('ConfirmDialog: answering', () => {
  it('calls onCancel for the Cancel button and for Esc, and never onConfirm', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    render(<ConfirmDialog {...props({ onCancel, onConfirm })} />);

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    await user.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('calls onConfirm once for the confirm button, and not onCancel', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    render(<ConfirmDialog {...props({ onCancel, onConfirm })} />);

    await user.click(screen.getByRole('button', { name: 'Delete stage' }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('does not call onCancel for Esc once it is closed', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    const { rerender } = render(<ConfirmDialog {...props({ onCancel })} />);
    rerender(<ConfirmDialog {...props({ onCancel, open: false })} />);

    await user.keyboard('{Escape}');

    expect(onCancel).not.toHaveBeenCalled();
  });
});

describe('ConfirmDialog: busy and error', () => {
  it('disables both buttons and says "Deleting…" while busy', () => {
    render(<ConfirmDialog {...props({ busy: true })} />);

    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Deleting…' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Delete stage' })).not.toBeInTheDocument();
  });

  it('ignores Esc while busy, because the delete has already been sent', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<ConfirmDialog {...props({ busy: true, onCancel })} />);

    await user.keyboard('{Escape}');

    expect(onCancel).not.toHaveBeenCalled();
  });

  it('holds the focus on the dialog itself when it opens busy', () => {
    render(<ConfirmDialog {...props({ busy: true })} />);

    expect(screen.getByRole('dialog')).toHaveFocus();
  });

  it('keeps Tab on the dialog while both buttons are disabled', async () => {
    const user = userEvent.setup();
    render(<ConfirmDialog {...props({ busy: true })} />);

    await user.tab();

    expect(screen.getByRole('dialog')).toHaveFocus();
  });

  it('shows the error in an alert inside the dialog', () => {
    render(<ConfirmDialog {...props({ error: 'The stage is already gone.' })} />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('The stage is already gone.');
    expect(screen.getByRole('dialog')).toContainElement(alert);
    expect(screen.getByRole('button', { name: 'Delete stage' })).toBeEnabled();
  });

  it('shows no alert without an error', () => {
    render(<ConfirmDialog {...props({ error: null })} />);

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
