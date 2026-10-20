import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';

import type { Navigate } from './route.js';
import './PageLink.css';

export interface PageLinkProps {
  /** The page's path, such as "/my-step". */
  href: string;
  /** Goes there in place; without it, the link loads the page as any link does. */
  onNavigate?: Navigate;
  children: ReactNode;
}

/** Whether a click is a plain one, which the app handles itself rather than the browser. */
function isPlainClick(event: ReactMouseEvent<HTMLAnchorElement>): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/**
 * A link to another page of the app (BRANCH-CONTRACT 6.7, DECISION-CONTRACT 6.9): `My step` and
 * `Board` from the grid, `Working grid` from My step. A real link, so it can be opened in a new
 * tab and works without script; a plain click goes there in place, keeping the store and the live
 * connection.
 */
export function PageLink({ href, onNavigate, children }: PageLinkProps) {
  return (
    <a
      className="jm-page-link"
      href={href}
      onClick={(event) => {
        if (onNavigate !== undefined && isPlainClick(event)) {
          event.preventDefault();
          onNavigate(href);
        }
      }}
    >
      {children}
    </a>
  );
}
