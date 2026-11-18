import { myStepBrief, newId, rolesIn } from '@journeymapper/model';
import type { Element, Id, MyStepBrief } from '@journeymapper/model';

import { drawBlueprint } from './blueprint';
import type { BlueprintDrawing } from './blueprint';
import { checkBranch, checkReport } from './branch';
import type { CheckedBranch } from './branch';
import { DEMO, EXAMPLE_ACCOUNT, EXAMPLE_ROLE } from './data';
import { drawPicture } from './draw';
import {
  buildPicturePrompt,
  castOf,
  CHECK_RECIPE_TOOL_DESCRIPTION,
  CHECK_RECIPE_TOOL_NAME,
  CHECK_RECIPE_TOOL_SCHEMA,
  expressionOf,
  framingFor,
  pictureFrom,
  readPictureAnswer,
  recipeProblems,
  recipeReport,
  withPicture,
} from './picture';
import type { ScenePicture } from './picture';
import {
  buildPrompt,
  CHECK_TOOL_DESCRIPTION,
  CHECK_TOOL_NAME,
  CHECK_TOOL_SCHEMA,
  readAnswer,
} from './prompt';
import { capability, sampleErrorCode } from './runtime';
import type { Dictation, DictationState, Sample, SampleTool } from './runtime';
import {
  accountableText,
  AGENTS_HEADING,
  agentText,
  branchStatus,
  checkingText,
  DICTATION_NOTE,
  dictationEndText,
  ESCALATE_HEADING,
  ESCALATES_TO_TEXT,
  fixingText,
  GOOD_HEADING,
  HAPPENS_HEADING,
  inStageText,
  PASSED_TEXT,
  pictureAddedText,
  pictureDrawingText,
  pictureFailedText,
  pictureSketchingText,
  planStatus,
  problemsIntro,
  READING_TEXT,
  sampleErrorText,
  STOPPED_TEXT,
  UNAVAILABLE_TEXT,
  WRITING_TEXT,
} from './words';

// The hosted demo's page (demo/artifact/README.md): the team's blueprint in a browser window, and
// the worker's My step on a phone. The worker picks a role, says or types how the work really
// goes, and Claude (the Artifact's `sample` capability) drafts a branch, which journeymapper's own
// model checks and lays out. Everything renders before and without the two capabilities.

const { snapshot: BASE, records: RECORDS, version: VERSION } = DEMO;
/** The time the findings are judged at and new steps are verified at: when version 1 was made. */
const NOW = DEMO.exportedAt;
/** Version 1's cast, who the pictures are of. */
const CAST = castOf(BASE);
/** At most this many steps a branch adds get a picture. */
const MAX_PICTURES = 2;

// --- The DOM ---------------------------------------------------------------------------------------

function byId(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (found === null) {
    throw new Error(`The page has no #${id}.`);
  }
  return found;
}

function buttonById(id: string): HTMLButtonElement {
  const found = byId(id);
  if (!(found instanceof HTMLButtonElement)) {
    throw new Error(`#${id} isn't a button.`);
  }
  return found;
}

function textareaById(id: string): HTMLTextAreaElement {
  const found = byId(id);
  if (!(found instanceof HTMLTextAreaElement)) {
    throw new Error(`#${id} isn't a text box.`);
  }
  return found;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: { className?: string; text?: string } = {},
  children: readonly Node[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (options.className !== undefined) {
    node.className = options.className;
  }
  if (options.text !== undefined) {
    node.textContent = options.text;
  }
  node.append(...children);
  return node;
}

const reducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function reveal(node: HTMLElement): void {
  node.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
}

const dom = {
  service: byId('bp-service'),
  title: byId('bp-title'),
  version: byId('bp-version'),
  viewPlan: buttonById('view-plan'),
  viewBranch: buttonById('view-branch'),
  zoom: buttonById('zoom'),
  status: byId('bp-status'),
  canvas: byId('bp-canvas'),
  window: byId('bp-title').closest('section') as HTMLElement,
  where: byId('ms-where'),
  roles: byId('roles'),
  brief: byId('brief'),
  account: textareaById('account'),
  partial: byId('partial'),
  accountProblem: byId('account-problem'),
  mic: buttonById('mic'),
  micLabel: byId('mic-label'),
  micNote: byId('mic-note'),
  micMessage: byId('mic-message'),
  example: buttonById('example'),
  turn: buttonById('turn'),
  working: byId('working'),
  workingText: byId('working-text'),
  workingTime: byId('working-time'),
  stop: buttonById('stop'),
  claudeStatus: byId('claude-status'),
  problems: byId('problems'),
  problemsHeading: byId('problems-heading'),
  problemsIntro: byId('problems-intro'),
  problemsList: byId('problems-list'),
  retry: buttonById('retry'),
  result: byId('result'),
  resultHeading: byId('result-heading'),
  resultSummary: byId('result-summary'),
  resultMeta: byId('result-meta'),
  resultLines: byId('result-lines'),
  pictureNotes: byId('picture-notes'),
  share: buttonById('share'),
  restart: buttonById('restart'),
  sharedNote: byId('shared-note'),
};

// --- State ---------------------------------------------------------------------------------------

interface Branch {
  check: CheckedBranch;
  summary: string;
  role: string;
  /** The pictures drawn in the page for the steps it adds, as object URLs, by element id. */
  pictures: Readonly<Record<Id, string>>;
}

const state = {
  role: null as string | null,
  branch: null as Branch | null,
  shared: false,
  view: 'plan' as 'plan' | 'branch',
  zoomed: false,
  /** `undefined` until the runtime answers; `null` when Claude can't be asked in this view. */
  sample: undefined as Sample | null | undefined,
  tools: false,
  working: null as AbortController | null,
  /** The calls and drawings for the current branch's pictures; aborted when it goes. */
  sketching: null as AbortController | null,
  /** Object URLs of drawn pictures, revoked when their branch goes. */
  urls: [] as string[],
};

// --- The blueprint panel -------------------------------------------------------------------------

const drawings = new Map<string, BlueprintDrawing>();

function drawingFor(view: 'plan' | 'branch'): BlueprintDrawing {
  const branch = state.branch;
  const key = view === 'branch' && branch !== null ? 'branch' : 'plan';
  let drawing = drawings.get(key);
  if (drawing === undefined) {
    drawing =
      key === 'branch' && branch !== null
        ? drawBlueprint({
            snapshot: branch.check.overlay.display,
            records: RECORDS,
            now: NOW,
            pictures: picturesFor(branch),
            marks: branch.check.overlay.marks,
          })
        : drawBlueprint({ snapshot: BASE, records: RECORDS, now: NOW, pictures: DEMO.pictures });
    drawings.set(key, drawing);
  }
  return drawing;
}

/**
 * The pictures the branch's grid shows: version 1's drawings for steps whose picture the branch
 * left as it was, and the ones drawn in the page for the steps it adds.
 */
function picturesFor(branch: Branch): Record<Id, string> {
  const display = branch.check.overlay.display;
  const kept = Object.entries(DEMO.pictures).filter(
    ([id]) =>
      JSON.stringify(display.elements[id]?.picture) === JSON.stringify(BASE.elements[id]?.picture),
  );
  return { ...Object.fromEntries(kept), ...branch.pictures };
}

function renderBlueprint(): void {
  const showBranch = state.view === 'branch' && state.branch !== null && state.shared;
  const drawing = drawingFor(showBranch ? 'branch' : 'plan');
  const scroll = { left: dom.canvas.scrollLeft, top: dom.canvas.scrollTop };
  dom.canvas.innerHTML = drawing.svg;
  dom.canvas.style.setProperty('--natural-width', `${drawing.width}px`);
  dom.canvas.dataset['zoom'] = state.zoomed ? 'in' : 'fit';
  dom.canvas.scrollTo(scroll.left, scroll.top);
  dom.viewPlan.setAttribute('aria-pressed', String(!showBranch));
  dom.viewBranch.setAttribute('aria-pressed', String(showBranch));
  dom.viewBranch.disabled = !state.shared;
  dom.zoom.textContent = state.zoomed ? 'Fit' : 'Zoom in';
  dom.zoom.setAttribute('aria-pressed', String(state.zoomed));
  dom.status.textContent =
    showBranch && state.branch !== null
      ? branchStatus(state.branch.role, VERSION.number, drawing.counts)
      : planStatus(VERSION.number);
}

function showView(view: 'plan' | 'branch'): void {
  state.view = view;
  renderBlueprint();
}

// --- My step: the role and its brief -------------------------------------------------------------

function renderRoles(): void {
  const roles = rolesIn(BASE);
  dom.roles.replaceChildren(
    ...roles.map((role, index) => {
      const input = el('input');
      input.type = 'radio';
      input.name = 'role';
      input.value = role;
      input.id = `role-${index}`;
      input.setAttribute('aria-describedby', 'roles-hint');
      input.addEventListener('change', () => {
        if (input.checked) {
          chooseRole(role);
        }
      });
      return el('label', { className: 'chip' }, [input, el('span', { text: role })]);
    }),
  );
}

function part(heading: string, children: readonly Node[]): HTMLElement {
  return el('section', { className: 'ms-section' }, [
    el('h3', { className: 'ms-heading', text: heading }),
    ...children,
  ]);
}

function renderBrief(brief: MyStepBrief): void {
  const stageNames = new Map(brief.stages.map((stage) => [stage.id, stage.name]));
  const owners = new Map(
    brief.lanes.flatMap((lane) => lane.elements.map((element) => [element.id, element.ownerRole])),
  );
  const parts: HTMLElement[] = [];
  const good = brief.stages.filter((stage) => stage.intendedOutcome.trim() !== '');
  if (good.length > 0) {
    parts.push(
      part(
        GOOD_HEADING,
        good.map((stage) =>
          el('div', { className: 'ms-group' }, [
            el('h4', { className: 'ms-group__heading', text: stage.name }),
            el('p', { className: 'ms-text', text: stage.intendedOutcome }),
          ]),
        ),
      ),
    );
  }
  if (brief.lanes.length > 0) {
    parts.push(
      part(
        HAPPENS_HEADING,
        brief.lanes.map((lane) =>
          el('div', { className: 'ms-group' }, [
            el('h4', { className: 'ms-group__heading', text: lane.name }),
            el(
              'ul',
              { className: 'ms-steps' },
              lane.elements.map((element) => {
                const stageName = stageNames.get(element.stageId);
                const meta = [
                  element.ownerRole?.trim() ?? '',
                  stageName === undefined ? '' : inStageText(stageName),
                ].filter((text) => text !== '');
                return el('li', { className: 'ms-step' }, [
                  el('span', { className: 'ms-step__title', text: element.title }),
                  el('span', { className: 'ms-step__meta', text: meta.join(', ') }),
                ]);
              }),
            ),
          ]),
        ),
      ),
    );
  }
  if (brief.agents.length > 0) {
    parts.push(
      part(AGENTS_HEADING, [
        el(
          'ul',
          { className: 'ms-steps' },
          brief.agents.map((agent) => {
            const owner = owners.get(agent.elementId)?.trim() ?? '';
            const person = owner === '' ? agent.accountableRole : owner;
            return el('li', { className: 'ms-step' }, [
              el('span', { className: 'ms-step__title', text: agent.title }),
              el('span', {
                className: 'ms-step__meta',
                text: `${agentText(agent.agentName, agent.authority, person)} ${accountableText(agent.accountableRole)}`,
              }),
            ]);
          }),
        ),
      ]),
    );
  }
  if (brief.escalations.length > 0) {
    parts.push(
      part(ESCALATE_HEADING, [
        el(
          'ul',
          { className: 'ms-steps' },
          brief.escalations.map((line) =>
            el('li', { className: 'ms-step' }, [
              el('span', { className: 'ms-step__title', text: line.fromTitle }),
              el('span', {
                className: 'ms-step__meta',
                text: `${ESCALATES_TO_TEXT} ${line.toTitle}`,
              }),
            ]),
          ),
        ),
      ]),
    );
  }
  dom.brief.replaceChildren(...parts);
  dom.brief.hidden = parts.length === 0;
}

function chooseRole(role: string): void {
  state.role = role;
  for (const input of dom.roles.querySelectorAll<HTMLInputElement>('input[name="role"]')) {
    input.checked = input.value === role;
  }
  const result = myStepBrief(BASE, { kind: 'role', role });
  if (result.ok) {
    renderBrief(result.brief);
  } else {
    dom.brief.replaceChildren();
    dom.brief.hidden = true;
  }
  dom.where.textContent = `Role: ${role}`;
  clearAccountProblem();
}

// --- My step: the account and dictation ---------------------------------------------------------

function clearAccountProblem(): void {
  dom.accountProblem.hidden = true;
  dom.accountProblem.textContent = '';
  dom.account.removeAttribute('aria-invalid');
}

function showAccountProblem(text: string, focus: HTMLElement): void {
  dom.accountProblem.textContent = text;
  dom.accountProblem.hidden = false;
  if (focus === dom.account) {
    dom.account.setAttribute('aria-invalid', 'true');
  }
  focus.focus();
}

/** Adds a settled phrase from dictation, as the runtime gives it: with its own leading space. */
function appendSpoken(text: string): void {
  const current = dom.account.value;
  dom.account.value = current.trim() === '' ? text.trimStart() : `${current}${text}`;
  dom.account.scrollTop = dom.account.scrollHeight;
  clearAccountProblem();
}

function setUpDictation(dictation: Dictation): void {
  let current: DictationState = 'idle';
  const draw = (): void => {
    const listening = current === 'listening' || current === 'starting';
    dom.micLabel.textContent =
      current === 'starting'
        ? 'Starting…'
        : current === 'listening'
          ? 'Stop'
          : current === 'finishing'
            ? 'Finishing…'
            : 'Speak';
    dom.mic.setAttribute('aria-pressed', String(listening));
    dom.mic.disabled = current === 'finishing';
  };
  const off = (text: string): void => {
    dom.mic.hidden = true;
    dom.micNote.hidden = true;
    dom.micMessage.textContent = text;
  };
  const ended = (reason: string | undefined): void => {
    dom.partial.textContent = '';
    dom.micMessage.textContent = '';
    if (reason === undefined) {
      return;
    }
    const text = dictationEndText(reason);
    if (reason === 'not_granted' || reason === 'unavailable') {
      off(text ?? '');
    } else if (text !== null) {
      dom.micMessage.textContent = text;
    }
  };

  dictation.onState(({ state: next, reason }) => {
    current = next;
    draw();
    if (next === 'idle') {
      ended(reason);
    } else if (next === 'listening') {
      dom.micMessage.textContent = 'Listening. Press Stop when you have finished.';
    }
  });
  dictation.onPartial(({ text }) => {
    dom.partial.textContent = text;
  });
  dictation.onFinal(({ text }) => {
    dom.partial.textContent = '';
    appendSpoken(text);
  });
  dom.mic.addEventListener('click', () => {
    if (current === 'idle') {
      dom.micMessage.textContent = '';
      // Straight from the click, with nothing awaited before it: the runtime needs the gesture.
      dictation.start().catch((error: unknown) => {
        const code = sampleErrorCode(error);
        if (code === 'stopped' || code === 'dismissed') {
          return;
        }
        ended(code);
      });
    } else if (current === 'listening' || current === 'starting') {
      void dictation.stop();
    }
  });
  dom.mic.hidden = false;
  dom.micNote.hidden = false;
  dom.micNote.textContent = DICTATION_NOTE;
  draw();
}

// --- Claude --------------------------------------------------------------------------------------

let clock: number | undefined;

function setWorking(text: string): void {
  dom.workingText.textContent = text;
  dom.claudeStatus.textContent = text;
}

function startWorking(): void {
  dom.working.hidden = false;
  dom.turn.disabled = true;
  dom.retry.disabled = true;
  dom.problems.hidden = true;
  const started = Date.now();
  dom.workingTime.textContent = '0 s';
  window.clearInterval(clock);
  clock = window.setInterval(() => {
    dom.workingTime.textContent = `${Math.round((Date.now() - started) / 1000)} s`;
  }, 1000);
  setWorking(READING_TEXT);
}

function stopWorking(): void {
  window.clearInterval(clock);
  dom.working.hidden = true;
  dom.retry.disabled = false;
  updateTurn();
}

function updateTurn(): void {
  const ready = state.sample !== undefined && state.sample !== null;
  dom.turn.disabled = !ready || state.working !== null;
  if (state.sample === null) {
    dom.claudeStatus.textContent = UNAVAILABLE_TEXT;
  }
}

function claudeUnavailable(): void {
  state.sample = null;
  dom.problems.hidden = true;
  updateTurn();
}

function showProblems(problems: readonly string[], intro: string): void {
  dom.problemsHeading.textContent =
    problems.length > 0 ? "The branch didn't pass the check" : "Claude couldn't draft the branch";
  dom.problemsIntro.textContent = intro;
  dom.problemsList.replaceChildren(...problems.map((problem) => el('li', { text: problem })));
  dom.problemsList.hidden = problems.length === 0;
  dom.problems.hidden = false;
  dom.claudeStatus.textContent = '';
  dom.problemsHeading.focus();
  reveal(dom.problems);
}

function renderLines(branch: Branch): void {
  dom.resultLines.replaceChildren(...branch.check.lines.map((line) => el('li', { text: line })));
}

function showResult(branch: Branch): void {
  forgetPictures();
  state.branch = branch;
  state.shared = false;
  drawings.delete('branch');
  dom.resultSummary.textContent =
    branch.summary === '' ? 'Here is what your account changes in version 1.' : branch.summary;
  dom.resultMeta.textContent = `As ${branch.role}, over version ${VERSION.number}. Checked by journeymapper's model. Nothing official has changed.`;
  renderLines(branch);
  dom.share.hidden = false;
  dom.share.disabled = false;
  dom.sharedNote.hidden = true;
  dom.result.hidden = false;
  dom.claudeStatus.textContent = `Claude drafted a branch with ${branch.check.lines.length} changes.`;
  dom.resultHeading.focus();
  reveal(dom.result);
  renderBlueprint();
  void sketchPictures();
}

// --- Pictures for the steps a branch adds ---------------------------------------------------------

/** Stops any picture under way, takes its lines away and frees the drawings. */
function forgetPictures(): void {
  state.sketching?.abort();
  state.sketching = null;
  for (const url of state.urls) {
    URL.revokeObjectURL(url);
  }
  state.urls = [];
  dom.pictureNotes.replaceChildren();
}

/** The steps the branch adds, as they end up, in the order it adds them: the first two. */
function addedSteps(check: CheckedBranch): Element[] {
  return check.commands
    .flatMap((command) => {
      const step =
        command.type === 'addElement' ? check.after.elements[command.element.id] : undefined;
      return step === undefined ? [] : [step];
    })
    .slice(0, MAX_PICTURES);
}

/** The `check_recipe` tool: the kit's own check, once per picture. */
function recipeTool(): SampleTool {
  let used = false;
  return {
    name: CHECK_RECIPE_TOOL_NAME,
    description: CHECK_RECIPE_TOOL_DESCRIPTION,
    inputSchema: CHECK_RECIPE_TOOL_SCHEMA,
    execute(input) {
      if (used) {
        return 'You have had your one check. Answer now with your best recipe.';
      }
      used = true;
      let recipe: unknown = input['recipe'];
      if (typeof recipe === 'string') {
        try {
          recipe = JSON.parse(recipe) as unknown;
        } catch {
          // the kit names it
        }
      }
      return recipeReport(recipeProblems(recipe, CAST));
    },
  };
}

/** Claude's recipe for a step, checked by the kit: one call, one check round at most. */
async function sketch(sample: Sample, step: Element, signal: AbortSignal): Promise<ScenePicture> {
  const branch = state.branch;
  const value = await sample.json(
    buildPicturePrompt({
      snapshot: branch?.check.after ?? BASE,
      base: BASE,
      element: step,
      withTool: state.tools,
    }),
    { signal, cache: false, ...(state.tools ? { tools: [recipeTool()] } : {}) },
  );
  const answer = readPictureAnswer(value);
  if (answer === null) {
    throw new Error("Claude's answer wasn't a recipe.");
  }
  const checked = pictureFrom(answer, CAST, step.title);
  if (!checked.ok) {
    throw new Error(checked.problems.join(' '));
  }
  return checked.picture;
}

/**
 * For each step the branch adds (two at most), one after the other: Claude writes a recipe, the
 * kit checks it, the page draws it, and the picture goes into the branch and onto its card. Any
 * failure leaves the card as it is with one quiet line; the branch, Share and Plan work throughout.
 */
async function sketchPictures(): Promise<void> {
  const branch = state.branch;
  const sample = state.sample;
  if (branch === null) {
    return;
  }
  const controller = new AbortController();
  state.sketching = controller;
  const current = (): boolean => state.sketching === controller && !controller.signal.aborted;

  for (const step of addedSteps(branch.check)) {
    const note = el('li', { text: pictureSketchingText(step.title) });
    dom.pictureNotes.append(note);
    try {
      let picture: ScenePicture;
      if (step.picture?.kind === 'scene') {
        picture = {
          ...step.picture,
          recipe: step.picture.recipe as unknown as ScenePicture['recipe'],
        };
      } else {
        if (sample === undefined || sample === null) {
          throw new Error('Claude is not available.');
        }
        picture = await sketch(sample, step, controller.signal);
      }
      if (!current()) {
        return;
      }
      note.textContent = pictureDrawingText(step.title);
      const display = state.branch?.check.overlay.display ?? BASE;
      const expression = expressionOf(step);
      const png = await drawPicture({
        recipe: picture.recipe,
        cast: CAST,
        framing: framingFor(display, step),
        ...(expression === undefined ? {} : { expression }),
      });
      const now = state.branch;
      if (!current() || now === null) {
        return;
      }
      // The picture goes into the branch as a command, checked again by the model and the kit.
      const commands =
        step.picture === undefined
          ? withPicture(now.check.commands, step.id, picture)
          : now.check.commands;
      const check = checkBranch(BASE, commands, { newId, now: NOW });
      if (!check.ok) {
        throw new Error(check.problems.join(' '));
      }
      const url = URL.createObjectURL(png);
      state.urls.push(url);
      state.branch = { ...now, check, pictures: { ...now.pictures, [step.id]: url } };
      drawings.delete('branch');
      renderLines(state.branch);
      if (state.shared && state.view === 'branch') {
        renderBlueprint();
      }
      note.textContent = pictureAddedText(step.title);
    } catch (error) {
      if (!current()) {
        return;
      }
      note.textContent = pictureFailedText(step.title);
      if (error instanceof Error) {
        continue; // a drawing or a check that failed: the next step may still get one
      }
      const code = sampleErrorCode(error);
      if (code === 'cancelled') {
        note.remove();
        return;
      }
      if (
        [
          'not_granted',
          'sampling_disabled',
          'not_declared',
          'capability_disabled',
          'capability_removed',
        ].includes(code)
      ) {
        claudeUnavailable();
        return;
      }
      if (code === 'rate_limited') {
        return; // back off: no more pictures for this branch
      }
    }
  }
  if (state.sketching === controller) {
    state.sketching = null;
  }
}

/** The `check_branch` tool: the real check against version 1, run in the page. */
function checkTool(): SampleTool {
  let checks = 0;
  return {
    name: CHECK_TOOL_NAME,
    description: CHECK_TOOL_DESCRIPTION,
    inputSchema: CHECK_TOOL_SCHEMA,
    execute(input) {
      checks += 1;
      setWorking(checkingText(checks));
      let commands: unknown = input['commands'];
      if (typeof commands === 'string') {
        try {
          commands = JSON.parse(commands) as unknown;
        } catch {
          // checkBranch names it
        }
      }
      const check = checkBranch(BASE, commands, { newId, now: NOW });
      setWorking(check.ok ? PASSED_TEXT : fixingText(check.problems.length));
      return checkReport(check);
    },
  };
}

async function turnIntoBranch(): Promise<void> {
  const sample = state.sample;
  const role = state.role;
  const account = dom.account.value.trim();
  if (role === null) {
    const first = dom.roles.querySelector<HTMLInputElement>('input');
    showAccountProblem('Choose your role first.', first ?? dom.account);
    return;
  }
  if (account === '') {
    showAccountProblem('Write or say how it really works first.', dom.account);
    return;
  }
  if (sample === undefined || sample === null || state.working !== null) {
    return;
  }
  clearAccountProblem();
  // A new branch is coming: the old one's pictures stop.
  forgetPictures();
  const controller = new AbortController();
  state.working = controller;
  startWorking();
  const prompt = buildPrompt({
    snapshot: BASE,
    serviceName: DEMO.serviceName,
    versionNumber: VERSION.number,
    role,
    account,
    withTool: state.tools,
  });
  let writing = false;
  try {
    const value = await sample.json(prompt, {
      signal: controller.signal,
      cache: false,
      ...(state.tools ? { tools: [checkTool()] } : {}),
      onText: () => {
        if (!writing && dom.workingText.textContent === READING_TEXT) {
          writing = true;
          setWorking(WRITING_TEXT);
        }
      },
    });
    if (state.working !== controller) {
      return;
    }
    const answer = readAnswer(value);
    if (answer === null) {
      showProblems([], "Claude's answer wasn't a branch. Try again.");
      return;
    }
    // The page checks the final commands again: what is drawn has always passed the model.
    const check = checkBranch(BASE, answer.commands, { newId, now: NOW });
    if (!check.ok) {
      showProblems(check.problems, problemsIntro(check.problems.length));
      return;
    }
    showResult({ check, summary: answer.summary, role, pictures: {} });
  } catch (error) {
    if (state.working !== controller) {
      return;
    }
    const code = sampleErrorCode(error);
    if (code === 'cancelled') {
      dom.claudeStatus.textContent = STOPPED_TEXT;
    } else if (
      [
        'not_granted',
        'sampling_disabled',
        'not_declared',
        'capability_disabled',
        'capability_removed',
      ].includes(code)
    ) {
      claudeUnavailable();
    } else if (code === 'tools_unavailable') {
      // The check runs in the page instead; the worker asks again.
      state.tools = false;
      showProblems([], sampleErrorText('upstream_error'));
    } else {
      showProblems([], sampleErrorText(code));
    }
  } finally {
    if (state.working === controller) {
      state.working = null;
      stopWorking();
    }
  }
}

function share(): void {
  if (state.branch === null) {
    return;
  }
  state.shared = true;
  state.view = 'branch';
  dom.share.hidden = true;
  dom.sharedNote.textContent =
    'Shared. It shows your role, not your name. The team now sees your branch on the blueprint.';
  dom.sharedNote.hidden = false;
  renderBlueprint();
  dom.sharedNote.focus();
  // On a narrow screen the blueprint is above the phone: bring it into view.
  if (window.matchMedia('(max-width: 1099px)').matches) {
    dom.window.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }
}

function startAgain(): void {
  state.working?.abort();
  forgetPictures();
  state.branch = null;
  state.shared = false;
  state.view = 'plan';
  drawings.delete('branch');
  dom.result.hidden = true;
  dom.problems.hidden = true;
  dom.account.value = '';
  dom.partial.textContent = '';
  dom.claudeStatus.textContent = '';
  clearAccountProblem();
  renderBlueprint();
  updateTurn();
  dom.account.focus();
}

// --- Start ---------------------------------------------------------------------------------------

function start(): void {
  dom.service.textContent = DEMO.serviceName;
  dom.version.textContent = `Version ${VERSION.number}`;
  dom.title.textContent = DEMO.journeyName;
  dom.where.textContent = `Version ${VERSION.number}`;
  renderRoles();
  renderBlueprint();

  dom.viewPlan.addEventListener('click', () => {
    showView('plan');
  });
  dom.viewBranch.addEventListener('click', () => {
    showView('branch');
  });
  dom.zoom.addEventListener('click', () => {
    state.zoomed = !state.zoomed;
    renderBlueprint();
  });
  dom.account.addEventListener('input', clearAccountProblem);
  dom.example.addEventListener('click', () => {
    chooseRole(EXAMPLE_ROLE);
    dom.account.value = EXAMPLE_ACCOUNT;
    clearAccountProblem();
    dom.account.focus();
  });
  dom.turn.addEventListener('click', () => {
    void turnIntoBranch();
  });
  dom.retry.addEventListener('click', () => {
    void turnIntoBranch();
  });
  dom.stop.addEventListener('click', () => {
    state.working?.abort();
  });
  dom.share.addEventListener('click', share);
  dom.restart.addEventListener('click', startAgain);
  updateTurn();
  dom.claudeStatus.textContent = 'Connecting to Claude…';

  // The capabilities light up when the runtime answers; the page works without them.
  void capability('dictation').then((dictation) => {
    if (dictation !== null) {
      setUpDictation(dictation);
    }
  });
  void capability('sample').then(async (sample) => {
    if (sample === null) {
      claudeUnavailable();
      return;
    }
    try {
      const limits = await sample.limits();
      state.tools = limits.tools !== undefined;
    } catch {
      state.tools = false;
    }
    state.sample = sample;
    dom.claudeStatus.textContent = '';
    updateTurn();
  });
}

start();
