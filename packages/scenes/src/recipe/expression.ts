// Feeling and expression (VISUAL-CONTRACT 3.3): a step's feeling gives an expression, and the
// recipe's subject (or, when it has none, its first person) takes it, unless the recipe sets that
// person's expression itself.
import type { Expression, FeelingScore } from './types.js';
import { EXPRESSION_ALIASES } from './vocabulary.js';

const BY_SCORE: Readonly<Record<FeelingScore, Expression>> = {
  [-2]: 'upset',
  [-1]: 'worried',
  0: 'neutral',
  1: 'content',
  2: 'happy',
};

/** The expression a feeling's score gives: -2 upset, -1 worried, 0 neutral, +1 content, +2 happy. */
export function expressionFor(score: FeelingScore): Expression {
  const expression = (BY_SCORE as Partial<Record<number, Expression>>)[score];
  if (expression === undefined) {
    throw new RangeError(`A feeling's score is -2, -1, 0, 1 or 2, not ${String(score)}.`);
  }
  return expression;
}

/** An expression's own name, with aliases (smile) resolved. */
export function resolveExpression(name: string): string {
  return Object.hasOwn(EXPRESSION_ALIASES, name) ? (EXPRESSION_ALIASES[name] ?? name) : name;
}

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/**
 * The index of the person in `recipe.people` who takes the step's expression, or null when no one
 * does: the subject isn't in the picture, there are no people, or the recipe sets that person's
 * expression itself. Reads any value, so it works on a recipe that hasn't been checked.
 */
export function expressionTarget(recipe: unknown): number | null {
  if (!isRecord(recipe) || !Array.isArray(recipe['people'])) return null;
  const people: unknown[] = recipe['people'];
  const subject = recipe['subject'];
  const index =
    typeof subject === 'string'
      ? people.findIndex((p) => isRecord(p) && p['who'] === subject)
      : people.length > 0
        ? 0
        : -1;
  const person = people[index];
  if (index < 0 || !isRecord(person) || person['expression'] !== undefined) return null;
  return index;
}

/** The expression the drawing applies: the step's, when someone takes it. */
export function appliedExpression(
  recipe: unknown,
  expression: Expression | undefined,
): Expression | undefined {
  return expression !== undefined && expressionTarget(recipe) !== null ? expression : undefined;
}
