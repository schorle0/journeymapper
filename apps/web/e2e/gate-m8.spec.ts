import { checkInvariants } from '@journeymapper/model';
import type { Element, Id, JourneySnapshot } from '@journeymapper/model';
import { validateRecipe } from '@journeymapper/scenes/recipe';
import type { CastMember } from '@journeymapper/scenes/recipe';
import { seedRenders } from '@journeymapper/seed';
import type { Page } from '@playwright/test';

import { appPath, boxById, centreOf, elementByTitle, openApp, waitForSettled } from './app.js';
import { SEED_PLAN } from './branches.js';
import { detailsPanel } from './depth.js';
import { expect, test } from './fixtures.js';
import type { TestServer } from './fixtures.js';
import { cardDomId, expectGridMatchesServer } from './grid.js';
import {
  idOf,
  inboxItem,
  lineLabels,
  openInbox,
  reviewPanel,
  statusArea,
  suggestThroughMcp,
  waitForWaiting,
} from './review.js';
import {
  cardIds,
  cardPicture,
  castOf,
  chooseFilter,
  describeScene,
  DRAWING_LIMIT_MS,
  DRAWING_SIZE,
  expectNothingDrawn,
  expectPictureShown,
  fetchStored,
  FILTER_HIDES,
  filteredLayout,
  kitchenScene,
  makePng,
  measure,
  panelPicture,
  panelSection,
  PictureWatch,
  pictureSection,
  pngSize,
  renderKeyOf,
  sha256Hex,
  shownSize,
} from './visual.js';

// The M8 gate, end to end (docs/VISUAL-CONTRACT.md, the gate and 9), with the real pieces: the
// built app and server in Chromium, which draws scenes with SwiftShader, its software WebGL, and
// the built MCP server over stdio playing Claude's part, with no model.
//
// 1. The demo's drawings: on a fresh seeded database, level 1 shows all eight pictures from the
//    server's drawings, and the page draws none.
// 2. A scene recipe written in the panel is drawn in the page and kept on the server; the second
//    visit fetches it and draws nothing.
// 3. An image added with its description shows on the step; removing it asks first, and undo
//    brings it back.
// 4. Claude's `draw_pictures` through the real MCP server: a recipe the kit refuses files
//    nothing, with the kit's own words; one it can draw, with the cast member it needs, is filed,
//    accepted in the app, drawn there, and read back with `get_picture`.
// 5. A feeling set in the panel moves the face and its word in the feeling row, and the step's
//    picture follows: its render key changes, so a new drawing is made.
// 6. A touchpoint created on one step and placed on another in a different stage: choosing its
//    chip opens its panel and outlines exactly those two steps, and a step chosen in the panel
//    leads to it, even the one that was selected when the chip was chosen.
// 7. A status set in the panel shows on the card, and the toolbar's filter hides the steps it
//    leaves out, as the model's layout does.
//
// Drawing takes seconds in SwiftShader, so the tests that draw wait for it generously and report
// how long it took. The guards stay strict: a drawing not made yet answers 204, which logs
// nothing (B102).

/** A step of the frailty pathway without a picture: frontstage, in Cared for. */
const CHECK_MEDICINES = 'Check medicines at home';

/** Another frontstage step without a picture, in Return home. */
const HOME_CARE = 'Start the home care visits';

/** A backstage step without a picture, in Access care. */
const URGENCY = 'Decide how urgent it is';

/** A person step whose picture shows Grace, with a feeling: Anxious, -2. */
const ASK_FOR_HELP = 'Ask for help';

/** A step in Return home, for a second status. */
const EQUIPMENT = 'Fit equipment at home';

/** The seed's planned step, in Access care. */
const PLANNED_SEED_STEP = 'One number to ring, day and night';

/** The seed's at-risk step, in Manage change. */
const AT_RISK_SEED_STEP = 'Visit the same day';

/** Selects a step's card at level 1 with a click, and waits for the side panel to show it. */
async function selectStep(page: Page, element: Element): Promise<void> {
  const centre = centreOf(await boxById(page, cardDomId(element.id)));
  await page.mouse.click(Math.round(centre.x), Math.round(centre.y));
  await expect(
    detailsPanel(page).getByRole('heading', { name: `Element: ${element.title}` }),
  ).toBeVisible();
}

/** A step of the server's draft by title, with the draft it was read from. */
async function stepOf(
  server: TestServer,
  title: string,
): Promise<{ draft: JourneySnapshot; step: Element }> {
  const draft = await server.draft();
  return { draft, step: elementByTitle(draft, title) };
}

test.describe('Gate 2: pictures, drawn on this computer and cached', () => {
  test('the demo on a fresh database shows all eight pictures from its drawings at level 1, and the page draws none', async ({
    page,
    server,
  }) => {
    const watch = new PictureWatch(page);
    const draft = await server.draft();
    await openApp(page, appPath(server, 1), 1);
    await expectGridMatchesServer(page, server);

    // The steps with a picture, and the drawing each card shows: a frame in the person lane, a
    // thumbnail elsewhere (VISUAL-CONTRACT 5.2).
    const pictured = Object.values(draft.elements).filter(
      (element) => element.picture !== undefined,
    );
    expect(pictured).toHaveLength(8);
    const shown = await Promise.all(
      pictured.map(async (element) => {
        const framing = draft.lanes[element.laneId]?.kind === 'person' ? 'frame' : 'thumb';
        return { element, framing, key: await renderKeyOf(draft, element.id, framing) } as const;
      }),
    );
    expect(shown.filter((item) => item.framing === 'frame')).toHaveLength(5);
    // Every one is a drawing the seed ships (B96).
    const shipped = new Set((await seedRenders(SEED_PLAN)).map((render) => render.key));
    expect(shown.filter((item) => !shipped.has(item.key))).toEqual([]);

    for (const { element, framing } of shown) {
      const box = cardPicture(page, element.id);
      await expect(box).toHaveAttribute('data-framing', framing);
      await expectPictureShown(box);
      expect(await shownSize(box), `${element.title}'s ${framing}`).toStrictEqual(
        DRAWING_SIZE[framing],
      );
    }

    // Each came from the server with 200, the keys exactly those, and nothing was drawn.
    const asked = watch.renders({ method: 'GET' });
    expect([...new Set(asked.map((answer) => answer.key))].toSorted()).toStrictEqual(
      shown.map((item) => item.key).toSorted(),
    );
    expectNothingDrawn(watch, 'the demo at level 1');
    measure(
      `The demo at level 1: ${shown.length} pictures, ${asked.length} requests for drawings, ` +
        `all 200; ${watch.workers.length} workers`,
    );
  });

  test('a scene written in the panel is drawn in the page and kept on the server; the second visit fetches it and draws nothing', async ({
    page,
    server,
  }) => {
    test.setTimeout(180_000);
    const watch = new PictureWatch(page);
    const { draft, step } = await stepOf(server, CHECK_MEDICINES);
    expect(step.picture).toBeUndefined();
    await openApp(page, appPath(server, 3, { stageId: step.stageId, elementId: step.id }), 3);
    await expect(
      detailsPanel(page).getByRole('heading', { name: `Element: ${step.title}` }),
    ).toBeVisible();
    await expect(pictureSection(page).getByText('No picture', { exact: true })).toBeVisible();
    // The other pictures in the stage are the seed's drawings: nothing is drawn yet.
    expectNothingDrawn(watch, 'the stage before the scene');

    // A recipe in the kit's vocabulary, with Grace and the community nurse at her kitchen table,
    // written in the panel's scene form, which says the kit can draw it before it saves.
    const recipe = kitchenScene(draft, 'e2e-check-medicines');
    const description = 'The community nurse checks the medicines with Grace at her table.';
    const seq = await server.seq();
    await describeScene(page, recipe, description);
    const saved = performance.now();
    await server.waitForSeq(seq + 1);

    // One command: the step's picture is the scene, as written.
    const after = await server.draft();
    expect(after.elements[step.id]?.picture).toStrictEqual({ kind: 'scene', recipe, description });
    expect(checkInvariants(after)).toEqual([]);
    const key = await renderKeyOf(after, step.id, 'frame');

    // The panel and the expanded card show the same drawing once it is made.
    await expectPictureShown(panelPicture(page), DRAWING_LIMIT_MS);
    const drawnIn = performance.now() - saved;
    await expectPictureShown(cardPicture(page, step.id));
    await expect(panelPicture(page).locator('img')).toHaveAttribute('alt', description);
    expect(await shownSize(panelPicture(page))).toStrictEqual(DRAWING_SIZE.frame);
    measure(`A frame drawn in the page, from saved to shown: ${(drawnIn / 1000).toFixed(1)} s`);

    // First showing: the server had none (204), the page drew it once and stored it once.
    await expect.poll(() => watch.stored().length, { message: 'the drawing to be stored' }).toBe(1);
    const first = watch.renders({ key, method: 'GET' });
    expect(first.length).toBeGreaterThan(0);
    expect(first.map((answer) => answer.status)).toStrictEqual(first.map(() => 204));
    expect(watch.stored()).toStrictEqual([{ method: 'PUT', kind: 'render', key, status: 200 }]);
    expect(watch.workers, 'one drawing worker').toHaveLength(1);
    const stored = await fetchStored(server, 'renders', key);
    expect(stored.status).toBe(200);
    expect(stored.type).toBe('image/png');
    expect(pngSize(stored.bytes)).toStrictEqual(DRAWING_SIZE.frame);

    // The second visit: the same view after a reload fetches the drawing and draws nothing.
    watch.reset();
    await page.reload();
    await expect(page.locator('.jm-live--open')).toBeVisible();
    await waitForSettled(page, 3);
    await expectPictureShown(panelPicture(page));
    await expectPictureShown(cardPicture(page, step.id));
    const second = watch.renders({ key, method: 'GET' });
    expect(second.length).toBeGreaterThan(0);
    expect(second.map((answer) => answer.status)).toStrictEqual(second.map(() => 200));
    expectNothingDrawn(watch, 'the second visit');
  });

  test('an image added with its description shows on the step; removing it asks first, and undo brings it back', async ({
    page,
    server,
  }) => {
    const watch = new PictureWatch(page);
    const { step } = await stepOf(server, URGENCY);
    expect(step.picture).toBeUndefined();
    await openApp(page, appPath(server, 1), 1);
    await selectStep(page, step);

    // A small PNG made here: its id is the SHA-256 of its bytes.
    const png = makePng(48, 32, [14, 18, 51], [200, 30, 30]);
    const imageId = sha256Hex(png);
    const description = 'A whiteboard of the morning calls, the urgent ones marked red.';

    const chooser = page.waitForEvent('filechooser');
    await pictureSection(page).getByRole('button', { name: 'Add an image', exact: true }).click();
    await (await chooser).setFiles({ name: 'calls.png', mimeType: 'image/png', buffer: png });
    // Stored first; then the step takes it only once it has a description.
    const describe = pictureSection(page).getByRole('form', { name: 'Describe the image' });
    const field = describe.getByRole('textbox', { name: 'Picture description', exact: true });
    await expect(field).toBeFocused();
    expect(watch.answers.filter((answer) => answer.method === 'POST')).toStrictEqual([
      { method: 'POST', kind: 'picture', key: '', status: 200 },
    ]);
    const held = await fetchStored(server, 'pictures', imageId);
    expect(held.status).toBe(200);
    expect(held.type).toBe('image/png');
    expect(held.bytes.equals(png)).toBe(true);
    expect((await server.draft()).elements[step.id]?.picture).toBeUndefined();

    let seq = await server.seq();
    await field.fill(description);
    await describe.getByRole('button', { name: 'Use this image', exact: true }).click();
    await server.waitForSeq(seq + 1);
    const picture = { kind: 'image', imageId, description } as const;
    expect((await server.draft()).elements[step.id]?.picture).toStrictEqual(picture);

    // Shown in the panel with its description as its text, and on the card as a thumbnail.
    const expectShown = async () => {
      await expectPictureShown(panelPicture(page));
      await expect(panelPicture(page).locator('img')).toHaveAttribute(
        'src',
        `/api/pictures/${imageId}`,
      );
      await expect(panelPicture(page).getByRole('img', { name: description })).toBeVisible();
      await expect(pictureSection(page).locator('.jm-picture-panel__description')).toHaveText(
        description,
      );
      await expect(cardPicture(page, step.id)).toHaveAttribute('data-framing', 'thumb');
      await expectPictureShown(cardPicture(page, step.id));
      expect(await shownSize(panelPicture(page))).toStrictEqual({ width: 48, height: 32 });
    };
    await expectShown();

    // Remove asks first; Remove picture takes it off the step.
    await pictureSection(page).getByRole('button', { name: 'More for the picture' }).click();
    await page.getByRole('menuitem', { name: 'Remove the picture', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Remove the picture?' });
    await expect(dialog).toBeVisible();
    seq = await server.seq();
    await dialog.getByRole('button', { name: 'Remove picture', exact: true }).click();
    await server.waitForSeq(seq + 1);
    expect((await server.draft()).elements[step.id]?.picture).toBeUndefined();
    await expect(pictureSection(page).getByText('No picture', { exact: true })).toBeVisible();
    await expect(cardPicture(page, step.id)).toHaveCount(0);

    // Undo brings the same image back, with its description.
    seq = await server.seq();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await server.waitForSeq(seq + 1);
    expect((await server.draft()).elements[step.id]?.picture).toStrictEqual(picture);
    await expectShown();
    expect(
      watch.answers.filter((answer) => answer.kind === 'picture' && answer.status !== 200),
    ).toEqual([]);
    expectNothingDrawn(watch, 'an image');
  });

  test("Claude's draw_pictures: a recipe the kit refuses files nothing; one it can draw, with its new cast member, is accepted, drawn and read back", async ({
    page,
    server,
    mcp,
  }) => {
    test.setTimeout(180_000);
    const watch = new PictureWatch(page);
    const { draft, step } = await stepOf(server, HOME_CARE);
    expect(step.picture).toBeUndefined();
    await openApp(page, appPath(server, 1), 1);
    const claude = await mcp.connect('claude-code');

    // The prompt, as Claude Code fetches it: it reads the kit and the cast, and files one
    // suggestion.
    const prompt = await claude.prompt('draw_pictures', { journeyId: server.journeyId });
    expect(prompt).toContain('get_picture_kit');
    expect(prompt).toContain('suggest_changes');

    // Claude reads the kit and the journey's cast.
    const kit = await claude.call('get_picture_kit', { journeyId: server.journeyId });
    expect(kit.isError, kit.text).toBe(false);
    expect(
      (kit.structured?.cast as { name: string }[] | undefined)
        ?.map((member) => member.name)
        .toSorted(),
    ).toStrictEqual(
      castOf(draft)
        .map((member) => member.name)
        .toSorted(),
    );

    // The home care worker the picture needs isn't in the cast, so Claude adds her in the same
    // suggestion, under a placeholder the recipe names.
    const worker = {
      id: '$jo',
      name: 'Jo',
      role: 'Home care worker',
      look: {
        about: 'Woman in her 40s in a green tunic.',
        height: 1,
        build: 'medium',
        stoop: 0,
        skin: '#C68642',
        hair: { style: 'bun', colour: '#2B1D14' },
        glasses: false,
        top: { kind: 'tunic', colour: '#9BEBA4', trim: '#0E1233' },
        bottom: { kind: 'trousers', colour: '#0E1233' },
        shoes: '#141414',
      },
    };
    const description = "Jo, the home care worker, rings at Grace's door.";
    const recipe = (setting: string) => ({
      v: 1,
      frame: 'e2e-home-care',
      setting: { kind: setting, light: 'morning', door: 'closed' },
      people: [{ who: '$jo', at: 'step', action: 'ring-bell', toward: 'door' }],
      props: [{ kind: 'plant-pot', at: 'step.right' }],
    });
    const commands = (setting: string) => [
      { type: 'addCastMember', member: worker },
      {
        type: 'updateElement',
        elementId: step.id,
        patch: { picture: { kind: 'scene', recipe: recipe(setting), description } },
      },
    ];
    const cast: CastMember[] = [...castOf(draft), { ...worker, look: worker.look }];
    expect(validateRecipe(recipe('doorstep'), cast), 'the kit can draw the doorstep').toEqual([]);

    // A setting the kit doesn't know: refused with the kit's own words, and nothing filed.
    const [issue] = validateRecipe(recipe('spaceship'), cast);
    if (issue === undefined) {
      throw new Error('The kit should refuse a spaceship.');
    }
    const before = await server.suggestions();
    const refused = await claude.call('suggest_changes', {
      journeyId: server.journeyId,
      commands: commands('spaceship'),
    });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('nothing was filed');
    expect(refused.text).toContain(issue.message);
    expect(await server.suggestions(), 'nothing filed').toStrictEqual(before);

    // The one it can draw is filed, and waits in the app.
    const filed = await suggestThroughMcp(
      claude,
      { journeyId: server.journeyId, commands: commands('doorstep') },
      undefined,
      (id) => server.suggestion(id),
    );
    await waitForWaiting(page, 1, filed.returnedAt, 'A suggestion with a scene');
    const lines = [
      `Add 'Jo' (Home care worker) to the cast`,
      `Draw a picture for '${HOME_CARE}': ${description}`,
    ];
    expect(filed.suggestion.summary).toStrictEqual(lines);
    const jo = idOf(filed, '$jo');

    // Reviewed and accepted in the app: the cast gains Jo, and the step the scene naming her.
    await openInbox(page);
    await inboxItem(page, draft.journey.name).click();
    const review = reviewPanel(page);
    await expect(review.getByRole('heading', { level: 2, name: draft.journey.name })).toBeVisible();
    await waitForSettled(page, 1);
    expect(await lineLabels(page)).toStrictEqual(lines);
    const seq = await server.seq();
    await review.getByRole('button', { name: 'Accept 2 lines', exact: true }).click();
    await expect(
      statusArea(page).getByText('Accepted all 2 lines.', { exact: true }),
    ).toBeVisible();
    await server.waitForSeq(seq + 1);
    const accepted = await server.draft();
    expect(accepted.cast?.[jo]).toStrictEqual({ ...worker, id: jo });
    const picture = accepted.elements[step.id]?.picture;
    expect(picture).toStrictEqual({
      kind: 'scene',
      recipe: { ...recipe('doorstep'), people: [{ ...recipe('doorstep').people[0], who: jo }] },
      description,
    });
    expect(checkInvariants(accepted)).toEqual([]);

    // The app draws it: the card's thumbnail, made once and stored once.
    const key = await renderKeyOf(accepted, step.id, 'thumb');
    await waitForSettled(page, 1);
    await expectPictureShown(cardPicture(page, step.id), DRAWING_LIMIT_MS);
    expect(await shownSize(cardPicture(page, step.id))).toStrictEqual(DRAWING_SIZE.thumb);
    await expect.poll(() => watch.stored().length, { message: 'the drawing to be stored' }).toBe(1);
    expect(watch.stored()).toStrictEqual([{ method: 'PUT', kind: 'render', key, status: 200 }]);
    expect(watch.workers).toHaveLength(1);
    expect(pngSize((await fetchStored(server, 'renders', key)).bytes)).toStrictEqual(
      DRAWING_SIZE.thumb,
    );

    // Claude can now look at the picture the app drew: the thumbnail, with its description.
    const read = await claude.call('get_picture', { elementId: step.id });
    expect(read.isError, read.text).toBe(false);
    expect(read.structured).toMatchObject({
      elementId: step.id,
      hasPicture: true,
      drawn: true,
      kind: 'scene',
      description,
      renderKey: key,
      framing: 'thumb',
      mimeType: 'image/png',
    });
    expect(read.images).toHaveLength(1);
    expect(pngSize(Buffer.from(read.images[0]?.data ?? '', 'base64'))).toStrictEqual(
      DRAWING_SIZE.thumb,
    );
  });
});

test.describe('Gate 3: feelings in the feeling row, and the picture follows', () => {
  test("a feeling set in the panel moves the step's face and word, and its picture is drawn again with the new expression", async ({
    page,
    server,
  }) => {
    test.setTimeout(180_000);
    const watch = new PictureWatch(page);
    const { draft, step } = await stepOf(server, ASK_FOR_HELP);
    expect(step.feeling).toMatchObject({ score: -2, word: 'Anxious' });
    const oldKey = await renderKeyOf(draft, step.id, 'frame');
    await openApp(page, appPath(server, 1), 1);
    await selectStep(page, step);
    await expectPictureShown(cardPicture(page, step.id));

    // The face in the row before: low, its word red.
    const face = page.locator(
      `.jm-canvas__layer--current .jm-face-mark[data-element-id="${step.id}"]`,
    );
    await expect(face).toHaveAttribute('data-score', '-2');
    await expect(face).toHaveAccessibleName(`Anxious, at ${step.title}`);
    await expect(face.locator('.jm-face-mark__word--low')).toHaveText('Anxious');

    // Good, in a word and the person's own words; what it rests on stays as it was.
    const section = panelSection(page, 'Feeling');
    // A face is chosen by pressing it: the radio inside it is hidden from sight.
    const good = section.getByRole('radio', { name: 'Good', exact: true });
    await section
      .locator('.jm-faces__option')
      .filter({ has: page.getByRole('radio', { name: 'Good', exact: true }) })
      .click();
    await expect(good).toBeChecked();
    await section.getByRole('textbox', { name: 'Word', exact: true }).fill('Reassured');
    const quote = 'Someone rang me back within the hour.';
    await section.getByRole('textbox', { name: 'Their words', exact: true }).fill(quote);
    const seq = await server.seq();
    const saved = performance.now();
    await section.getByRole('button', { name: 'Save feeling', exact: true }).click();
    await server.waitForSeq(seq + 1);
    const after = await server.draft();
    expect(after.elements[step.id]?.feeling).toStrictEqual({
      score: 1,
      word: 'Reassured',
      quote,
      basis: step.feeling?.basis,
    });

    // The row: the face is up, its word beside it, and the sentence a reader hears says so.
    await expect(face).toHaveAttribute('data-score', '1');
    await expect(face).toHaveAccessibleName(`Reassured, at ${step.title}`);
    await expect(face.locator('.jm-face-mark__word')).toHaveText('Reassured');
    await expect(face.locator('.jm-face-mark__word--low')).toHaveCount(0);
    await expect(
      page.getByRole('toolbar', { name: 'Feeling', exact: true }),
    ).toHaveAccessibleDescription(new RegExp(`Reassured at "${step.title}"`));

    // The picture follows: Grace's expression is part of the render key, which changes, so the
    // page asks for the new drawing, has none (204), draws it and stores it.
    const newKey = await renderKeyOf(after, step.id, 'frame');
    expect(newKey).not.toBe(oldKey);
    await expect
      .poll(() => watch.stored().map((answer) => answer.key), {
        message: 'the new drawing to be stored',
        timeout: DRAWING_LIMIT_MS,
      })
      .toStrictEqual([newKey]);
    await expectPictureShown(cardPicture(page, step.id), DRAWING_LIMIT_MS);
    await expectPictureShown(panelPicture(page));
    measure(
      `A frame drawn again for a new feeling, from Save to stored: ` +
        `${((performance.now() - saved) / 1000).toFixed(1)} s`,
    );
    expect(watch.renders({ key: newKey, method: 'GET' }).map((answer) => answer.status)).toContain(
      204,
    );
    expect(watch.workers).toHaveLength(1);
    expect(pngSize((await fetchStored(server, 'renders', newKey)).bytes)).toStrictEqual(
      DRAWING_SIZE.frame,
    );
  });
});

test.describe('Gate 4: status and its filter; touchpoints placed and highlighted', () => {
  test('a touchpoint created on one step and placed on another: choosing its chip opens its panel and outlines both steps, in their two stages', async ({
    page,
    server,
  }) => {
    const { draft, step: first } = await stepOf(server, CHECK_MEDICINES);
    const second = elementByTitle(draft, HOME_CARE);
    expect(first.stageId).not.toBe(second.stageId);
    const name = 'Medicines list';
    await openApp(page, appPath(server, 1), 1);

    // Created on the first step, with its name and kind, and placed there in one change.
    await selectStep(page, first);
    let section = panelSection(page, 'Touchpoints');
    await section.getByRole('button', { name: 'Add a touchpoint', exact: true }).click();
    let form = section.getByRole('form', { name: 'Add a touchpoint', exact: true });
    await form.getByRole('combobox', { name: 'Touchpoint', exact: true }).selectOption({
      label: 'A new touchpoint',
    });
    await form.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
    await form.getByRole('combobox', { name: 'Kind', exact: true }).selectOption({
      label: 'Document',
    });
    let seq = await server.seq();
    await form.getByRole('button', { name: 'Add a touchpoint', exact: true }).click();
    await server.waitForSeq(seq + 1);
    const created = await server.draft();
    const touchpoint = Object.values(created.touchpoints ?? {}).find(
      (candidate) => candidate.name === name,
    );
    if (touchpoint === undefined) {
      throw new Error(`The registry has no "${name}".`);
    }
    expect(touchpoint).toStrictEqual({ id: touchpoint.id, name, kind: 'document' });
    expect(created.elements[first.id]?.touchpointIds).toStrictEqual([touchpoint.id]);
    await expect(section.getByRole('list', { name: 'Touchpoints this step uses' })).toContainText(
      name,
    );

    // Placed on the second step from the registry.
    await selectStep(page, second);
    section = panelSection(page, 'Touchpoints');
    await section.getByRole('button', { name: 'Add a touchpoint', exact: true }).click();
    form = section.getByRole('form', { name: 'Add a touchpoint', exact: true });
    await form.getByRole('combobox', { name: 'Touchpoint', exact: true }).selectOption({
      label: `${name} (document)`,
    });
    seq = await server.seq();
    await form.getByRole('button', { name: 'Add a touchpoint', exact: true }).click();
    await server.waitForSeq(seq + 1);
    const placed = await server.draft();
    expect(placed.elements[second.id]?.touchpointIds).toStrictEqual([touchpoint.id]);
    expect(checkInvariants(placed)).toEqual([]);

    // The touchpoint row shows its chip in both stages.
    const row = page.getByRole('toolbar', { name: 'Touchpoints', exact: true });
    const chips = row.locator(`button[data-touchpoint-id="${touchpoint.id}"]`);
    await expect(chips).toHaveCount(2);
    await expect(row.getByRole('group', { name: 'Cared for' })).toContainText(name);
    await expect(row.getByRole('group', { name: 'Return home' })).toContainText(name);
    const outlined = page.locator('.jm-canvas__layer--current .jm-card--uses-touchpoint');
    await expect(outlined).toHaveCount(0);

    // Choosing it: its panel, and exactly its two steps outlined and named as using it.
    await chips.first().click();
    await expect(chips.first()).toHaveAttribute('aria-pressed', 'true');
    const panel = detailsPanel(page);
    await expect(panel.getByRole('heading', { name: `Touchpoint: ${name}` })).toBeVisible();
    const steps = panel.locator('.jm-touchpoint-panel__step-title');
    await expect(steps).toHaveText([first.title, second.title]);
    await expect
      .poll(async () =>
        (await outlined.evaluateAll((cards) => cards.map((card) => card.id))).toSorted(),
      )
      .toStrictEqual([cardDomId(first.id), cardDomId(second.id)].toSorted());
    for (const element of [first, second]) {
      await expect(page.locator(`[id="${cardDomId(element.id)}"]`)).toHaveAccessibleName(
        new RegExp(`, uses ${name}$`),
      );
    }

    // The second step was the selection when the chip was chosen. Choosing it in the panel
    // still leads to it: its panel shows, and the touchpoint goes (VISUAL-CONTRACT 5.5).
    await expect(page.locator(`[id="${cardDomId(second.id)}"]`)).toHaveClass(/jm-selected/);
    await panel.getByRole('button', { name: new RegExp(`^${second.title}`) }).click();
    await expect(panel.getByRole('heading', { name: `Element: ${second.title}` })).toBeVisible();
    await expect(chips.first()).toHaveAttribute('aria-pressed', 'false');
    await expect(outlined).toHaveCount(0);

    // Chosen again, pressing its chip again lets the touchpoint go.
    await chips.first().click();
    await expect(chips.first()).toHaveAttribute('aria-pressed', 'true');
    await expect(outlined).toHaveCount(2);
    await chips.first().click();
    await expect(chips.first()).toHaveAttribute('aria-pressed', 'false');
    await expect(outlined).toHaveCount(0);
    await expect(panel.getByRole('heading', { name: `Element: ${second.title}` })).toBeVisible();

    // Chosen again, a step in its panel leads to that step, and the new selection lets it go.
    await chips.last().click();
    await expect(chips.last()).toHaveAttribute('aria-pressed', 'true');
    await panel.getByRole('button', { name: new RegExp(`^${first.title}`) }).click();
    await expect(panel.getByRole('heading', { name: `Element: ${first.title}` })).toBeVisible();
    await expect(chips.first()).toHaveAttribute('aria-pressed', 'false');
    await expect(outlined).toHaveCount(0);
    await expect(page.locator(`[id="${cardDomId(first.id)}"]`)).toHaveClass(/jm-selected/);
  });

  test('a status set in the panel shows on its card, and the toolbar filter hides the steps each choice leaves out, as the layout does', async ({
    page,
    server,
  }) => {
    test.setTimeout(90_000);
    const { draft, step } = await stepOf(server, CHECK_MEDICINES);
    const retiring = elementByTitle(draft, EQUIPMENT);
    const plannedSeed = elementByTitle(draft, PLANNED_SEED_STEP);
    const atRisk = elementByTitle(draft, AT_RISK_SEED_STEP);
    expect(plannedSeed.status).toBe('planned');
    expect(atRisk.status).toBe('atRisk');
    await openApp(page, appPath(server, 1), 1);

    // Planned, for a quarter: one command, and the card dashed with its word and date.
    await selectStep(page, step);
    let section = panelSection(page, 'Status');
    await section.getByRole('combobox', { name: 'Status', exact: true }).selectOption({
      label: 'Planned',
    });
    await section.getByRole('textbox', { name: 'Planned for', exact: true }).fill('Q3 2027');
    let seq = await server.seq();
    await section.getByRole('button', { name: 'Save status', exact: true }).click();
    await server.waitForSeq(seq + 1);
    expect((await server.draft()).elements[step.id]).toMatchObject({
      status: 'planned',
      plannedFor: 'Q3 2027',
    });
    const card = page.locator(`.jm-canvas__layer--current [id="${cardDomId(step.id)}"]`);
    await expect(card).toHaveClass(/jm-card--status-planned/);
    await expect(card).toHaveClass(/jm-card--dashed/);
    await expect(card.locator('.jm-card__status')).toHaveText('Planned · Q3 2027');

    // Retired, on another step: faded and struck through.
    await selectStep(page, retiring);
    section = panelSection(page, 'Status');
    await section.getByRole('combobox', { name: 'Status', exact: true }).selectOption({
      label: 'Retired',
    });
    seq = await server.seq();
    await section.getByRole('button', { name: 'Save status', exact: true }).click();
    await server.waitForSeq(seq + 1);
    await expect(page.locator(`[id="${cardDomId(retiring.id)}"]`)).toHaveClass(
      /jm-card--status-retired/,
    );
    await page.keyboard.press('Escape');
    const after = await server.draft();
    expect(checkInvariants(after)).toEqual([]);

    // Each filter shows exactly the cards of the model's layout with its statuses hidden.
    const expectFiltered = async (label: string, hidden: readonly Id[], shown: readonly Id[]) => {
      await chooseFilter(page, label);
      await waitForSettled(page, 1);
      const layout = filteredLayout(page, after, FILTER_HIDES[label] ?? []);
      await expect
        .poll(() => cardIds(page), { message: `the cards with ${label}` })
        .toStrictEqual(layout.cards.map((box) => cardDomId(box.elementId)).toSorted());
      for (const id of hidden) {
        await expect(page.locator(`[id="${cardDomId(id)}"]`), `${label} hides it`).toHaveCount(0);
      }
      for (const id of shown) {
        await expect(page.locator(`[id="${cardDomId(id)}"]`), `${label} shows it`).toHaveCount(1);
      }
    };
    await expectFiltered('Today', [step.id, plannedSeed.id, retiring.id], [atRisk.id]);
    await expectFiltered('Today and planned', [retiring.id], [step.id, plannedSeed.id, atRisk.id]);
    await expectFiltered('Everything', [], [step.id, plannedSeed.id, retiring.id, atRisk.id]);
    // The filter changes the view only: the blueprint is as it was.
    expect(await server.draft()).toStrictEqual(after);
  });
});
