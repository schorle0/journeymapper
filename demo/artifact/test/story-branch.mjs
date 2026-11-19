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

/**
 * A night scene for the new decision, "Send babies under three months straight to the children's
 * emergency department": Lene at her desk with a headset, as the assessment's own picture has her.
 */
export function nightDeskRecipe(snapshot) {
  const lene = only(Object.values(snapshot.cast), 'name', 'Lene');
  return {
    v: 1,
    frame: 'send-to-emergency',
    step: "Send babies under three months straight to the children's emergency department",
    description:
      "At night Lene, at her desk with a headset, tells the parent to take the baby straight to children's emergency.",
    subject: lene.id,
    setting: { kind: 'office', light: 'night' },
    people: [
      { who: lene.id, at: 'desk.chair', action: 'phone', device: 'headset', bubble: 'dots' },
    ],
    props: [
      { kind: 'laptop', on: 'desk.top' },
      { kind: 'table-lamp', on: 'desk.top' },
      { kind: 'wall-clock', on: 'wall', time: '02:20' },
    ],
  };
}

/** The same scene with a prop the kit doesn't have: what Claude might write before its check. */
export function brokenDeskRecipe(snapshot) {
  const recipe = nightDeskRecipe(snapshot);
  return { ...recipe, props: [...recipe.props.slice(0, 2), { kind: 'telephone', on: 'desk.top' }] };
}

/** A parent's account, as Sebastian gave one in the real viewer: two steps before the call. */
export const PARENT_ACCOUNT =
  'When she got so hot I searched online for her symptoms first. Then I texted a friend to ask what to do. Only after that did I look for the helpline number.';

/** The two steps the parent's branch adds in Worry at home, in order. */
export const PARENT_STEPS = ['Search online for symptoms', 'Text a friend for advice'];

/**
 * The parent's branch: two steps in Parent, Worry at home, between "Notice the baby is hot and
 * crying" and "Find the night helpline number", with the flow relinked through them.
 */
export function parentBranch(snapshot) {
  const steps = Object.values(snapshot.elements);
  const worry = only(Object.values(snapshot.stages), 'name', 'Worry at home');
  const parent = only(Object.values(snapshot.lanes), 'name', 'Parent');
  const notice = only(steps, 'title', 'Notice the baby is hot and crying');
  const find = only(steps, 'title', 'Find the night helpline number');
  const direct = Object.values(snapshot.links).find(
    (link) => link.from === notice.id && link.to === find.id,
  );
  const step = (id, slot, title, description) => ({
    type: 'addElement',
    element: {
      id,
      stageId: worry.id,
      laneId: parent.id,
      slot,
      type: 'action',
      title,
      description,
      ownerRole: 'Parent',
    },
  });
  return [
    step(
      '$search',
      1,
      PARENT_STEPS[0],
      'Before calling anyone, the parent searches online for what the symptoms might mean.',
    ),
    step(
      '$text',
      2,
      PARENT_STEPS[1],
      'The parent texts a friend to ask what to do before looking for the helpline number.',
    ),
    { type: 'unlinkElements', linkId: direct.id },
    { type: 'linkElements', link: { from: notice.id, to: '$search', kind: 'flow' } },
    { type: 'linkElements', link: { from: '$search', to: '$text', kind: 'flow' } },
    { type: 'linkElements', link: { from: '$text', to: find.id, kind: 'flow' } },
  ];
}

/** Night scenes of Maja for the parent's two new steps, by title. */
export function parentRecipes(snapshot) {
  const maja = only(Object.values(snapshot.cast), 'name', 'Maja');
  return {
    [PARENT_STEPS[0]]: {
      v: 1,
      frame: 'search',
      step: PARENT_STEPS[0],
      description: 'At night Maja sits at the kitchen table with the baby, reading her laptop.',
      subject: maja.id,
      setting: { kind: 'kitchen', light: 'night' },
      people: [{ who: maja.id, at: 'table.chair-left', holds: ['baby'], toward: 'table.top' }],
      props: [
        { kind: 'laptop', on: 'table.top' },
        { kind: 'mug', on: 'table.top' },
      ],
    },
    [PARENT_STEPS[1]]: {
      v: 1,
      frame: 'text',
      step: PARENT_STEPS[1],
      description: 'At night Maja sits in the armchair with the baby, on her phone to a friend.',
      subject: maja.id,
      setting: { kind: 'living-room', light: 'night' },
      people: [
        {
          who: maja.id,
          at: 'armchair',
          action: 'phone',
          device: 'handset',
          bubble: 'question',
          holds: ['baby'],
        },
      ],
      props: [
        { kind: 'lamp', at: 'corner' },
        { kind: 'rug', on: 'floor.centre' },
      ],
    },
  };
}
