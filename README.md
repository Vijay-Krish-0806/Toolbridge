# ToolBridge

ToolBridge turns any OpenAPI (Swagger) spec into tools an AI agent can call, then runs a
permission-aware agent over them. A company plugs in its existing API, embeds a chat widget in its
own web app, and its staff can ask things like _"refund the damaged vase on ORD-10042"_. The agent
picks the right tools, calls the API **as that staff member**, pauses for a person's approval
before risky writes, and records every step in an audit log.

The repo holds both sides: the **platform** (ToolBridge) and a small demo **online store** that
plays the company's app. Everything runs locally: the model runs on your machine through Ollama,
with no API keys or paid services.

## What it does

- **Spec to tools.** Compiles each OpenAPI operation into one validated tool (`packages/spec-compiler`).
- **Two front doors.** A `<toolbridge-chat>` web component for host apps, and an MCP server for
  MCP clients such as Claude Code.
- **Safety by default.** Role-based access (deny by default), human approval for risky writes,
  tenant isolation, envelope encryption of stored credentials, SSRF protection, and a
  prompt-injection detector.
- **Durable runs.** The agent (LangGraph) runs in background workers fed by a queue. Runs are
  checkpointed, so a crashed worker's run is picked up by another, and an approved write never
  runs twice (idempotency keys).
- **Retrieval.** Tool search by meaning (hybrid vector + text search) and answers from policy
  documents with checked citations.
- **Evals.** An offline dataset, runner and scorer for the agent, plus a red-team set for prompt
  injection.

## Architecture at a glance

```
host-store-web (Next.js)  ──  <toolbridge-chat> widget
      │                              │ session token
      ▼                              ▼
host-store-api (NestJS)  ◀──  toolbridge-api (NestJS)  ──queue──▶  toolbridge-worker (LangGraph agent)
   the company's API          platform API: tenants,                runs the agent, calls the
                              specs, runs, approvals, audit         company's API as the user

Infrastructure: MongoDB (Atlas Local, with vector search) · Redis (queue, rate limits, cache) · Ollama (models)
```

For the full map (how one request travels through the system, which concept lives in which
file, and a suggested reading order) see **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.
The reasons behind each choice are in the **[ADRs](docs/adr/)**.

## Repository layout

| Path                        | What it is                                                     |
| --------------------------- | -------------------------------------------------------------- |
| `apps/toolbridge-api`       | Platform HTTP API, plus the worker's code (`src/worker/`)      |
| `apps/toolbridge-worker`    | Entry point that boots the worker                              |
| `apps/host-store-api`       | The demo store's API (knows nothing about ToolBridge)          |
| `apps/host-store-web`       | The demo store's staff site, with the chat widget embedded     |
| `packages/spec-compiler`    | OpenAPI → tools                                                |
| `packages/agent-core`       | LLM port, tool executor, LangGraph agent                       |
| `packages/policy`           | RBAC, approval rules, injection detector (pure functions)      |
| `packages/retrieval`        | Embeddings, tool search, policy-document RAG                   |
| `packages/checkpoint-mongo` | LangGraph checkpointer and store on MongoDB                    |
| `packages/mcp-server`       | Serves the compiled tools over MCP                             |
| `packages/chat-widget`      | The `<toolbridge-chat>` web component                          |
| `packages/run-events`       | Public event schema the widget reads                           |
| `evals/`                    | Agent eval dataset, runner and scorer                          |
| `specs/`                    | The demo store's OpenAPI spec, overrides and role policy       |
| `infra/`                    | Docker Compose (MongoDB, Redis) and the Ollama Modelfile       |
| `docs/`                     | Architecture guide, build plan, ADRs, results and learning log |

## Tech stack

TypeScript (strict) · pnpm workspaces + Turborepo · NestJS · Next.js · MongoDB (Atlas Local,
Vector Search) · Redis + BullMQ · LangGraph.js · official MCP TypeScript SDK · Zod · Ollama
(`qwen3.5:4b` for chat, `qwen3-embedding:0.6b` for embeddings) · Vitest · Docker Compose ·
GitHub Actions.

## Running it locally

**You need:** Node.js 24+, pnpm, Docker, and [Ollama](https://ollama.com).

```bash
# 1. Install and configure
pnpm install
cp .env.example .env          # then fill in the values; the comments explain each one

# 2. Models (the Modelfile bakes in a 16K context window)
ollama pull qwen3.5:4b
ollama pull qwen3-embedding:0.6b
ollama create toolbridge-qwen3.5-4b-16k -f infra/ollama/qwen3.5-4b-16k.Modelfile

# 3. Infrastructure and demo data
pnpm infra:up                 # MongoDB + Redis
pnpm seed                     # demo store data and staff logins

# 4. Start the services (each in its own terminal)
pnpm start:host               # demo store API     -> http://127.0.0.1:3000
pnpm start:platform           # ToolBridge API     -> http://127.0.0.1:4000
pnpm start:worker             # agent worker
pnpm demo:setup               # registers the store as a tenant (needs PLATFORM_ALLOW_PRIVATE_HOSTS=localhost)
pnpm --filter @toolbridge/host-store-web dev   # store web app -> http://127.0.0.1:3001
```

Stop the infrastructure with `pnpm infra:down`.

## Checks

These are the same checks CI runs ([.github/workflows/ci.yml](.github/workflows/ci.yml)):

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test                     # unit tests use a fake LLM, so no model is needed
pnpm export:spec              # regenerate the store's OpenAPI spec (CI checks it is unchanged)
```

End-to-end tests need the infrastructure running and the store API started:

```bash
pnpm check:access
pnpm test:e2e
pnpm test:e2e:platform
pnpm test:e2e:checkpoint
```

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): reading guide to the codebase
- [docs/BUILD_PLAN.md](docs/BUILD_PLAN.md): the step-by-step build plan this project followed
- [docs/adr/](docs/adr/): architecture decision records (context, decision, alternatives, consequences)
- [docs/results/](docs/results/): retrieval and engine comparison results
- [docs/learning-log.md](docs/learning-log.md): one line per completed step

## Status

A local learning project, built step by step to learn agent architecture and its trade-offs. It is
not hardened for production: there is no real SSO, and the dev login and seeded passwords are for
local use only.
