import {
  branchOverlay,
  branchSnapshot,
  derivedId,
  layoutGrid,
  LEVEL_METRICS,
  routeConnectors,
} from '@journeymapper/model';
import type { Id, Point } from '@journeymapper/model';
import type { Page } from '@playwright/test';

import { openApp, waitForSettled } from './app.js';
import {
  branchPath,
  cardsOnCanvas,
  expectedMarks,
  getBranch,
  idsByMark,
  MARK_KINDS,
  overlayBannerText,
  seedBranch,
  SHARED_SEED_KEYS,
} from './branches.js';
import type { ExpectedMarks } from './branches.js';
import { idsWithDetail } from './depth.js';
import { expect, test } from './fixtures.js';
import { cardDomId, cellDomId } from './grid.js';
import { throughJson } from './review.js';

// The M3 gate "The overlay marks added, removed, changed and moved correctly on all seed
// branches", end to end (docs/BRANCH-CONTRACT.md 6.4, 8). Each of the three shared seed branches
// is opened as an overlay through its `branch=` link, and the marks the canvas draws are held
// against the branch's `expectedDiff` in the seed plan: keys written by hand from what the
// commands do, mapped to ids with `seedId`. That is the gate's independent oracle, so the cards'
// marks are never compared with the model's own overlay.
//
// - Cards: the ids marked `added`, `changed`, `removed` and `moved` are exactly the expected
//   elements; a removed element is drawn in its old cell; each moved element is at its new place
//   and has exactly one ghost, `Was here`, in its old cell, named "<title>, moved from here", with
//   the id the contract gives it (`derivedId('ghost:' + id)`). Nothing else on the level is marked.
// - Connectors carry no id in the DOM, so each drawn line is told apart by its path: the test
//   routes the overlay's links as the canvas does and matches each line's `d`. The model is used
//   only to name the lines; which ones are marked is still checked against the hand-written keys.
//   Added links are in the accent, removed ones dashed and faded.

/** The path data the canvas draws for a connector's points (Connectors.tsx). */
function pathData(points: readonly Point[]): string {
  return points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ');
}

/** A connector line as drawn in the current level layer. */
interface DrawnLine {
  d: string;
  mark: string | null;
  markerEnd: string;
  dashArray: string;
  opacity: string;
}

async function drawnLines(page: Page): Promise<DrawnLine[]> {
  return page.locator('.jm-canvas__layer--current path.jm-connector').evaluateAll((paths) =>
    paths.map((path) => {
      const style = getComputedStyle(path);
      return {
        d: path.getAttribute('d') ?? '',
        mark: path.getAttribute('data-mark'),
        markerEnd: path.getAttribute('marker-end') ?? '',
        dashArray: style.strokeDasharray,
        opacity: style.opacity,
      };
    }),
  );
}

/** The card DOM ids each mark should have, from the expected element ids. */
function expectedCardMarks(expected: ExpectedMarks): Record<string, string[]> {
  const byMark: Record<string, string[]> = {};
  for (const kind of MARK_KINDS) {
    if (expected[kind].elements.length > 0) {
      byMark[kind] = expected[kind].elements.map(cardDomId).toSorted();
    }
  }
  if (expected.moved.elements.length > 0) {
    byMark.ghost = expected.moved.elements
      .map((id) => cardDomId(derivedId(`ghost:${id}`)))
      .toSorted();
  }
  return byMark;
}

test.describe('The overlay of each seed branch marks exactly its expectedDiff', () => {
  for (const key of SHARED_SEED_KEYS) {
    const seed = seedBranch(key);
    const role = seed.branch.authorRole;

    test(`marks exactly what the ${role}'s branch adds, removes, changes and moves`, async ({
      page,
      server,
    }) => {
      const diff = seed.expectedDiff;
      if (diff === undefined) {
        throw new Error(`The seed branch "${key}" has no expectedDiff.`);
      }
      const expected = expectedMarks(diff);
      const branchId = server.seed.branchIds[key];
      expect(branchId, 'the server loaded the plan branch').toBe(seed.branch.id);
      if (branchId === undefined) {
        return;
      }
      const branch = await getBranch(server, branchId);
      expect(branch.status).toBe('shared');
      expect(branch.commands).toStrictEqual(throughJson(seed.branch.commands));
      const { state } = await server.state();
      const base = state.versions[branch.baseVersionId]?.snapshot;
      if (base === undefined) {
        throw new Error(`The server has no version ${branch.baseVersionId}.`);
      }

      // The overlay, from its link: read-only, at level 1, with its banner.
      await openApp(page, branchPath(server, branchId), 1);
      await expect(page.getByText(overlayBannerText(role), { exact: true })).toBeVisible();
      await waitForSettled(page, 1);
      await expect(page.locator('.jm-canvas')).toHaveAttribute('data-readonly', 'true');
      const search = new URL(page.url()).searchParams;
      expect(search.get('branch')).toBe(branchId);
      expect(search.get('compare')).toBeNull();
      expect(search.get('mode')).toBeNull();

      // Cards: each mark holds exactly the expected elements, and a ghost for each moved one.
      const ghostIds = expected.moved.elements.map((id) => derivedId(`ghost:${id}`));
      await expect
        .poll(async () => idsByMark(await cardsOnCanvas(page)), {
          message: `the cards' marks match the ${role}'s expectedDiff`,
        })
        .toStrictEqual(expectedCardMarks(expected));
      const cards = await cardsOnCanvas(page);
      // Every element of version 1 is drawn (the removed ones as removed), plus the added ones
      // and the ghosts: nothing more.
      expect(cards.map((card) => card.id).toSorted()).toStrictEqual(
        [...Object.keys(base.elements), ...expected.added.elements, ...ghostIds]
          .map(cardDomId)
          .toSorted(),
      );
      const cardOf = (id: Id) => {
        const found = cards.find((card) => card.id === cardDomId(id));
        if (found === undefined) {
          throw new Error(`No card for ${id}.`);
        }
        return found;
      };
      const baseCell = (id: Id) => {
        const element = base.elements[id];
        if (element === undefined) {
          throw new Error(`Version 1 has no element ${id}.`);
        }
        return cellDomId(element);
      };
      // A step with detail adds ", has detail" after the mark's words, last of all: the marker
      // shows in overlays too (DEPTH-CONTRACT 6.3). No seed branch adds or removes detail, so
      // version 1 says which steps have it.
      const withDetail = new Set(idsWithDetail(state, base));
      const nameEnd = (id: Id, words: string) =>
        new RegExp(`${words}${withDetail.has(id) ? ', has detail' : ''}$`);
      for (const id of expected.added.elements) {
        expect(cardOf(id).name, id).toMatch(nameEnd(id, ', added in this branch'));
      }
      for (const id of expected.changed.elements) {
        expect(cardOf(id).name, id).toMatch(nameEnd(id, ', changed in this branch'));
      }
      for (const id of expected.removed.elements) {
        const card = cardOf(id);
        expect(card.name, id).toMatch(nameEnd(id, ', removed'));
        expect(card.cell, 'a removed element is drawn in its old cell').toBe(baseCell(id));
      }
      for (const [index, id] of expected.moved.elements.entries()) {
        const card = cardOf(id);
        expect(card.name, id).toMatch(nameEnd(id, ', moved'));
        expect(card.cell, 'a moved element is at its new place').not.toBe(baseCell(id));
        const ghosts = cards.filter(
          (other) =>
            other.mark === 'ghost' && other.name === `${base.elements[id]?.title}, moved from here`,
        );
        expect(ghosts, `exactly one ghost for ${id}`).toHaveLength(1);
        expect(ghosts[0]?.id).toBe(cardDomId(ghostIds[index] ?? ''));
        expect(ghosts[0]?.cell, 'the ghost is in the old cell').toBe(baseCell(id));
      }
      // The seed branches change no stage or lane, so no header is marked.
      await expect(
        page.locator(
          '.jm-canvas__layer--current [data-entity="stage"][data-mark], ' +
            '.jm-canvas__layer--current [data-entity="lane"][data-mark]',
        ),
      ).toHaveCount(0);

      // Connectors: name each drawn line by its path, then hold the marks against the keys.
      const built = branchSnapshot(state, branch);
      if (!built.ok) {
        throw new Error(built.error.message);
      }
      const display = branchOverlay(built.base, built.snapshot).display;
      const routes = routeConnectors(
        layoutGrid(display, { metrics: LEVEL_METRICS[1] }),
        Object.values(display.links),
      );
      const linkOfPath = new Map<string, Id[]>();
      for (const route of routes) {
        const d = pathData(route.points);
        linkOfPath.set(d, [...(linkOfPath.get(d) ?? []), route.linkId]);
      }
      const lines = await drawnLines(page);
      expect(lines).toHaveLength(routes.length);
      const linksByMark: Record<string, Id[]> = {};
      for (const line of lines) {
        const named = linkOfPath.get(line.d) ?? [];
        expect(named, `one link is drawn as ${line.d}`).toHaveLength(1);
        const [linkId = ''] = named;
        if (line.mark !== null) {
          (linksByMark[line.mark] ??= []).push(linkId);
        }
        if (line.mark === 'added') {
          expect(line.markerEnd, 'an added link has the accent arrowhead').toContain(
            'jm-connector-arrow-accent',
          );
        }
        if (line.mark === 'removed') {
          expect(line.dashArray, 'a removed link is dashed').not.toBe('none');
          expect(Number(line.opacity), 'a removed link is faded').toBeLessThan(1);
        }
      }
      const expectedLinks: Record<string, Id[]> = {};
      for (const kind of MARK_KINDS) {
        if (expected[kind].links.length > 0) {
          expectedLinks[kind] = expected[kind].links;
        }
      }
      for (const list of Object.values(linksByMark)) {
        list.sort();
      }
      expect(linksByMark, `the lines' marks match the ${role}'s expectedDiff`).toStrictEqual(
        expectedLinks,
      );
      // The removed links drawn above are version 1's own, not stand-ins.
      for (const id of expected.removed.links) {
        expect(base.links[id], `version 1 has the removed link ${id}`).toBeDefined();
      }
    });
  }
});
