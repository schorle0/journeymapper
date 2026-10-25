// The error drawing throws for a recipe the kit can't draw: its message is the first issue's.
import type { RecipeIssue } from './types.js';

export class RecipeError extends Error {
  readonly issues: readonly RecipeIssue[];

  constructor(issues: readonly RecipeIssue[]) {
    super(issues[0]?.message ?? "The kit can't draw this recipe.");
    this.name = 'RecipeError';
    this.issues = issues;
  }
}
