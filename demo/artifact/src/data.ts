import type { Id, JourneyRecords, JourneySnapshot } from '@journeymapper/model';

import exported from '../data/night-helpline.json';

// The night-helpline journey's version 1, exported from the real app by
// scripts/export-data.mjs (demo/linkedin/STORY.md). Bundled into the page, so the blueprint draws
// at once with no request.

export interface DemoData {
  exportedAt: string;
  serviceName: string;
  journeyName: string;
  version: { id: Id; number: number; note: string; releasedAt: string };
  snapshot: JourneySnapshot;
  records: JourneyRecords;
  /** Each pictured step's drawing, by element id: a path beside the page. */
  pictures: Record<Id, string>;
}

/** The export, typed: the JSON is the server's own state, so it has the model's shape. */
export const DEMO: DemoData = exported as unknown as DemoData;

/** The nurse's account, word for word as STORY.md gives it, for "Use an example". */
export const EXAMPLE_ROLE = 'Call nurse';

export const EXAMPLE_ACCOUNT =
  "On paper I book a time at the night clinic. But a baby under three months with a fever goes straight to children's emergency. That's the rule. And at night I can't open the GP record, so I ask the parents everything again. The booking agent keeps offering clinic times I can't use.";
