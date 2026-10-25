import { describe, expect, it } from 'vitest';
import {
  ACCENT_NAMES,
  ACTIONS,
  EXPRESSIONS,
  LIGHTS,
  POSES,
  PROPS,
  SETTINGS,
  WALL_NAMES,
  spotsFor,
} from '../recipe/vocabulary.js';
import { ACTION_DRAW, POSE_DRAW } from './person.js';
import { PROP_DRAW } from './props.js';
import { LIGHT_RIGS } from './scene.js';
import { ACCENTS, SETTING_DRAW, WALLS, setting } from './settings.js';

// The vocabulary (recipe half) says what exists; the render half says how each thing is drawn.
// These keep the two in step, so describeKit() never offers what the kit can't draw.
describe('the vocabulary and the drawing agree', () => {
  it('on the setting kinds', () => {
    expect(Object.keys(SETTING_DRAW)).toEqual(Object.keys(SETTINGS));
  });

  it.each(Object.keys(SETTINGS))('on the spots of %s, with each of its options', (kind) => {
    const doors = [undefined, ...(SETTINGS[kind]?.options['door'] ?? [])];
    for (const door of doors) {
      const options = door === undefined ? {} : { door };
      const drawn = setting(kind, options).spots;
      const meta = spotsFor(kind, options);
      expect(Object.keys(drawn)).toEqual(Object.keys(meta));
      for (const [name, spot] of Object.entries(drawn)) {
        expect(spot.type, `${kind} ${name}`).toBe(meta[name]?.type);
        const optional = 'optional' in spot ? (spot.optional ?? false) : false;
        expect(optional, `${kind} ${name}`).toBe(meta[name]?.optional ?? false);
      }
    }
  });

  it('on poses, actions, props, lights and expressions', () => {
    expect(Object.keys(POSE_DRAW)).toEqual(Object.keys(POSES));
    expect(Object.keys(ACTION_DRAW)).toEqual(Object.keys(ACTIONS));
    expect(Object.keys(PROP_DRAW)).toEqual(Object.keys(PROPS));
    expect(Object.keys(LIGHT_RIGS)).toEqual(Object.keys(LIGHTS));
    expect(Object.keys(EXPRESSIONS)).toEqual(['upset', 'worried', 'neutral', 'content', 'happy']);
  });

  it('on the named wall and accent colours', () => {
    expect(Object.keys(WALLS)).toEqual([...WALL_NAMES]);
    expect(Object.keys(ACCENTS)).toEqual([...ACCENT_NAMES]);
  });
});
