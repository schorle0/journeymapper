# Hosted demo: the night helpline as a claude.ai Artifact

A single web page (D48 in `docs/PLANNING.md`) that shows journeymapper's flow without installing
anything. Sebastian opens it on claude.ai and plays a worker: he picks a role in My step on the
phone, says how his part of the service really works, and Claude, running in the background
through the Artifact's `sample` capability, turns his words into a branch. journeymapper's own
model package, bundled into the page, checks the branch against version 1 and lays it out, and the
branch is then shown on top of the official blueprint. No server, no MCP. The page says it is a
demo: the tool itself runs on your own computer.

The example is the night-helpline journey from `demo/linkedin/STORY.md`. It is fictional.

## What runs in the page

| Part | From |
| --- | --- |
| The blueprint at level 1: stages, lanes, the four lines, the feeling row and curve, touchpoints, pictures, statuses and findings | The app's own SVG export, `apps/web/src/export/svg.ts`, over the model's `layoutGrid` and `routeConnectors` |
| The branch's marks: "New", "Changed" (with a dot), "Removed", "Moved", "Was here", an accent edge on a new card, the accent on a new link | `src/blueprint.ts`, drawn over the export from the layout's card rects, by the model's `branchOverlay` and the app's precedence (`canvas/marks.ts`) and words (`canvas/levels/words.ts`) |
| The roles, and each role's brief (What good looks like, What happens here, Agents involved, When to escalate) | The model's `rolesIn` and `myStepBrief`, with My step's words |
| The check | The model's `resolveDraft`, as `record_branch` runs it on the server, against version 1 (`src/branch.ts`), and the picture kit's `validateRecipe` for any scene picture |
| A picture for each step the branch adds | The picture kit: `describeKit` and `validateRecipe` (`@journeymapper/scenes/recipe`) in the page, and `drawScene` (`@journeymapper/scenes/render`, with three) in the app's own drawing worker, `apps/web/src/pictures/draw.worker.ts` (`src/picture.ts`, `src/draw.ts`) |
| My step's numbered lines | The model's `describeCommands` |
| Dictation | The Artifact's `dictation` capability (`src/main.ts`) |
| Claude | The Artifact's `sample` capability: one `sample.json` call per click (`src/main.ts`, `src/prompt.ts`) |

### The Claude step

One click on **Turn it into a branch** makes one `sample.json` call. Sampling remembers nothing, so
the prompt carries everything (`src/prompt.ts`): the instructions, version 1 in a compact form (the
purpose, stages, lanes, touchpoints, every step with its id, owner, description, status, feeling
and touchpoints, and the links), the role, the account word for word, the draft commands it may use
with `record_branch`'s placeholder rules and a worked example for a different account, and the
answer's format, `{ "commands": [...], "summary": "one sentence" }`.

The commands are limited to what a worker's account needs: `addElement`, `updateElement`,
`linkElements`, `unlinkElements` and `removeElement`, with no pictures.

Claude gets one page tool, `check_branch(commands)`, which runs the real check against version 1 and
answers "ok" with My step's lines, or every problem in the model's words. It is told to call it and
fix what it reports before it answers. The page then checks the final commands again: what is
drawn has always passed the model. If they still fail, the problems show in plain words with a
**Try again** button. Nothing is ever retried by the page itself.

If the runtime doesn't offer page tools (`sample.limits()` has no `tools`), the call goes without
the tool, and the page's own check is the only one. `Stop` aborts the call. A `not_granted` or any
other "not in this view" rejection hides the feature and says Claude isn't available here; a
`rate_limited` rejection asks the worker to wait and try again.

### A picture for each new step

Once the branch is checked and shown, each step it adds (two at most, one after the other) gets a
picture, while the branch, Share and Plan keep working:

1. A second, separate `sample.json` call asks Claude for a scene recipe ("Claude is sketching a
   picture for '…'…"). The prompt carries the kit's own vocabulary from `describeKit()` (settings,
   spots, poses, actions, props, lights and the recipe's fields; the JSON Schema and the cast's
   look fields are left out), version 1's cast with their ids, the new step, the two nearest steps'
   recipes from version 1 as style references, and "Night unless the step says otherwise". The
   answer is `{ recipe, description }`.
2. Claude gets one page tool, `check_recipe(recipe)`, which runs `validateRecipe` against the cast.
   It answers once; a second call is told to answer with its best recipe. The page checks the
   final recipe again.
3. The page draws it ("Drawing the picture for '…'…") in the framing the grid gives the card (a
   frame in the person lane, a thumbnail elsewhere) with the expression the step's feeling gives,
   as the app's `PictureFrame` does. The drawing worker is bundled by `build.mjs` and sits in the
   page as text (`#jm-draw-worker`); it starts from a blob URL and draws on an `OffscreenCanvas` with
   WebGL2. In the container's Chromium (SwiftShader, no GPU) a thumbnail takes about 5 s and a
   frame about 10 s.
4. The picture goes into the branch as an `updateElement` with `picture: { kind: 'scene', recipe,
   description }` right after the step's `addElement` (the model's line for an added step doesn't
   name its picture; this one says "Draw a picture for …"). The whole branch is checked again, the
   drawing becomes an object URL in the SVG export's picture map, and the blueprint is redrawn.

Any failure is quiet: a refusal, a recipe that still fails, no worker, no WebGL2, a timeout (two
minutes) or any error leaves the card without a picture and one muted line under the changes,
"Couldn't draw a picture for '…'." `not_granted` hides Claude as before; `rate_limited` stops the
pictures for that branch. Start again, or a new branch, stops any picture under way.

### Without the capabilities

The page renders fully before and without either capability. Without dictation, the mic button
stays hidden and typing works. Without Claude, the button stays unavailable and the page says so;
the blueprint, the roles and the briefs all work.

## Files

| Path | What |
| --- | --- |
| `data/night-helpline.json` | Version 1 of the journey, its records, and where each picture is, exported from the real app. Bundled into the page. |
| `pictures/*.png` | The seven drawings, in the framing level 1 gives each card (a frame in the person lane, a thumbnail elsewhere). |
| `src/` | The page in TypeScript: `main.ts` (the page), `blueprint.ts`, `branch.ts`, `prompt.ts`, `picture.ts` (the recipe prompt and check), `draw.ts` (the drawing worker), `runtime.ts` (the capabilities, typed from the runtime's definitions), `words.ts`, `data.ts`, and `page.html` and `page.css`. |
| `scripts/export-data.mjs` | Writes `data/` and `pictures/` from the real app. |
| `build.mjs` | Writes `dist/index.html` and `dist/pictures/`. |
| `test/` | The unit tests of the check and of the pictures, STORY.md's branch as draft commands, and a night recipe for its new step. |
| `scripts/browser-test.mjs` | The page in the container's Chromium, with a stub `window.claude`. |

## Build

From the repo root:

```sh
node demo/artifact/build.mjs
```

It bundles `src/main.ts` with the web app's own Vite into one IIFE, compiling the model's and the
app's TypeScript source straight in, and the app's drawing worker with the kit's render half and
three into a second one. It writes `dist/index.html` (page content only: no `<!doctype>`, `<html>`,
`<head>` or `<body>`, which the Artifact adds at publish) with the stylesheet, the script and the
worker's script (as text) inlined, and `dist/pictures/`. About 1 MB of page (the script 303 KB,
the worker 664 KB) and 1.4 MB of pictures.

To export the data again (only when the example changes), build the app and run the export. It
starts the built server on a scratch database, runs `demo/linkedin/build-example.mjs`, reads
version 1 from `GET /api/state`, opens level 1 in the container's Chromium so the app draws the
pictures, and fetches each drawing from `/api/renders/<key>`:

```sh
pnpm build
node demo/artifact/scripts/export-data.mjs
```

## Check

```sh
node_modules/.bin/tsc -p demo/artifact/tsconfig.json
npx eslint demo/artifact --max-warnings 0
npx prettier --check demo/artifact
node_modules/.bin/vitest run --config demo/artifact/vitest.config.mjs
node demo/artifact/build.mjs && node demo/artifact/scripts/browser-test.mjs --shots <dir>
```

The root `pnpm test` doesn't pick up `demo/`, so the unit test has its own config. The browser test
serves `dist/` on 127.0.0.1 in the Artifact's skeleton and runs three times at 1440 × 900 and at
390 × 844:

- with a fake dictation that speaks the nurse's account in partial and final phrases, and a fake
  `sample.json` that calls `check_branch` with a broken branch, then with STORY.md's branch, and
  answers with STORY.md's branch; then, for the new step's picture, calls `check_recipe` with a
  prop the kit lacks and answers with a night recipe (Lene at her desk with a headset), which the
  page draws in the container's Chromium;
- with a `sample.json` that answers with the broken branch first, for the error and Try again,
  with Stop tried first and reduced motion on, on a page with no `OffscreenCanvas`, so the picture
  can't be drawn and the quiet line shows;
- with `use()` giving `null` for both, for typing alone, and the roles by keyboard.

It logs every request and fails on any outside the page's own files and Google Fonts, whose
requests it answers from the web app's own font files.

## Publish

The orchestrator publishes it with the Artifact tool:

- `file_path`: `demo/artifact/dist/index.html`
- `files`: each of `pictures/assess-thumb.png`, `pictures/call-frame.png`,
  `pictures/clinic-frame.png`, `pictures/examine-thumb.png`, `pictures/notice-frame.png`,
  `pictures/questions-frame.png` and `pictures/settle-frame.png`, mapped to the same name under
  `demo/artifact/dist/`
- `capabilities`: `{ "dictation": {}, "sample": {} }`

The page asks for nothing but its own files and Google Fonts (Libre Franklin, Lora and Geist Mono,
with fallbacks).
