// The call nurse's branch from demo/linkedin/STORY.md ("The branch Claude records"), as the draft
// commands record_branch takes, with version 1's ids looked up by name: what Claude should
// return for the example account. The unit test and the browser test both use it.

/** The one item of `items` whose `key` is `value`; throws when there isn't exactly one. */
function only(items, key, value) {
  const found = items.filter((item) => item[key] === value);
  if (found.length !== 1) {
    throw new Error(`Expected one item with ${key} "${value}", found ${found.length}.`);
  }
  return found[0];
}

/** STORY.md's five changes, as six draft commands (the new step and its link are two). */
export function storyBranch(snapshot) {
  const steps = Object.values(snapshot.elements);
  const assessment = only(Object.values(snapshot.stages), 'name', 'Assessment');
  const helpline = only(Object.values(snapshot.lanes), 'name', 'Helpline and clinic');
  const assess = only(steps, 'title', 'Assess the baby by phone');
  const book = only(steps, 'title', 'Book a time at the night clinic');
  const lookup = only(steps, 'title', "Look up the family's GP record");
  const offer = only(steps, 'title', 'Offer the next free clinic time');
  const go = only(steps, 'title', 'Go to the clinic at the booked time');
  return [
    {
      type: 'addElement',
      element: {
        id: '$send-to-emergency',
        stageId: assessment.id,
        laneId: helpline.id,
        type: 'decision',
        title: "Send babies under three months straight to the children's emergency department",
        description:
          "A baby under three months with a fever goes straight to the children's emergency " +
          'department, not to the night clinic. As the call nurse put it: "That\'s the rule."',
        ownerRole: 'Call nurse',
      },
    },
    { type: 'linkElements', link: { from: assess.id, to: '$send-to-emergency', kind: 'flow' } },
    {
      type: 'updateElement',
      elementId: book.id,
      patch: { description: `Applies to babies over three months. ${book.description}` },
    },
    {
      type: 'updateElement',
      elementId: lookup.id,
      patch: {
        status: 'atRisk',
        description: 'Not available at night: the nurse asks the parents everything again.',
      },
    },
    {
      type: 'updateElement',
      elementId: offer.id,
      patch: {
        description:
          "Offers no clinic time for a baby under three months, because the nurse sends those babies to children's emergency. " +
          offer.description,
      },
    },
    {
      type: 'updateElement',
      elementId: go.id,
      patch: { title: "Go straight to children's emergency" },
    },
  ];
}

/** A branch Claude might write first: an id that isn't in version 1, and a status that isn't one. */
export function brokenBranch(snapshot) {
  const [first, ...rest] = storyBranch(snapshot);
  return [
    first,
    ...rest.map((command) =>
      command.type === 'updateElement' && command.patch.status === 'atRisk'
        ? { ...command, patch: { ...command.patch, status: 'broken at night' } }
        : command,
    ),
    { type: 'updateElement', elementId: '01ARZ3NDEKTSV4RRFFQ69G5FAV', patch: { title: 'Ghost' } },
  ];
}
