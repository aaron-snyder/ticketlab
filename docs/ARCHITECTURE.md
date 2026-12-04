# TicketLab architecture

**Core rule: code owns the truth; AI plays the people.**

```
            Browser (React, dumb views)                       Codex CLI (ChatGPT login)
   Desk | Tools | Terminal | KB | Learn | AI                            ^
        |  POST /api/cmd (zod)      ^ SSE /api/events                   | spawn, no shell, stripped env
        v                           |                                   |
 +-------------------------- Node server (127.0.0.1) -----------------------------+
 |  http.ts  host/origin checks, LAN pairing                                      |
 |  session.ts  clock tick, command dispatch, save/resume --> db.ts (SQLite)      |
 |  ai/  service (queue, cap, retry, fallback) -> CodexProvider | DemoProvider    |
 +----------------|------------------------------------------------|--------------+
                  v                                                | prompts contain only what
 +----------------------- engine/ (pure TypeScript) ------------+  | the persona could observe
 | rng -> world -> templates.inject -> shared World state       |<-+ (never the hidden cause)
 | actions (only writers) <- tools views + terminal             |
 | facts (what the player has seen)  audit (what the player did)|
 | tickets, SLA, people, schedule, scoring                      |
 +--------------------------------------------------------------+
```

## Layers

| Layer | Rule |
| --- | --- |
| `shared/` | Zod schemas and enums used by every layer. Every request and every AI response is parsed here. |
| `engine/` | Pure functions over a JSON `ShiftState`. ESLint bans Node imports, `Math.random`, `Date.now`, `process`, `fetch` and `eval`, so simulated commands cannot reach a shell. |
| `server/` | Owns the only `ShiftState`, the clock, SQLite and AI. The client receives projections that never include the hidden fault until the ticket is reviewed. |
| `client/` | Renders projections and sends commands. |

## One ticket, end to end

1. **Plan.** `seed` -> independent RNG streams for world, fault choice and event schedule.
2. **Inject.** At its scheduled minute a template mutates the shared `World` (for example `svc.Spooler = Stopped` on one PC).
3. **Report.** The persona describes only what they could observe.
4. **Investigate.** A tool view or command reads `World` and emits *facts* such as `svc|PC-1007|Spooler|Stopped`. Evidence is "has this fact been seen since the ticket arrived?".
5. **Act.** GUI buttons and terminal commands call the same action registry. Every call is permission-checked, audited and can trigger consequences.
6. **Check.** `template.fixed(world)` is a predicate over state, so any valid fix counts. User replies such as "it works now" are decided by this predicate; AI only words them.
7. **Score.** Code scores resolution, root cause, verification, policy, priority and SLA. AI (or an offline heuristic, labelled as such) grades communication and documentation and must quote the player verbatim; unsupported quotes are rejected by code.

## AI and billing guard

* Only the `codex` CLI, only when `codex login status` says exactly `Logged in using ChatGPT`. Checked when AI is enabled, at shift start, before each call, and after an auth error.
* Child env has `OPENAI_API_KEY`, `CODEX_API_KEY`, `CODEX_ACCESS_TOKEN`, `OPENAI_BASE_URL` removed (case-insensitive).
* Empty temp folder, `shell: false`, prompt on stdin, read-only sandbox, Codex's own tools switched off.
* Per-shift call cap (retries count). Usage-limit errors latch offline mode for the rest of the shift.
* Output is schema-validated, then truth-checked (no forbidden root-cause terms, no false "it works"), retried once, then replaced with the offline text.
* TicketLab never reads `~/.codex`, and has no OpenAI SDK, endpoint or key field.

## Determinism

Same job type + site code + seed + options = same staff, faults and arrival times. The site code fixes the staff so returning users can remember you across shifts. Player input and AI wording are outside the seed.
