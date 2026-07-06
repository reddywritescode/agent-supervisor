# Product Hunt Launch

## Name

Agent Supervisor

## Tagline

Soft evals and defender matrices for every coding-agent prompt.

## Short Description

Agent Supervisor is a teacher sidecar for Claude Code, Codex, Cursor, Cline, and MCP-agent workflows. It turns each human prompt into a rubric, grades the parent-agent run, runs a parallel defender that argues against the agent's answer, shows a human/agent/defender matrix, gates risky or incomplete work, and exports reusable evals.

## Gallery Shots

1. One-time `agent-supervisor init` creating shell wrappers, MCP config, hooks, and CI.
2. Normal `claude "fix checkout bug"` usage followed by the terminal defender matrix.
3. `matrix.md` showing parent-agent evidence versus defender counterarguments.
4. GitHub PR comment with rubric scores and defender objections.
5. Eval draft JSON generated from a failed run.

## Demo Script

1. Run `agent-supervisor init --min-score 85` and `source .agent-supervisor/shell.sh`.
2. Run `claude "Fix onboarding bug and make it launch-ready"`.
3. Show the terminal defender matrix after the run.
4. Open `.agent-supervisor/artifacts/<run>/matrix.md`.
5. Show that the parent agent fixed code but the defender caught missing browser verification or setup burden.
6. Open `.agent-supervisor/artifacts/<run>/eval.json`.
7. Explain that the missed expectation is now a reusable eval.

## What It Is Not

- Not another agent builder.
- Not a passive trace viewer.
- Not only a security blocker.
- Not a generic LLM-as-judge dashboard.

## Positioning

Your coding agent did the work. Agent Supervisor argues with it before you have to.
