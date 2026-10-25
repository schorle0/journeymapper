import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { fakeWidth, queryMatches } from './test-media';
import { GRID_QUERY, useMediaQuery, usePhone } from './use-media-query';

// The switch between the grid and the phone view (VISUAL-CONTRACT 7): below 768 px, a phone.

function Probe() {
  return <p>{usePhone() ? 'phone' : 'grid'}</p>;
}

function Query({ query, fallback }: { query: string; fallback?: boolean }) {
  return <p>{useMediaQuery(query, fallback) ? 'yes' : 'no'}</p>;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('usePhone', () => {
  it('is a phone at 767 px and the grid at 768 px', () => {
    const window767 = fakeWidth(767);
    vi.stubGlobal('matchMedia', window767.matchMedia);
    const { unmount } = render(<Probe />);
    expect(screen.getByText('phone')).toBeInTheDocument();
    unmount();

    vi.stubGlobal('matchMedia', fakeWidth(768).matchMedia);
    render(<Probe />);
    expect(screen.getByText('grid')).toBeInTheDocument();
  });

  it('follows the window as it narrows and widens across 768 px', () => {
    const browser = fakeWidth(1024);
    vi.stubGlobal('matchMedia', browser.matchMedia);
    render(<Probe />);
    expect(screen.getByText('grid')).toBeInTheDocument();
    act(() => {
      browser.setWidth(767);
    });
    expect(screen.getByText('phone')).toBeInTheDocument();
    act(() => {
      browser.setWidth(320);
    });
    expect(screen.getByText('phone')).toBeInTheDocument();
    act(() => {
      browser.setWidth(768);
    });
    expect(screen.getByText('grid')).toBeInTheDocument();
  });

  it('is the grid where media queries can’t be asked, or every query is said to match', () => {
    vi.stubGlobal('matchMedia', undefined);
    const { unmount } = render(<Probe />);
    expect(screen.getByText('grid')).toBeInTheDocument();
    unmount();

    // As the shell's older tests stub it, to ask for reduced motion.
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
    render(<Probe />);
    expect(screen.getByText('grid')).toBeInTheDocument();
  });

  it('asks whether the window is at least 768 px wide', () => {
    expect(GRID_QUERY).toBe('(min-width: 768px)');
    expect(queryMatches(GRID_QUERY, 768)).toBe(true);
    expect(queryMatches(GRID_QUERY, 767)).toBe(false);
  });

  it('stops listening when it goes', () => {
    const removed = vi.fn();
    const added = vi.fn();
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false, addEventListener: added, removeEventListener: removed })),
    );
    const { unmount } = render(<Probe />);
    expect(added).toHaveBeenCalledWith('change', expect.any(Function));
    unmount();
    expect(removed).toHaveBeenCalledWith('change', added.mock.calls[0]?.[1]);
  });
});

describe('useMediaQuery', () => {
  it('answers the query, and its fallback without matchMedia', () => {
    vi.stubGlobal('matchMedia', fakeWidth(500).matchMedia);
    const { unmount } = render(<Query query="(max-width: 600px)" />);
    expect(screen.getByText('yes')).toBeInTheDocument();
    unmount();

    vi.stubGlobal('matchMedia', undefined);
    const first = render(<Query query="(max-width: 600px)" />);
    expect(screen.getByText('no')).toBeInTheDocument();
    first.unmount();
    render(<Query query="(max-width: 600px)" fallback />);
    expect(screen.getByText('yes')).toBeInTheDocument();
  });
});
