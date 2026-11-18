import { TextEncoder } from 'node:util';

import { describe, expect, it } from 'vitest';

import data from '../data/night-helpline.json';
import { checkBranch, checkReport } from '../src/branch.ts';
import { buildPrompt, exampleCommands, readAnswer } from '../src/prompt.ts';
import { brokenBranch, storyBranch } from './story-branch.mjs';

// The check behind `check_branch` and the page's own final check (demo/artifact/README.md): the
// model's resolveDraft against version 1, as record_branch runs it on the server.

const BASE = data.snapshot;

/** Fresh, valid ULIDs in order, so a run is the same every time. */
function ids() {
  let count = 0;
  return () => `01ARZ3NDEKTSV4RRFFQ69G5F${String(count++).padStart(2, '0')}`;
}

const check = (commands) => checkBranch(BASE, commands, { newId: ids(), now: data.exportedAt });

const titled = (title) => Object.values(BASE.elements).find((element) => element.title === title);

describe('checkBranch', () => {
  it("passes STORY.md's branch and gives My step's six lines", () => {
    const result = check(storyBranch(BASE));
    expect(result.ok).toBe(true);
    expect(result.lines).toEqual([
      "Add the decision 'Send babies under three months straight to the children's e…' in Helpline and clinic, Assessment",
      "Link 'Assess the baby by phone' to 'Send babies under three months straight to the children's e…'",
      "Change 'Book a time at the night clinic': set the description to 'Applies to babies over three months. The nurse books the ne…'",
      "Change 'Look up the family's GP record': set the description to 'Not available at night: the nurse asks the parents everythi…'; mark 'Look up the family's GP record' as at risk",
      "Change 'Offer the next free clinic time': set the description to 'Offers no clinic time for a baby under three months, becaus…'",
      "Change 'Go to the clinic at the booked time': rename it 'Go straight to children's emergency'",
    ]);
  });

  it('marks the new step and link as added, and the four changed steps as changed', () => {
    const result = check(storyBranch(BASE));
    const created = result.ids['$send-to-emergency'];
    expect(result.overlay.marks.added.has(created)).toBe(true);
    expect(result.overlay.marks.added.size).toBe(2); // the step and its link
    for (const title of [
      'Book a time at the night clinic',
      "Look up the family's GP record",
      'Offer the next free clinic time',
      'Go to the clinic at the booked time',
    ]) {
      expect(result.overlay.marks.changed.has(titled(title).id)).toBe(true);
    }
    expect(result.after.elements[titled("Look up the family's GP record").id].status).toBe(
      'atRisk',
    );
    // Version 1 itself is never changed.
    expect(titled("Look up the family's GP record").status).toBeUndefined();
  });

  it('fails a broken command with a clear issue that names it', () => {
    const result = check(brokenBranch(BASE));
    expect(result.ok).toBe(false);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toMatch(/^Command 4 \(updateElement\), patch\.status: /);
    expect(result.problems[0]).toContain('"atRisk"');
  });

  it('names a step version 1 does not have', () => {
    const result = check([
      { type: 'updateElement', elementId: '01ARZ3NDEKTSV4RRFFQ69G5FAV', patch: { title: 'Ghost' } },
    ]);
    expect(result.ok).toBe(false);
    expect(result.problems[0]).toMatch(/^Command 1 \(updateElement\)/);
    expect(result.problems[0]).toContain('01ARZ3NDEKTSV4RRFFQ69G5FAV');
  });

  it('names a placeholder used before a command defines it', () => {
    const assess = titled('Assess the baby by phone');
    const result = check([
      { type: 'linkElements', link: { from: assess.id, to: '$later', kind: 'flow' } },
    ]);
    expect(result.ok).toBe(false);
    expect(result.problems.join(' ')).toContain('$later');
  });

  it('refuses commands a worker’s branch does not use, and images', () => {
    const stage = check([{ type: 'addStage', stage: { name: 'Overnight' } }]);
    expect(stage).toEqual({
      ok: false,
      problems: [
        'Command 1 (addStage): a branch here can only use addElement, updateElement, linkElements, unlinkElements, removeElement.',
      ],
    });
    const go = titled('Go to the clinic at the booked time');
    const image = { kind: 'image', imageId: 'x', description: 'A photo' };
    const picture = check([{ type: 'updateElement', elementId: go.id, patch: { picture: image } }]);
    expect(picture.ok).toBe(false);
    expect(picture.problems[0]).toMatch(
      /^Command 1 \(updateElement\), patch\.picture: this demo draws scene pictures only/,
    );
    // Taking a picture away is a change the model takes.
    expect(check([{ type: 'updateElement', elementId: go.id, patch: { picture: null } }]).ok).toBe(
      true,
    );
  });

  it('refuses what is not a list', () => {
    expect(check({ commands: [] }).ok).toBe(false);
    expect(check([]).ok).toBe(false);
  });
});

describe('checkReport', () => {
  it('says ok with numbered lines, or lists every problem', () => {
    expect(checkReport(check(storyBranch(BASE)))).toMatch(
      /^ok\. The branch passes the check\. My step will show these lines:\n1\. Add the decision/,
    );
    const report = checkReport(check(brokenBranch(BASE)));
    expect(report).toMatch(/^The branch has 1 problem\. Fix every one/);
    expect(report).toContain('- Command 4 (updateElement)');
  });
});

describe('the prompt', () => {
  it("has an example that passes the check, and the worker's words", () => {
    expect(check(exampleCommands(BASE)).ok).toBe(true);
    const prompt = buildPrompt({
      snapshot: BASE,
      serviceName: data.serviceName,
      versionNumber: 1,
      role: 'Call nurse',
      account: 'At night I can’t open the GP record.',
      withTool: true,
    });
    expect(prompt).toContain('Role: Call nurse');
    expect(prompt).toContain('At night I can’t open the GP record.');
    expect(prompt).toContain('check_branch');
    for (const element of Object.values(BASE.elements)) {
      expect(prompt).toContain(element.id);
    }
    expect(new TextEncoder().encode(prompt).length).toBeLessThan(64 * 1024);
  });

  it('reads an answer or a bare list, and refuses one without commands', () => {
    expect(readAnswer([{ type: 'removeElement' }])).toEqual({
      commands: [{ type: 'removeElement' }],
      summary: '',
    });
    expect(readAnswer({ commands: [], summary: ' Done. ' })).toEqual({
      commands: [],
      summary: 'Done.',
    });
    expect(readAnswer({ summary: 'No commands' })).toBeNull();
    expect(readAnswer('text')).toBeNull();
  });
});
