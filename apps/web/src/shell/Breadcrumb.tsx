import { useEffect, useRef } from 'react';

import type { Level } from '../view';
import type { Crumb } from './crumbs';
import { BREADCRUMB_LABEL } from './words';
import './Breadcrumb.css';

export interface BreadcrumbProps {
  /** From the service down to the current level. */
  crumbs: readonly Crumb[];
  /** Goes to a level above the current one. */
  onGo: (level: Level) => void;
}

/**
 * The zoom levels from the service down to the current one (docs/APP-CONTRACT.md 9.1): each
 * level above is a button that goes back to it, and the current one is marked as the current
 * page. After a jump, focus moves to the new current item, because the button that was pressed
 * is no longer there.
 */
export function Breadcrumb({ crumbs, onGo }: BreadcrumbProps) {
  const current = useRef<HTMLSpanElement>(null);
  const refocus = useRef(false);

  useEffect(() => {
    if (refocus.current) {
      refocus.current = false;
      current.current?.focus();
    }
  });

  const last = crumbs.length - 1;
  return (
    <nav className="jm-breadcrumb" aria-label={BREADCRUMB_LABEL}>
      <ol className="jm-breadcrumb__list">
        {crumbs.map((crumb, index) => (
          <li key={crumb.level} className="jm-breadcrumb__item">
            {index === last ? (
              // Not a tab stop, but it can hold focus after a jump so keyboard users stay here.
              <span
                ref={current}
                className="jm-breadcrumb__current"
                aria-current="page"
                tabIndex={-1}
                title={crumb.name}
              >
                {crumb.name}
              </span>
            ) : (
              <button
                type="button"
                className="jm-breadcrumb__button"
                title={crumb.name}
                onClick={() => {
                  refocus.current = true;
                  onGo(crumb.level);
                }}
              >
                {crumb.name}
              </button>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
