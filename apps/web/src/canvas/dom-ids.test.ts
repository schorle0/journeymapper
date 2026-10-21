import type { LayoutEntity } from '@journeymapper/model';
import { describe, expect, it } from 'vitest';

import {
  arrowheadDomId,
  childGridPrefix,
  detailDomId,
  entityDomId,
  prefixedDomId,
  sameEntity,
} from './dom-ids';

// One example of every kind, and for each kind the entities that differ from it in exactly one
// field, so a comparison that forgets a field fails.
const EXAMPLES: { entity: LayoutEntity; id: string; differentInOneField: LayoutEntity[] }[] = [
  {
    entity: { kind: 'journey', journeyId: 'j1' },
    id: 'jm-journey-j1',
    differentInOneField: [{ kind: 'journey', journeyId: 'j2' }],
  },
  {
    entity: { kind: 'segment', journeyId: 'j1', stageId: 's1' },
    id: 'jm-segment-j1-s1',
    differentInOneField: [
      { kind: 'segment', journeyId: 'j2', stageId: 's1' },
      { kind: 'segment', journeyId: 'j1', stageId: 's2' },
    ],
  },
  {
    entity: { kind: 'stage', stageId: 's1' },
    id: 'jm-stage-s1',
    differentInOneField: [{ kind: 'stage', stageId: 's2' }],
  },
  {
    entity: { kind: 'lane', laneId: 'l1' },
    id: 'jm-lane-l1',
    differentInOneField: [{ kind: 'lane', laneId: 'l2' }],
  },
  {
    entity: { kind: 'cell', stageId: 's1', laneId: 'l1' },
    id: 'jm-cell-s1-l1',
    differentInOneField: [
      { kind: 'cell', stageId: 's2', laneId: 'l1' },
      { kind: 'cell', stageId: 's1', laneId: 'l2' },
    ],
  },
  {
    entity: { kind: 'element', elementId: 'e1' },
    id: 'jm-element-e1',
    differentInOneField: [{ kind: 'element', elementId: 'e2' }],
  },
];

describe('entityDomId', () => {
  it.each(EXAMPLES)(
    'writes the id for kind $entity.kind as the contract says',
    ({ entity, id }) => {
      expect(entityDomId(entity)).toBe(id);
    },
  );

  it('gives every kind a different id for the same ids', () => {
    const ids = EXAMPLES.map(({ entity }) => entityDomId(entity));
    expect(new Set(ids).size).toBe(EXAMPLES.length);
  });
});

describe('sameEntity', () => {
  it.each(EXAMPLES)(
    'says an entity of kind $entity.kind is the same as an equal copy of itself',
    ({ entity }) => {
      expect(sameEntity(entity, structuredClone(entity))).toBe(true);
      expect(sameEntity(entity, entity)).toBe(true);
    },
  );

  it.each(EXAMPLES)(
    'says an entity of kind $entity.kind differs when any one of its ids differs',
    ({ entity, differentInOneField }) => {
      for (const other of differentInOneField) {
        expect(sameEntity(entity, other)).toBe(false);
        expect(sameEntity(other, entity)).toBe(false);
      }
    },
  );

  it.each(EXAMPLES)('says an entity of kind $entity.kind is not null', ({ entity }) => {
    expect(sameEntity(entity, null)).toBe(false);
    expect(sameEntity(null, entity)).toBe(false);
  });

  it('says null is the same as null', () => {
    expect(sameEntity(null, null)).toBe(true);
  });

  it('says entities of different kinds differ, even when their ids match', () => {
    for (const { entity: a } of EXAMPLES) {
      for (const { entity: b } of EXAMPLES) {
        expect(sameEntity(a, b)).toBe(a.kind === b.kind);
      }
    }
  });

  it('does not confuse two cells whose hyphenated ids join into the same DOM id', () => {
    const a: LayoutEntity = { kind: 'cell', stageId: 'a-b', laneId: 'c' };
    const b: LayoutEntity = { kind: 'cell', stageId: 'a', laneId: 'b-c' };
    expect(entityDomId(a)).toBe(entityDomId(b));
    expect(sameEntity(a, b)).toBe(false);
  });
});

// Two canvases side by side draw the same entities, so each puts its own prefix before every id
// (BRANCH-CONTRACT 6.5). With no prefix, the ids are exactly the contract's.
describe('the canvas prefix', () => {
  it.each(EXAMPLES)('goes in front of the id for kind $entity.kind', ({ entity, id }) => {
    expect(entityDomId(entity, '')).toBe(id);
    expect(entityDomId(entity, 'branch-')).toBe(`branch-${id}`);
  });

  it('keeps the two panes’ ids apart for the same entity', () => {
    const entity: LayoutEntity = { kind: 'element', elementId: 'e1' };
    expect(entityDomId(entity, 'official-')).not.toBe(entityDomId(entity, 'branch-'));
  });

  it('goes in front of any other id the canvas writes', () => {
    expect(prefixedDomId('', 'help')).toBe('help');
    expect(prefixedDomId('official-', 'help')).toBe('official-help');
  });
});

describe('arrowheadDomId', () => {
  it('names the grey and the accent arrowheads as before with no prefix or suffix', () => {
    expect(arrowheadDomId(false)).toBe('jm-connector-arrow');
    expect(arrowheadDomId(true)).toBe('jm-connector-arrow-accent');
    expect(arrowheadDomId(true, '', '-out')).toBe('jm-connector-arrow-accent-out');
  });

  it('puts the prefix in front and the layer’s suffix after', () => {
    expect(arrowheadDomId(false, 'branch-', '-out')).toBe('branch-jm-connector-arrow-out');
    expect(arrowheadDomId(true, 'official-')).toBe('official-jm-connector-arrow-accent');
  });
});

describe('the ids of level 4 (DEPTH-CONTRACT 6.2)', () => {
  it('names a part of the detail jm-detail-<name>, after the canvas’s prefix', () => {
    expect(detailDomId('page-p1')).toBe('jm-detail-page-p1');
    expect(detailDomId('page-p1', 'left-')).toBe('left-jm-detail-page-p1');
  });

  it('gives the child journey’s grid a prefix of its own, after the canvas’s', () => {
    expect(childGridPrefix()).toBe('jm-child-');
    expect(childGridPrefix('left-')).toBe('left-jm-child-');
    const card: LayoutEntity = { kind: 'element', elementId: 'e1' };
    expect(entityDomId(card, childGridPrefix())).toBe('jm-child-jm-element-e1');
    // Never the id the canvas looks the selection up by.
    expect(entityDomId(card, childGridPrefix())).not.toBe(entityDomId(card));
  });
});
