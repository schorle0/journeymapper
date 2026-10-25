import { audit, encodeUlid } from '@journeymapper/model';
import type { AuditFinding, Id, WorkspaceState } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { journeyOf, withCommands } from '../panel/test-kit';
import { SEED_NOW, seedWorkspace } from '../test/seed-state';
import { AuditPanel } from './AuditPanel';
import type { AuditPanelProps } from './AuditPanel';
import { everyTierCommands, STALE_SOURCE, UNATTACHED_LIMIT } from './test-kit';

// The Audit panel on its own (CONTEXT-CONTRACT 3.4): the journey's name, a section per tier that
// has findings, in tier order, and each finding as a button with its message and fix. The shell's
// own tests cover where a finding goes and the panel beside the grid.

const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');
const workspace = seedWorkspace(SEED_NOW);

function kitId(n: number): Id {
  const random = new Uint8Array(10);
  random[8] = 0xa7;
  random[9] = n;
  return encodeUlid(9_000, random);
}

/** The frailty demo with a finding in every tier. */
const everyTier: WorkspaceState = withCommands(
  workspace,
  FRAILTY,
  everyTierCommands(journeyOf(workspace, FRAILTY).draft, { limit: kitId(1), source: kitId(2) }),
);

function findingsOf(state: WorkspaceState, journeyId: Id): AuditFinding[] {
  const { draft, records } = journeyOf(state, journeyId);
  return audit(draft, records, SEED_NOW);
}

function renderAudit(overrides: Partial<AuditPanelProps> = {}) {
  const props: AuditPanelProps = {
    journeyName: 'Frailty pathway, end to end (demo)',
    findings: findingsOf(everyTier, FRAILTY),
    onChoose: vi.fn<(finding: AuditFinding) => void>(),
    onClose: vi.fn<() => void>(),
    ...overrides,
  };
  const view = render(<AuditPanel {...props} />);
  return { ...view, props };
}

function panel(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Audit' });
}

/** Each tier's section, by its heading's name. */
function tierNames(): string[] {
  return within(panel())
    .getAllByRole('heading', { level: 3 })
    .map((heading) => heading.textContent);
}

describe('AuditPanel', () => {
  it('is named Audit, and its heading names the journey', () => {
    renderAudit();

    expect(
      within(panel()).getByRole('heading', {
        level: 2,
        name: 'Audit: Frailty pathway, end to end (demo)',
      }),
    ).toBeInTheDocument();
  });

  it('has a section for each tier, in tier order, headed by its name, with headings in order', () => {
    renderAudit();

    expect(tierNames()).toStrictEqual([
      'Agents and hard limits',
      'Ownership and hand-offs',
      'Freshness',
      'Tidiness',
    ]);
    // The h2, then the four h3s: no level skipped.
    const levels = within(panel())
      .getAllByRole('heading')
      .map((heading) => Number(heading.tagName.slice(1)));
    expect(levels).toStrictEqual([2, 3, 3, 3, 3]);
    for (const name of tierNames()) {
      expect(within(panel()).getByRole('region', { name })).toBeInTheDocument();
    }
  });

  it('shows each finding as a button: the message, then the fix, in the audit’s order', () => {
    const findings = findingsOf(everyTier, FRAILTY);
    expect(findings).toHaveLength(10);
    renderAudit({ findings });

    const buttons = within(panel()).getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toStrictEqual(
      findings.map((finding) => `${finding.message} ${finding.fix}`),
    );
    for (const [index, button] of buttons.entries()) {
      const finding = findings[index];
      const [message, fix] = button.children;
      expect(message).toHaveTextContent(finding?.message ?? '');
      expect(fix).toHaveTextContent(finding?.fix ?? '');
    }
  });

  it('puts each finding under its own tier', () => {
    renderAudit();
    const tier = (name: string) =>
      within(within(panel()).getByRole('region', { name }))
        .getAllByRole('button')
        .map((button) => button.textContent);

    expect(tier('Agents and hard limits')).toStrictEqual([
      expect.stringMatching(/^The agent on "Draft the call summary" has no escalation\./),
      expect.stringContaining(`The hard limit "${UNATTACHED_LIMIT}" applies to nothing`),
    ]);
    expect(tier('Ownership and hand-offs')).toStrictEqual([
      expect.stringMatching(/^"Decide how urgent it is" has no owner role\./),
      expect.stringMatching(/^The handoff "Hand over to home care"/),
      expect.stringMatching(/^"Decide if they are ready to go home" is a decision/),
      expect.stringMatching(/^"Visit the same day" is at risk\./),
    ]);
    // The stale sources come first, in the grid's order, then the step that wasn't verified.
    expect(tier('Freshness')).toStrictEqual([
      expect.stringMatching(new RegExp(`^The source "${STALE_SOURCE}" on "Take the first call"`)),
      expect.stringMatching(
        /^The source "Local hospital discharge policy" on "Decide if they are ready to go home"/,
      ),
      expect.stringMatching(/^"Book transport to the clinic" hasn't been verified/),
    ]);
    expect(tier('Tidiness')).toStrictEqual([
      expect.stringMatching(/^The stage "Access care" has no intended outcome\./),
    ]);
    expect(
      within(within(panel()).getByRole('region', { name: 'Tidiness' })).getByRole('button'),
    ).toHaveTextContent('Say what the stage should achieve.');
  });

  it('leaves out the tiers with no findings', () => {
    // The demo as seeded: three findings in tier 2 (the one at risk is the third) and two in tier 3.
    renderAudit({ findings: findingsOf(workspace, FRAILTY) });

    expect(tierNames()).toStrictEqual(['Ownership and hand-offs', 'Freshness']);
    expect(within(panel()).getAllByRole('button')).toHaveLength(5);
  });

  it('says there is nothing to fix when there are no findings', () => {
    const findings = findingsOf(workspace, MEDICINES);
    expect(findings).toStrictEqual([]);
    renderAudit({ journeyName: 'Medication reconciliation (demo)', findings });

    expect(within(panel()).getByText('Nothing to fix.')).toBeInTheDocument();
    expect(within(panel()).queryAllByRole('heading', { level: 3 })).toStrictEqual([]);
    expect(within(panel()).queryByRole('button')).not.toBeInTheDocument();
  });

  it('asks for a journey when none is chosen', () => {
    renderAudit({ journeyName: null, findings: [] });

    expect(within(panel()).getByRole('heading', { level: 2, name: 'Audit' })).toBeInTheDocument();
    expect(within(panel()).getByText('Choose a journey to see what to fix.')).toBeInTheDocument();
    expect(within(panel()).queryByText('Nothing to fix.')).not.toBeInTheDocument();
  });

  it('hands the chosen finding to the shell, by pointer or by keyboard', async () => {
    const user = userEvent.setup();
    const findings = findingsOf(everyTier, FRAILTY);
    const onChoose = vi.fn<(finding: AuditFinding) => void>();
    renderAudit({ findings, onChoose });
    const buttons = within(panel()).getAllByRole('button');

    await user.click(buttons[2] ?? panel());
    expect(onChoose).toHaveBeenLastCalledWith(findings[2]);

    // Tab moves through the findings in order; Enter and Space choose.
    (buttons[0] ?? panel()).focus();
    await user.tab();
    expect(buttons[1]).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onChoose).toHaveBeenLastCalledWith(findings[1]);
    await user.tab();
    await user.keyboard(' ');
    expect(onChoose).toHaveBeenLastCalledWith(findings[2]);
    expect(onChoose).toHaveBeenCalledTimes(3);
  });

  it('closes on Escape inside it', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn<() => void>();
    renderAudit({ onClose });

    within(panel()).getAllByRole('button')[0]?.focus();
    await user.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalledOnce();
  });

  it('shows what it is given, so a new draft’s findings show at once', () => {
    const { rerender, props } = renderAudit({ findings: findingsOf(workspace, FRAILTY) });
    expect(within(panel()).getAllByRole('button')).toHaveLength(5);

    rerender(<AuditPanel {...props} findings={findingsOf(everyTier, FRAILTY)} />);

    expect(within(panel()).getAllByRole('button')).toHaveLength(10);
  });
});
