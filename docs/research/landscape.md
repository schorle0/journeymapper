# Market landscape

> **Research snapshot as of 16 Oct 2026**, from Sebastian's notes. Vendor features and prices change quickly, so re-check before quoting any of this. The short version, and the gap this research points to, is in [PLANNING.md: Why this gap](../PLANNING.md#why-this-gap). The full source list is in [sources.md](sources.md).

## State of play: journey mapping, journey management and blueprint tools

Journey management platforms lead on structure, evidence and delivery. No tool is reliably strong on agents, whole-organisation use, or intended against actual. Forrester's first evaluation of the category (Q4 2025, 11 vendors) named TheyDo, JourneyTrack and Cemantica as Leaders, and warned that adoption lags behind innovation ([summary](https://research.oz.spotlightar.com/reports/forrester-wave-customer-journey-management-platforms-q4-2025/market-definition)).

### Vendors against the requirements

Requirements 1 to 12 are from [PLANNING.md](../PLANNING.md#requirements). Requirement 13 (seamless zoom) wasn't compared.

Key: Strong / Partial / None. \* = vendor claim only. Rows 10 to 12 are derived from vendor documentation, so evidence there is thin.

| Requirement | TheyDo | JourneyTrack | Smaply | Custellence | Miro |
| --- | --- | --- | --- | --- | --- |
| 1 Structured around experience | Strong: [journey, phase, step, lanes](https://www.theydo.com/help-center/manage-experience-context/grounding-all-data-using-the-customer-journey/intro-to-journeys-and-frameworks) | Strong: [maps, atlas, hierarchies](https://www.journeytrack.io/) | Strong: [frontstage, backstage, support lanes](https://www.smaply.com/llms.txt) | Strong: [maps, blueprints, sub-lanes](https://www.custellence.com/) | Partial: [AI output is loose shapes](https://miro.com/ai/ai-service-blueprint/) |
| 2 Evidence built in | Strong: [quotes, insights, metrics](https://www.theydo.com/help-center/your-journey-starts-here/intro-to-theydo/key-concepts) | Strong\*: [evidence trails, scoring](https://www.journeytrack.io/) | Strong: [metric lanes, Research Hub](https://www.smaply.com/llms.txt) | Partial: [CSAT and NPS visuals only](https://www.custellence.com/) | Partial: [evidence as links, no metrics](https://miro.com/templates/customer-journey-map/) |
| 3 Hydrated with live data | Strong: [Qualtrics, Medallia, Snowflake, Databricks](https://www.theydo.com/help-center/integrations/getting-started-with-integrations/what-are-integrations-in-theydo) | Strong: [warehouses on top tier](https://www.journeytrack.io/pricing) | Partial: [BI and sheets, no warehouse](https://www.smaply.com/integrations) | None: [no data sync](https://www.custellence.com/?p=10297) | Partial: [connectors mostly "coming soon"](https://miro.com/blog/whats-new-may-2026/) |
| 4 Translation to business and delivery | Strong: [Jira and ADO sync-back](https://www.theydo.com/help-center/integrations/getting-started-with-integrations/what-are-integrations-in-theydo) | Strong: [action plans to Jira, ADO](https://www.journeytrack.io/) | Partial: [sync depth unclear](https://www.smaply.com/integrations) | None: [CSV, PDF, PNG only](https://www.custellence.com/pricing) | Partial: [Jira tables, Enterprise only](https://miro.com/blog/whats-new-april-2026/) |
| 5 Works as the system prompt | Partial: [internal agent, MCP "soon"](https://www.theydo.com/platform/theydo-agent) | Partial: [MCP on top tier, context only](https://www.journeytrack.io/pricing) | None: [MCP and API in testing](https://www.smaply.com/llms.txt) | None: [map generator only](https://www.custellence.com/news/) | Partial: [mature MCP, unstructured context](https://help.miro.com/hc/en-us/articles/31624028247058) |
| 6 Feedback loops | Strong\*: [KPI attribution, ROI reports](https://www.theydo.com/blog/articles/goodbye-generic-ai-meet-theydo-agent) | Strong\*: [measures promised outcomes](https://www.journeytrack.io/) | Partial: [health indicator, no attribution](https://www.smaply.com/llms.txt) | None: [no documented loop](https://www.custellence.com/pricing) | Partial: [polls and Flows only](https://miro.com/blog/whats-new-may-2026/) |
| 7 A place for human decisions | Partial: [activity log, AI edits reviewed](https://www.theydo.com/help-center/ai-in-theydo/theydo-agent/what-is-the-theydo-agent) | Strong\*: [decision rights, unverified](https://www.journeytrack.io/) | Partial: [versions, no decision log](https://www.smaply.com/llms.txt) | None: [roles and comments only](https://www.custellence.com/pricing) | Partial: [Flows approvals, no log](https://miro.com/newsroom/miro-takes-aim-at-the-gap-between-ai-potential-and-organizational-reality) |
| 8 A story at board level | Strong: [exec briefings](https://www.theydo.com/pricing) | Strong: [AI board reports](https://www.journeytrack.io/) | Strong\*: [storytelling 5/5 per Forrester](https://www.smaply.com/llms.txt) | Partial: [presentation mode only](https://www.custellence.com/pricing) | Partial: [Talktrack; boards too dense](https://miro.com/blog/whats-new-may-2026/) |
| 9 Usable by the whole organisation | Partial: [heavy onboarding](https://www.theydo.com/blog/articles/goodbye-generic-ai-meet-theydo-agent) | Partial: [unlimited seats, chat agent](https://www.journeytrack.io/pricing) | Partial: [editor-seat pricing](https://www.smaply.com/pricing) | Partial: [unlimited viewers, flat price](https://www.custellence.com/pricing) | Partial: [voice announced, freeform](https://miro.com/newsroom/miro-takes-aim-at-the-gap-between-ai-potential-and-organizational-reality) |
| 10 Intended and actual, branches | Partial: [no actual layer](https://www.theydo.com/help-center/your-journey-starts-here/intro-to-theydo/key-concepts) | Partial: [no actual journeys](https://www.journeytrack.io/) | Partial: [copies, not branches](https://www.smaply.com/llms.txt) | None: [no data, no versions](https://www.custellence.com/pricing) | None: [no planned vs actual](https://miro.com/templates/customer-journey-map/) |
| 11 Active work made visible | Strong: [solutions, owners, Jira status](https://www.theydo.com/guides/journey-management-roles) | Strong\*: [actions against outcomes](https://www.journeytrack.io/) | Partial: [portfolio kanban](https://www.smaply.com/llms.txt) | None: [no work tracking](https://www.custellence.com/pricing) | Partial: [Jira tables, not tied to steps](https://miro.com/blog/whats-new-april-2026/) |
| 12 Edits that can't break it | Strong: [content sits at lane × step](https://www.theydo.com/help-center/work-with-theydo/journeys/what-is-a-journey) | Partial: [editor rules undocumented](https://www.journeytrack.io/) | Strong: [typed lanes and steps](https://www.smaply.com/llms.txt) | Strong: [phases, lanes, sub-lanes](https://www.custellence.com/) | None: [freeform shapes, no schema](https://miro.com/ai/ai-service-blueprint/) |

### Vendor profiles

| Vendor | What it does well | Where it stops | Price signal |
| --- | --- | --- | --- |
| [TheyDo](https://www.theydo.com/platform/theydo-agent) | Evidence on steps, warehouse data, Jira sync, agent that cites sources | Agent works only inside TheyDo; MCP on waitlist | Sales-quoted; about $33k to $65k a year ([competitor estimate, 2024](https://www.smaply.com/alternative/theydo-alternative)) |
| [JourneyTrack](https://www.journeytrack.io/pricing) | Decision rights, outcome measurement, MCP on top tier (vendor claims) | Few independent reviews; MCP scope unverified | $3k or $5k a month; [AWS lists](https://aws.amazon.com/marketplace/pp/prodview-nrgishsamc4uc) $35k to $55k a year |
| [Cemantica](https://www.cemantica.com/alex-ai-pro-agentic-ai) | Journey value measurement; bought Luminoso in May 2026 | Agents act on customers with no documented governance | No public prices |
| [Smaply](https://www.smaply.com/pricing) | Most blueprint-native; UK DfE and Dublin City Council as customers | No warehouse connectors; MCP in testing | €33 to €83 per editor a month |
| [Custellence](https://www.custellence.com/pricing) | Simple blueprints; Stockholm regional health, Systembolaget, E.ON | No data, no backlog link, little AI | $1,999 a year, unlimited users |
| [Miro](https://miro.com/newsroom/miro-takes-aim-at-the-gap-between-ai-potential-and-organizational-reality) | AI-readable canvas; 16M+ MCP calls ([vendor claim](https://miro.com/newsroom/momentum-grows-for-miro-mcp-as-users-embrace-the-canvas-for-ai-collaboration/)) | Blueprints are loose shapes; agent features "coming soon" at launch | Plan-gated; Jira sync on Enterprise |
| [Uno Blueprint](https://uno-blueprint.netlify.app/) (added 23 Oct 2026) | Open source (MIT, by Bill Guo and Meryem Marasli): a blueprint canvas plus four agent skills (map, slice, audit, what-if) for Claude Code, Cursor and Codex, installed as a Claude Code plugin; every cell links to its sources in Notion, Slack, Figma or GitHub, and the audit finds missing owners, conflicting and stale sources | Context for product teams building software: no lived accounts, branches, decisions or versions, no agent authority or escalation; team sharing needs Postgres or Supabase; its own evaluation is early (one service) | Free; hosting and model keys are the team's own |

### Patterns

- Blueprint-native tools have the weakest data plumbing, and data-connected tools are customer-journey-first, with no backstage, systems or agent lanes.
- Structured tools feel rigid, while the most agent-ready canvas has no structure.
- Tracking what an improvement tests lives in quality-improvement tools such as [Life QI](https://healthinnovationnetwork.com/projects/life-qi/), not here.
- No vendor showed a Danish customer.

## Adjacent categories

Adjacent platforms model the organisation from the inside, keyed on cases, applications, beds or initiatives. The blueprint should read from them and write to them, not compete with them.

| Category | What it models | Who uses it | What it misses vs the blueprint | Read from or write to |
| --- | --- | --- | --- | --- |
| Process intelligence (Celonis, Signavio, UiPath) | Event logs of cases and objects; Celonis sells a [Context Model](https://www.celonis.com/news/press/celonis-launches-the-context-model-to-eliminate-enterprise-ais-operational-blind-spots-agrees-to-acquire-ai-decision-intelligence-leader-ikigai-labs) to agent platforms | Process analysts | The person's journey and what a stage is for | Read: [OCEL 2.0](https://arxiv.org/html/2403.01975v1) traces as actual journeys, plus stage KPIs |
| Enterprise architecture (LeanIX, Ardoq, Bizzdesign) | Apps, capabilities, now an [AI agent inventory](https://www.leanix.net/en/ai-agent-hub) | Architects, CIO | Journey is an [optional container](https://docs-eam.leanix.net/docs/business-context-modeling-guidelines) without stages | Read: agent inventory, goals as purpose seeds |
| Digital twins and command centres, incl. NHS FDP | The patient as a flow object per trust: beds, [discharge tasks](https://www.england.nhs.uk/digitaltechnology/nhs-federated-data-platform/solution-exchange-product-catalogue/discharge-planning-optica/) | Ops leaders, bed managers | The pathway across organisations; [no clear OPTICA effect](https://osr.statisticsauthority.gov.uk/wp-content/uploads/2026/08/Ed-Humpherson-22-July-2026.pdf) | Read where governance allows, via neutral adapters |
| Value stream and OKR (Planview, Jira Align, WorkBoard) | Initiatives and OKRs; Planview plans [agents with escalation](https://newsroom.planview.com/planview-launches-agent-resource-management-redefining-portfolio-resource-manag) to a human | PMO, executives | The service and the experience | Write: active work and board pre-reads |
| Enterprise agent platforms (Agentforce, Agent 365, AgentCore) | Identity, tools, [policies, evals](https://aws.amazon.com/blogs/aws/amazon-bedrock-agentcore-adds-quality-evaluations-and-policy-controls-for-deploying-trusted-ai-agents/) | IT and platform teams | Purpose and journey; feedback is single-loop only | Write: instructions and policy pairs; read telemetry |
| AI governance platforms (Credo, OneTrust, ServiceNow) | Use case, risk, control; [purpose as one field](https://credo.ai/product) | Risk and compliance | Service structure, decision rights, loops | Write: use-case and impact-assessment content |

The context these tools give agents is "how the work runs" or "which agents exist", never "what this stage is for and for whom". Liverpool Heart and Chest left its early Palantir pilot because it lacked a full end-to-end pathway view ([letter](https://committees.parliament.uk/publications/41191/documents/202610/default)). Hard limits are already moving into deterministic gateway policy, for example AWS AgentCore Policy and Google's Agent Gateway, which fits Ben's "encode twice" idea.

## What this means for journeymapper

Drawn from the notes:

- **Compete on branches, decisions and purpose.** That's where none of the journey management leaders shows movement (see [Risks](../PLANNING.md#risks)).
- **Integrate with adjacent platforms rather than rebuild them.** Read traces, inventories and telemetry; write instructions, policy pairs, active work and impact-assessment content.
- **Denmark is open ground.** No vendor showed a Danish customer.
- **An open-source neighbour arrived (23 Oct 2026).** Uno Blueprint makes the same core bet, a blueprint as the shared context for people and agents, and frames it as context engineering for product teams. It has no decision loop, versions or agent governance, which keeps those as journeymapper's ground; it is ahead on installing into coding agents and on linking cells to their sources. Its MIT licence leaves reading its data model, or exchanging blueprints with it, open. D38 borrows four of its ideas.
