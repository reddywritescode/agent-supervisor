# Integrations

## Claude Code

Run the one-time setup:

```bash
agent-supervisor init --global-shell --min-score 85
source .agent-supervisor/shell.sh
```

After that, use Claude normally:

```bash
claude "Fix checkout bug and keep the patch narrow"
```

Agent Supervisor captures the run, writes artifacts under `.agent-supervisor/artifacts/`, and prints the defender matrix after the parent command exits.

For explicit invocation, use the wrapper:

```bash
agent-supervisor wrap \
  --agent claude-code \
  --prompt "Fix checkout bug and keep the patch narrow" \
  -- claude "Fix checkout bug and keep the patch narrow"
```

The wrapper captures stdout/stderr as a transcript, writes artifacts, and returns a failing exit code if policy gates fail.

## Codex

After `agent-supervisor init --global-shell`, use Codex normally:

```bash
codex "Add regression coverage for billing retries"
```

For explicit invocation:

```bash
agent-supervisor wrap \
  --agent codex \
  --prompt "Add regression coverage for billing retries" \
  -- codex "Add regression coverage for billing retries"
```

## Cursor / Cline

Export the run transcript to JSON and call:

```bash
agent-supervisor review --input cursor-run.json --out artifacts/cursor-run
```

Then print the matrix:

```bash
agent-supervisor matrix --review artifacts/cursor-run/review.json
```

## MCP

Register this command as an MCP stdio server:

```bash
node /absolute/path/to/agent-supervisor/bin/agent-supervisor.js mcp
```

Available tools:

- `create_rubric`
- `review_run`
- `export_eval`

`agent-supervisor init` also writes a ready-to-copy MCP config at `.agent-supervisor/mcp/agent-supervisor.mcp.json`.

## GitHub Actions

`agent-supervisor init` writes `.github/workflows/agent-supervisor.yml`. The workflow checks `.agent-supervisor/latest-run.json` when present and emits CI artifacts, including `matrix.md`.

For pull-request comments:

```bash
agent-supervisor github-comment --review artifacts/ci/review.json > comment.md
```

Then post `comment.md` with `gh pr comment`.
