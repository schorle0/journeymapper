import type { Element, JourneySnapshot } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { seedWorkspace } from '../test/seed-state';
import { PictureFrame } from './index';

// The stub (VISUAL-CONTRACT 5.4): an empty muted box until M8-21 draws the picture.

function frailtyDraft(): JourneySnapshot {
  const journey = seedWorkspace().journeys[seedId('journey.frailty')];
  if (journey === undefined) {
    throw new Error('Expected the seed workspace to hold the frailty journey.');
  }
  return journey.draft;
}

function firstElement(snapshot: JourneySnapshot): Element {
  const element = Object.values(snapshot.elements)[0];
  if (element === undefined) {
    throw new Error('Expected the frailty journey to have elements.');
  }
  return element;
}

describe('PictureFrame (stub)', () => {
  const snapshot = frailtyDraft();
  const element = firstElement(snapshot);

  it.each(['frame', 'thumb'] as const)(
    'is an empty box hidden from assistive technology, framed as %s',
    (framing) => {
      const { container } = render(
        <PictureFrame element={element} snapshot={snapshot} framing={framing} />,
      );

      const box = container.firstElementChild;
      expect(box).toHaveAttribute('aria-hidden', 'true');
      expect(box).toHaveAttribute('data-framing', framing);
      expect(box).toBeEmptyDOMElement();
      expect(container).toHaveTextContent(/^$/);
    },
  );

  it('fills its parent in the canvas colour', () => {
    const { container } = render(
      <PictureFrame element={element} snapshot={snapshot} framing="frame" />,
    );

    const box = container.firstElementChild;
    if (!(box instanceof HTMLElement)) throw new Error('Expected the frame to be an element.');
    expect(box.style.width).toBe('100%');
    expect(box.style.height).toBe('100%');
    expect(box.style.background).toBe('var(--jm-color-canvas)');
  });
});
