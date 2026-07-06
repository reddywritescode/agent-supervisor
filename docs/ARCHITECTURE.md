# Architecture

Agent Supervisor is a sidecar system, not a replacement for a parent agent.

## Data Flow

1. A parent agent receives a human prompt.
2. Agent Supervisor receives the prompt, plan, transcript, result, touched files, commands, tool calls, and preferences.
3. The policy engine creates a prompt-specific rubric.
4. The evaluator scores intent match, scope control, evidence gathering, verification, human preference fit, and production readiness.
5. The defender pass argues against the parent-agent result and identifies missed alternatives.
6. The artifact writer emits JSON, Markdown, matrix, JUnit, eval draft, and audit logs.
7. CI, GitHub, MCP clients, shell wrappers, or dashboards consume the result.

## Components

- `src/supervisor.js`: deterministic rubric and scoring engine
- `src/policy.js`: enterprise policy config and defaults
- `src/redact.js`: artifact redaction
- `src/artifacts.js`: JSON/Markdown/JUnit/audit outputs
- `src/init.js`: one-time project setup for shell wrappers, MCP config, hooks, and CI
- `src/mcp-server.js`: MCP stdio surface
- `bin/agent-supervisor.js`: CLI, wrapper, CI gate, HTTP API

## Defender Matrix

Each review contains `runMatrix`, a row-per-dimension comparison between:

- human expectation
- parent-agent evidence
- defender counterargument
- better options the parent agent missed
- next action

This is the product's core behavior. The human should not need to ask, "Was this actually right?" after every agent run. The sidecar produces that challenge by default.

## Design Decisions

- Deterministic checks are the default. LLM judging can be added later, but the enterprise baseline must be reproducible.
- Artifacts are files first. This makes CI, audit, and support workflows simple.
- The product grades human-intent fit, not only security risk.
- Setup is persistent. Shell wrappers, MCP config, hooks, and CI config are created once so developers can keep using Claude/Codex normally.
- The defender pass is separate from blocking. It can accept, steer, or block, but it always explains the counterargument.
- Blocking is reserved for destructive or side-effecting actions. Most failures produce teacher nudges and eval drafts.
