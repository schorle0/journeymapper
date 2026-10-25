import { ToolButton } from './ToolButton.js';
import {
  draftMatchesText,
  NO_OFFICIAL_TEXT,
  OFFICIAL_LINE_LABEL,
  officialText,
  PROPOSE_RELEASE_LABEL,
  RELEASE_FIRST_LABEL,
  RELEASING_FIRST_LABEL,
  SHOW_CHANGES_LABEL,
  unreleasedText,
} from './words.js';
import './OfficialLine.css';

export interface OfficialLineProps {
  /** The focus journey's official version; `null` when it has none yet. */
  official: { number: number; releasedAt: string } | null;
  /**
   * How many changes the draft holds that the official version doesn't: the lines a proposal's
   * `Released with it` lists (see `draftChanges`). 0 when the draft matches it.
   */
  unreleased: number;
  /** Compares the official version with the draft. */
  onShowChanges: () => void;
  /** Opens the Decisions panel's Waiting tab, where the form to propose the release is. */
  onProposeRelease: () => void;
  /** Asks to release version 1; the shell asks first. */
  onRelease: () => void;
  /** While version 1 is being released: its button waits. */
  releasing: boolean;
}

/** The top bar's main action, the one primary button in the view (VISUAL-CONTRACT 5.3). */
export interface MainAction {
  label: string;
  onClick: () => void;
  /** While it is under way: shown and announced as unavailable. */
  unavailable: boolean;
}

/**
 * The main action the official line gives the top bar: `Release version 1` while the journey has
 * no official version (`Releasing version 1…` while it goes), `Propose release` while the draft
 * holds changes not released yet, and none when the draft matches the official version.
 */
export function mainActionOf(line: OfficialLineProps | null): MainAction | null {
  if (line === null) {
    return null;
  }
  if (line.official === null) {
    return {
      label: line.releasing ? RELEASING_FIRST_LABEL : RELEASE_FIRST_LABEL,
      onClick: line.onRelease,
      unavailable: line.releasing,
    };
  }
  return line.unreleased > 0
    ? { label: PROPOSE_RELEASE_LABEL, onClick: line.onProposeRelease, unavailable: false }
    : null;
}

/**
 * The official line (DECISION-CONTRACT 6.7, B66, VISUAL-CONTRACT 5.3): quiet words under the top
 * bar's buttons, at levels 1 to 3 of the plain grid, saying which version of the focus journey is
 * official and what the draft holds that isn't released yet: "Official: version 2, released 20
 * Oct 2026. The draft has 3 changes not released yet." with `Show changes` as a link, or "The
 * draft matches version 2."; without a version, "No official version yet." The action that moves
 * the work on (`Propose release`, `Release version 1`) is the top bar's primary button
 * (`mainActionOf`). A region named for screen readers, in plain text: it isn't a live region, so
 * it isn't read out each time the draft changes.
 */
export function OfficialLine({ official, unreleased, onShowChanges }: OfficialLineProps) {
  return (
    <section className="jm-official-line" aria-label={OFFICIAL_LINE_LABEL}>
      <p className="jm-official-line__text">
        {official === null ? (
          NO_OFFICIAL_TEXT
        ) : (
          <>
            <span className="jm-official-line__version">
              {officialText(official.number, official.releasedAt)}
            </span>{' '}
            {unreleased > 0 ? unreleasedText(unreleased) : draftMatchesText(official.number)}
          </>
        )}
      </p>
      {official !== null && unreleased > 0 && (
        <ToolButton variant="link" className="jm-official-line__link" onClick={onShowChanges}>
          {SHOW_CHANGES_LABEL}
        </ToolButton>
      )}
    </section>
  );
}
