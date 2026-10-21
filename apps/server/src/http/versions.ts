import { exportVersion, slug } from '@journeymapper/exports';
import type { ExportFile } from '@journeymapper/exports';
import { LOCAL_USER, newId } from '@journeymapper/model';
import type { Id, Version } from '@journeymapper/model';

import { answerWrite, own, param, requireApp, requireKeys } from './api.js';
import type { ApiRequest, Handler } from './api.js';
import { hasBody, readJsonBody } from './body.js';
import { HttpError, sendJson } from './respond.js';

// The version routes (BRANCH-CONTRACT 4, D27, B47). Version 1 of a journey is released straight
// from its draft, by the app: the route writes one `releaseVersion` command to the log as the
// local user, so the release is announced as a `change` event like any other write and appears
// in `GET /api/state`. A later version comes from a recorded decision, not from this route. Any
// client may read a version, and the files of its exports (DEPTH-CONTRACT 4.2).

/** The note a release gets when the body gives none. */
export const DEFAULT_RELEASE_NOTE = 'Version 1';

export interface VersionResponse {
  version: Version;
}

export interface VersionExportsResponse {
  versionId: Id;
  journeyId: Id;
  number: number;
  /** The slug of the journey's name in the version's own snapshot, with no `-2` for a clash. */
  journeySlug: string;
  files: ExportFile[];
}

const RELEASE_SHAPE =
  'Send no body, or {}, or { "note": <a few words about this version, not blank> }.';

/**
 * Reads the body of a release: none, `{}` or `{ note }`. A note that is given must be text and
 * not blank. Anything else is `400`.
 */
async function readReleaseNote(request: ApiRequest): Promise<string> {
  if (!hasBody(request.req)) {
    return DEFAULT_RELEASE_NOTE;
  }
  const body = requireKeys(
    await readJsonBody(request.req),
    ['note'],
    'The request body',
    RELEASE_SHAPE,
  );
  if (!('note' in body)) {
    return DEFAULT_RELEASE_NOTE;
  }
  if (typeof body.note !== 'string' || body.note.trim() === '') {
    throw new HttpError(
      400,
      'BAD_REQUEST',
      `The note must be text that isn't blank, or left out. ${RELEASE_SHAPE}`,
    );
  }
  return body.note;
}

/**
 * `POST /api/journeys/:journeyId/versions`: releases version 1 of the journey as its draft is
 * now, as the local user. The model rejects a journey that already has a version (`422`).
 */
const releaseVersion: Handler = async (request) => {
  requireApp(
    request,
    `Versions are released in the app. Open http://127.0.0.1:${request.context.port}/my-step.`,
  );
  const journeyId = param(request, 'journeyId');
  const note = await readReleaseNote(request);
  const { store, now } = request.context;
  if (own(store.state().journeys, journeyId) === undefined) {
    throw new HttpError(
      422,
      'NOT_FOUND',
      `There is no journey with the id ${journeyId}. Check the id and try again.`,
    );
  }
  const at = now();
  answerWrite(
    request,
    store.execute(
      null,
      [
        {
          type: 'releaseVersion',
          version: { id: newId(), journeyId, number: 1, note, releasedAt: at },
        },
      ],
      LOCAL_USER,
      at,
    ),
  );
};

/** `GET /api/versions/:id`, or `404 NOT_FOUND`. */
const getVersion: Handler = (request) => {
  const id = param(request, 'id');
  const version = request.context.store.getVersion(id);
  if (version === undefined) {
    throw new HttpError(
      404,
      'NOT_FOUND',
      `There is no version with the id ${id}. Check the id and try again.`,
    );
  }
  const body: VersionResponse = { version };
  sendJson(request.res, 200, body);
};

/**
 * `GET /api/versions/:id/exports`: the version's exports as `exportVersion` builds them, whether
 * or not the server writes files, or `404 NOT_FOUND`.
 */
const getVersionExports: Handler = (request) => {
  const id = param(request, 'id');
  const state = request.context.store.state();
  const version = own(state.versions, id);
  const built = version === undefined ? undefined : exportVersion(state, id);
  if (version === undefined || built === undefined || !built.ok) {
    throw new HttpError(
      404,
      'NOT_FOUND',
      `There is no version with the id ${id}. Check the id and try again.`,
    );
  }
  const body: VersionExportsResponse = {
    versionId: version.id,
    journeyId: version.journeyId,
    number: version.number,
    journeySlug: slug(version.snapshot.journey.name),
    files: built.files,
  };
  sendJson(request.res, 200, body);
};

/** The version handlers, for the route table. */
export const versionHandlers = {
  release: releaseVersion,
  get: getVersion,
  exports: getVersionExports,
} as const satisfies Record<string, Handler>;
