import type { ReactNode } from 'react';
import type { Touchpoint, TouchpointKind } from '@journeymapper/model';

import { TOUCHPOINT_KIND_LABELS } from './visual-labels';
import './TouchpointChip.css';

// A touchpoint as a chip (VISUAL-CONTRACT 5.2, 5.5): an icon for its kind and its name, as the
// round 7 mock-up draws them. The icon is decorative; the kind is in the chip's title.

/** The icon for a touchpoint's kind, 14 px, in the current colour. */
export function TouchpointIcon({ kind, size = 14 }: { kind: TouchpointKind; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.5,
    'aria-hidden': true,
    focusable: false,
    className: 'jm-touchpoint-icon',
    'data-kind': kind,
  } as const;
  switch (kind) {
    case 'channel':
      return (
        <svg {...common} strokeLinejoin="round">
          <path d="M3.5 2h3l1 3.2-1.7 1.2a8 8 0 0 0 3.8 3.8l1.2-1.7 3.2 1v3c0 .8-.7 1.5-1.5 1.5A11 11 0 0 1 2 3.5C2 2.7 2.7 2 3.5 2z" />
        </svg>
      );
    case 'system':
      return (
        <svg {...common}>
          <rect x="2" y="2.5" width="12" height="8.5" rx="1" />
          <path d="M5.5 14h5M8 11v3" />
        </svg>
      );
    case 'document':
      return (
        <svg {...common} strokeLinejoin="round">
          <path d="M4 1.8h6l3 3v9.4H4z" />
          <path d="M10 1.8v3h3M6 8.5h5M6 11h5" />
        </svg>
      );
    case 'place':
      return (
        <svg {...common} strokeLinejoin="round">
          <path d="M2.5 7.5L8 2.5l5.5 5V14h-11z" />
          <path d="M6.5 14v-4h3v4" />
        </svg>
      );
    case 'device':
      return (
        <svg {...common}>
          <circle cx="8" cy="9.5" r="4" />
          <path d="M8 5.5V1.5M6.5 9.5h3" />
        </svg>
      );
  }
}

export interface TouchpointChipProps {
  touchpoint: Touchpoint;
  /** Something after the name inside the chip, such as a button that removes it. */
  children?: ReactNode;
}

/** One touchpoint: its kind's icon and its name, with whatever the caller adds after it. */
export function TouchpointChip({ touchpoint, children }: TouchpointChipProps) {
  return (
    <span
      className="jm-touchpoint-chip"
      data-touchpoint-id={touchpoint.id}
      title={TOUCHPOINT_KIND_LABELS[touchpoint.kind]}
    >
      <TouchpointIcon kind={touchpoint.kind} />
      <span className="jm-touchpoint-chip__name">{touchpoint.name}</span>
      {children}
    </span>
  );
}
