// My step (docs/BRANCH-CONTRACT.md 6.2 and 6.7): the mobile-first page on `/my-step` where a
// frontline worker reads what should happen in their stage or role, writes how it really works,
// and previews, saves, shares or discards the branch Claude made of it. The host mounts `MyStep`
// on its route with the workspace store, which it starts and stops itself; the page owns its own
// URL. It is a page of its own that scrolls, so it goes outside the working grid's frame.
export { MyStep } from './MyStep.js';
export type { MyStepProps } from './MyStep.js';
export { MY_STEP_PATH, myStepHref, parseMyStepUrl, formatMyStepUrl } from './url.js';
export type { MyStepUrl, MyStepUrlFocus } from './url.js';
