# TicketLab

A self-hosted web app that simulates a working day in IT support. You work a queue, talk to users, investigate a simulated company with simulated tools, fix (or correctly refuse, or hand off) what is wrong, and get scored.

**Code owns the truth; AI plays the people.** Every ticket hides a fault in a deterministic simulated environment. Tools and commands read and change that environment, and code checks whether the fault is really fixed. AI is optional: it words the users and grades writing, and it is never told the root cause.

![The desk: queue, conversation and tools](docs/img/desk.png)

## Run it

You need Windows 11 (developed and tested there) and Node 20.11 or newer.

```
npm install
npm start
```

`npm start` builds when needed, serves `http://127.0.0.1:8777` and opens it. The first run opens a 10 minute offline demo shift with a short tutorial. Nothing else is required; AI is off by default.

| Command | What it does |
| --- | --- |
| `npm start` | Build if needed, serve, open |
| `npm run start:lan` | Also listen on your network. Other devices must enter the 6 digit code printed in the window. Traffic is plain HTTP, so use it only on a network you trust. |
| `npm run typecheck` / `npm run lint` / `npm test` | Checks and unit tests |
| `npm run build` then `npm run e2e` | Browser tests (uses installed Chrome) |
| `npm run verify` | All of the above |
| `npm run screenshots` | Regenerates the README screenshots |
| `npx playwright test --config playwright.ai.config.ts` | A real AI shift. **Uses your ChatGPT plan.** |

Your data is one SQLite file, `data/ticketlab.db`. `TICKETLAB_PORT`, `TICKETLAB_DB` and `TICKETLAB_NO_OPEN` change the port, the database and the browser launch.

### Optional: ChatGPT-voiced users

1. Install the official Codex CLI and run `codex login`, choosing **Sign in with ChatGPT**.
2. In TicketLab open **AI** > **Turn AI on** > **Test**.
3. Start a new shift with *Use ChatGPT for people and grading* ticked.

How billing is kept on your ChatGPT plan:

* The only AI path is the `codex` CLI. There is no OpenAI SDK, endpoint, API-key field or fallback in the code (a test scans for them).
* AI runs only while `codex login status` reports exactly `Logged in using ChatGPT`. It is checked when AI is turned on, at shift start, before **every** call, and after an auth error. An API-key login is refused.
* `OPENAI_API_KEY`, `CODEX_API_KEY`, `CODEX_ACCESS_TOKEN` and `OPENAI_BASE_URL` are removed (any letter case) from every Codex process.
* You set a maximum number of calls per shift. Retries count and the live count is in the top bar. The count is saved before each call is made.
* A usage-limit error stops AI for the rest of that shift, even if you toggle AI or restart the app. The shift continues offline. TicketLab never changes account or billing settings.
* Codex runs read-only and ephemeral in an empty temporary folder, with its own tools switched off and the prompt on stdin. TicketLab never opens Codex's login files.

![AI connection screen](docs/img/ai.png)

## What is in it

* **60 handwritten fault templates**: 24 Tier 1, 21 Tier 2, 15 Tier 3. Each has symptoms, evidence, a hidden cause, valid fixes, wrong fixes, unsafe actions, verification, escalation or refusal rules and hints. They cover all nine CompTIA A+ 220-1201/220-1202 domains, with tags checked against CompTIA's official V15 objectives (document version 4.0 for both exams). Content is original.
* **Eight workplaces**: corporate, MSP, hospital, school district, city, law enforcement, hotel and custom. Each changes staff, systems, policies, SLA and vocabulary.
* **A workday**: portal, chat, phone and walk-ups; incidents and requests; impact, urgency and priority; SLA timers with pending; work notes and customer replies; escalation that can bounce; reopening; duplicates; problem records; outages behind several tickets; lead interruptions; unsafe requests and impersonators.
* **13 tools on one shared state**: Active Directory, inventory, remote desktop view, Device Manager, Services, Event Viewer, printers, network, Cirrus 365 admin, Beacon endpoint management, Vaultline backup, infrastructure (DHCP, DNS, group policy, replication, switch ports, certificates, internet circuit) and a terminal with 74 CMD and PowerShell style commands. All product names are fictional.
* **People** who only know what they could observe, sometimes forget or misremember, stay consistent, and remember you across shifts at the same site.
* **Scoring by code** out of 100: resolution 30, root cause evidence 20, verification 15, policy 15, triage 10, SLA 10. Communication and documentation are graded separately against a visible rubric; every point must quote you word for word, and code rejects quotes you did not write.
* **Learning**: a review after each ticket, shift debrief, trends by skill, tier and A+ domain, spaced repetition, and a portfolio export labelled *simulated practice*.
* Practice and assessment modes, seeds, save and resume, keyboard shortcuts (press `?`), light and dark themes.

| | |
| --- | --- |
| ![Review](docs/img/review.png) | ![Debrief](docs/img/debrief.png) |
| ![Terminal](docs/img/terminal.png) | ![Dark theme](docs/img/dark.png) |
| ![New shift](docs/img/setup.png) | ![Learn](docs/img/learn.png) |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React desk, tools, terminal]
  end
  subgraph Node["Node server on 127.0.0.1"]
    HTTP[http.ts: validation, host and origin checks, LAN pairing]
    SES[session.ts: clock, commands, projections]
    DB[(SQLite)]
    AIS[AI service: queue, cap, login gate, retry, fallback]
  end
  subgraph Engine["engine/ pure TypeScript"]
    PLAN[Seeded plan] --> WORLD[(World state)]
    ACT[Action registry: permissions, audit, consequences] --> WORLD
    WORLD --> VIEW[Tool views and terminal] --> FACTS[Facts seen]
    WORLD --> FIX{fixed?}
    FACTS --> SCORE[Scoring]
    FIX --> SCORE
  end
  UI -- commands --> HTTP --> SES --> ACT
  SES -- projections without the cause --> UI
  SES <--> DB
  SES -- what the persona could observe --> AIS
  AIS --> CODEX[Codex CLI, ChatGPT login]
  AIS --> DEMO[Offline demo provider]
```

More detail is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Transcripts of two real ChatGPT-backed shifts are in [docs/evidence](docs/evidence).

## Tests

* **Templates**: every template runs in all eight workplaces with different seeds. Tests prove that the evidence is absent in a healthy world, present after the fault and (unless it is a historical log) gone after the fix; that the ideal path scores at least 90; that alternative fixes work; that every wrong fix fails; that every unsafe action is detected and charged; and that user text never contains the cause.
* **Engine**: determinism, a fuzzed shift, shared state, terminal (including injection attempts), permissions, SLA, ticket rules, people, scoring and exploit attempts.
* **AI**: a fake Codex process proves API-key refusal, environment stripping, limit handling, cap, timeouts, cancellation, malformed output and truth checks.
* **Server**: save and resume, projections that never leak the cause, HTTP hardening, pairing.
* **Browser** (Playwright with Chrome): one full shift per tier offline with an escalation and a social engineering or refusal case, the demo, restart and resume, keyboard only, API-key refusal, laptop widths.

## Honest limitations

* It is a simulator. The shell, directory, network and cloud consoles are simplified models; real products have far more options, and passing a ticket here does not show that you have done it in production.
* Offline conversation is keyword based. Unusual phrasing gets "I'm not sure"; the question buttons always work. The offline writing grade is a rough keyword check and says so.
* AI wording follows the decision code already made, so users stay truthful but rarely improvise. Root-cause leak checks are word lists and patterns plus the fact that AI never receives the cause; a clever paraphrase could still hint at something.
* Two real AI shifts (12 tickets, 69 calls, light model) were checked by code and by reading: no leaks, no false "it works". A few replies answered only part of a question or drifted slightly in tone; the causes found were fixed, but these are small samples.
* Plan-limit handling was tested with a fake CLI and real error wording, not by exhausting a real plan.
* MSP clients share one simulated network, and there is no simulated macOS, Linux or mobile console.
* Each template has a handful of text variants, so wording repeats after many offline shifts.
* Deterministic means world, faults and schedule. Your actions, real-time pacing and AI wording are outside the seed.
* LAN mode was tested by unit tests and has no TLS. Only Windows 11 with Chrome was tested.
* Not affiliated with or endorsed by CompTIA, Microsoft or OpenAI. A+ tags are a practice mapping, not exam content.

## License

[MIT](LICENSE). Provided as is, without warranty. If you turn on AI, it runs on your own Codex CLI login and your own ChatGPT plan.
