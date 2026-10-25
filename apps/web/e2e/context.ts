import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, inflateRawSync } from 'node:zlib';

import { audit, isStale, officialVersion } from '@journeymapper/model';
import type {
  Actor,
  AuditFinding,
  Freshness,
  Id,
  JourneySnapshot,
  Source,
} from '@journeymapper/model';
import type { Locator, Page } from '@playwright/test';

import { dayText } from './decisions.js';
import { detailsPanel } from './depth.js';
import { expect } from './fixtures.js';
import type { TestServer } from './fixtures.js';
import { cardDomId } from './grid.js';
import type { McpSession, ToolAnswer } from './mcp.js';

// Helpers for the M7 end-to-end tests (docs/CONTEXT-CONTRACT.md 6): a step's sources as the side
// panel and the level 3 card show them, read from the DOM and held against the server's draft;
// the Sources section's buttons and forms by role and name; the Audit button, its badge and its
// panel, held against the model's `audit` of the server's state; `audit_blueprint` through the
// real MCP server; the agent guide; and the install artefacts `pnpm build` writes (4).

/** The repo's root: this file is in `apps/web/e2e`. */
const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/**
 * The time now. The app's clock and the test's are the same machine's, so freshness judged with
 * this agrees with what the app shows, away from the 90-day edge, which no seed source is near.
 */
export function nowIso(): string {
  return new Date().toISOString();
}

// --- The seed's sources --------------------------------------------------------------------------

/** The step whose one source is the seed's stale one. */
export const STALE_STEP = 'Decide if they are ready to go home';

/** The seed's stale source: checked 150 days before the seed's clock, on a web address. */
export const STALE_SOURCE = 'Local hospital discharge policy';

/** A step with two sources: a web address with its system, and a system with no location. */
export const FIRST_CALL = 'Take the first call';

/** A step whose one source has a plain location rather than a web address. */
export const PLAN_HANDOVER = 'Pass the plan to the community team';

/** A step's sources in a draft, in their order; empty when it has none. */
export function sourcesOf(draft: JourneySnapshot, elementId: Id): Source[] {
  const element = draft.elements[elementId];
  if (element === undefined) {
    throw new Error(`The draft has no element ${elementId}.`);
  }
  return element.sources ?? [];
}

/** A step's source by its label; throws when there isn't exactly one. */
export function sourceByLabel(draft: JourneySnapshot, elementId: Id, label: string): Source {
  const found = sourcesOf(draft, elementId).filter((source) => source.label === label);
  const [source] = found;
  if (found.length !== 1 || source === undefined) {
    throw new Error(`Expected one source labelled "${label}", found ${found.length}.`);
  }
  return source;
}

/**
 * Expects a freshness to say "checked now, by `by`": at or after `from` and at or before `to`,
 * both `Date.now()` in the test. The app's clock moves on once a minute (`useNow`), so `from` is
 * taken before the page was opened.
 */
export function expectCheckedBetween(
  freshness: Freshness,
  from: number,
  to: number,
  by: Actor,
): void {
  const at = Date.parse(freshness.verifiedAt);
  expect(at, `checked at ${freshness.verifiedAt}, after the page opened`).toBeGreaterThanOrEqual(
    from,
  );
  expect(at, `checked at ${freshness.verifiedAt}, before the server held it`).toBeLessThanOrEqual(
    to,
  );
  expect(freshness.verifiedBy).toStrictEqual(by);
}

// --- A source on screen ------------------------------------------------------------------------

/** What one source line shows (`SourceLine`), read from the DOM. */
export interface SourceLineView {
  label: string;
  /** The label's link, when it is one: its address as written, its target and its rel. */
  link: { href: string; target: string | null; rel: string | null } | null;
  /** The location written after the label, when it isn't a web address. */
  location: string | null;
  system: string | null;
  /** "Checked 17 Oct 2026". */
  checked: string;
  /** The stale warning's words, when it shows. */
  warning: string | null;
}

/**
 * What a source's line must show (CONTEXT-CONTRACT 2.7): its label as a link opening in a new tab
 * with `rel="noopener noreferrer"` only when its address starts with `http://` or `https://`, else
 * as text with the location after it; its system; `Checked <date>`; and the stale warning when it
 * was last checked more than 90 days before `now`.
 */
export function expectedLine(source: Source, now: string): SourceLineView {
  const { url } = source;
  const web = url !== undefined && (url.startsWith('http://') || url.startsWith('https://'));
  return {
    label: source.label,
    link: web ? { href: url, target: '_blank', rel: 'noopener noreferrer' } : null,
    location: web ? null : (url ?? null),
    system: source.system ?? null,
    checked: `Checked ${dayText(source.freshness.verifiedAt)}`,
    warning: isStale(source.freshness, now) ? 'Not verified for 90 days' : null,
  };
}

/** Every source line inside `container`, in order, as the DOM has them. */
export async function readSourceLines(container: Locator): Promise<SourceLineView[]> {
  return container.locator('.jm-source').evaluateAll((nodes) =>
    nodes.map((node) => {
      const text = (selector: string) => node.querySelector(selector)?.textContent.trim() ?? null;
      const anchor = node.querySelector('a');
      return {
        label: (anchor ?? node.querySelector('.jm-source__label'))?.textContent.trim() ?? '',
        link:
          anchor === null
            ? null
            : {
                href: anchor.getAttribute('href') ?? '',
                target: anchor.getAttribute('target'),
                rel: anchor.getAttribute('rel'),
              },
        location: text('.jm-source__location'),
        system: text('.jm-source__system'),
        checked: text('.jm-freshness__text') ?? '',
        warning: text('.jm-freshness__warning'),
      };
    }),
  );
}

/** The element panel's Sources section, in the side panel. */
export function sourcesSection(page: Page): Locator {
  return detailsPanel(page).getByRole('region', { name: 'Sources', exact: true });
}

/** The Sources list on a step's expanded card at level 3. */
export function cardSources(page: Page, elementId: Id): Locator {
  return page.locator(`.jm-canvas__layer--current [id="${cardDomId(elementId)}"] .jm-source-list`);
}

/** The ids of the sources the panel lists, in order. */
export async function panelSourceIds(page: Page): Promise<string[]> {
  return sourcesSection(page)
    .locator('li[data-source-id]')
    .evaluateAll((items) => items.map((item) => item.getAttribute('data-source-id') ?? ''));
}

/**
 * Waits until the panel, and the expanded card unless `card` is false, show exactly the step's
 * sources in the server's draft, line for line, and returns them. The caller checks first that
 * the server holds what it expects, so this can't pass on a state from before.
 */
export async function expectSourcesShown(
  page: Page,
  server: TestServer,
  elementId: Id,
  { card = true }: { card?: boolean } = {},
): Promise<Source[]> {
  let shown: Source[] = [];
  await expect(async () => {
    const sources = sourcesOf(await server.draft(), elementId);
    const now = nowIso();
    const lines = sources.map((source) => expectedLine(source, now));
    expect(await panelSourceIds(page), 'the panel lists the sources in order').toStrictEqual(
      sources.map((source) => source.id),
    );
    expect(await readSourceLines(sourcesSection(page)), 'the panel').toStrictEqual(lines);
    if (card) {
      expect(await readSourceLines(cardSources(page, elementId)), 'the card').toStrictEqual(lines);
    }
    shown = sources;
  }).toPass({ timeout: 5000, intervals: [50, 100, 250] });
  return shown;
}

/** A source's `Mark as checked` button, named after its words and the source's label. */
export function checkButton(page: Page, label: string): Locator {
  return sourcesSection(page).getByRole('button', {
    name: `Mark as checked: ${label}`,
    exact: true,
  });
}

/**
 * A source's `···` button, `More for <label>`, which holds Edit and Remove since M8 (round 4,
 * VISUAL-CONTRACT 5.5). Focus comes back to it when an edit closes or a removal is cancelled.
 */
export function sourceMore(page: Page, label: string): Locator {
  return sourcesSection(page).getByRole('button', { name: `More for ${label}`, exact: true });
}

/** An item of a source's `···` menu, named after its words and the source's label. */
export function sourceMenuItem(page: Page, action: 'Edit' | 'Remove', label: string): Locator {
  return sourcesSection(page).getByRole('menuitem', { name: `${action}: ${label}`, exact: true });
}

/** Opens a source's `···` menu and chooses Edit or Remove, as a person does. */
export async function chooseSourceAction(
  page: Page,
  action: 'Edit' | 'Remove',
  label: string,
): Promise<void> {
  const more = sourceMore(page, label);
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await sourceMenuItem(page, action, label).click();
}

/** The section's `Add source` button, there while its form is closed. */
export function addSourceButton(page: Page): Locator {
  return sourcesSection(page).getByRole('button', { name: 'Add source', exact: true });
}

/** The parts of the form for a new source (`Add source`) or an edit (`Edit source`). */
export function sourceForm(page: Page, name: 'Add source' | 'Edit source') {
  const form = sourcesSection(page).getByRole('form', { name, exact: true });
  return {
    form,
    label: form.getByRole('textbox', { name: 'Label', exact: true }),
    location: form.getByRole('textbox', { name: 'Link or location', exact: true }),
    system: form.getByRole('textbox', { name: 'System', exact: true }),
    submit: form.getByRole('button', {
      name: name === 'Add source' ? 'Add source' : 'Save source',
      exact: true,
    }),
    cancel: form.getByRole('button', { name: 'Cancel', exact: true }),
  };
}

// --- The audit in the app ----------------------------------------------------------------------

/** The top bar's Audit button. Its name counts tiers 1 and 2: "Audit, 2 to fix first". */
export function auditButton(page: Page): Locator {
  return page.getByRole('button', { name: /^Audit(, \d+ to fix first)?$/ });
}

/** The badge on the Audit button, there only while tiers 1 and 2 have findings. */
export function auditBadge(page: Page): Locator {
  return auditButton(page).locator('.jm-suggestions-button__badge');
}

/** The Audit panel, in the side panel's place. */
export function auditPanel(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Audit', exact: true });
}

/** The Audit button's name for this many findings to fix first (CONTEXT-CONTRACT 3.4). */
export function auditButtonName(first: number): string {
  return first > 0 ? `Audit, ${first} to fix first` : 'Audit';
}

/** Opens the Audit panel with its button, unless it is open already. */
export async function openAudit(page: Page): Promise<void> {
  if (!(await auditPanel(page).isVisible())) {
    await auditButton(page).click();
  }
  await expect(auditPanel(page)).toBeVisible();
}

/** A finding's button in the Audit panel: its name is the message, then the fix. */
export function findingButton(page: Page, finding: AuditFinding): Locator {
  return auditPanel(page).getByRole('button', {
    name: `${finding.message} ${finding.fix}`,
    exact: true,
  });
}

/** One tier's section of the Audit panel, as the DOM has it. */
export interface AuditTierView {
  /** The section's accessible name, which is its heading. */
  tierName: string;
  findings: { message: string; fix: string }[];
}

/** The Audit panel's sections, in order, each with its findings in order. */
export async function readAuditPanel(page: Page): Promise<AuditTierView[]> {
  return auditPanel(page)
    .locator('section.jm-audit__tier')
    .evaluateAll((sections) =>
      sections.map((section) => {
        const labelledBy = section.getAttribute('aria-labelledby') ?? '';
        return {
          tierName: document.getElementById(labelledBy)?.textContent.trim() ?? '',
          findings: Array.from(section.querySelectorAll('button.jm-audit-finding'), (button) => ({
            message: button.querySelector('.jm-audit-finding__message')?.textContent ?? '',
            fix: button.querySelector('.jm-audit-finding__fix')?.textContent ?? '',
          })),
        };
      }),
    );
}

/** The sections the panel must show for these findings: one per tier that has any, in order. */
export function expectedAuditView(findings: readonly AuditFinding[]): AuditTierView[] {
  const views: AuditTierView[] = [];
  for (const tier of [1, 2, 3, 4] as const) {
    const inTier = findings.filter((finding) => finding.tier === tier);
    const [first] = inTier;
    if (first !== undefined) {
      views.push({
        tierName: first.tierName,
        findings: inTier.map(({ message, fix }) => ({ message, fix })),
      });
    }
  }
  return views;
}

/** The model's `audit` of a journey's draft on the server, now; the frailty pathway by default. */
export async function auditOnServer(
  server: TestServer,
  journeyId: Id = server.journeyId,
): Promise<AuditFinding[]> {
  const journey = (await server.state()).state.journeys[journeyId];
  if (journey === undefined) {
    throw new Error(`The server has no journey ${journeyId}.`);
  }
  return audit(journey.draft, journey.records, nowIso());
}

/** How many of the findings are about one step: the red dot on its card (VISUAL-CONTRACT 5.2). */
export function findingsAbout(findings: readonly AuditFinding[], elementId: Id): number {
  return findings.filter(
    (finding) => finding.target.kind === 'element' && finding.target.id === elementId,
  ).length;
}

/** A card's findings in words, as its name says them: none, "1 finding" or "3 findings". */
export function findingsWords(count: number): string[] {
  return count === 0 ? [] : [count === 1 ? '1 finding' : `${count} findings`];
}

/** How many findings are in tiers 1 and 2: the Audit button's badge. */
export function firstToFix(findings: readonly AuditFinding[]): number {
  return findings.filter((finding) => finding.tier <= 2).length;
}

/**
 * Waits until the Audit button, and the panel when it is open, show the model's audit of the
 * server's draft as it is now, and returns those findings: the button's name and badge count
 * tiers 1 and 2 (no badge at zero), and the panel lists every finding in `audit`'s order under
 * its tier's heading.
 */
export async function expectAuditShown(
  page: Page,
  server: TestServer,
  { panel }: { panel: boolean },
): Promise<AuditFinding[]> {
  let shown: AuditFinding[] = [];
  await expect(async () => {
    const findings = await auditOnServer(server);
    const first = firstToFix(findings);
    expect(await auditButton(page).getAttribute('aria-label'), 'the Audit button').toBe(
      auditButtonName(first),
    );
    expect(await auditBadge(page).allTextContents(), 'the badge').toStrictEqual(
      first > 0 ? [String(first)] : [],
    );
    if (panel) {
      expect(await readAuditPanel(page), 'the Audit panel').toStrictEqual(
        expectedAuditView(findings),
      );
    }
    shown = findings;
  }).toPass({ timeout: 5000, intervals: [50, 100, 250] });
  return shown;
}

// --- The audit through MCP ---------------------------------------------------------------------

/** A finding as `audit_blueprint` gives it: with the name of what it is about. */
export type NamedFinding = AuditFinding & { targetName: string };

/** What `audit_blueprint` answered, checked to be a success. */
export interface AuditAnswer {
  answer: ToolAnswer;
  journeyId: Id;
  version: 'draft' | 'official';
  /** Tier to count, as JSON gives it: keys "1" to "4". */
  counts: Record<string, number>;
  findings: NamedFinding[];
}

/** Calls `audit_blueprint`, which must succeed, and returns what it said. */
export async function auditThroughMcp(
  session: McpSession,
  args: Record<string, unknown>,
): Promise<AuditAnswer> {
  const answer = await session.call('audit_blueprint', args);
  expect(answer.isError, answer.text).toBe(false);
  const { journeyId, version, counts, findings } = answer.structured ?? {};
  if (
    typeof journeyId !== 'string' ||
    (version !== 'draft' && version !== 'official') ||
    typeof counts !== 'object' ||
    counts === null ||
    !Array.isArray(findings)
  ) {
    throw new Error(`audit_blueprint answered without findings: ${answer.text}`);
  }
  return {
    answer,
    journeyId,
    version,
    counts: counts as Record<string, number>,
    findings: findings as NamedFinding[],
  };
}

/**
 * What a finding is about, in words, worked out here from the snapshot (CONTEXT-CONTRACT 3.3): a
 * step as `"Title" in Stage`, a stage by its name, a hard limit by its text.
 */
export function targetNameIn(snapshot: JourneySnapshot, target: AuditFinding['target']): string {
  switch (target.kind) {
    case 'element': {
      const element = snapshot.elements[target.id];
      const stage = element === undefined ? undefined : snapshot.stages[element.stageId];
      if (element === undefined || stage === undefined) {
        throw new Error(`The snapshot has no step ${target.id} in a stage.`);
      }
      return `"${element.title}" in ${stage.name}`;
    }
    case 'stage': {
      const stage = snapshot.stages[target.id];
      if (stage === undefined) {
        throw new Error(`The snapshot has no stage ${target.id}.`);
      }
      return stage.name;
    }
    case 'hardLimit': {
      const limit = snapshot.purpose?.hardLimits.find((found) => found.id === target.id);
      if (limit === undefined) {
        throw new Error(`The snapshot has no hard limit ${target.id}.`);
      }
      return limit.text;
    }
  }
}

/** Each finding with its target's name, as `audit_blueprint` must give them. */
export function named(
  snapshot: JourneySnapshot,
  findings: readonly AuditFinding[],
): NamedFinding[] {
  return findings.map((finding) => ({
    ...finding,
    targetName: targetNameIn(snapshot, finding.target),
  }));
}

/** How many findings each tier has, keyed as JSON gives them. */
export function tierCounts(findings: readonly AuditFinding[]): Record<string, number> {
  const counts: Record<string, number> = { '1': 0, '2': 0, '3': 0, '4': 0 };
  for (const finding of findings) {
    counts[String(finding.tier)] = (counts[String(finding.tier)] ?? 0) + 1;
  }
  return counts;
}

/**
 * The sentence `audit_blueprint`'s text starts with (CONTEXT-CONTRACT 3.3): `'Name' has 4 audit
 * findings: 2 in tier 2, 2 in tier 3.`, with `, official version 1,` after the name for an
 * official version, or `'Name' has no audit findings.`
 */
export function auditSentence(
  journeyName: string,
  findings: readonly AuditFinding[],
  officialNumber?: number,
): string {
  const subject =
    officialNumber === undefined
      ? `'${journeyName}'`
      : `'${journeyName}', official version ${officialNumber},`;
  if (findings.length === 0) {
    return `${subject} has no audit findings.`;
  }
  const counts = tierCounts(findings);
  const byTier = ['1', '2', '3', '4']
    .filter((tier) => (counts[tier] ?? 0) > 0)
    .map((tier) => `${counts[tier] ?? 0} in tier ${tier}`)
    .join(', ');
  const total = `${findings.length} audit ${findings.length === 1 ? 'finding' : 'findings'}`;
  return `${subject} has ${total}: ${byTier}.`;
}

/** The journey's official snapshot on the server; throws when it has none. */
export async function officialSnapshot(
  server: TestServer,
  journeyId: Id = server.journeyId,
): Promise<{ number: number; snapshot: JourneySnapshot }> {
  const { state } = await server.state();
  const version = officialVersion(state, journeyId);
  if (version === undefined) {
    throw new Error(`The journey ${journeyId} has no official version.`);
  }
  return { number: version.number, snapshot: version.snapshot };
}

// --- The agent guide ---------------------------------------------------------------------------

/** The agent guide in the repo, which the build copies into the app (CONTEXT-CONTRACT 5). */
export const GUIDE_FILE = join(REPO_ROOT, 'apps', 'web', 'public', 'journeymapper.md');

/** `AGENTS.md` at the repo root, for any coding agent. */
export const AGENTS_FILE = join(REPO_ROOT, 'AGENTS.md');

/** The tool names the guide's `## Tools` section lists, in order. */
export function guideToolNames(guide: string): string[] {
  const lines = guide.replace(/\r\n/g, '\n').split('\n');
  const start = lines.indexOf('## Tools');
  if (start < 0) {
    throw new Error('The guide has no "## Tools" section.');
  }
  const names: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('## ')) {
      break;
    }
    const match = /^- `([a-z_]+)`: /.exec(line);
    if (match?.[1] !== undefined) {
      names.push(match[1]);
    }
  }
  return names;
}

// --- The install artefacts ---------------------------------------------------------------------

/** The Claude Desktop extension `pnpm build` writes (CONTEXT-CONTRACT 4.3). */
export const MCPB_FILE = join(REPO_ROOT, 'apps', 'mcp', 'dist', 'journeymapper.mcpb');

/** The repo's Claude Code marketplace (4.2). */
export const MARKETPLACE_FILE = join(REPO_ROOT, '.claude-plugin', 'marketplace.json');

/** The repo root, to resolve the marketplace's relative plugin source against. */
export const REPO_FOLDER = REPO_ROOT;

/** A JSON file, parsed. */
export function readJsonFile(file: string): unknown {
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** One file in a zip. */
export interface ZipEntry {
  name: string;
  data: Buffer;
}

const ZIP_END = 0x06054b50;
const ZIP_CENTRAL = 0x02014b50;
const ZIP_LOCAL = 0x04034b50;

/**
 * The files of a zip, in the order its central directory lists them: each one stored or deflated,
 * its size and CRC-32 checked. Enough for the extension, which a test reads; not a general reader
 * (no zip64, no encryption).
 */
export function readZip(zip: Buffer): ZipEntry[] {
  let end = -1;
  for (let at = zip.length - 22; at >= 0; at -= 1) {
    if (zip.readUInt32LE(at) === ZIP_END) {
      end = at;
      break;
    }
  }
  if (end < 0) {
    throw new Error('The file is not a zip: it has no end of central directory.');
  }
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const entries: ZipEntry[] = [];
  for (let index = 0; index < count; index += 1) {
    if (zip.readUInt32LE(at) !== ZIP_CENTRAL) {
      throw new Error(`Entry ${index + 1} of the central directory has no signature.`);
    }
    const method = zip.readUInt16LE(at + 10);
    const checksum = zip.readUInt32LE(at + 16);
    const compressed = zip.readUInt32LE(at + 20);
    const size = zip.readUInt32LE(at + 24);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const offset = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    if (zip.readUInt32LE(offset) !== ZIP_LOCAL) {
      throw new Error(`The local header of ${name} has no signature.`);
    }
    const start = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28);
    const raw = zip.subarray(start, start + compressed);
    let data: Buffer;
    if (method === 8) {
      data = inflateRawSync(raw);
    } else if (method === 0) {
      data = Buffer.from(raw);
    } else {
      throw new Error(`${name} is compressed with method ${method}, which this reader can't read.`);
    }
    if (data.length !== size || crc32(data) !== checksum) {
      throw new Error(`${name} doesn't match its size or CRC-32.`);
    }
    entries.push({ name, data });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}
