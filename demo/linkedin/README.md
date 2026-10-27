# LinkedIn demo: scripts

The example for the LinkedIn video is in [STORY.md](STORY.md). Two scripts build it on a scratch
journeymapper server. Both talk only to 127.0.0.1 and refuse any other address.

| Script | Does |
| --- | --- |
| `build-example.mjs` | Creates the service, the journey, the cast, touchpoints, steps, links, purpose and hard limits through the server's `POST /api/commands`, adds the evidence on "Assess the baby by phone", then releases version 1 as My step does. Prints the ids as JSON. |
| `record-branch.mjs` | Claude's part. Starts the built MCP server over stdio, reads the pending account and the official version, and records the nurse's branch with `record_branch`. |

## Capture and render

The whole video, end to end, from the repo root:

```sh
pnpm build
node demo/linkedin/capture.mjs --out <dir>
node demo/linkedin/render.mjs --frames <dir> --out <dir>/demo.mp4
```

- `pnpm build` builds the server, the web app, the MCP server and the picture kit that the other
  two read from `dist`.
- `capture.mjs` starts the built server on a new scratch database in `<dir>/work`, runs
  `build-example.mjs`, and drives the container's Chromium through the story on 127.0.0.1 only:
  the grid on a 1440 × 1800 screen with the pointer drifting over it, My step on a 390 × 844 phone,
  the account typed in and saved, `record-branch.mjs` for Claude's part, saving and sharing on the
  phone, then the team opening her branch over the grid. It writes
  `<dir>/manifest.json`, `<dir>/claude.json` and the frames as `<dir>/<shot>/NNNN.png`, and logs
  every request the pages make in `<dir>/work/requests.json`. It stops if a page asks for anything
  outside 127.0.0.1, and leaves nothing running.
- `render.mjs` composes the frames into the 89-second video, `<dir>/demo.mp4`, with `cover.png`
  and `demo.srt` beside it. Before it draws anything it checks the timeline against STORY.md's
  storyboard, word for word, and stops on any difference.

Both use the Chromium that Playwright already has; never run `playwright install`. Name another
with `JOURNEYMAPPER_E2E_CHROMIUM`.

## Version 2: voiceover

Version 2 is Sebastian presenting the demo: his photo in a circle at the top, the line he's saying
beside it as a subtitle, and a soft ring round the photo that moves while he speaks. The words are
STORY.md's "Storyboard and voiceover" table, one subtitle per `/`; VOICEOVER.md is the read-along
script. The photo is `assets/sebastian.jpg`, a 512 × 512 square crop of `about-smile.jpg` from his
portfolio, otherwise unedited.

Silent, as now: each subtitle's time is its share of its beat by word count, and the ring follows a
speech envelope built from the words (a pulse per syllable, pauses at commas and full stops).

```sh
node demo/linkedin/render.mjs --frames <dir> --out <dir>/demo.mp4
```

With his recording (a phone voice memo is fine: m4a, mp3, wav or anything ffmpeg reads):

```sh
node demo/linkedin/render.mjs --frames <dir> --out <dir>/demo.mp4 \
  --audio voice.m4a --cues cues.json
```

- `--audio` adds the recording as AAC at 48 kHz, starting with the video, and the ring follows its
  real loudness, measured with ffmpeg. If it runs past 89 seconds, the end card holds until it
  ends.
- `--cues` is optional: a JSON list with one `{ "at": <seconds>, "text": "<the line>" }` per
  subtitle, in order, for when his pace differs from the timeline's. Each subtitle then shows from
  its `at` until just before the next. Without it, the subtitles keep the timeline's times. If a
  cue's words differ from STORY.md's, the script says so and the subtitle says what he said;
  update STORY.md to match before posting.
- `demo.srt` has one cue per subtitle, at its time, for LinkedIn's caption upload.

To add his recording: listen through once and note when each line starts (the table in
VOICEOVER.md gives the order), write those times into `cues.json`, then render with both options.

## Version 3: an introduction, a pointer, natural movement

Version 3 (89 seconds) adds Sebastian's introduction and drives the app the way a person does.

- **The intro.** Through the first two beats his photo is large and centred, with his name and
  "Service designer" under it and the blueprint faint behind. As he says "Here's the MVP." the
  photo settles into the top corner on an eased path, his line moves with it, and the working grid
  comes forward. One continuous move. The cover is beat 1: his face large, his name, the first line.
- **The pointer comes from the capture.** For every hover, click and tap, `capture.mjs` records
  where it happened, in CSS pixels of that shot, on the frame it led to:
  `pointer: { x, y, action }`, with `action` being `move`, `click` or `tap`. Phone screens that
  scroll are taken whole, with `scroll: { y, pageHeight }`.
- **The composer turns that into movement** (`compose/pointer.js` and `compose/frames.js`):
  - On the desktop, a classic arrow glides to each target on a gentle eased arc in 0.35 to 0.8 s
    by distance. It pauses 0.2 s over a target, and clicks with a slight press and a soft ripple.
  - On the phone, a soft tap circle presses and fades.
  - Each response dissolves in over 0.12 to 0.16 s, and pages scroll with an ease.
  - The camera follows on eased moves and comes close around the clicks.
  - The dictation's bursts still cut, as typing does.
- **Frame times.** A scene's `at` in `compose/timeline.js` gives each frame its time: when a hover
  lands, a click or tap happens, or a scroll starts. If the capture's frame count differs, the
  frames share the scene by their holds, and `render.mjs` says so.
- **The devices.** The browser is generic: a tab with the logo mark, back, forward and reload, and
  the address with a lock. So is the phone: a dark bezel, a camera pill, the status bar, a home
  indicator under the app, and faint side keys. Both are drawn outside the app's pixels.
- **The order.** Lene shares her branch on her phone first. Then the team opens Branches, her
  branch and Overlay on the working grid. Overlay is how a branch opens, already pressed, so the
  pointer points at it rather than clicking it again.

## Run it

By hand, step by step. From the repo root. Use a scratch database, and no `--seed`.

```sh
pnpm build

node --disable-warning=ExperimentalWarning apps/server/dist/main.js \
  --db /path/to/scratch/demo.sqlite --port 4610
```

In a second terminal:

```sh
node demo/linkedin/build-example.mjs --server http://127.0.0.1:4610 --out ids.json
```

Open http://127.0.0.1:4610/my-step and save the nurse's account (the text is in STORY.md, under
"The nurse's account"):

1. Pick the journey "A night call about a feverish baby".
2. Choose By role, then Call nurse.
3. Paste the account into "How it really works".
4. Select Save my account.

Then let Claude's part run:

```sh
node demo/linkedin/record-branch.mjs --server http://127.0.0.1:4610 --out branch.json
```

My step now shows the branch as a draft (`/my-step?branch=<id>`, the link the script prints). Saving
it privately and sharing it are done there, in the app.

To start over, stop the server, delete the database file and start it again. The build script stops if
the database already holds a service.

## Output

`build-example.mjs` writes progress to stderr and this JSON to stdout, or to `--out`:

```json
{
  "server": "http://127.0.0.1:4610",
  "serviceId": "...",
  "journeyId": "...",
  "versionId": "...",
  "stages": { "<stage name>": "<id>" },
  "lanes": { "<lane name>": "<id>" },
  "elements": { "<step title>": "<id>" },
  "cast": { "<name>": "<id>" },
  "touchpoints": { "<name>": "<id>" },
  "links": [{ "id": "...", "kind": "flow", "from": "<step title>", "to": "<step title>" }]
}
```

Ids come from a seeded generator, so a rerun on an empty database gives the same ids. Only
`versionId` differs, because the server makes it.

`record-branch.mjs` prints the answer of `record_branch` to stdout: a sentence and the result with
`branchId`, `lines`, `ids` and `reviewUrl`. `--out` writes that result alone. Without `--branch` it
takes the first pending account; with it, the account saved as that branch. It stops if the account
isn't the call nurse's. It also checks that the journey's draft, version 1 and the command log are
the same before and after.

## Content STORY.md doesn't give

`build-example.mjs` adds, so it is on record: the service audience, a one-line description for every step, the picture descriptions, the agents' accountable role (Clinical lead), what each hard limit applies to, the cast's colours, empty purpose `intent` and `operations`, and one piece of evidence (a `qualitative` internal guideline, the helpline's triage protocol for children under five) on "Assess the baby by phone".

## Checks

- Before it sends anything, `build-example.mjs` checks every picture recipe with the built picture
  kit (`validateRecipe`) and stops with the kit's message if one fails. The recipes use the kit's
  `baby`, `cot` and `night` light (B106), so the kit must have them.
- Run `pnpm build` again after changing the kit: the scripts read the built packages in `dist`.
