import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import { KIT_VERSION } from '@journeymapper/scenes/recipe';

import { fetchRender, pictureUrl, putRender, uploadPicture } from '../api/client';
import type { ApiResult, PictureMime, UploadPictureResponse } from '../api/types';
import { ObjectUrlCache } from './cache';
import { DrawQueue } from './queue';
import { createWorkerDrawer } from './worker-drawer';

// What pictures need from outside the component tree (VISUAL-CONTRACT 5.4): the server's picture
// routes, the drawing queue and the cache of object URLs. The app shares one set; a test hands its
// own to `PictureServicesProvider`, with the worker and the server stubbed.

export interface PictureServices {
  /** The address of a stored image, for an `<img>`. */
  pictureUrl: (id: string) => string;
  /** Stores an image a person added and gives back its id. */
  uploadPicture: (body: Blob, type: PictureMime) => Promise<ApiResult<UploadPictureResponse>>;
  /** The drawing the server keeps under a render key, or `null` when it has none. */
  fetchRender: (key: string) => Promise<ApiResult<Blob | null>>;
  /** Draws scenes one at a time, those on screen first. */
  queue: DrawQueue;
  /** Object URLs for drawings, one per render key. */
  urls: ObjectUrlCache;
}

let shared: PictureServices | null = null;

/**
 * The app's own: the server's routes, and a queue that draws in a Web Worker and keeps each new
 * drawing on the server with `PUT /api/renders/:key`, so nothing is drawn twice. Made when first
 * used, so a page with no pictures starts no worker.
 */
export function defaultPictureServices(): PictureServices {
  shared ??= {
    pictureUrl,
    uploadPicture,
    fetchRender,
    queue: new DrawQueue({
      drawer: createWorkerDrawer,
      onDrawn: (key, png) => {
        // A drawing the server couldn't keep is drawn again next time; nothing else is lost.
        void putRender(key, png, KIT_VERSION);
      },
    }),
    urls: new ObjectUrlCache(),
  };
  return shared;
}

const PictureServicesContext = createContext<PictureServices | null>(null);

/** Gives the pictures inside it these services instead of the app's own. */
export function PictureServicesProvider({
  services,
  children,
}: {
  services: PictureServices;
  children: ReactNode;
}) {
  return <PictureServicesContext value={services}>{children}</PictureServicesContext>;
}

/** The services from the nearest provider, or the app's own. */
export function usePictureServices(): PictureServices {
  return useContext(PictureServicesContext) ?? defaultPictureServices();
}
