# NEXUS — Unified Plan (Prompt 1 × Prompt 2)

Status: design settled 2026-12-06. Waiting on: model endpoint curl.

## Phase 4 — Unified vision

**What:** A local 2D pixel-art office where 20 AI employees take one Founder idea and ship it as a
real, live web app on Vercel. Fully autonomous: Founder types an idea, watches, can hit Stop.

**From Prompt 1 (NEXUS):** the office as the window, named personas, real events drive every
movement, clickable inspector + real meeting transcript, "done needs evidence", honest REPLAY label.
**From Prompt 2 (Factory):** SDLC routing, single-owner write scopes, independent verification,
per-role model choice, evidence-backed handoff events, fix loops back to the owner.
**Dropped:** LangGraph, multi-provider, Postgres/Redis/outbox/OTel/LangSmith, vector memory, breaks /
frustration / wellness scheduler, HR, leads, analyst, customer success, approval gates, budget caps,
app-store publishing, mobile apps.

**Who for:** the Founder (you) and a demo audience. **Why valuable:** every animation is backed by a
real model call, a real file, a real build, a real QA check or a real deploy, ending in a live URL.

### Roster (20)
| # | Name | Role | Model | Output |
|---|---|---|---|---|
| 1 | Maya | CEO | Opus | Proposal, kickoff chair, final report + live URL |
| 2 | Priya | COO | Sonnet | Execution plan, status update |
| 3 | Arjun | CTO | Opus | Stack choice, architecture, path split, integration |
| 4 | Aditi | CPO | Sonnet | v1 scope |
| 5 | Rohan | PM | Sonnet | User stories + acceptance criteria |
| 6 | Zoya | Designer | Sonnet | UI spec |
| 7 | Sara | Growth | Sonnet | Launch plan |
| 8 | Kunal | SEO/Content | Sonnet | Product copy + meta (goes into product) |
| 9 | Vikram | Sales | Sonnet | Pricing section + pitch (goes into product) |
| 10–13 | Dev, Isha, Sameer, Neel | Developers | Sonnet | One path scope each, parallel |
| 14 | Aarav | QA — functional | Opus | Acceptance-criteria verdict |
| 15 | Riya | QA — accessibility | Sonnet | a11y findings |
| 16 | Kiran | QA — mobile/visual | Sonnet | Screenshot review |
| 17 | Farah | QA — code & security | Opus | Code review |
| 18 | Nikhil | DevOps — config | Sonnet | vercel.json / runtime config |
| 19 | Om | DevOps — deploy | Sonnet | Reads deploy logs, routes build errors |
| 20 | Leela | DevOps — verify | Sonnet | Live URL health verdict |

### Workflow
1. Founder idea → Maya proposal
2. Kickoff meeting (conference room): Maya, Priya, Arjun, Aditi, Rohan, Zoya — one real turn each,
   Maya extracts decisions
3. Parallel: Rohan stories · Zoya UI spec · Arjun stack + architecture + 4 path scopes
   (stack ∈ {static, Next.js, FastAPI + static})
4. Parallel: 4 devs build their scopes · Sara, Kunal, Vikram write deliverables
5. Arjun integrates → Nikhil config → Om deploys (built as `--prod`: Hobby preview URLs sit behind
   Vercel login, so QA tests the public `<project>.vercel.app` alias; fixes redeploy the same project)
6. Playwright on preview (console errors, desktop + mobile screenshots, a11y scan) → 4 QA verdicts
7. Bugs / build errors → owning dev, max 3 fix rounds → redeploy preview → re-QA
8. Pass → Om deploys **prod** → Leela verifies 200 + no console errors
9. Priya status → Maya final report (live URL, or honest failure reason) → celebration

Product limits: no database, no third-party keys; data in memory or localStorage.

## Phase 5 — Architecture

```
Browser (Phaser office + DOM panels)  ←SSE—  server.mjs (node:http, 127.0.0.1)
                                     —POST→   ├─ orchestrator.mjs  (pipeline, Promise.all stages, AbortController)
                                              ├─ llm.mjs           (callModel(): the only provider-specific file)
                                              ├─ roster.mjs        (20 agents: id, name, role, room, desk, model, prompt)
                                              ├─ qa.mjs            (Playwright checks → evidence)
                                              ├─ deploy.mjs        (vercel deploy, fixed args)
                                              └─ runs/<id>.jsonl, workspaces/<id>/
```

- **Agents never act.** They return JSON (`{files:[{path,content}]}`, `{bugs:[...]}`, docs). The
  orchestrator validates and executes. Fits any endpoint the curl turns out to be.
- **Event** (P2 handoff + P1 fields): `{id, ts, run_id, seq, type, actor, target, task_id, summary,
  payload}`. Types: `run.*`, `agent.thinking|output`, `handoff`, `meeting.started|turn|ended`,
  `file.written`, `deploy.preview|prod|failed`, `qa.check|bug|pass`, `fix.round`.
- **Projector on client:** event → move / animate / bubble / feed line. Same code path for live and
  replay; replay reads `runs/*.jsonl` and shows a REPLAY badge.
- **Office (Phaser 3, code-drawn sprites):** reception/Founder desk, CEO cabin, CTO/COO cabin,
  product & design, engineering bay (4), QA lab (4), DevOps room (3), growth & sales, conference
  room, cafeteria (celebration). Grid A* for walking. Animations: idle, walk, type, think, talk,
  celebrate; monitor glow on `file.written`.
- **Panels (plain DOM):** top bar (run state, stage, live/replay), right inspector (prompt, output,
  handoffs), bottom activity feed, meeting transcript modal, Product tab (live URL iframe), Stop.

### Safety
- Agent file paths: relative, normalized, inside the run's workspace and the agent's own scope —
  otherwise rejected (trust boundary, has a self-check).
- Only fixed commands run: `vercel deploy`, Playwright. No agent-supplied shell.
- Model credentials in `.env`, server-side only. Server binds to localhost.
- Per-agent call timeout + 2 retries; stage failure → blocked event → honest failure report.

### Build order (2 hours)
| Time | Deliverable |
|---|---|
| 0:00–0:35 | Phaser office, 20 sprites, A*, projector, hand-written sample run in replay |
| 0:35–1:05 | server.mjs + SSE + orchestrator + roster + llm stub (curl plugged in here) |
| 1:05–1:35 | deploy.mjs + qa.mjs + fix loop |
| 1:35–2:00 | Inspector, transcript, product tab, full live run, record replay, polish |

### Acceptance
1. Idea in → live Vercel URL out, every stage visible in the office.
2. Clicking any character shows its real prompt/output; meeting shows real transcript.
3. Forced build error → routed to owning dev → fixed or honestly reported.
4. Stop halts new dispatch within one call.
5. Replay of a recorded run animates identically, labelled REPLAY.

**Real:** every agent output, files, builds, QA evidence, deploys. **Simulated:** walking paths and timing only.
