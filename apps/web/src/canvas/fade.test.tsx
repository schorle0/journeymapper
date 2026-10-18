import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_FADE_MS, fadeDuration, usePrefersReducedMotion } from './fade';

// The cross-fade's timing and the reduced-motion setting (contract 6.2 and 7.6).

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('fadeDuration', () => {
  it('reads --jm-fade in milliseconds or seconds', () => {
    const element = document.createElement('div');
    document.body.append(element);
    element.style.setProperty('--jm-fade', '200ms');
    expect(fadeDuration(element)).toBe(200);
    element.style.setProperty('--jm-fade', '0.3s');
    expect(fadeDuration(element)).toBe(300);
    element.remove();
  });

  it('falls back to 160ms without the token or an element', () => {
    expect(DEFAULT_FADE_MS).toBe(160);
    expect(fadeDuration(null)).toBe(160);
    const element = document.createElement('div');
    expect(fadeDuration(element)).toBe(160);
    element.style.setProperty('--jm-fade', 'soon');
    expect(fadeDuration(element)).toBe(160);
  });
});

function Probe() {
  return <p>{usePrefersReducedMotion() ? 'reduced' : 'full'}</p>;
}

describe('usePrefersReducedMotion', () => {
  it('is false where there is no matchMedia (jsdom)', () => {
    const { container } = render(<Probe />);
    expect(container).toHaveTextContent('full');
  });

  it('follows the media query', () => {
    const query = {
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    const matchMedia = vi.fn(() => query);
    vi.stubGlobal('matchMedia', matchMedia);

    const { container, unmount } = render(<Probe />);

    expect(container).toHaveTextContent('reduced');
    expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)');
    expect(query.addEventListener).toHaveBeenCalledWith('change', expect.any(Function));
    unmount();
    expect(query.removeEventListener).toHaveBeenCalledWith('change', expect.any(Function));
  });
});
