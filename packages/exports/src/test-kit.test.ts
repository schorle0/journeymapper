import { describe, expect, it } from 'vitest';

import { strictFrontMatter } from './test-kit.js';

// The strict front matter reading that the skill tests rely on has to refuse what a strict YAML
// parser refuses, or those tests prove nothing.

/** A SKILL.md with these two lines of front matter. */
const file = (name: string, description: string, rest = '\n# Body\n'): string =>
  `---\n${name}\n${description}\n---\n${rest}`;

const GOOD_NAME = 'name: frailty-access-care';
const GOOD_DESCRIPTION = "description: 'How to act in the stage \"Care\": it''s fine.'";

describe('strictFrontMatter', () => {
  it('reads the shape the export writes, and unescapes the description', () => {
    expect(strictFrontMatter(file(GOOD_NAME, GOOD_DESCRIPTION))).toStrictEqual({
      name: 'frailty-access-care',
      description: 'How to act in the stage "Care": it\'s fine.',
      rest: '\n# Body\n',
    });
  });

  it('refuses a description that is not in single quotes', () => {
    expect(() =>
      strictFrontMatter(
        file(GOOD_NAME, 'description: How to act (version 1): what good looks like'),
      ),
    ).toThrow('not a single-quoted scalar');
    expect(() => strictFrontMatter(file(GOOD_NAME, 'description: "double quoted"'))).toThrow(
      'not a single-quoted scalar',
    );
  });

  it('refuses a quote that stands alone', () => {
    for (const inside of ["it's", "'", "a'''", "'a"]) {
      expect(() => strictFrontMatter(file(GOOD_NAME, `description: '${inside}'`))).toThrow(
        'not doubled',
      );
    }
    expect(() => strictFrontMatter(file(GOOD_NAME, "description: ''''"))).not.toThrow();
  });

  it('refuses a name that is not words joined by single hyphens in lower case', () => {
    for (const name of ['Frailty-care', 'frailty--care', '-frailty', 'frailty-', "'frailty'", '']) {
      expect(() => strictFrontMatter(file(`name: ${name}`, GOOD_DESCRIPTION))).toThrow('name line');
    }
  });

  it('refuses a name longer than 64 characters', () => {
    expect(() =>
      strictFrontMatter(file(`name: ${'a'.repeat(64)}`, GOOD_DESCRIPTION)),
    ).not.toThrow();
    expect(() => strictFrontMatter(file(`name: ${'a'.repeat(65)}`, GOOD_DESCRIPTION))).toThrow(
      'name line',
    );
  });

  it('refuses a description longer than 1,024 characters once unescaped', () => {
    const quotes = "''".repeat(512);
    expect(strictFrontMatter(file(GOOD_NAME, `description: '${quotes}'`)).description).toHaveLength(
      512,
    );
    expect(() => strictFrontMatter(file(GOOD_NAME, `description: '${'a'.repeat(1025)}'`))).toThrow(
      '1,024',
    );
    expect(() =>
      strictFrontMatter(file(GOOD_NAME, `description: '${'a'.repeat(1024)}'`)),
    ).not.toThrow();
  });

  it('refuses characters YAML cannot hold in a quoted scalar', () => {
    for (const bad of ['\u0000', '\u0007', '\u007f', '\u0085', '\u2028', '\ufffe', '\ud800']) {
      // A line break ends the line, so the description is not one; the rest are characters YAML
      // can't hold.
      expect(() => strictFrontMatter(file(GOOD_NAME, `description: 'a${bad}b'`))).toThrow(
        /can't|not a single-quoted scalar/u,
      );
    }
    expect(() => strictFrontMatter(file(GOOD_NAME, "description: 'a\tb é 😀'"))).not.toThrow();
  });

  it('refuses front matter that is not two lines between two rules', () => {
    expect(() => strictFrontMatter(`${GOOD_NAME}\n${GOOD_DESCRIPTION}\n---\n`)).toThrow(
      'two lines',
    );
    expect(() => strictFrontMatter(`---\n${GOOD_NAME}\n---\n${GOOD_DESCRIPTION}\n`)).toThrow();
    expect(() =>
      strictFrontMatter(`---\n${GOOD_NAME}\n${GOOD_DESCRIPTION}\nextra: 1\n---\n`),
    ).toThrow('two lines');
    expect(() => strictFrontMatter(`---\n${GOOD_DESCRIPTION}\n${GOOD_NAME}\n---\n`)).toThrow(
      'name line',
    );
  });
});
