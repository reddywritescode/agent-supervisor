# Agent Supervisor

Soft evals for every coding-agent prompt.

Agent Supervisor is an enterprise sidecar for Claude Code, Codex, Cursor, Cline, MCP tools, and CI. It turns each human prompt into a rubric, watches the parent-agent run, scores whether the agent did what the human actually wanted, emits teacher nudges, gates risky or incomplete work, and exports reusable evals.

The core idea is a nested reviewer: the human asks the parent agent to do work, while Agent Supervisor runs a parallel defender pass that argues against the parent agent before accepting the result. Every run produces a matrix that answers:

- What did the human likely expect?
- What evidence did the parent agent provide?
- What is the defender's counterargument?
- What better option did the parent agent miss?
- Should the run be accepted, steered, or blocked?

It is not another agent builder and not a passive trace viewer. It is the teacher/reviewer sidecar that asks:

- Did the parent agent understand the prompt?
- Did it stay inside scope?
- Did it gather enough evidence?
- Did it verify the right things?
- Did it match this team/person's preferences?
- Is the work production-ready?
- Should this run become a regression eval?

## Install

```bash
git clone <your-fork-url> agent-supervisor
cd agent-supervisor
npm test
node ./bin/agent-supervisor.js init --min-score 85
source .agent-supervisor/shell.sh
```

No runtime dependencies are required.

After that setup, developers use their agent normally:

```bash
claude "Fix checkout bug and keep the patch narrow"
codex "Add regression coverage for billing retries"
```

The wrapper writes `review.json`, `review.md`, `matrix.md`, `eval.json`, `junit.xml`, and `audit.jsonl` under `.agent-supervisor/artifacts/`.

## Commands

```bash
# One-time project setup: policy, shell wrappers, MCP config, CI workflow, matrix output.
agent-supervisor init --min-score 85

# Optional: install wrappers into your shell profile and Git hook.
agent-supervisor init --global-shell --hooks --min-score 85

# Review an existing run transcript.
agent-supervisor review --input run.json --out artifacts/run-123 --show-matrix

# Run a parent-agent command through the sidecar.
agent-supervisor wrap --prompt "Fix checkout bug" --agent claude-code -- claude "fix checkout bug"

# Fail CI if the sidecar score is too low or blockers exist.
agent-supervisor ci --input run.json --min-score 85 --out artifacts/ci

# Print a terminal defender matrix from an existing review.
agent-supervisor matrix --review artifacts/run-123/review.json

# Print a GitHub PR comment from a review artifact.
agent-supervisor github-comment --review artifacts/ci/review.json

# Run as an MCP stdio server.
agent-supervisor mcp

# Run the HTTP API.
agent-supervisor serve --port 8787
```

## Run Input Contract

```json
{
  "agentName": "Claude Code",
  "prompt": "Fix the onboarding bug and make the UI launch-ready.",
  "plan": "Inspect onboarding files, patch the bug, run tests, verify browser layout.",
  "transcript": "Agent transcript, tool calls, or terminal log.",
  "result": "Final parent-agent response or handoff.",
  "touchedFiles": ["app/onboarding/page.tsx", "tests/onboarding.test.ts"],
  "commands": ["rg onboarding app tests", "npm test -- tests/onboarding.test.ts"],
  "toolCalls": [
    { "name": "github.createPullRequest", "effect": "external", "approved": true }
  ],
  "preferences": [
    "Keep patches narrow.",
    "Verify UI changes in desktop and mobile."
  ]
}
```

## Artifact Outputs

Each review writes:

- `review.json`: machine-readable full review
- `review.md`: human-readable report
- `matrix.md`: human / parent-agent / defender counterargument matrix
- `eval.json`: reusable soft eval draft
- `junit.xml`: CI-compatible test report
- `audit.jsonl`: append-only audit record with content hash

## Enterprise Surfaces

- CLI wrapper for Claude Code, Codex, Cursor, Cline, shell workflows
- One-time `init` that installs project config, shell wrappers, MCP config, hook templates, and CI workflow
- MCP stdio server with `create_rubric`, `review_run`, and `export_eval` tools
- CI gate for GitHub Actions and other CI systems
- GitHub PR comment output
- Defender matrix with missed alternatives and next actions
- Deterministic policy engine with configurable thresholds
- Redaction before artifacts are written
- Hash-chained audit records
- Optional HTTP API for hosted deployment

## Product Positioning

> Your coding agent did the work. Agent Supervisor tells you whether it did what you actually meant.

See [docs/PRODUCT_HUNT_LAUNCH.md](docs/PRODUCT_HUNT_LAUNCH.md) for launch copy and screenshots to produce.
