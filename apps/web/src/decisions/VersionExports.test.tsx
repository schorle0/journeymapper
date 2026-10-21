import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { fetchExports } from '../api/client.js';
import type { ApiResult, ExportFile, ExportsResponse } from '../api/types.js';
import { exportDownloadName, VersionExports } from './VersionExports.js';

// The exports under a version (DEPTH-CONTRACT 6.4), against a fake API: a closed disclosure that
// asks for nothing, the files fetched when it is first opened, loading and error states with a
// retry, and Download saving the right file under the right name. The shared download helper runs
// for real; jsdom has no object URLs and doesn't follow links, so both are replaced.

vi.mock('../api/client.js', () => ({ fetchExports: vi.fn() }));
const fetchExportsMock = vi.mocked(fetchExports);

const VERSION_ID = '01VERSION2';
const INDEX: ExportFile = {
  path: 'README.md',
  kind: 'index',
  title: 'Index (README.md)',
  text: '# Index\n\nFrailty pathway, version 2.\n',
};
const SKILL: ExportFile = {
  path: 'skills/frailty-pathway-access-care/SKILL.md',
  kind: 'skill',
  title: 'Access care (SKILL.md)',
  text: '---\nname: frailty-pathway-access-care\n---\n\nFollow the brief.\n',
};
const MANUAL: ExportFile = {
  path: 'manuals/community-nurse.md',
  kind: 'manual',
  title: 'Delivery manual: Community nurse',
  text: '# Delivery manual: Community nurse\n\nÆrø and “quotes” survive.\n',
};
const RESPONSE: ExportsResponse = {
  versionId: VERSION_ID,
  journeyId: '01JOURNEY',
  number: 2,
  journeySlug: 'frailty-pathway-end-to-end-demo',
  files: [INDEX, SKILL, MANUAL],
};
const TITLES = [INDEX.title, SKILL.title, MANUAL.title];

const SERVER_MESSAGE = 'There is no version with the id 01VERSION2.';
const FAILED: ApiResult<ExportsResponse> = {
  ok: false,
  error: { status: 404, code: 'NOT_FOUND', message: SERVER_MESSAGE },
};

function succeeded(value: ExportsResponse = RESPONSE): ApiResult<ExportsResponse> {
  return { ok: true, value };
}

/** A promise the test settles by hand, to look at the loading state. */
function deferred() {
  let resolve: (result: ApiResult<ExportsResponse>) => void = () => undefined;
  const promise = new Promise<ApiResult<ExportsResponse>>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function setup() {
  const result = render(
    <>
      <span id="version-title">Version 2</span>
      <VersionExports versionId={VERSION_ID} describedBy="version-title" />
    </>,
  );
  return { ...result, user: userEvent.setup() };
}

function toggle(): HTMLElement {
  return screen.getByRole('button', { name: 'Exports' });
}

function listItems(): HTMLElement[] {
  return within(screen.getByRole('list')).getAllByRole('listitem');
}

// --- Saving a file ------------------------------------------------------------------------------

interface SavedFile {
  name: string;
  type: string;
  text: string;
}

let blobs: Blob[];
let links: { download: string; href: string }[];
let consoleError: MockInstance<typeof console.error>;

/** Every file saved so far, as the link that was clicked and the blob it pointed at. */
async function saved(): Promise<SavedFile[]> {
  return Promise.all(
    links.map(async (link, index) => {
      const blob = blobs[index];
      if (blob === undefined) throw new Error('Expected a blob for each link.');
      return { name: link.download, type: blob.type, text: await blob.text() };
    }),
  );
}

beforeEach(() => {
  blobs = [];
  links = [];
  fetchExportsMock.mockReset();
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: (blob: Blob) => {
      blobs.push(blob);
      return `blob:http://localhost:3000/file-${blobs.length}`;
    },
  });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => undefined });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    links.push({ download: this.download, href: this.href });
  });
});
afterEach(() => {
  cleanup();
  const errors = consoleError.mock.calls.map((call) => String(call[0]));
  vi.restoreAllMocks();
  Reflect.deleteProperty(URL, 'createObjectURL');
  Reflect.deleteProperty(URL, 'revokeObjectURL');
  expect(errors).toStrictEqual([]);
});

describe('exportDownloadName', () => {
  it('is the journey’s slug, the version and the path with every slash turned into a hyphen', () => {
    expect(exportDownloadName(RESPONSE, INDEX)).toBe(
      'frailty-pathway-end-to-end-demo-version-2-README.md',
    );
    expect(exportDownloadName(RESPONSE, SKILL)).toBe(
      'frailty-pathway-end-to-end-demo-version-2-skills-frailty-pathway-access-care-SKILL.md',
    );
    expect(exportDownloadName(RESPONSE, MANUAL)).toBe(
      'frailty-pathway-end-to-end-demo-version-2-manuals-community-nurse.md',
    );
  });

  it('uses the slug and the number as the server sent them, and leaves no slash', () => {
    const name = exportDownloadName(
      { journeySlug: 'Odd Slug_1', number: 14 },
      { path: 'a/b/c.md' },
    );
    expect(name).toBe('Odd Slug_1-version-14-a-b-c.md');
    expect(name).not.toContain('/');
  });
});

describe('VersionExports: the disclosure', () => {
  it('is a closed button called Exports to begin with, and asks for nothing', () => {
    setup();
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(toggle()).not.toHaveAttribute('aria-controls');
    expect(fetchExportsMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Download/ })).not.toBeInTheDocument();
  });

  it('is described by the version it is on, so several of them can be told apart', () => {
    setup();
    expect(toggle()).toHaveAccessibleDescription('Version 2');
  });

  it('opens on a click, asks for that version’s files once, and says it is loading', async () => {
    const pending = deferred();
    fetchExportsMock.mockReturnValue(pending.promise);
    const { user } = setup();

    await user.click(toggle());

    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    expect(fetchExportsMock).toHaveBeenCalledExactlyOnceWith(VERSION_ID);
    expect(screen.getByRole('status')).toHaveTextContent('Loading the files…');
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    const controlled = toggle().getAttribute('aria-controls');
    expect(controlled).toBeTruthy();
    expect(document.getElementById(controlled ?? '')).toContainElement(screen.getByRole('status'));

    await act(async () => {
      pending.resolve(succeeded());
      await pending.promise;
    });

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(listItems()).toHaveLength(3);
    expect(fetchExportsMock).toHaveBeenCalledTimes(1);
  });

  it('hides the files when closed, and shows them again without asking again', async () => {
    fetchExportsMock.mockResolvedValue(succeeded());
    const { user } = setup();
    await user.click(toggle());
    expect(await screen.findByRole('list')).toBeInTheDocument();

    await user.click(toggle());
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(toggle()).not.toHaveAttribute('aria-controls');
    expect(screen.queryByRole('list')).not.toBeInTheDocument();

    await user.click(toggle());
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('list')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(listItems()).toHaveLength(3);

    await user.click(toggle());
    await user.click(toggle());
    expect(fetchExportsMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the files that arrive while it is closed, and asks just once', async () => {
    const pending = deferred();
    fetchExportsMock.mockReturnValue(pending.promise);
    const { user } = setup();

    await user.click(toggle());
    await user.click(toggle());
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    await act(async () => {
      pending.resolve(succeeded());
      await pending.promise;
    });
    expect(screen.queryByRole('list')).not.toBeInTheDocument();

    await user.click(toggle());
    expect(listItems()).toHaveLength(3);
    expect(fetchExportsMock).toHaveBeenCalledTimes(1);
  });
});

describe('VersionExports: the files', () => {
  it('lists each title, in the order the server sent them, each with a Download button named for it', async () => {
    fetchExportsMock.mockResolvedValue(succeeded());
    const { user } = setup();
    await user.click(toggle());
    await screen.findByRole('list');

    expect(listItems().map((item) => item.textContent)).toStrictEqual(
      TITLES.map((title) => `${title}Download`),
    );
    for (const [index, title] of TITLES.entries()) {
      const button = within(listItems()[index] as HTMLElement).getByRole('button', {
        name: `Download ${title}`,
      });
      expect(button).toHaveTextContent(/^Download$/);
    }
    expect(screen.getAllByRole('button', { name: /^Download / })).toHaveLength(3);
  });

  it('keeps the server’s order rather than sorting the titles', async () => {
    fetchExportsMock.mockResolvedValue(succeeded({ ...RESPONSE, files: [MANUAL, INDEX, SKILL] }));
    const { user } = setup();
    await user.click(toggle());
    await screen.findByRole('list');

    expect(
      screen
        .getAllByRole('button', { name: /^Download / })
        .map((button) => button.getAttribute('aria-label')),
    ).toStrictEqual([
      'Download Delivery manual: Community nurse',
      'Download Index (README.md)',
      'Download Access care (SKILL.md)',
    ]);
  });

  it('describes each Download button with the version, as the Exports button is', async () => {
    fetchExportsMock.mockResolvedValue(succeeded());
    const { user } = setup();
    await user.click(toggle());
    await screen.findByRole('list');

    for (const title of TITLES) {
      expect(screen.getByRole('button', { name: `Download ${title}` })).toHaveAccessibleDescription(
        'Version 2',
      );
    }
  });

  it('says so when a version has no files', async () => {
    fetchExportsMock.mockResolvedValue(succeeded({ ...RESPONSE, files: [] }));
    const { user } = setup();
    await user.click(toggle());

    expect(await screen.findByText('There are no files for this version.')).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Download/ })).not.toBeInTheDocument();
  });
});

describe('VersionExports: when the files can’t be loaded', () => {
  it('shows the server’s message as it is, with Try again, and no files', async () => {
    fetchExportsMock.mockResolvedValue(FAILED);
    const { user } = setup();
    await user.click(toggle());

    expect(await screen.findByRole('alert')).toHaveTextContent(SERVER_MESSAGE);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
  });

  it('asks again on Try again, shows the loading state, then the files', async () => {
    fetchExportsMock.mockResolvedValueOnce(FAILED);
    const { user } = setup();
    await user.click(toggle());
    await screen.findByRole('alert');

    const pending = deferred();
    fetchExportsMock.mockReturnValueOnce(pending.promise);
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(fetchExportsMock).toHaveBeenCalledTimes(2);
    expect(fetchExportsMock).toHaveBeenLastCalledWith(VERSION_ID);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Loading the files…');

    await act(async () => {
      pending.resolve(succeeded());
      await pending.promise;
    });
    expect(listItems()).toHaveLength(3);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows the error again, with Try again again, when the retry fails too', async () => {
    fetchExportsMock.mockResolvedValue(FAILED);
    const { user } = setup();
    await user.click(toggle());
    await screen.findByRole('alert');

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(SERVER_MESSAGE);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(fetchExportsMock).toHaveBeenCalledTimes(2);
  });

  it('shows a network error in the client’s words, as it is', async () => {
    const message = "Can't reach the local server. Start it with pnpm start.";
    fetchExportsMock.mockResolvedValue({
      ok: false,
      error: { status: 0, code: 'NETWORK', message },
    });
    const { user } = setup();
    await user.click(toggle());

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it('keeps the error and Try again when closed and opened, without asking by itself', async () => {
    fetchExportsMock.mockResolvedValue(FAILED);
    const { user } = setup();
    await user.click(toggle());
    await screen.findByRole('alert');

    await user.click(toggle());
    await user.click(toggle());

    expect(screen.getByRole('alert')).toHaveTextContent(SERVER_MESSAGE);
    expect(fetchExportsMock).toHaveBeenCalledTimes(1);
  });
});

describe('VersionExports: Download', () => {
  async function opened() {
    fetchExportsMock.mockResolvedValue(succeeded());
    const result = setup();
    await result.user.click(toggle());
    await screen.findByRole('list');
    return result;
  }

  it('saves the file’s text as Markdown, named for the journey, the version and the path', async () => {
    const { user } = await opened();

    await user.click(screen.getByRole('button', { name: 'Download Access care (SKILL.md)' }));

    expect(await saved()).toStrictEqual([
      {
        name: 'frailty-pathway-end-to-end-demo-version-2-skills-frailty-pathway-access-care-SKILL.md',
        type: 'text/markdown;charset=utf-8',
        text: SKILL.text,
      },
    ]);
  });

  it('saves the index and a manual under their own names, each with its own text', async () => {
    const { user } = await opened();

    await user.click(screen.getByRole('button', { name: 'Download Index (README.md)' }));
    await user.click(
      screen.getByRole('button', { name: 'Download Delivery manual: Community nurse' }),
    );

    expect(await saved()).toStrictEqual([
      {
        name: 'frailty-pathway-end-to-end-demo-version-2-README.md',
        type: 'text/markdown;charset=utf-8',
        text: INDEX.text,
      },
      {
        name: 'frailty-pathway-end-to-end-demo-version-2-manuals-community-nurse.md',
        type: 'text/markdown;charset=utf-8',
        text: MANUAL.text,
      },
    ]);
    for (const link of links) {
      expect(link.download).not.toContain('/');
    }
  });

  it('names the file from the response’s own slug and number, never a slug of its own', async () => {
    fetchExportsMock.mockResolvedValue(
      succeeded({ ...RESPONSE, journeySlug: 'untitled', number: 14, files: [INDEX] }),
    );
    const { user } = setup();
    await user.click(toggle());
    await user.click(await screen.findByRole('button', { name: 'Download Index (README.md)' }));

    expect((await saved()).map((file) => file.name)).toStrictEqual([
      'untitled-version-14-README.md',
    ]);
  });

  it('asks for nothing more and leaves the disclosure open', async () => {
    const { user } = await opened();

    await user.click(screen.getByRole('button', { name: 'Download Index (README.md)' }));

    expect(fetchExportsMock).toHaveBeenCalledTimes(1);
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    expect(listItems()).toHaveLength(3);
    expect(document.querySelectorAll('a')).toHaveLength(0);
  });

  it('can save the same file again', async () => {
    const { user } = await opened();
    const button = screen.getByRole('button', { name: 'Download Index (README.md)' });

    await user.click(button);
    await user.click(button);

    expect(links).toHaveLength(2);
  });
});

describe('VersionExports: the keyboard', () => {
  it('opens with Enter and closes with Space, and focus stays on the button', async () => {
    fetchExportsMock.mockResolvedValue(succeeded());
    const { user } = setup();

    await user.tab();
    expect(toggle()).toHaveFocus();

    await user.keyboard('{Enter}');
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    expect(toggle()).toHaveFocus();
    expect(await screen.findByRole('list')).toBeInTheDocument();
    expect(toggle()).toHaveFocus();

    await user.keyboard(' ');
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
    expect(toggle()).toHaveFocus();
  });

  it('opens with Space and closes with Enter', async () => {
    fetchExportsMock.mockResolvedValue(succeeded());
    const { user } = setup();

    await user.tab();
    await user.keyboard(' ');
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByRole('list')).toBeInTheDocument();

    await user.keyboard('{Enter}');
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(toggle()).toHaveFocus();
    expect(fetchExportsMock).toHaveBeenCalledTimes(1);
  });

  it('goes from the button to each Download in turn, and Enter or Space saves the focused file', async () => {
    fetchExportsMock.mockResolvedValue(succeeded());
    const { user } = setup();
    await user.tab();
    await user.keyboard('{Enter}');
    await screen.findByRole('list');

    await user.tab();
    const first = screen.getByRole('button', { name: 'Download Index (README.md)' });
    expect(first).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(first).toHaveFocus();

    await user.tab();
    const second = screen.getByRole('button', { name: 'Download Access care (SKILL.md)' });
    expect(second).toHaveFocus();
    await user.keyboard(' ');
    expect(second).toHaveFocus();

    await user.tab();
    expect(
      screen.getByRole('button', { name: 'Download Delivery manual: Community nurse' }),
    ).toHaveFocus();

    expect((await saved()).map((file) => file.text)).toStrictEqual([INDEX.text, SKILL.text]);
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
  });

  it('puts focus on the Exports button when Try again is pressed, and keeps it there', async () => {
    fetchExportsMock.mockResolvedValueOnce(FAILED).mockResolvedValueOnce(succeeded());
    const { user } = setup();
    await user.tab();
    await user.keyboard('{Enter}');
    await screen.findByRole('alert');

    await user.tab();
    expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();
    await user.keyboard('{Enter}');

    expect(toggle()).toHaveFocus();
    expect(await screen.findByRole('list')).toBeInTheDocument();
    expect(toggle()).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Download Index (README.md)' })).toHaveFocus();
  });
});
