import type { Id } from '@journeymapper/model';
import { useId, useRef, useState } from 'react';

import { fetchExports } from '../api/client.js';
import type { ExportFile, ExportsResponse } from '../api/types.js';
import { downloadBlob } from '../export/download.js';
import { Button, FormError } from '../panel/controls.js';
import './DecisionsPanel.css';
import './VersionExports.css';

// The words of the exports under a version (DEPTH-CONTRACT 6.4): plain English, UK spelling,
// sentence case, short. An error from the server is shown as it is, never reworded.

const EXPORTS_LABEL = 'Exports';
const LOADING_TEXT = 'Loading the files…';
const NO_FILES_TEXT = 'There are no files for this version.';
const RETRY_LABEL = 'Try again';
const DOWNLOAD_LABEL = 'Download';

/** What a Markdown file is saved as. */
const FILE_TYPE = 'text/markdown;charset=utf-8';

/**
 * The name a file is saved under: the journey's slug, the version and the file's path with every
 * `/` turned into `-`, such as `frailty-pathway-demo-version-2-skills-access-care-SKILL.md`. The
 * slug and the number are the server's, so the app never makes a slug of its own.
 */
export function exportDownloadName(
  response: Pick<ExportsResponse, 'journeySlug' | 'number'>,
  file: Pick<ExportFile, 'path'>,
): string {
  return `${response.journeySlug}-version-${response.number}-${file.path.replace(/\//g, '-')}`;
}

/** Saves one file of a version's exports. */
function download(response: ExportsResponse, file: ExportFile): void {
  downloadBlob(new Blob([file.text], { type: FILE_TYPE }), exportDownloadName(response, file));
}

/** Where the files are: not asked for yet, on their way, here, or not coming. */
type Load =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; response: ExportsResponse };

export interface VersionExportsProps {
  /** The released version whose files to list. */
  versionId: Id;
  /** The id of the element that names the version, so one version's buttons can be told apart. */
  describedBy?: string;
}

/**
 * `Exports` under a version: a disclosure, closed to begin with, that lists the version's files
 * by title, each with `Download`. The files are fetched the first time it is opened (never when
 * it is drawn) and kept, since a released version never changes: closing and opening it again
 * shows the same files without another request. A failed fetch shows the server's message with
 * `Try again`. Retrying puts focus back on the disclosure, whose button stays in place, rather
 * than letting it fall away with the button that was pressed.
 */
export function VersionExports({ versionId, describedBy }: VersionExportsProps) {
  const bodyId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [load, setLoad] = useState<Load>({ status: 'idle' });

  const request = (): void => {
    setLoad({ status: 'loading' });
    void fetchExports(versionId).then((result) => {
      setLoad(
        result.ok
          ? { status: 'ready', response: result.value }
          : { status: 'error', message: result.error.message },
      );
    });
  };

  const onToggle = (): void => {
    setOpen(!open);
    if (!open && load.status === 'idle') {
      request();
    }
  };

  const onRetry = (): void => {
    request();
    toggle.current?.focus();
  };

  return (
    <div className="jm-version-exports">
      <button
        ref={toggle}
        type="button"
        className="jm-version-exports__toggle"
        aria-expanded={open}
        aria-controls={open ? bodyId : undefined}
        aria-describedby={describedBy}
        onClick={onToggle}
      >
        {EXPORTS_LABEL}
      </button>
      {open && (
        <div id={bodyId} className="jm-version-exports__body">
          {(load.status === 'idle' || load.status === 'loading') && (
            <p className="jm-decisions__note" role="status">
              {LOADING_TEXT}
            </p>
          )}
          {load.status === 'error' && (
            <>
              <FormError message={load.message} />
              <div className="jm-version-exports__actions">
                <Button onClick={onRetry}>{RETRY_LABEL}</Button>
              </div>
            </>
          )}
          {load.status === 'ready' &&
            (load.response.files.length === 0 ? (
              <p className="jm-decisions__note">{NO_FILES_TEXT}</p>
            ) : (
              <ul className="jm-version-exports__list">
                {load.response.files.map((file) => (
                  <li key={file.path} className="jm-version-exports__file">
                    <span className="jm-version-exports__title">{file.title}</span>
                    <Button
                      aria-label={`${DOWNLOAD_LABEL} ${file.title}`}
                      aria-describedby={describedBy}
                      onClick={() => {
                        download(load.response, file);
                      }}
                    >
                      {DOWNLOAD_LABEL}
                    </Button>
                  </li>
                ))}
              </ul>
            ))}
        </div>
      )}
    </div>
  );
}
