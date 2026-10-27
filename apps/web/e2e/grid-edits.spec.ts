import type { GridLayout, Id, JourneySnapshot } from '@journeymapper/model';
import type { Page } from '@playwright/test';

import {
  appPath,
  boxById,
  canvasBox,
  centreOf,
  elementByTitle,
  focusInfo,
  laneIdByName,
  openApp,
  pause,
  pointInside,
  stageIdByName,
} from './app.js';
import type { Point } from './app.js';
import { expect, test } from './fixtures.js';
import type { Guards, TestServer } from './fixtures.js';
import {
  cardDomId,
  cardPoint,
  cellPoint,
  cornerPoint,
  dragWithMouse,
  expectedAltMove,
  expectGridMatchesServer,
  horizontalGutterPoint,
  laneHeaderPoint,
  outsidePoint,
  placeOf,
  planDrop,
  stageHeaderPoint,
  verticalGutterPoint,
} from './grid.js';
import type { Direction, PlannedDrop } from './grid.js';

// The M1 gate "No edit can place an element outside a cell", end to end (contract 11): cards
// dragged with the real mouse at levels 1 and 2 to points inside other cells, on headers, in
// gutters, outside the grid and back onto themselves, and Alt + arrow moves from the grid's
// edges. After every action every card's DOM box lies inside its cell's DOM box, every card's
// and cell's box matches the layout within 1 px, and the server's draft passes
// `checkInvariants`; a drop outside every cell, and a move off the edge, send nothing at all.

// Tall enough that level 2 shows a whole stage of seven lanes, with the demo's pictures and the
// feeling and touchpoint rows (2,151 px at most since B107), above the floating toolbar, so every
// target is on screen.
test.use({ viewport: { width: 1600, height: 2400 } });

/** How long to wait before saying nothing was sent: far longer than a local round trip. */
const NOTHING_SENT_MS = 400;

/** The commands the page has posted so far. */
function commandPosts(guards: Guards): number {
  return guards.requests.filter(
    (request) => request.method === 'POST' && request.url.endsWith('/api/commands'),
  ).length;
}

/** Names of the frailty pathway's stages and lanes, as ids. */
interface Names {
  stage: (name: string) => Id;
  lane: (name: string) => Id;
}

function names(draft: JourneySnapshot): Names {
  return {
    stage: (name) => stageIdByName(draft, name),
    lane: (name) => laneIdByName(draft, name),
  };
}

/** One drag: which card, where to (a world point of the current layout), and what should happen. */
interface DragCase {
  card: string;
  label: string;
  to: (layout: GridLayout, ids: Names, elementId: Id) => Point;
  /**
   * What the release point means: a cell and slot the card moves to, its own place (so nothing
   * is sent), or no cell at all (so nothing is sent).
   */
  outcome: 'moves' | 'stays in its slot' | 'outside every cell';
}

/** What `planDrop` says a release does, in the words of `DragCase.outcome`. */
function plannedOutcome(plan: PlannedDrop): DragCase['outcome'] {
  if (plan.target === null) {
    return 'outside every cell';
  }
  return plan.moves ? 'moves' : 'stays in its slot';
}

/**
 * Drags a card as `drag` says and checks the outcome: when the model's `dropTarget` at the
 * release pixel moves it, exactly one log entry is written and the card is at that cell and slot;
 * otherwise no command is posted and the draft is unchanged. Either way the grid then matches the
 * layout and the draft passes `checkInvariants`. Returns the largest box error measured.
 */
async function dragAndCheck(
  page: Page,
  server: TestServer,
  guards: Guards,
  drag: DragCase,
): Promise<number> {
  const before = await expectGridMatchesServer(page, server);
  const ids = names(before.draft);
  const element = elementByTitle(before.draft, drag.card);
  const plan = planDrop(before, element.id, drag.to(before.layout, ids, element.id));
  expect(plannedOutcome(plan), drag.label).toBe(drag.outcome);
  const posts = commandPosts(guards);

  await dragWithMouse(page, plan.from, plan.to);

  if (plan.moves) {
    await server.waitForSeq(before.seq + 1);
    const after = await expectGridMatchesServer(page, server);
    expect(after.seq, `${drag.label}: one log entry`).toBe(before.seq + 1);
    expect(placeOf(after.draft, element.id), drag.label).toEqual(plan.target);
    return after.worstError;
  }
  await pause(NOTHING_SENT_MS);
  expect(commandPosts(guards), `${drag.label}: nothing is sent`).toBe(posts);
  const after = await expectGridMatchesServer(page, server);
  expect(after.seq, `${drag.label}: no log entry`).toBe(before.seq);
  expect(after.draft, `${drag.label}: the draft is unchanged`).toStrictEqual(before.draft);
  return after.worstError;
}

/** Clicks a card's centre with the mouse, which selects it and moves focus to it. */
async function clickCard(page: Page, elementId: Id): Promise<void> {
  const box = await boxById(page, cardDomId(elementId));
  const point = centreOf(box);
  const target = { x: Math.round(point.x), y: Math.round(point.y) };
  expect(pointInside(await canvasBox(page), target, 2), 'the card is on screen').toBe(true);
  await page.mouse.click(target.x, target.y);
  await expect.poll(async () => (await focusInfo(page)).id).toBe(cardDomId(elementId));
}

const ARROW_KEYS: Record<Direction, string> = {
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
};

/**
 * Presses Alt + an arrow on the focused card and checks the outcome against contract 8.3: at an
 * edge nothing is posted and nothing changes; otherwise exactly one log entry moves the card to
 * the expected cell and slot. Then the grid must match the layout. Focus must still be on the
 * card before each press, as a keyboard user would need it.
 */
async function altMoveAndCheck(
  page: Page,
  server: TestServer,
  guards: Guards,
  title: string,
  direction: Direction,
): Promise<{ moved: boolean; worstError: number }> {
  const before = await expectGridMatchesServer(page, server);
  const element = elementByTitle(before.draft, title);
  const label = `Alt + ${ARROW_KEYS[direction]} on "${title}"`;
  expect((await focusInfo(page)).id, `${label}: focus is on the card`).toBe(cardDomId(element.id));
  const expected = expectedAltMove(before.draft, element.id, direction);
  const posts = commandPosts(guards);

  await page.keyboard.press(`Alt+${ARROW_KEYS[direction]}`);

  if (expected === null) {
    await pause(NOTHING_SENT_MS);
    expect(commandPosts(guards), `${label}: nothing is sent at the edge`).toBe(posts);
    const after = await expectGridMatchesServer(page, server);
    expect(after.seq, `${label}: no log entry`).toBe(before.seq);
    expect(after.draft, `${label}: the draft is unchanged`).toStrictEqual(before.draft);
    return { moved: false, worstError: after.worstError };
  }
  await server.waitForSeq(before.seq + 1);
  const after = await expectGridMatchesServer(page, server);
  expect(after.seq, `${label}: one log entry`).toBe(before.seq + 1);
  expect(placeOf(after.draft, element.id), label).toEqual(expected);
  // A card that changed cell is drawn anew; focus must follow it there.
  await expect.poll(async () => (await focusInfo(page)).id).toBe(cardDomId(element.id));
  return { moved: true, worstError: after.worstError };
}

/** Writes a measurement to the test's output and its annotations. */
function report(text: string): void {
  console.log(text);
  test.info().annotations.push({ type: 'measurement', description: text });
}

// --- Drags -------------------------------------------------------------------------------------

/** Drags at level 1, across the whole journey. */
const LEVEL_1_DRAGS: DragCase[] = [
  {
    card: 'Keep up daily routines',
    label: 'to the middle of a cell with two cards',
    to: (layout, ids) =>
      cellPoint(layout, ids.stage('Cared for'), ids.lane('Frontstage'), 'middle'),
    outcome: 'moves',
  },
  {
    card: 'Keep up daily routines',
    label: 'to the top of another cell',
    to: (layout, ids) => cellPoint(layout, ids.stage('Access care'), ids.lane('Backstage'), 'top'),
    outcome: 'moves',
  },
  {
    card: 'Keep up daily routines',
    label: 'to the bottom of a cell in the last stage',
    to: (layout, ids) =>
      cellPoint(layout, ids.stage('Return home'), ids.lane('Backstage'), 'bottom'),
    outcome: 'moves',
  },
  {
    card: 'Keep up daily routines',
    label: 'onto a stage header',
    to: (layout, ids) => stageHeaderPoint(layout, ids.stage('Access care')),
    outcome: 'outside every cell',
  },
  {
    card: 'Keep up daily routines',
    label: 'onto a lane header',
    to: (layout, ids) => laneHeaderPoint(layout, ids.lane('Support')),
    outcome: 'outside every cell',
  },
  {
    card: 'Keep up daily routines',
    label: 'into the gutter between two stages',
    to: (layout) => verticalGutterPoint(layout, 2, 0),
    outcome: 'outside every cell',
  },
  {
    card: 'Keep up daily routines',
    label: 'into the gutter beside the lane headers',
    to: (layout) => verticalGutterPoint(layout, 0, 3),
    outcome: 'outside every cell',
  },
  {
    card: 'Keep up daily routines',
    label: 'into the gutter after the last stage',
    to: (layout) => verticalGutterPoint(layout, layout.stages.length, 2),
    outcome: 'outside every cell',
  },
  {
    card: 'Keep up daily routines',
    label: 'into the gutter between two lanes',
    to: (layout) => horizontalGutterPoint(layout, 1, 0),
    outcome: 'outside every cell',
  },
  {
    card: 'Keep up daily routines',
    label: 'into the gutter below the last lane',
    to: (layout) => horizontalGutterPoint(layout, layout.lanes.length, 4),
    outcome: 'outside every cell',
  },
  {
    card: 'Keep up daily routines',
    label: 'onto the corner above the lane headers',
    to: (layout) => cornerPoint(layout),
    outcome: 'outside every cell',
  },
  ...(['left', 'right', 'above', 'below'] as const).map((side): DragCase => ({
    card: 'Keep up daily routines',
    label: `outside the grid, ${side} it`,
    to: (layout) => outsidePoint(layout, side, 16),
    outcome: 'outside every cell',
  })),
  {
    card: 'Keep up daily routines',
    label: 'back onto itself',
    to: (layout, _ids, elementId) => cardPoint(layout, elementId),
    outcome: 'stays in its slot',
  },
  {
    card: 'Make a friendly check-in call',
    label: 'into the empty cell of the last lane in the first stage',
    to: (layout, ids) => cellPoint(layout, ids.stage('Stay well'), ids.lane('AI agents'), 'middle'),
    outcome: 'moves',
  },
  {
    card: 'Fit equipment at home',
    label: 'from the last stage to the first lane of the first stage',
    to: (layout, ids) => cellPoint(layout, ids.stage('Stay well'), ids.lane('Person'), 'top'),
    outcome: 'moves',
  },
  {
    card: 'Draft the call summary',
    label: 'an agent task along the agent lane to the last stage',
    to: (layout, ids) =>
      cellPoint(layout, ids.stage('Return home'), ids.lane('AI agents'), 'bottom'),
    outcome: 'moves',
  },
  {
    card: 'Draft the call summary',
    label: 'an agent task back onto itself',
    to: (layout, _ids, elementId) => cardPoint(layout, elementId),
    outcome: 'stays in its slot',
  },
  {
    card: 'Visit at home each week',
    label: 'to the top of its own cell',
    to: (layout, ids) => cellPoint(layout, ids.stage('Cared for'), ids.lane('Frontstage'), 'top'),
    outcome: 'moves',
  },
];

/** Drags at level 2, inside the stage "Access care". */
const LEVEL_2_DRAGS: DragCase[] = [
  {
    card: 'Ask for help',
    label: 'to the middle of another lane',
    to: (layout, ids) => cellPoint(layout, ids.stage('Access care'), ids.lane('Support'), 'middle'),
    outcome: 'moves',
  },
  {
    card: 'Ask for help',
    label: 'to the top of the last lane',
    to: (layout, ids) => cellPoint(layout, ids.stage('Access care'), ids.lane('AI agents'), 'top'),
    outcome: 'moves',
  },
  {
    card: 'Ask for help',
    label: 'back to the bottom of the first lane',
    to: (layout, ids) => cellPoint(layout, ids.stage('Access care'), ids.lane('Person'), 'bottom'),
    outcome: 'moves',
  },
  {
    card: 'Take the first call',
    label: 'onto the stage header',
    to: (layout, ids) => stageHeaderPoint(layout, ids.stage('Access care')),
    outcome: 'outside every cell',
  },
  {
    card: 'Take the first call',
    label: 'onto a lane header',
    to: (layout, ids) => laneHeaderPoint(layout, ids.lane('Data')),
    outcome: 'outside every cell',
  },
  {
    card: 'Take the first call',
    label: 'into the gutter between two lanes',
    to: (layout) => horizontalGutterPoint(layout, 3, 0),
    outcome: 'outside every cell',
  },
  {
    card: 'Take the first call',
    label: 'into the gutter below the last lane',
    to: (layout) => horizontalGutterPoint(layout, layout.lanes.length, 0),
    outcome: 'outside every cell',
  },
  {
    card: 'Take the first call',
    label: 'into the gutter beside the lane headers',
    to: (layout) => verticalGutterPoint(layout, 0, 1),
    outcome: 'outside every cell',
  },
  {
    card: 'Take the first call',
    label: 'into the gutter right of the stage',
    to: (layout) => verticalGutterPoint(layout, 1, 4),
    outcome: 'outside every cell',
  },
  {
    card: 'Take the first call',
    label: 'onto the corner above the lane headers',
    to: (layout) => cornerPoint(layout),
    outcome: 'outside every cell',
  },
  ...(['left', 'right', 'above', 'below'] as const).map((side): DragCase => ({
    card: 'Take the first call',
    label: `outside the grid, ${side} it`,
    to: (layout) => outsidePoint(layout, side, 16),
    outcome: 'outside every cell',
  })),
  {
    card: 'Take the first call',
    label: 'back onto itself',
    to: (layout, _ids, elementId) => cardPoint(layout, elementId),
    outcome: 'stays in its slot',
  },
  {
    card: 'Open the shared care record',
    label: 'to the top of the second lane',
    to: (layout, ids) => cellPoint(layout, ids.stage('Access care'), ids.lane('Frontstage'), 'top'),
    outcome: 'moves',
  },
];

test.describe('No edit can place an element outside a cell', () => {
  for (const [level, drags] of [
    [1, LEVEL_1_DRAGS],
    [2, LEVEL_2_DRAGS],
  ] as const) {
    test(`drags at level ${level} land in a cell or change nothing`, async ({
      page,
      server,
      guards,
    }) => {
      test.setTimeout(180_000);
      const draft = await server.draft();
      const stageId = stageIdByName(draft, 'Access care');
      await openApp(page, appPath(server, level, { stageId }), level);
      let worst = (await expectGridMatchesServer(page, server)).worstError;
      for (const drag of drags) {
        worst = Math.max(worst, await dragAndCheck(page, server, guards, drag));
      }
      const count = (outcome: DragCase['outcome']) =>
        drags.filter((drag) => drag.outcome === outcome).length;
      report(
        `Level ${level} drags: ${drags.length} (${count('moves')} moves, ` +
          `${count('stays in its slot')} back onto itself, ${count('outside every cell')} ` +
          `outside every cell), largest DOM box error ${worst.toFixed(4)} px`,
      );
    });
  }

  test('Alt + arrow moves at level 1 stop at every edge of the grid', async ({
    page,
    server,
    guards,
  }) => {
    test.setTimeout(180_000);
    await openApp(page, appPath(server, 1), 1);
    const draft = await server.draft();
    // Each card, then its moves: from the first lane and stage, into and along the last lane,
    // and from the last stage.
    const plan: [string, Direction[]][] = [
      ['Keep up daily routines', ['up', 'left', 'right', 'left', 'down', 'up']],
      ['Update the frailty score', ['down', 'down', 'right']],
      ['Fit equipment at home', ['right', 'left']],
      ['Rank the review list', ['down', 'right', 'right']],
    ];
    let moves = 0;
    let stops = 0;
    let worst = 0;
    for (const [title, directions] of plan) {
      await clickCard(page, elementByTitle(draft, title).id);
      for (const direction of directions) {
        const result = await altMoveAndCheck(page, server, guards, title, direction);
        worst = Math.max(worst, result.worstError);
        if (result.moved) {
          moves += 1;
        } else {
          stops += 1;
        }
      }
    }
    expect(stops, 'presses at an edge').toBeGreaterThanOrEqual(6);
    report(
      `Level 1 Alt + arrows: ${moves} moves, ${stops} stops at an edge, ` +
        `largest DOM box error ${worst.toFixed(4)} px`,
    );
  });

  test('Alt + arrow moves at level 2 stop at every edge of the grid', async ({
    page,
    server,
    guards,
  }) => {
    test.setTimeout(180_000);
    const draft = await server.draft();
    await openApp(page, appPath(server, 2, { stageId: stageIdByName(draft, 'Return home') }), 2);
    let moves = 0;
    let stops = 0;
    let worst = 0;
    const run = async (title: string, directions: Direction[]) => {
      await clickCard(page, elementByTitle(draft, title).id);
      for (const direction of directions) {
        const result = await altMoveAndCheck(page, server, guards, title, direction);
        worst = Math.max(worst, result.worstError);
        if (result.moved) {
          moves += 1;
        } else {
          stops += 1;
        }
      }
    };
    // From the first lane of the last stage: up and right are edges; left takes the focus
    // stage along to "Manage change".
    await run('Settle back at home', ['up', 'right', 'down', 'left']);
    await expect
      .poll(() => new URL(page.url()).searchParams.get('stage'))
      .toBe(stageIdByName(draft, 'Manage change'));
    // The last lane: down is an edge.
    await run('Rank the review list', ['down']);
    // From the top of a lane into the end of the lane above.
    await run('Hand over to the rapid response team', ['up', 'up']);
    expect(stops, 'presses at an edge').toBeGreaterThanOrEqual(3);
    report(
      `Level 2 Alt + arrows: ${moves} moves, ${stops} stops at an edge, ` +
        `largest DOM box error ${worst.toFixed(4)} px`,
    );
  });
});
