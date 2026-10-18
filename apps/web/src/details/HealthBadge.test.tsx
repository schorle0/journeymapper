import type { HealthStatus } from '@journeymapper/model';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { HealthBadge } from './HealthBadge';

describe('HealthBadge', () => {
  it.each<[HealthStatus, string]>([
    ['on-target', 'On target'],
    ['off-target', 'Off target'],
    ['unknown', 'No data'],
  ])('shows %s as the word "%s" with a decorative icon', (status, word) => {
    const { container } = render(<HealthBadge status={status} />);

    expect(screen.getByText(word)).toBeInTheDocument();
    expect(container.firstElementChild).toHaveClass('jm-health', `jm-health--${status}`);
    // The icon is decoration: the word is what a screen reader reads.
    const icon = container.querySelector('svg');
    expect(icon).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(container).toHaveTextContent(word);
  });

  it('draws a different icon for each status, so colour is never the only difference', () => {
    const drawings = (['on-target', 'off-target', 'unknown'] as const).map((status) => {
      const { container, unmount } = render(<HealthBadge status={status} />);
      const drawing = container.querySelector('svg')?.innerHTML;
      unmount();
      return drawing;
    });

    expect(new Set(drawings).size).toBe(3);
  });
});
