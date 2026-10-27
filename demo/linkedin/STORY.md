# LinkedIn demo: a night call about a feverish baby

A 60-second, 4:5 vertical, silent video of journeymapper in use, for Sebastian's LinkedIn post (27 Oct 2026). Everything it shows is the real app on a scratch database, recorded with the container's Chromium. The one thing done by a person's own phone rather than the app is the voice: the nurse dictates with her phone keyboard's microphone into My step's text box, and the video says so.

The example is fictional. It names no real helpline, hospital or person. It is inspired by out-of-hours medical helplines such as 1813 in Copenhagen or 111 in England.

## The service and the journey

- **Service:** Out-of-hours medical help
- **Journey:** A night call about a feverish baby
- **Purpose (identity):** We help families get the right care at night, first time, without making them tell their story twice.
- **Hard limits:** A nurse or doctor makes every clinical decision. A parent can always reach a person. Records are shared only with the people caring for the child.

## The cast (the people in the pictures)

| Id | Name | Role | Look |
| --- | --- | --- | --- |
| `maja` | Maja | Parent | about 30, dark brown hair in a loose bun, light brown skin, a grey sweatshirt over pyjamas |
| `lene` | Lene | Call nurse (nights) | about 50, short grey-blond hair, light skin, glasses, a navy top |
| `omar` | Omar | Children's emergency doctor | about 40, short black hair and beard, brown skin, light blue scrubs |

The baby (Ida, three weeks old) is the kit's new `baby` prop, held or lying in the new `cot` (B106). The baby isn't a cast member.

## Stages

| # | Stage | Intended outcome |
| --- | --- | --- |
| 1 | Worry at home | The parent knows who to call. |
| 2 | Call the helpline | Answered within three minutes, by a nurse. |
| 3 | Assessment | The right level of care, first time. |
| 4 | Seen at night | The baby is examined and the family has a plan. |
| 5 | Home again | The family knows what to watch for, and the GP knows what happened. |

## Lanes, top to bottom

| Lane | Kind |
| --- | --- |
| Parent | person |
| Helpline and clinic | frontstage |
| Behind the scenes | backstage |
| Records | data |
| AI agents | agent |

## Steps in version 1 (the official blueprint)

Each row: stage, lane, type, title, owner role. Pictures and feelings follow below.

| Stage | Lane | Type | Title | Owner |
| --- | --- | --- | --- | --- |
| 1 | Parent | action | Notice the baby is hot and crying | Parent |
| 1 | Parent | action | Find the night helpline number | Parent |
| 2 | Parent | touchpoint | Call the helpline | Parent |
| 2 | Helpline and clinic | action | Answer within three minutes | Call nurse |
| 2 | AI agents | agentTask | Transcribe the call and suggest a triage level | Triage assistant |
| 3 | Parent | action | Answer the nurse's questions | Parent |
| 3 | Helpline and clinic | decision | Assess the baby by phone | Call nurse |
| 3 | Behind the scenes | system | Look up the family's GP record | Call nurse |
| 3 | Helpline and clinic | action | Book a time at the night clinic | Call nurse |
| 3 | AI agents | agentTask | Offer the next free clinic time | Booking agent |
| 4 | Parent | action | Go to the clinic at the booked time | Parent |
| 4 | Helpline and clinic | action | Examine the baby | Clinic doctor |
| 4 | Helpline and clinic | action | Explain what to watch for | Clinic doctor |
| 5 | Parent | action | Settle back at home | Parent |
| 5 | Behind the scenes | handoff | Send the visit note to the GP | Clinic doctor |
| 5 | Records | system | GP record updated | GP practice |

Agents: the **Triage assistant** (assistive: it suggests, the nurse decides) and the **Booking agent** (collaborative: it offers times, the nurse books). Their two steps are owned by the Call nurse, whom the agents work for, so My step reads "Triage assistant assists the Call nurse".

Links (flow unless noted): notice → find number → call → answer within three minutes → assess → book a time → go to the clinic → examine → explain → settle back; transcribe → assess; look up GP record → assess; offer clinic time → book a time; examine → send the visit note (handoff) → GP record updated; assess → examine (escalation, dashed: when the nurse is worried); answer the nurse's questions → assess.

`Assess the baby by phone` carries evidence (an `addEvidence` record): the helpline's triage protocol for children under five, an internal guideline. So version 1 has no audit findings.

A planned step, to show status: in Call the helpline, frontstage, `Video call with the nurse`, owner Call nurse, `planned`, planned for `Q2 2027`.

### Pictures (scene recipes; the builder writes them against the kit)

| Step | Scene |
| --- | --- |
| Notice the baby is hot and crying | Bedroom, `night` light, a lamp on. Maja sits on the bed holding the baby, worried. |
| Call the helpline | Bedroom or living room, `night` light. Maja stands, phone to her ear, the baby in her other arm. |
| Answer the nurse's questions | Living room, `night` light. Maja in the armchair with the baby, on the phone. |
| Go to the clinic at the booked time | Doorstep, `night` light, door open. Maja with the baby and the overnight bag. |
| Settle back at home | Bedroom, `morning` light. The baby asleep in the cot, Maja sitting on the bed with a mug. |
| Assess the baby by phone | Office, `night` light, a wall clock at 02:14. Lene at a laptop with a headset. |
| Examine the baby | Ward, `night` light. Omar beside the bed, the baby lying on it, Maja sitting by. |

### Feelings (the parent's steps)

| Step | Score | Word | Basis | Quote |
| --- | --- | --- | --- | --- |
| Notice the baby is hot and crying | -2 | Scared | qualitative | "She was burning up and I didn't know if it was serious." |
| Find the night helpline number | -1 | Unsure | qualitative | "Is this an emergency? Do I call 112?" |
| Call the helpline | -1 | Anxious | qualitative | "I just needed someone to tell me what to do." |
| Answer the nurse's questions | 0 | Calmer | anecdote | "She was kind. She asked a lot." |
| Go to the clinic at the booked time | -1 | Tired and worried | qualitative | "Two hours to wait, with a baby that hot." |
| Settle back at home | +1 | Relieved | assumption | |

### Touchpoints

| Name | Kind | Placed on |
| --- | --- | --- |
| Night helpline number | channel | Find the night helpline number, Call the helpline, Answer within three minutes |
| Booking text | channel | Book a time at the night clinic, Go to the clinic at the booked time |
| GP record | system | Look up the family's GP record, Send the visit note to the GP |
| After-care leaflet | document | Explain what to watch for, Settle back at home |

Status: `Look up the family's GP record` is `live` in version 1, which is the point: on paper it works.

Release this as version 1.

## The nurse's account (My step, dictated)

Lene picks the journey, then **By role › Call nurse**, reads What good looks like, and dictates into **Tell us how it really works**:

> On paper I book a time at the night clinic. But a baby under three months with a fever goes straight to children's emergency. That's the rule. And at night I can't open the GP record, so I ask the parents everything again. The booking agent keeps offering clinic times I can't use.

It's kept to about 55 words, so it arrives at a dictation pace (about five words a second, in bursts) within its beat.

## The branch Claude records (through `record_branch`)

Claude reads her account and the blueprint through MCP and records a branch for her pending account, without changing the draft or the official version:

1. **Adds** in Assessment, frontstage, a decision `Send babies under three months straight to the children's emergency department`, owner Call nurse, linked from Assess the baby by phone. Its description cites the rule as she gave it.
2. **Changes** `Book a time at the night clinic` to say it applies to babies over three months.
3. **Changes** `Look up the family's GP record`: status `atRisk`, with the description "Not available at night: the nurse asks the parents everything again."
4. **Changes** `Offer the next free clinic time`: its description says it offers no clinic time for a baby under three months, because the nurse sends those babies to children's emergency.
5. **Changes** the parent's `Go to the clinic at the booked time` to `Go straight to children's emergency`, with the feeling unchanged.

The new step and its link are two commands, so My step lists six lines for these five changes. The new decision has no evidence yet, so the audit flags it: it's a decision for the team to make.

Lene previews it in My step, saves it privately and shares it. On the working grid, the Branches button counts it, and the overlay shows her branch on top of version 1.

## Storyboard and voiceover (version 3: 89 seconds, 1080 × 1350, 30 fps)

Version 1 (60 seconds, headline captions) and version 2 (72 seconds, Sebastian presenting with subtitles) went to Sebastian on 27 Oct 2026. Version 3, asked for the same day, adds:

- **An introduction:** Sebastian saying who he is and what he's building. His photo starts large and centred, then settles into the top corner as the app appears.
- **A visible pointer:**
  - **Desktop:** the real clicks the capture makes, drawn as a cursor that glides to each target and clicks.
  - **Phone:** a soft tap circle.
- **Natural movement:**
  - the camera follows the pointer with eased moves and zooms in around clicks;
  - phone screens scroll smoothly instead of cutting;
  - each click gets a short ripple and a quick dissolve as the app responds.

The order changes so the story follows the app: Lene shares her branch on her phone, and then the team sees it on the working grid (Branches › her branch › Overlay). Everything else is as in version 2: his photo, his words as subtitles, the small notes only where they matter, silent until he records `VOICEOVER.md`.

| # | Time | What's on screen | Voiceover | Small note |
| --- | --- | --- | --- | --- |
| 1 | 0 to 6.5 s | The blueprint fades in, slightly zoomed; his photo large and centred over it | Every service has two versions. / The one in the blueprint. And the one at two in the morning. | |
| 2 | 6.5 to 21.5 s | His photo, his name and "Service designer", then the photo settles into the corner as the app's working grid comes forward | I'm Sebastian, a service designer. I'm building journeymapper. / A living service blueprint that people and AI agents work from. / Most blueprints go stale in a slide deck. This one stays open to the people doing the work. / Here's the MVP. | |
| 3 | 21.5 to 34 s | Level 1, the pointer drifting along the parent's lane as the camera pans the pictures, then down and close along the feeling curve from Scared to Relieved | Here's the plan for a parent calling the night helpline about a feverish baby. / Every step, who does it, which systems and AI agents help. / And how the parent feels. | |
| 4 | 34 to 41 s | A phone: Lene opens My step, taps By role and Call nurse, and scrolls through What good looks like | This is Lene. She answers that helpline at night. / She opens her step on her phone. | |
| 5 | 41 to 53 s | She taps Tell us how it really works; her account appears in bursts, with a microphone badge | And says how it really works. / Babies under three months skip the clinic. / At night she can't see the GP record. / She's dictating with her phone's keyboard. | |
| 6 | 53 to 59.5 s | A clean card: Claude reads the account and the blueprint, the `record_branch` call, and the six lines the tool recorded | Claude reads what she said and the blueprint, and drafts a branch. / Nothing official changes. | Through MCP. |
| 7 | 59.5 to 65 s | My step on her phone: she scrolls to her draft, taps Save privately, then Share | She checks it and shares it with the team. | |
| 8 | 65 to 77 s | The working grid: Branches now shows 1; the pointer opens Branches, her branch and Overlay; the camera follows into Assessment: the new step, the at-risk GP record | On the team's screen, her branch sits on top of the plan. / A new rule for the youngest babies. And a gap: no GP record at night. | |
| 9 | 77 to 89 s | End card on the neutral surface, the logo mark, his photo above it | Now it's a decision to make, not a complaint in someone's inbox. / The blueprint runs on your own computer. / It's early, and I'd like to hear what you think. | journeymapper. A living service blueprint for people and AI agents. |

A `/` separates subtitles within a beat; each subtitle's time is shared out within its beat by its length, unless the recorded voice gives real times.
