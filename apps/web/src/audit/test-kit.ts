import type {
  Command,
  Element as BlueprintElement,
  Id,
  JourneySnapshot,
} from '@journeymapper/model';

// A journey with a finding in every tier, for the audit's tests. It holds no test framework code
// and no seed import, so the app's own type-check (which leaves out *.test files) compiles it.

/** The hard limit the commands add, which applies to nothing. */
export const UNATTACHED_LIMIT = 'Nobody goes home on a Friday night.';

/** The source the commands add, last checked long ago, beside the seed's own stale source. */
export const STALE_SOURCE = 'Rota for the call team';

/** When the stale source was last checked: a year before the seed's clock. */
export const STALE_CHECKED_AT = '2025-10-17T12:00:00.000Z';

function elementTitled(draft: JourneySnapshot, title: string): BlueprintElement {
  const found = Object.values(draft.elements).find((element) => element.title === title);
  if (found === undefined) {
    throw new Error(`Expected the journey to hold the element "${title}".`);
  }
  return found;
}

function stageNamed(draft: JourneySnapshot, name: string): Id {
  const found = Object.values(draft.stages).find((stage) => stage.name === name);
  if (found === undefined) {
    throw new Error(`Expected the journey to hold the stage "${name}".`);
  }
  return found.id;
}

/**
 * Commands that give the frailty demo's draft a finding in every tier, beside the four it has
 * (two in tier 2, two in tier 3: the stale source on "Decide if they are ready to go home" and
 * the step "Book transport to the clinic"):
 *
 * - tier 1: the agent on "Draft the call summary" loses its escalation, and a hard limit that
 *   applies to nothing is added;
 * - tier 2: "Decide how urgent it is" loses its owner role;
 * - tier 3: "Take the first call", which has two fresh sources in the seed, gains a third one last
 *   checked a year ago;
 * - tier 4: "Access care" loses its intended outcome.
 *
 * So the audit has nine findings, five of them in tiers 1 and 2.
 */
export function everyTierCommands(
  draft: JourneySnapshot,
  ids: { limit: Id; source: Id },
): Command[] {
  const summary = elementTitled(draft, 'Draft the call summary');
  const agent = summary.agent;
  if (agent === undefined) {
    throw new Error('Expected "Draft the call summary" to have an agent.');
  }
  return [
    { type: 'bindAgent', elementId: summary.id, binding: { ...agent, escalatesTo: '' } },
    {
      type: 'addHardLimit',
      hardLimit: { id: ids.limit, text: UNATTACHED_LIMIT, appliesTo: [] },
    },
    {
      type: 'updateElement',
      elementId: elementTitled(draft, 'Decide how urgent it is').id,
      patch: { ownerRole: null },
    },
    {
      type: 'addSource',
      elementId: elementTitled(draft, 'Take the first call').id,
      source: {
        id: ids.source,
        label: STALE_SOURCE,
        system: 'SharePoint',
        freshness: {
          verifiedAt: STALE_CHECKED_AT,
          verifiedBy: { kind: 'feed', source: 'test' },
        },
      },
    },
    {
      type: 'setIntendedOutcome',
      stageId: stageNamed(draft, 'Access care'),
      intendedOutcome: '',
    },
  ];
}
