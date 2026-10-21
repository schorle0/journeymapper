import './OpenDetailButton.css';

/** What a step's detail holds, as the button counts it. */
export interface OpenDetailContents {
  /** How many detail pages there are. */
  pages: number;
  /** Whether a child journey blueprints the step. */
  childJourney: boolean;
}

/**
 * The button's words, saying what is there (DEPTH-CONTRACT 6.3): "Open detail: 1 page",
 * "Open detail: 2 pages", "Open detail: a child journey", "Open detail: 1 page and a child
 * journey". Just "Open detail" for nothing, which the card never shows.
 */
export function openDetailLabel({ pages, childJourney }: OpenDetailContents): string {
  const parts = [
    ...(pages > 0 ? [`${pages} ${pages === 1 ? 'page' : 'pages'}`] : []),
    ...(childJourney ? ['a child journey'] : []),
  ];
  return parts.length === 0 ? 'Open detail' : `Open detail: ${parts.join(' and ')}`;
}

export interface OpenDetailButtonProps extends OpenDetailContents {
  /** Opens the step's detail: the canvas zooms into it (DEPTH-CONTRACT 6.1). */
  onOpen: () => void;
}

/**
 * The expanded card's way into level 4 (DEPTH-CONTRACT 6.3): a plain button, so a pointer, Enter
 * and Space all press it, labelled with what the detail holds.
 */
export function OpenDetailButton({ pages, childJourney, onOpen }: OpenDetailButtonProps) {
  return (
    <button type="button" className="jm-open-detail" onClick={onOpen}>
      {openDetailLabel({ pages, childJourney })}
    </button>
  );
}
