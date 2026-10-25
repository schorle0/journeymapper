import { LOCAL_USER, newId } from '@journeymapper/model';
import type { AnyCommand } from '@journeymapper/model';

import {
  appPath,
  boxById,
  canvasBox,
  cardNamePattern,
  centreOf,
  laneIdByName,
  openApp,
  pointInside,
  stageIdByName,
} from './app.js';
import { auditOnServer, findingsAbout, findingsWords } from './context.js';
import { expect, test } from './fixtures.js';
import { cardDomId } from './grid.js';

// The M1 gate "A command sent to the API from outside appears on the grid within a second", end
// to end (contract 3.5, 11, B22): with the app open at level 1, the test process (not the page)
// posts an `addElement` with Node's `fetch`, and times how long the new card takes to show.

/** How many commands to send, and the limit for each. */
const RUNS = 5;
const LIMIT_MS = 1000;

test.describe('A command sent to the API from outside appears on the grid within a second', () => {
  test('five addElement commands posted from the test process', async ({ page, server }) => {
    await openApp(page, appPath(server, 1), 1);
    const draft = await server.draft();
    const stageId = stageIdByName(draft, 'Stay well');
    const laneId = laneIdByName(draft, 'Support');
    const canvas = await canvasBox(page);

    const times: number[] = [];
    for (let run = 1; run <= RUNS; run += 1) {
      const id = newId();
      const title = `Sent from outside, number ${run}`;
      const command: AnyCommand = {
        type: 'addElement',
        element: {
          id,
          stageId,
          laneId,
          slot: 0,
          type: 'action',
          title,
          freshness: { verifiedAt: new Date().toISOString(), verifiedBy: LOCAL_USER },
        },
      };
      const card = page.locator(`[id="${cardDomId(id)}"]`);
      await expect(card).toHaveCount(0);

      // From just before the request leaves to the moment the page shows the card. The wait
      // polls in the page on every animation frame, so this is an upper bound.
      const started = performance.now();
      const answer = await server.post(server.journeyId, [command]);
      await card.waitFor({ state: 'visible', timeout: 5000 });
      const elapsed = performance.now() - started;

      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      // Named by what it shows: its type and title, and since M8 the audit's findings about it,
      // as the model counts them (a level 1 card shows no owner when it has none).
      const findings = findingsAbout(await auditOnServer(server), id);
      await expect(card).toHaveAccessibleName(
        cardNamePattern([`Action: ${title}`, ...findingsWords(findings)]),
      );
      // On the grid: inside its cell, which is on screen.
      const cell = await boxById(page, `jm-cell-${stageId}-${laneId}`);
      expect(pointInside(cell, centreOf(await boxById(page, cardDomId(id))))).toBe(true);
      expect(pointInside(canvas, centreOf(cell))).toBe(true);
      times.push(elapsed);
    }

    const text = times.map((ms) => `${ms.toFixed(1)} ms`).join(', ');
    console.log(`Live updates, post to visible card: ${text}`);
    test.info().annotations.push({ type: 'measurement', description: `Live updates: ${text}` });
    for (const ms of times) {
      expect(ms).toBeLessThan(LIMIT_MS);
    }
  });
});
