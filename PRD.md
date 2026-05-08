# UXMap — Product Requirements Document

**Code-Aware Funnel Analytics for Vibe Coders**

| Field | Value |
|-------|-------|
| Product Name | UXMap |
| Document Type | Product Requirements Document (PRD) |
| Version | 2.0 |
| Date | May 2026 |
| Author | Sebastian |
| Status | Draft |

---

## 1. Executive Summary

UXMap connects what your code does to what your users actually do. It reverse-engineers a codebase into an interactive user journey map, overlays real funnel data from analytics tools (PostHog, Stripe, Vercel Analytics), and pinpoints where users drop off — and why. Each friction point is paired with the code that causes it, and team members can annotate the canvas to generate ready-to-paste prompts for AI coding tools.

The core insight: most vibe-coded apps work technically but fail commercially. They have users hitting them, but those users don't convert. Existing analytics tools show *where* users drop off; static code review shows *what could be wrong*; UXMap is the first tool to put both on the same canvas and turn the gaps into shippable fixes.

UXMap targets vibe coders — developers who ship fast with AI tools but lack the time, discipline, or product sense to diagnose conversion problems. It integrates into existing AI coding workflows via MCP (Model Context Protocol), with no separate LLM subscription required for core analysis. The collaborative canvas gives founders, advisors, and non-coding stakeholders a shared surface to review the funnel and hand work back to the developer.

---

## 2. Problem Statement

Vibe coders ship working applications faster than ever. The bottleneck has shifted: the apps run, but they don't convert. Solo developers and small teams routinely launch products that get traffic, get signups, and never reach paying customers — and they have no idea why.

The diagnostic tools that exist are split across two camps that don't talk to each other:

- **Analytics tools** (PostHog, Mixpanel, Plausible, GA4) show *where* users drop off, but require manual instrumentation, expert interpretation, and meaningful traffic before insights emerge. They tell you "30% drop off at /signup" but not why.
- **Code review and UX tools** (Figma, Miro, manual walkthroughs) show *what might be wrong* with a flow, but are disconnected from real user behavior and require manual upkeep.

The consequences for vibe coders are predictable but invisible until the runway runs out:

- **Excessive steps:** Signup flows that require 7 clicks when 3 would suffice — and the analytics confirm 60% drop-off at step 4, but the dev never connects the two.
- **Missing states:** No error handling, no loading indicators, no empty states. Users hit a blank screen, leave, and never return.
- **Dead ends:** Screens with no clear path forward. New signups land on an empty dashboard and bounce within 90 seconds.
- **Auth confusion:** Login gates redirect users into loops or unexpected destinations, killing conversions silently.
- **Form drop-off:** Payment forms submit without confirmation, or fail validation without feedback, and users abandon mid-checkout.

No tool today connects the *running app's behavior* to the *underlying code* in a way a vibe coder can act on in minutes.

---

## 3. Target Users

### Primary: Vibe Coders Past Launch

Solo developers or small teams who have shipped a product, have some traffic, and are now staring at a flat conversion curve. They use AI coding assistants (Claude Code, Cursor, Windsurf), value speed, and dislike context-switching. They are willing to pay $10–30/month for tools that directly help them earn revenue. They typically work with React/Next.js and are comfortable with CLI tools and MCP configuration.

### Secondary: Technical Founders, Advisors, and Marketers

Non-coding or semi-technical stakeholders who think about conversion and growth but don't write code. They review the canvas in a browser, leave feedback on specific screens or funnel steps, and translate that feedback into developer-actionable prompts. For this persona, UXMap is a structured way to give product feedback that doesn't get lost in Slack.

---

## 4. Product Vision

UXMap is the conversion layer for AI-assisted development. It understands what you built, sees what your users actually do, shows you where the two diverge, and helps you ship fixes — all without leaving your coding workflow.

**Positioning line:** *Your code says how the app works. Your analytics say where users leave. UXMap puts them on the same canvas — and turns the gaps into prompts.*

---

## 5. Core Features

### F1: Codebase Analysis Engine

Automatically parses a project's codebase to extract user-facing screens, navigation paths, component hierarchies, auth gates, form structures, and state transitions. Returns a structured flow graph as JSON.

- **Input:** Project directory path (accessed via MCP)
- **Output:** JSON flow graph with nodes (screens/states) and edges (user actions/transitions)
- **Initial framework:** React / Next.js (App Router and Pages Router)
- **Future frameworks:** Vue/Nuxt, Svelte/SvelteKit, Flutter, vanilla HTML/JS
- **Money-path detection:** Automatically identifies likely conversion-critical nodes (signup, paywall, checkout) based on route names, imported libraries (Stripe, Lemon Squeezy, Paddle), and component patterns. User can confirm or override on first run.

### F2: Interactive Canvas

An infinite, zoomable, pannable web canvas that renders the flow graph as a visual user journey map. Each node displays a screen name, key components, detected state, and (when analytics are connected) live traffic and conversion data.

- **Auto-layout:** Dagre or ELK-based automatic graph positioning
- **Manual override:** Drag-and-drop repositioning with persistent layout
- **Grouping:** Auto-group by feature area (auth, onboarding, settings, checkout)
- **Progressive disclosure:** Collapse/expand feature groups to manage complexity
- **Funnel overlay:** Highlight the path from entry → conversion event with color-coded conversion rates per node and edge

### F3: Analytics Integration (Conversion Layer)

UXMap connects to the analytics and payment tools vibe coders already use. Real user behavior is overlaid directly on the journey map, so static-analysis friction flags are weighted and prioritized by where users actually leak.

| Tier | Integration | Data Pulled | Phase |
|------|-------------|-------------|-------|
| Primary | **PostHog** | Pageviews per route, autocaptured click events, funnel definitions and conversion rates, drop-off per edge, session replay deep-links | Phase 2 |
| Primary | **Stripe** | Conversion events (checkout success, subscription created), revenue per funnel path, paying-user counts | Phase 2 |
| Secondary | **Vercel Analytics / Plausible / Cloudflare Web Analytics** | Pageviews per route, top entry/exit pages, basic referrer breakdown | Phase 3 |
| Tertiary | **Sentry** | Errors per route, error rates correlated with drop-off | Phase 3 |
| On-demand | **GA4, Mixpanel, Amplitude, June** | Custom events and funnels for users who already use these | Phase 4 |

**Integration model:**
- Read-only API keys, scoped to the minimum needed (project-level, not org-level).
- Stored encrypted in the Canvas Backend; never sent to the LLM unless explicitly opted in.
- Server-to-server fetch on a schedule (default: hourly); user can manually refresh.
- Cold-start fallback: when an app has no analytics or insufficient traffic, the canvas degrades gracefully to static-analysis-only mode.

**What it unlocks on the canvas:**
- Nodes display "1,247 visits / 38 conversions / 3.0%" badges.
- Edges thicken with relative traffic; red-tinted edges mark high drop-off.
- Friction flags are re-ranked by *real* impact: a missing error state on a high-traffic node outranks one on a dead screen.
- Click any node → jump to the matching PostHog session replays.
- Stripe-connected nodes show revenue-attached paths, making the "money path" literal.

### F4: UX & Conversion Friction Detection

Combines rule-based heuristics with LLM analysis (via MCP sampling) and analytics signal to identify and flag conversion-relevant UX issues.

| Friction Type | Detection Method | Default Severity | Analytics Boost |
|--------------|-----------------|------------------|-----------------|
| Excessive step count to conversion | Graph path analysis from entry to money node | Warning | Confirmed by drop-off curve |
| Missing error states | Component tree inspection | Error | Promoted if route has Sentry errors |
| No loading indicators on async actions | Async action detection | Warning | Promoted on slow routes |
| Dead-end screens (post-signup) | Graph connectivity + analytics bounce rate | Error | Confirmed by exit rate |
| Missing back navigation | Edge directionality check | Warning | — |
| No form validation feedback | Form component analysis | Warning | Promoted if form completion rate is low |
| Auth redirect confusion | Auth gate + redirect mapping | Error | Confirmed by login-loop session replays |
| Missing empty states | Data-dependent view detection | Info | Promoted on first-session screens |
| No progress indicators on multi-step flows | Multi-step flow detection | Warning | Promoted if mid-flow drop-off > 25% |
| High-traffic, low-conversion node | Analytics-only | Warning | Pure analytics signal |
| Conversion path with > 30% step-over-step drop | Analytics-only | Error | Pure analytics signal |

Rules are applied with explicit confidence scores. The LLM pass (via MCP sampling) reviews flagged items in code context to suppress false positives and add a one-sentence "likely impact on conversion" note.

### F5: Annotation-to-Prompt System

Users can draw, circle, arrow, and write text annotations directly on screen nodes in the canvas. The system converts these visual annotations into structured, context-rich prompts suitable for AI coding tools.

- **Spatial mapping:** Annotation coordinates mapped to component tree positions
- **Context assembly:** Prompt includes file path, component name, line number, current behavior, the analytics signal (e.g., "47% drop off here"), and desired change
- **Export options:** Copy to clipboard, send back via MCP, or export as task list

### F6: Real-Time Collaboration

Multi-user canvas with real-time presence, annotation sharing, and threaded comments on screens and friction points.

- **Sync engine:** Yjs CRDT for conflict-free real-time collaboration
- **Presence:** Live cursors, user avatars, active screen indicators
- **Comments:** Threaded discussions pinned to screens, friction flags, or specific funnel steps, with resolved/unresolved states
- **Async-first:** Full functionality for async review workflows (advisor leaves comments, dev returns later)

### F7: MCP Server Integration

All analysis and IDE interaction is handled through a local MCP server installed via npx. The server exposes tools for codebase analysis, flow re-analysis, analytics refresh, and annotation prompt generation, and uses MCP sampling to leverage the IDE's LLM for reasoning tasks.

---

## 6. User Flows

### Flow 1: First-Time Setup

1. User adds UXMap MCP server to their project's `.mcp.json` configuration file.
2. User types "analyze my user flows" in Claude Code / Cursor.
3. MCP server scans the codebase and returns a flow graph.
4. IDE presents a canvas link (e.g., `uxmap.dev/view/abc123`).
5. User opens the link, confirms the detected money path, and sees their full user journey map with friction flags.

### Flow 2: Connect Analytics

1. From the canvas, user clicks "Connect PostHog" (and optionally Stripe).
2. OAuth or read-only API key flow completes in under a minute.
3. Canvas reloads with traffic counts, conversion rates, and drop-off edges overlaid.
4. Friction flags are re-ranked: "Missing error state on /checkout — 1,847 visits, 31% drop-off" is now at the top.

### Flow 3: Team Review

Developer shares canvas link in Slack. Advisor or marketer opens it, sees the funnel with real numbers, leaves annotations and comments on the high-drop-off nodes. Developer returns, clicks "generate prompts," and receives a structured task list — each prompt enriched with the analytics signal that motivated it — ready for their AI coding tool.

### Flow 4: Iterative Development

Developer modifies screens, then asks the IDE to "re-analyze flows." The canvas updates, preserving existing comments and annotations. Changed areas are highlighted with a diff indicator. After deploy, analytics refresh shows whether the change moved the conversion needle.

---

## 7. Business Model

| | Free | Solo ($15/mo) | Team ($39/mo) |
|---|---|---|---|
| Projects | 1 | Unlimited | Unlimited |
| Screens detected | Up to 30 | Unlimited | Unlimited |
| Friction heuristics | Basic (5 rules) | Full library | Full library |
| Analytics integrations | PostHog (read-only, capped) | PostHog + Stripe + Vercel/Plausible | All integrations + Sentry, GA4, Mixpanel |
| Funnel overlay | — | Full funnel + drop-off edges | Full funnel + segment comparison |
| Session replay deep-links | — | Yes | Yes |
| Canvas sharing | View-only link | View-only link | Collaborative |
| Annotations | 5 per project | Unlimited | Unlimited |
| Prompt generation | Copy to clipboard | Copy + MCP return | Copy + MCP + tasks |
| Comments | — | — | Threaded + resolve |
| Flow history/diffs | — | 30 days | Unlimited |
| Task integration | — | — | Linear, GitHub, Jira |
| Conversion benchmarks | — | — | Anonymized peer comparisons |

**Pricing rationale:** The Free tier is intentionally generous enough to evaluate on a real project (30 screens covers most vibe-coded apps) and includes basic PostHog read because that's the wedge. Solo unlocks the full conversion picture (Stripe + drop-off data). Team adds collaboration and benchmarking — the features the secondary persona drives demand for.

---

## 8. Success Metrics

### Activation
- **Target:** 60% of users who install the MCP server successfully generate their first canvas within 5 minutes.
- **Target:** 35% of canvas-generators connect at least one analytics integration within 7 days.

### Retention
- **Target:** 40% weekly active usage among paid users (re-analysis or canvas review after code changes or analytics refresh).

### Conversion
- **Target:** 5% free-to-paid conversion within 30 days. (Honest baseline for dev tools; the analytics integration is the primary upgrade trigger.)
- **Target:** 50% of paid conversions cite "saw real drop-off data" as the trigger in onboarding survey.

### Impact (the metric that matters)
- **Target:** 25% of users who connect PostHog and ship at least one prompt-generated change report a measurable conversion-rate improvement within 30 days. Tracked via opt-in before/after metric capture.

### Virality
- **Target:** Each Team account invites 2 additional teammates within the first month.

---

## 9. Risks and Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Framework parsing accuracy too low | Users see incomplete or wrong journey maps | Start with React/Next.js only; hybrid static + LLM analysis; show confidence scores; let users manually correct nodes |
| MCP sampling not supported by all IDEs | Feature parity gap across tools | Degrade gracefully: BYOK fallback for LLM features when sampling unavailable; core friction detection works without LLM |
| Canvas performance at scale (100+ screens) | Sluggish or unusable experience | Progressive disclosure, virtual rendering, server-side graph computation |
| Analytics platforms change APIs or rate-limit | Integration breaks for users | Abstract behind a per-platform adapter; cache aggressively; degrade to last-known data with clear staleness indicators |
| User has no analytics or too little traffic | Headline "conversion overlay" feature is empty | Static-only mode is a first-class experience, not a degradation; explicitly position as "useful before launch *and* after" |
| PostHog or competitors ship code-aware journey maps | Direct overlap with our wedge | Lean into MCP-native + IDE-integrated workflow as defensibility; partner with PostHog rather than compete head-on |
| Privacy concerns over pulling analytics + code metadata | Enterprise-shaped buyers refuse | Read-only scoped credentials; no PII sent to LLM; self-hosted Canvas Backend option on Team tier; clear data boundary documentation |
| Low awareness among vibe coders | Slow adoption despite good product | Launch with demo video showing real before/after conversion lifts; seed in AI coding communities; .mcp.json + analytics-connect viral loop |

---

## 10. Roadmap

| Phase | Deliverables |
|-------|-------------|
| **Phase 1 — MVP (8 weeks)** | MCP server with codebase analysis (React/Next.js). Web canvas with auto-layout, money-path detection, and static friction flags. Basic annotation-to-prompt (copy to clipboard). Free tier only. |
| **Phase 2 — Conversion Layer (8 weeks)** | **PostHog integration** (pageviews, autocaptured events, funnels, drop-off edges, session replay deep-links). **Stripe integration** (revenue-attached paths). Real-time multiplayer canvas with Yjs. Threaded comments and async review. Solo and Team paid tiers. MCP sampling for LLM-powered friction analysis. |
| **Phase 3 — Ecosystem (8 weeks)** | Vue/Nuxt and Svelte/SvelteKit framework support. Vercel Analytics, Plausible, and Sentry integrations. Task integration (Linear, GitHub Issues, Jira). Flow history and diff visualization. MCP Apps integration for in-IDE canvas rendering. |
| **Phase 4 — Intelligence (ongoing)** | GA4, Mixpanel, Amplitude, and June integrations on customer demand. Anonymized conversion benchmark database (Team tier). AI-suggested funnel improvements based on cross-app patterns. Flutter and mobile framework support. |

---

## 11. Open Questions

- **Canvas hosting:** Self-hosted option for teams with privacy concerns, or cloud-only to simplify architecture? (Likely self-host on Team tier given analytics credentials are involved.)
- **Screen rendering:** Should the canvas show actual rendered screenshots (via headless browser) or simplified wireframe representations? (Real screenshots become much more valuable once analytics overlay is present.)
- **MCP Apps vs. browser:** Should the in-IDE canvas (via MCP Apps) be a simplified read-only view, or attempt full feature parity with the web canvas?
- **Analytics credential storage:** Encrypted in our Canvas Backend, or proxied through the user's machine via the MCP server to avoid storing them centrally?
- **Conversion attribution:** When a user ships a prompt-generated change and conversion improves, how do we attribute it credibly without overclaiming?
- **Naming:** UXMap is a working title. Final product name TBD pending trademark search.
