import type { Actor, Command, Id, LayoutEntity } from '@journeymapper/model';

// The types the side panel's pieces share (contract 9.6).

/** What `send` answers: done, or the server's message exactly as it is. */
export type PanelSendResult = { ok: true } | { ok: false; message: string };

/** Sends commands to the journey the panel shows. */
export type PanelSend = (commands: Command[]) => Promise<PanelSendResult>;

/** What every form in the panel needs in order to act. */
export interface PanelActions {
  send: PanelSend;
  /** A fresh id for anything the panel adds. */
  newId: () => Id;
  /** The current time, as an ISO date and time. */
  now: string;
  actor: Actor;
  /** Selects something new, such as what was just added. */
  onSelect: (entity: LayoutEntity) => void;
  /** Asks the shell to confirm a delete. The panel never deletes by itself. */
  onRequestDelete: (entity: LayoutEntity) => void;
}

/** A select beside the name in an "add" form, such as a lane's kind or an element's type. */
export interface AddChoice {
  label: string;
  options: readonly { value: string; label: string; disabled?: boolean }[];
  /** The value selected to begin with. */
  initial: string;
  /** Words under the select that explain it. */
  hint?: string;
}
