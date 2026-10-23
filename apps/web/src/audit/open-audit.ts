import { createContext, useContext } from 'react';

// How the journey panel's `Audit: <n> findings` line opens the Audit panel (CONTEXT-CONTRACT 3.4)
// without the side panel between them having to pass it along: the shell provides the opener, and
// the journey panel reads it. With no shell around it (a panel on its own, in a test), there is
// nothing to open, and the line is plain text.

/** Opens the Audit panel in the side panel's place, with focus on its heading. */
export type OpenAudit = () => void;

/** The shell's opener; `null` outside the shell. Provide it with `<OpenAuditContext value={…}>`. */
export const OpenAuditContext = createContext<OpenAudit | null>(null);

/** The opener the shell provides, or `null` without one. */
export function useOpenAudit(): OpenAudit | null {
  return useContext(OpenAuditContext);
}

/**
 * The id of the journey panel's Purpose section, where a hard limit's finding leads: the hard
 * limits are listed there. Only one side panel is ever on the page, so one id is enough.
 */
export const JOURNEY_PURPOSE_ID = 'jm-journey-purpose';
