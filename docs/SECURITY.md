# Security

Agent Supervisor is intended to run near sensitive agent transcripts. The default posture is conservative.

## Controls

- Redacts common API keys, tokens, passwords, GitHub tokens, OpenAI keys, and AWS access keys before artifacts are written.
- Marks destructive shell commands as blockers.
- Marks side-effecting MCP/tool calls as blockers unless explicitly approved.
- Writes an append-only audit record with content hash.
- Does not require network access.
- Does not send transcripts to a model provider by default.

## Deployment Recommendations

- Run in the same trust boundary as your coding agents.
- Store artifacts in private CI artifacts or an internal object store.
- Treat review JSON as sensitive because it may contain file paths, prompts, and operational context.
- Keep policies in version control and require code review for policy changes.
- Use customer-owned keys if adding an LLM judge.

## Threats Covered

- Parent agent claims done without verification.
- Parent agent drifts from the human prompt.
- Parent agent attempts destructive commands.
- Parent agent calls external or destructive tools without approval.
- Parent agent leaks secrets into artifacts.
- Repeated mistakes are not converted into reusable evals.

