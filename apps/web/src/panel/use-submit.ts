import { useRef, useState } from 'react';
import type { Command } from '@journeymapper/model';

import type { PanelSend, PanelSendResult } from './types';

/** What the form shows when `send` throws, which the data layer promises it never does. */
const SEND_FAILED = 'The change could not be saved. Try again.';

/** One form's sending state: what is in flight, and the message of the last failure. */
export interface Submit {
  /** Whether a send is in flight. The form's buttons are disabled while it is. */
  pending: boolean;
  /** Which button started the send in flight, so only that one says "Saving…". */
  pendingKey: string | null;
  /** The message of the last failed send or check, until the next send or edit. */
  error: string | null;
  setError: (message: string | null) => void;
  /** Sends the commands. Resolves `true` when they were accepted, `false` after showing why not. */
  run: (commands: Command[], key?: string) => Promise<boolean>;
}

/**
 * Sends commands for one form and keeps its pending and error state. The form keeps whatever
 * the user typed on a failure, because this hook never touches the form's fields.
 */
export function useSubmit(send: PanelSend): Submit {
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A second click can land before the disabled buttons have rendered.
  const inFlight = useRef(false);

  async function run(commands: Command[], key = 'save'): Promise<boolean> {
    if (inFlight.current) {
      return false;
    }
    inFlight.current = true;
    setPendingKey(key);
    setError(null);
    let result: PanelSendResult;
    try {
      result = await send(commands);
    } catch (thrown) {
      result = { ok: false, message: thrown instanceof Error ? thrown.message : SEND_FAILED };
    }
    inFlight.current = false;
    setPendingKey(null);
    if (!result.ok) {
      setError(result.message);
    }
    return result.ok;
  }

  return { pending: pendingKey !== null, pendingKey, error, setError, run };
}

/** A button's text: "Saving…" while its own send is in flight, else the usual words. */
export function pendingText(form: Submit, key: string, text: string): string {
  return form.pendingKey === key ? 'Saving…' : text;
}
