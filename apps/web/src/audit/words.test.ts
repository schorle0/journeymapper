import { describe, expect, it } from 'vitest';

import {
  AUDIT_LABEL,
  auditButtonName,
  auditHeading,
  auditLineText,
  NO_JOURNEY_TEXT,
  NOTHING_TO_FIX_TEXT,
} from './words';

// The audit's words in the app (CONTEXT-CONTRACT 3.4, APP-CONTRACT 6.2).

describe('audit words', () => {
  it('names the Audit button by how many findings are in tiers 1 and 2', () => {
    expect(AUDIT_LABEL).toBe('Audit');
    expect(auditButtonName(0)).toBe('Audit');
    expect(auditButtonName(1)).toBe('Audit, 1 to fix first');
    expect(auditButtonName(5)).toBe('Audit, 5 to fix first');
  });

  it('heads the panel with the journey’s name', () => {
    expect(auditHeading('Frailty pathway (demo)')).toBe('Audit: Frailty pathway (demo)');
  });

  it('counts the journey panel’s one line, in the singular for one, and in words for none', () => {
    expect(auditLineText(0)).toBe('Audit: nothing to fix');
    expect(auditLineText(1)).toBe('Audit: 1 finding');
    expect(auditLineText(3)).toBe('Audit: 3 findings');
  });

  it('says there is nothing to fix, and asks for a journey with none chosen', () => {
    expect(NOTHING_TO_FIX_TEXT).toBe('Nothing to fix.');
    expect(NO_JOURNEY_TEXT).toBe('Choose a journey to see what to fix.');
  });
});
