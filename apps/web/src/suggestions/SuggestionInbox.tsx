import type { Id, Suggestion, WorkspaceState } from '@journeymapper/model';

import {
  INBOX_EMPTY_TEXT,
  INBOX_HEADING,
  lineCountText,
  suggestionTitle,
  whenText,
  whoText,
} from './words';
import './SuggestionPanel.css';

export interface SuggestionInboxProps {
  /** The suggestions waiting, in the order to show them (newest first). */
  suggestions: Suggestion[];
  /** Names the journeys the suggestions are for. */
  state: WorkspaceState;
  /** Opens one suggestion's review. */
  onOpen: (id: Id) => void;
}

/**
 * The inbox (MCP contract 8.3), shown in the side panel's place: one button per suggestion with
 * the journey it is for, who wrote it, when and how many lines it holds. It fetches nothing;
 * everything arrives through its props.
 */
export function SuggestionInbox({ suggestions, state, onOpen }: SuggestionInboxProps) {
  return (
    <aside className="jm-suggestions" aria-label={INBOX_HEADING}>
      <h2 className="jm-suggestions__title">{INBOX_HEADING}</h2>
      {suggestions.length === 0 ? (
        <p className="jm-suggestions__note">{INBOX_EMPTY_TEXT}</p>
      ) : (
        <ul className="jm-suggestions__list">
          {suggestions.map((suggestion) => (
            <li key={suggestion.id}>
              <button
                type="button"
                className="jm-suggestion-item"
                onClick={() => {
                  onOpen(suggestion.id);
                }}
              >
                <span className="jm-suggestion-item__title">
                  {suggestionTitle(suggestion, state)}
                </span>{' '}
                <span className="jm-suggestion-item__meta">
                  <span>{whoText(suggestion.source)}</span>{' '}
                  <span>{whenText(suggestion.createdAt)}</span>
                </span>{' '}
                <span className="jm-suggestion-item__meta">
                  {lineCountText(suggestion.commands.length)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
