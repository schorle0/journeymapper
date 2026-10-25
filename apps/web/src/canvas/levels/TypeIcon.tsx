import type { ElementType } from '@journeymapper/model';

// The icon for each element type (VISUAL-CONTRACT 5.2), as the round 4 mock-up draws them: an
// action is a play mark in a circle, a touchpoint a speech bubble, a handoff two arrows, a decision
// a diamond, a system a database and an agent's task a spark. Each differs in shape, so the type
// never rests on colour; the card's name says it in words, so the icon is decoration.

/** The path data of each icon, in a 16 px box, and whether its shape is filled in part. */
export const TYPE_ICON_PATHS: Readonly<Record<ElementType, readonly string[]>> = Object.freeze({
  action: ['M8 1.8a6.2 6.2 0 1 0 0 12.4a6.2 6.2 0 1 0 0-12.4z', 'M6.8 5.6L10.4 8 6.8 10.4z'],
  touchpoint: ['M2.5 3.5h11v7H8l-3.2 2.8v-2.8H2.5z'],
  handoff: ['M2.5 5.5h10M10 3l2.5 2.5L10 8M13.5 10.5h-10M6 8l-2.5 2.5L6 13'],
  decision: ['M8 1.8L14.2 8 8 14.2 1.8 8z'],
  system: [
    'M3 3.8a5 1.9 0 1 0 10 0a5 1.9 0 1 0-10 0z',
    'M3 3.8v8.4c0 1 2.2 1.9 5 1.9s5-.9 5-1.9V3.8M3 8c0 1 2.2 1.9 5 1.9s5-.9 5-1.9',
  ],
  agentTask: ['M8 1.8l1.5 4.7 4.7 1.5-4.7 1.5L8 14.2l-1.5-4.7L1.8 8l4.7-1.5z'],
});

/** The one path drawn filled: the action's play mark. The rest are outlines. */
export function iconPathFilled(type: ElementType, index: number): boolean {
  return type === 'action' && index === 1;
}

export interface TypeIconProps {
  type: ElementType;
  /** Its width and height in pixels; 14 on a card. */
  size?: number;
}

export function TypeIcon({ type, size = 14 }: TypeIconProps) {
  return (
    <svg
      className="jm-type-icon"
      data-type={type}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {TYPE_ICON_PATHS[type].map((d, index) => (
        <path key={d} d={d} fill={iconPathFilled(type, index) ? 'currentColor' : undefined} />
      ))}
    </svg>
  );
}
