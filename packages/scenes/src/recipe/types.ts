// The recipe half's types: a scene recipe (version 1), a cast member as the model stores one, the
// input that drawing and the render key share, and the issues validation returns.

/** The kit's version. It changes whenever drawing changes, so old drawings are never mistaken for new ones. */
export const KIT_VERSION = '1.2.0';

/** The five-point feeling scale, as a face. */
export type Expression = 'upset' | 'worried' | 'neutral' | 'content' | 'happy';

/** A feeling's score: very bad, bad, neutral, good, very good. */
export type FeelingScore = -2 | -1 | 0 | 1 | 2;

/** The two outputs: `frame` (832 × 480) for cards, the panel and exports; `thumb` (192 × 192) for other lanes. */
export type Framing = 'frame' | 'thumb';

/** A person who appears in the journey's pictures, in the model's shape. The kit reads `id` and `look`. */
export interface CastMember {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  /** The kit's appearance fields: skin, hair, glasses, clothes, build, height, stoop, beard, accessories. */
  readonly look: Readonly<Record<string, unknown>>;
}

/** The setting: its kind, its light or time, and the setting's own options (door, walls, armchair, duvet). */
export interface SceneSetting {
  readonly kind: string;
  readonly light?: string;
  /** "HH:MM": sets the light (unless `light` is given) and any wall clock without its own time. */
  readonly time?: string;
  readonly [option: string]: string | undefined;
}

export interface ScenePerson {
  /** A cast member's id. */
  readonly who: string;
  /** A seat or floor spot of the setting. */
  readonly at: string;
  readonly pose?: string;
  readonly action?: string;
  readonly bubble?: string;
  readonly device?: string;
  /** A person in the picture or a spot: where the head looks. */
  readonly toward?: string;
  /** What the action is aimed at, when that differs from `toward`. */
  readonly target?: string;
  readonly show?: string;
  readonly holds?: readonly string[];
  readonly expression?: string;
  readonly wears?: readonly string[];
  readonly without?: readonly string[];
}

export interface SceneProp {
  readonly kind: string;
  readonly on?: string;
  readonly against?: string;
  readonly at?: string;
  /** House numbers: digits. */
  readonly text?: string;
  /** Wall clocks: "HH:MM". */
  readonly time?: string;
}

/** A scene recipe, version 1. The kit checks the vocabulary with `validateRecipe`. */
export interface SceneRecipe {
  readonly v: 1;
  /** A short id for the picture; it also seeds the kit's small random variations. */
  readonly frame?: string;
  readonly step?: string;
  readonly description?: string;
  /** The cast id whose step this is: they take the expression the step's feeling gives. */
  readonly subject?: string;
  readonly setting: SceneSetting;
  /** 'close' (the default) or 'diorama'. */
  readonly framing?: string;
  readonly people: readonly ScenePerson[];
  readonly props?: readonly SceneProp[];
}

/** What drawing and the render key both take. */
export interface SceneInput {
  readonly recipe: SceneRecipe;
  /** The journey's cast; the kit uses the members the recipe names. */
  readonly cast: readonly CastMember[];
  /** The expression the step's feeling gives (`expressionFor(feeling.score)`), when the step has one. */
  readonly expression?: Expression;
  readonly framing: Framing;
}

/** One reason a recipe can't be drawn: a plain sentence naming the value and what the kit knows. */
export interface RecipeIssue {
  /**
   * Where the problem is: a path in the recipe such as `people[0].at` (empty for the recipe as a
   * whole), or `cast.<id>.look…` for the look of a cast member the recipe names.
   */
  readonly path: string;
  readonly message: string;
}
