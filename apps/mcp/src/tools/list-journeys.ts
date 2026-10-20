import { journeyList, officialVersion } from '@journeymapper/model';
import type {
  Branch,
  Id,
  JourneyListEntry,
  JourneyListService,
  Proposal,
  Suggestion,
  WorkspaceState,
} from '@journeymapper/model';
import { z } from 'zod';

import { apiErrorResult, toolResult } from '../format.js';
import type { ToolDefinition } from './index.js';

// `list_journeys` (MCP-CONTRACT 7.5, BRANCH-CONTRACT 5, DECISION-CONTRACT 5.2): every service with
// its journeys, from the model's `journeyList`, with the number of pending suggestions waiting for
// each journey, its official version, the number of pending accounts waiting for Claude to
// structure them into branches, and the number of proposals open for a person to decide. It only
// reads.

const inputSchema = z.strictObject({});

/** A journey's official version in brief. */
export interface ListedOfficialVersion {
  id: Id;
  number: number;
  releasedAt: string;
}

/** A journey as `list_journeys` returns it: the model's entry, with versions and accounts. */
export interface ListedJourney extends JourneyListEntry {
  /** The journey's official version; null until version 1 is released. */
  officialVersion: ListedOfficialVersion | null;
  /** How many accounts saved in My step wait for a branch. */
  pendingAccounts: number;
  /** How many proposals are open: waiting for a person to decide, or being investigated. */
  openProposals: number;
}

/** A service as `list_journeys` returns it. */
export interface ListedService extends Omit<JourneyListService, 'journeys'> {
  journeys: ListedJourney[];
}

/** What `list_journeys` returns. */
export interface ListJourneysResult {
  services: ListedService[];
}

/** How many pending suggestions wait for each journey, by journey id. */
function pendingByJourney(suggestions: readonly Suggestion[]): Record<Id, number> {
  const counts = new Map<Id, number>();
  for (const { journeyId } of suggestions) {
    counts.set(journeyId, (counts.get(journeyId) ?? 0) + 1);
  }
  return Object.fromEntries(counts);
}

/** How many pending accounts wait for each journey, by journey id. */
function accountsByJourney(branches: readonly Branch[]): Record<Id, number> {
  const counts = new Map<Id, number>();
  for (const { journeyId, status } of branches) {
    if (status === 'pending') {
      counts.set(journeyId, (counts.get(journeyId) ?? 0) + 1);
    }
  }
  return Object.fromEntries(counts);
}

/** How many proposals are open for each journey, by journey id. */
function proposalsByJourney(proposals: readonly Proposal[]): Record<Id, number> {
  const counts = new Map<Id, number>();
  for (const { journeyId, status } of proposals) {
    if (status === 'open') {
      counts.set(journeyId, (counts.get(journeyId) ?? 0) + 1);
    }
  }
  return Object.fromEntries(counts);
}

/** The model's journey list with each journey's official version, pending accounts and open proposals added. */
function withVersionsAndAccounts(
  state: WorkspaceState,
  pendingSuggestions: Record<Id, number>,
  pendingAccounts: Record<Id, number>,
  openProposals: Record<Id, number>,
): ListJourneysResult {
  const { services } = journeyList(state, pendingSuggestions);
  return {
    services: services.map((service) => ({
      ...service,
      journeys: service.journeys.map((journey): ListedJourney => {
        const official = officialVersion(state, journey.id);
        return {
          ...journey,
          officialVersion:
            official === undefined
              ? null
              : { id: official.id, number: official.number, releasedAt: official.releasedAt },
          pendingAccounts: Object.hasOwn(pendingAccounts, journey.id)
            ? (pendingAccounts[journey.id] ?? 0)
            : 0,
          openProposals: Object.hasOwn(openProposals, journey.id)
            ? (openProposals[journey.id] ?? 0)
            : 0,
        };
      }),
    })),
  };
}

/** The sentence before the result: `2 services, 3 journeys.` */
export function listJourneysSentence(serviceCount: number, journeyCount: number): string {
  if (serviceCount === 0) {
    return 'No services yet.';
  }
  const services = `${serviceCount} service${serviceCount === 1 ? '' : 's'}`;
  const journeys = `${journeyCount} journey${journeyCount === 1 ? '' : 's'}`;
  return `${services}, ${journeys}.`;
}

/** The words added to the sentence when the pending suggestions couldn't be read. */
export function pendingUnreadableNote(reason: string): string {
  return ` Pending suggestions couldn't be read: ${reason}`;
}

/** The words added to the sentence when the pending accounts couldn't be read. */
export function accountsUnreadableNote(reason: string): string {
  return ` Pending accounts couldn't be read: ${reason}`;
}

/** The words added to the sentence when the open proposals couldn't be read. */
export function proposalsUnreadableNote(reason: string): string {
  return ` Open proposals couldn't be read: ${reason}`;
}

export const listJourneysTool: ToolDefinition<typeof inputSchema> = {
  name: 'list_journeys',
  title: 'List services and journeys',
  description:
    'Lists every service in journeymapper with its journeys: each journey has its id, name, ' +
    'number of stages, lanes and elements, the number of pending suggestions waiting for a ' +
    'person to review, its official version (officialVersion: id, number and release time, or ' +
    'null when none is released yet), the number of pending accounts waiting for you to ' +
    'structure them into branches (pendingAccounts), the number of proposals open for a person ' +
    'to decide (openProposals), and, when another journey opens it from one of its elements, ' +
    'which journey and element that is (childOf). ' +
    'Call this first, before anything else: the ids it gives are the ones every other tool ' +
    'needs, and ids are never guessed. Use get_blueprint_context for what is inside a journey. ' +
    'It only reads: nothing changes.',
  inputSchema,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async handler(_input, ctx) {
    const answer = await ctx.api.state();
    if (!answer.ok) {
      return apiErrorResult(answer.error);
    }
    // An older local server may not have the suggestions, branches or flow routes yet; the
    // journeys still matter, so what couldn't be read counts as none and the sentence says so.
    const suggestions = await ctx.api.listSuggestions({ status: 'pending' });
    const accounts = await ctx.api.listBranches({ status: 'pending' });
    const flow = await ctx.api.flow();
    const list = withVersionsAndAccounts(
      answer.value.state,
      suggestions.ok ? pendingByJourney(suggestions.value.suggestions) : {},
      accounts.ok ? accountsByJourney(accounts.value.branches) : {},
      flow.ok ? proposalsByJourney(flow.value.proposals) : {},
    );
    const journeyCount = list.services.reduce(
      (total, service) => total + service.journeys.length,
      0,
    );
    const notes =
      (suggestions.ok ? '' : pendingUnreadableNote(suggestions.error.message)) +
      (accounts.ok ? '' : accountsUnreadableNote(accounts.error.message)) +
      (flow.ok ? '' : proposalsUnreadableNote(flow.error.message));
    return toolResult(`${listJourneysSentence(list.services.length, journeyCount)}${notes}`, list);
  },
};
