# Buildday-qubits: NEXUS

**An autonomous AI company in an isometric office.** You type a product idea. A team of 20 AI
employees takes it from brief to a live web app: they hold a kickoff meeting, plan the work, write
the code, test it and deploy it. You watch it happen in a 2D office, where every walk, speech bubble
and glowing monitor is driven by a real agent event.

![The team shipping a product: all seven stages done, the report sent](screenshots/mock/shot-5.png)

25-second demo in mock mode: [videos/nexus-mock-25s.mp4](videos/nexus-mock-25s.mp4)

## How it works

1. **Brief:** Maya (CEO) turns your idea into a product proposal.
2. **Kickoff:** the leadership and product team meet in the conference room. Each person takes one
   real turn, then Maya pulls out the decisions.
3. **Plan:** working in parallel, Rohan writes user stories and acceptance criteria, Zoya writes the
   UI spec, and Arjun (CTO) picks the stack and splits the code into four file scopes.
4. **Build:** four developers write their scopes in parallel. At the same time, Growth, SEO and
   Sales write the launch plan, the copy and the pricing that go into the product.
5. **Integrate:** Arjun checks every file for broken references and missing pieces.
6. **Ship & QA:** DevOps deploys the app (to Vercel, or to a local preview). Playwright collects
   evidence: console errors, desktop and mobile screenshots, and an accessibility scan. Four QA
   agents give their verdicts. Any bugs go back to the developer who owns that code, for up to
   3 fix rounds.
7. **Report:** Priya (COO) reports status and Maya gives you the final report with the live URL, or
   an honest reason why it failed. Then the team celebrates in the café.

![Ship & QA: the QA lab tests the local preview while the meeting notes stay on screen](screenshots/mock/shot-3.png)

## The team

| Department | People |
|---|---|
| Leadership | Maya (CEO), Priya (COO), Arjun (CTO) |
| Product & design | Aditi (CPO), Rohan (Product Manager), Zoya (Product Designer) |
| Engineering | Dev, Isha, Sameer, Neel |
| QA lab | Aarav (functional), Riya (accessibility), Kiran (mobile & visual), Farah (code & security) |
| DevOps | Nikhil (config), Om (deploy), Leela (verify) |
| Growth & sales | Sara (growth), Kunal (SEO & content), Vikram (sales) |

Senior roles (CEO, CTO, functional QA and code QA) use the stronger model. Everyone else uses the
faster one.

## In the office

- **Click a person** to see their real prompt, output and handoffs in the inspector.
- **Click the conference room** to read the kickoff meeting transcript.
- The **Company** and **Product** tabs show the team and the app they shipped.
- **Replay** a recorded run from `runs/`. Replays are labelled REPLAY, and you can play them at 1×, 2× or 4×.
- **Stop** halts the run before the next agent call.
- Keys: `P` side panel, `L` activity feed, `F` full screen. Scroll to zoom, drag to pan.

## Run

```bash
npm install
npm run mock                 # canned agent answers, no deploy: http://127.0.0.1:4321
cp .env.example .env         # point LLM_URL at an OpenAI-compatible /v1/chat/completions endpoint
DEPLOY=0 npm start           # live model, local preview only
npm start                    # live model + `vercel deploy --prod` of the product the agents build
npm run check                # self-check (workspace path safety)
```

Settings in `.env`: `LLM_URL`, `LLM_KEY`, `MODEL_OPUS`, `MODEL_SONNET`, `DEPLOY`, `PORT`,
`VERCEL_SCOPE`. Without `LLM_URL`, NEXUS runs in mock mode.

## Architecture

```
Browser (Phaser office + DOM panels)  <-SSE--  server.mjs (node:http, 127.0.0.1)
                                      --POST->  ├─ orchestrator.mjs  pipeline, parallel stages, Stop
                                                ├─ llm.mjs           callModel(), the only provider-specific file
                                                ├─ roster.mjs        the 20 agents: role, room, model, look, brief
                                                ├─ ship.mjs          vercel deploy + Playwright evidence
                                                └─ runs/<id>.jsonl, workspaces/<id>/
```

- **Agents never act directly.** They return JSON (files, bugs, documents). The orchestrator checks
  it and carries it out.
- **Safety:** agent file paths must stay inside the run's workspace and that agent's own scope.
  The server runs only two fixed actions, `vercel deploy` and Playwright, and never runs shell
  commands an agent supplies. Credentials stay on the server, and it only listens on localhost.
- **Real vs simulated:** agent outputs, files, builds, QA evidence and deploys are all real. Only the
  walking paths and their timing are simulated.

Full design notes: [`PLAN.md`](PLAN.md).
