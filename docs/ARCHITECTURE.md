# ToolBridge architecture: a reading guide

This is the map of the codebase: what runs where, how one request travels through it, which
concept lives in which file, and a suggested order to read it. The **why** behind each choice is
in the ADRs (`docs/adr/`); this page links to them instead of repeating them.

## 1. What ToolBridge is, in one paragraph

A company (a **tenant**) has an existing app with an HTTP API. It gives ToolBridge that API's
OpenAPI spec, a way to log in to it, and a role policy. ToolBridge compiles the spec into
**tools** an AI agent can call, and the company embeds a **chat widget** in its own web app. Its
staff then ask the assistant things like "refund the damaged vase on ORD-10042". The agent picks
tools, calls the company's API **as that staff member**, pauses for a person's approval before
risky writes, and records everything in an audit log.

The repo contains both sides: the **platform** (ToolBridge) and a demo **host** (a small online
store) that plays the company's app.

## 2. The running system

```
 Browser (staff)                                   Infrastructure (infra/docker-compose.yml)
 ┌──────────────────────────────┐                  ┌──────────────────────────────────────┐
 │ host-store-web  (Next.js)    │                  │ MongoDB (Atlas Local): all data,     │
 │  pages: orders, approvals    │                  │   vector + text search indexes       │
 │  <toolbridge-chat> widget ───┼──┐               │ Redis: run queue, pub/sub, rate      │
 └──────────────┬───────────────┘  │               │   limits, tool-result cache          │
                │ server-side      │ session token │ Ollama: chat model + embedding model │
                │ (API key,        │ (browser)     └──────────────────────────────────────┘
                │  host cookie)    ▼
 ┌──────────────▼───────────────┐  ┌──────────────────────────────┐
 │ host-store-api (NestJS)      │  │ toolbridge-api (NestJS)      │
 │  the company's own API:      │◀─┤  the PLATFORM API: tenants,  │
 │  products, orders, refunds…  │  │  specs, sessions, runs,      │
 │  JWT auth, roles, audit,     │  │  approvals, audit, usage     │
 │  idempotency keys            │  │  (never runs the agent)      │
 └──────────────▲───────────────┘  └──────────────┬───────────────┘
                │ tool calls (HTTP,               │ queue a "leg" (BullMQ)
                │ as the user)                    ▼
                │                  ┌──────────────────────────────┐
                └──────────────────┤ toolbridge-worker            │
                                   │  runs the agent (LangGraph), │
                                   │  1..N copies                 │
                                   └──────────────────────────────┘
 Also: mcp-server (the same tools for MCP clients such as Claude Code), evals (offline scoring).
```

Two processes for the platform on purpose (ADR 0034): the API answers at once and stays small;
the slow, failure-prone agent work happens in workers that can crash and be replaced without
losing a run.

## 3. Packages and layers

Dependencies only point **down** this list; nothing lower knows about anything higher.

| Layer       | Package                     | Job                                                                               |
| ----------- | --------------------------- | --------------------------------------------------------------------------------- |
| Apps        | `apps/toolbridge-api`       | Platform HTTP API + the worker's code (`src/worker/`). Wires everything together. |
|             | `apps/toolbridge-worker`    | A 17-line entry point that boots the worker module.                               |
|             | `apps/host-store-api`       | The demo company's API (independent: imports no ToolBridge package).              |
|             | `apps/host-store-web`       | The demo company's staff site, embedding the widget.                              |
| Front doors | `packages/mcp-server`       | Serves the compiled tools over MCP.                                               |
|             | `packages/chat-widget`      | `<toolbridge-chat>` Web Component.                                                |
| Agent       | `packages/agent-core`       | LLM port, tool executor, LangGraph agent. No database driver.                     |
| Adapters    | `packages/checkpoint-mongo` | LangGraph checkpointer and store on MongoDB.                                      |
|             | `packages/retrieval`        | Embeddings, tool search, policy-document RAG.                                     |
| Pure logic  | `packages/spec-compiler`    | OpenAPI -> tools (a small compiler).                                              |
|             | `packages/policy`           | RBAC, approval rules, injection detector. Pure functions.                         |
|             | `packages/run-events`       | The public event schema the widget reads.                                         |
|             | `packages/shared`           | `assertNever`.                                                                    |
| Offline     | `evals`                     | Agent eval dataset, runner and scorer.                                            |

The key architectural idea is **Ports and Adapters** (hexagonal architecture). `agent-core`
defines small interfaces it needs (`LLMProvider`, `ToolAuthorizer`, `ApprovalPolicy`,
`ToolAuditor`, `ToolResultCache`, `KnowledgeSearcher`, `ToolSelector`, `AuthProvider`), and the
apps plug in real implementations (Ollama, packages/policy, MongoDB, Redis). The core can be
tested with fakes and never changes when a database or model changes. See
`packages/agent-core/src/index.ts` for the full map.

## 4. Flow 1: a company connects its API

```
POST /admin/tenants            (admin key)       -> tenant + first API key   tenants.service.ts
POST /specs                    (tenant API key)  -> upload the OpenAPI spec  specs.service.ts
   ├─ spec-compiler: load (no external $refs) -> normalize to IR -> generate tools
   │    (content-addressed cache: same spec + overrides + compiler version = same result)
   ├─ diff against the previous version; breaking change on a write tool -> "needs_review"
   ├─ reconcile tool settings (new write tools start disabled)            reconcile.ts
   └─ reindex tool vectors (only changed text is embedded)                 retrieval/tool-index.ts
PUT  /specs/:id/connection     base URL + how to log in; secrets envelope-encrypted
PUT  /specs/:id/policy         roles -> allowed tools, approval rules      policies.service.ts
PUT  /tenant/origins           which web pages may use session tokens (CORS)
```

## 5. Flow 2: one chat message, end to end

1. **Session.** The widget calls the host's own server (`host-store-web/src/app/api/toolbridge/session/route.ts`).
   That server holds the tenant API key and asks ToolBridge `POST /sessions` for a 15-minute
   token naming the user, role and spec (`sessions.service.ts`). The browser never sees a key.
2. **Start.** The widget sends `POST /runs` with the token. `PlatformAuthGuard` verifies it and
   checks the page's origin; `RunsController` takes one unit of the tenant's run rate;
   `RunsService` checks the monthly token budget, saves a run record (`running`) and queues a
   `start` job. The API answers right away with the run id.
3. **Stream.** The widget opens `GET /runs/:id/events` (SSE, `events/event-stream.ts`). Events
   come from a log in MongoDB, so a reconnect continues from the last number it saw.
4. **Worker picks it up.** `RunWorker` takes the job; `RunExecutor` builds the leg's
   dependencies with `RunToolsService` (the spec's enabled tools, the executor with RBAC,
   audit, credentials, cache, breaker and rate limit; the approval policy; the tool selector)
   and runs `agent-core`'s graph with the MongoDB checkpointer.
5. **The graph** (`agent-core/src/agent/graph/`):
   `recallMemories -> summarizeHistory -> selectTools -> callModel -> approvalGate -> executeTools -> callModel ... -> finalize`.
   `selectTools` uses vector search to offer only a few relevant, allowed tools.
6. **A tool call** goes through `ToolExecutor` (see its header for the exact order of checks),
   then `openapi/generated-tools.ts` builds the HTTP request and `SafeHttpClient` sends it to
   the host API, with the user's own token in delegated mode (ADR 0038).
7. **Events** from the graph go through `EventSink` (internal -> public schema) into the log,
   and Redis pub/sub wakes the open SSE streams.
8. **Finish.** `RunExecutor` writes the answer and status to the run record, the usage ledger
   gets the token cost, and `run_finished` closes the stream.

## 6. Flow 3: an approval (pause and resume)

```
callModel: "refunds_request 32 893 cents"
approvalGate: policy says `high` -> interrupt(card)  ── LangGraph saves a checkpoint and stops
RunExecutor: saves an Approval (pending), run -> waiting_for_approval, event approval_required
   … minutes or days later, any process …
POST /approvals/:id/approve   ApprovalsService: pending -> approved in ONE atomic update
                              (a second click gets 409), queues a `resume` job
RunExecutor (any worker): resume from the checkpoint with the decision
approvalGate runs again from its first line, now gets the decision, checks it -> executeTools
ToolExecutor: audit "started" row FIRST (write-ahead), idempotency key, then the HTTP call
```

Why this cannot run a write twice: the card can only be decided once (atomic update), the
graph's gate has no side effects before `interrupt()`, the audit log refuses a second
"started" for the same call, and the host API replays the stored answer for a repeated
idempotency key (ADRs 0031, 0032, 0040).

## 7. Where each concept lives

**Security**

| Concept                                     | Where                                                   | ADR        |
| ------------------------------------------- | ------------------------------------------------------- | ---------- |
| Tenant isolation (pool model)               | `toolbridge-api/src/common/tenant-scoped.ts`            | 0019       |
| API keys (hashed), admin key                | `toolbridge-api/src/auth/api-key.ts`                    | 0019       |
| Secure-by-default guard                     | `toolbridge-api/src/auth/platform-auth.guard.ts`        | 0036, 0037 |
| Session tokens (short-lived JWT, revocable) | `toolbridge-api/src/sessions/`                          | 0027, 0036 |
| Envelope encryption + key rotation          | `toolbridge-api/src/crypto/`                            | 0020       |
| RBAC (deny by default, deny wins)           | `packages/policy/src/decide.ts`                         | 0026       |
| Approvals and exposure (taint tracking)     | `packages/policy/src/approvals.ts`, `agent/exposure.ts` | 0031, 0047 |
| SSRF protection                             | `agent-core/src/openapi/http-client.ts`                 | 0015       |
| No external `$ref`s in uploaded specs       | `spec-compiler/src/load.ts`                             | 0013       |
| Prompt-injection detector (not a boundary)  | `packages/policy/src/injection.ts`                      | 0047       |
| Memory poisoning guard (quote rule)         | `agent-core/src/tools/memory-tool.ts`                   | 0045       |
| Dev login only in development               | `toolbridge-api/src/app.module.ts`                      | 0037       |

**Reliability**

| Concept                                      | Where                                                             | ADR        |
| -------------------------------------------- | ----------------------------------------------------------------- | ---------- |
| Queue, at-least-once workers, crash recovery | `toolbridge-api/src/runs/run-queue.ts`, `worker/`                 | 0034       |
| Checkpoints (pause, resume, take over)       | `packages/checkpoint-mongo/src/mongo-saver.ts`                    | 0030       |
| Write-ahead audit log                        | `toolbridge-api/src/audit/audit-log.ts`                           | 0032       |
| Idempotency keys (host side)                 | `host-store-api/src/idempotency/`                                 | 0040       |
| Retries by tool class, timeouts              | `agent-core/src/tools/executor.ts`                                | 0008, 0040 |
| Circuit breaker, token-bucket rate limits    | `agent-core/src/tools/circuit-breaker.ts`, `runs/rate-limiter.ts` | 0041       |
| Token budgets and usage ledger               | `agent-core/src/agent/budget.ts`, `toolbridge-api/src/usage/`     | 0042, 0043 |
| Persisted events + SSE replay                | `toolbridge-api/src/events/`                                      | 0035       |
| Transactions + conditional updates           | `host-store-api/src/*/…-commands.service.ts`                      | 0005       |

**AI and retrieval**

| Concept                                  | Where                                                           | ADR        |
| ---------------------------------------- | --------------------------------------------------------------- | ---------- |
| ReAct loop (baseline) vs LangGraph graph | `agent-core/src/agent/loop.ts`, `agent/graph/`                  | 0009, 0025 |
| Context window budget, trimming          | `agent-core/src/agent/context-window.ts`                        | 0011, 0044 |
| Conversation summaries                   | `agent-core/src/agent/conversation.ts`                          | 0044       |
| Tool search (embeddings, hybrid, RRF)    | `packages/retrieval/src/tool-index.ts`, `rrf.ts`                | 0021, 0024 |
| RAG with checked citations               | `retrieval/src/knowledge/`, `agent-core/src/agent/citations.ts` | 0023, 0054 |
| Result shaping (fields, paging hints)    | `agent-core/src/openapi/shaping.ts`                             | 0016       |
| Tool-result cache (versioned)            | `agent-core/src/tools/result-cache.ts`, `runs/tool-cache.ts`    | 0046       |
| Evals (outcome-based, closed world)      | `evals/src/`                                                    | 0049, 0050 |

## 8. A suggested reading order

Each stop builds on the one before. Read the file header first; it says what to look for.

1. `apps/host-store-api/src/app.module.ts`, then the `orders/` folder: a plain NestJS app
   (guards, DTOs, transactions). Everything else talks to an API like this one.
2. `packages/spec-compiler/src/index.ts` -> `model.ts` -> `normalize.ts` -> `tools/generate.ts`:
   how an API becomes tools.
3. `packages/agent-core/src/tools/tool.ts` -> `executor.ts`: the one gate every call passes.
4. `packages/agent-core/src/openapi/http-client.ts`: SSRF, a small classic of web security.
5. `packages/agent-core/src/agent/loop.ts`: the whole agent idea in about 75 lines.
6. `packages/agent-core/src/agent/graph/build-graph.ts` -> `state.ts` -> `nodes.ts`: the same
   idea as a graph that can pause.
7. `packages/policy/src/`: the rules, as pure functions with tests.
8. `apps/toolbridge-api/src/app.module.ts` -> `auth/platform-auth.guard.ts` ->
   `common/tenant-scoped.ts`: how a multi-tenant API keeps tenants apart.
9. `apps/toolbridge-api/src/runs/runs.service.ts` -> `worker/run-executor.ts` -> `runs/run-tools.ts`:
   the life of a run across two processes.
10. `apps/toolbridge-api/src/events/` and `packages/chat-widget/src/`: streaming to the browser.
11. `packages/retrieval/src/`: search by meaning.
12. `evals/src/`: how you know any of it works.

## 9. Running it

The commands are in the root `package.json` scripts; the setup is in `docs/BUILD_PLAN.md`.
The usual local order: `pnpm infra:up`, `pnpm seed`, `pnpm start:host`, `pnpm start:platform`,
`pnpm start:worker`, `pnpm demo:setup`, then the web app (`pnpm --filter @toolbridge/host-store-web dev`).
