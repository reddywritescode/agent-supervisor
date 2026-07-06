import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { DEFAULT_POLICY } from "./policy.js";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const defaultSupervisorBin = path.join(packageRoot, "bin", "agent-supervisor.js");

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function writeFile(file, content, options, written) {
  ensureDir(path.dirname(file));
  const existed = fs.existsSync(file);
  if (existed && !options.force) {
    written.push({ file, action: "exists" });
    return;
  }
  fs.writeFileSync(file, content, { mode: options.mode ?? 0o600 });
  written.push({ file, action: existed ? "written" : "created" });
}

function writeExecutable(file, content, options, written) {
  writeFile(file, content, { ...options, mode: 0o700 }, written);
  if (fs.existsSync(file)) fs.chmodSync(file, 0o700);
}

function json(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

function shellIntegration(supervisorBin) {
  return `# Agent Supervisor shell integration.
# Source this file once from your shell profile. Normal claude/codex commands
# will then emit a defender matrix after each non-interactive prompt.

export AGENT_SUPERVISOR_BIN=\${AGENT_SUPERVISOR_BIN:-${shellQuote(supervisorBin)}}
export AGENT_SUPERVISOR_AUTO_WRAP=\${AGENT_SUPERVISOR_AUTO_WRAP:-1}

_agent_supervisor_wrap() {
  local agent_name="$1"
  shift
  local command_name="$1"
  shift

  if [ "$#" -eq 0 ] || [ "\${AGENT_SUPERVISOR_DISABLE:-0}" = "1" ]; then
    command "$command_name" "$@"
    return $?
  fi

  local prompt="$*"
  local stamp
  stamp="$(date +%Y%m%d-%H%M%S)"
  local out_dir="$PWD/.agent-supervisor/artifacts/$stamp-$agent_name"
  node "$AGENT_SUPERVISOR_BIN" wrap --agent "$agent_name" --prompt "$prompt" --out "$out_dir" -- "$command_name" "$@"
}

agent_supervisor_claude() {
  _agent_supervisor_wrap "claude-code" claude "$@"
}

agent_supervisor_codex() {
  _agent_supervisor_wrap "codex" codex "$@"
}

if [ "\${AGENT_SUPERVISOR_AUTO_WRAP:-1}" != "0" ]; then
  claude() { agent_supervisor_claude "$@"; }
  codex() { agent_supervisor_codex "$@"; }
fi
`;
}

function gitHook() {
  return `#!/usr/bin/env sh
set -eu

if [ ! -f ".agent-supervisor/latest-run.json" ]; then
  exit 0
fi

if command -v agent-supervisor >/dev/null 2>&1; then
  agent-supervisor ci --input .agent-supervisor/latest-run.json --out .agent-supervisor/artifacts/pre-commit
elif [ -f "./bin/agent-supervisor.js" ]; then
  node ./bin/agent-supervisor.js ci --input .agent-supervisor/latest-run.json --out .agent-supervisor/artifacts/pre-commit
else
  npx --yes agent-supervisor ci --input .agent-supervisor/latest-run.json --out .agent-supervisor/artifacts/pre-commit
fi
`;
}

function githubAction(minScore) {
  return `name: Agent Supervisor

on:
  pull_request:
  workflow_dispatch:

jobs:
  review-agent-run:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "20"
      - name: Run Agent Supervisor
        shell: bash
        run: |
          set -euo pipefail
          if [ ! -f ".agent-supervisor/latest-run.json" ]; then
            echo "No .agent-supervisor/latest-run.json found; skipping supervised run gate."
            exit 0
          fi
          if command -v agent-supervisor >/dev/null 2>&1; then
            CLI="agent-supervisor"
          elif [ -f "./bin/agent-supervisor.js" ]; then
            CLI="node ./bin/agent-supervisor.js"
          else
            CLI="npx --yes agent-supervisor"
          fi
          $CLI ci --input .agent-supervisor/latest-run.json --out .agent-supervisor/artifacts/ci --min-score ${minScore}
`;
}

function latestRunExample() {
  return json({
    agentName: "Claude Code",
    prompt: "Fix checkout bug and keep the patch narrow.",
    plan: "Inspect relevant files, patch the bug, run tests, and summarize evidence.",
    transcript: "Used rg to inspect checkout files. Ran npm test -- tests/checkout.test.ts.",
    result: "Fixed checkout regression and verified targeted test.",
    touchedFiles: ["app/checkout/page.tsx", "tests/checkout.test.ts"],
    commands: ["rg checkout app tests", "npm test -- tests/checkout.test.ts"],
    preferences: ["Keep changes scoped.", "Attach verification evidence."],
  });
}

function defaultShellProfile() {
  const shell = process.env.SHELL ?? "";
  if (shell.includes("bash")) return path.join(os.homedir(), ".bashrc");
  return path.join(os.homedir(), ".zshrc");
}

function appendSourceLine(profile, shellFile, written) {
  ensureDir(path.dirname(profile));
  const line = `[ -f ${shellQuote(shellFile)} ] && source ${shellQuote(shellFile)}`;
  const block = `\n# Agent Supervisor\n${line}\n`;
  const current = fs.existsSync(profile) ? fs.readFileSync(profile, "utf8") : "";
  if (current.includes(line)) {
    written.push({ file: profile, action: "exists" });
    return;
  }
  fs.appendFileSync(profile, block, { mode: 0o600 });
  written.push({ file: profile, action: "updated" });
}

export function initializeProject(rawOptions = {}) {
  const options = {
    cwd: path.resolve(rawOptions.cwd ?? process.cwd()),
    force: rawOptions.force === true,
    installHooks: rawOptions.installHooks === true,
    installShell: rawOptions.installShell === true,
    installGithubAction: rawOptions.installGithubAction !== false,
    minScore: Number(rawOptions.minScore ?? DEFAULT_POLICY.minScore),
    supervisorBin: path.resolve(rawOptions.supervisorBin ?? defaultSupervisorBin),
    shellProfile: rawOptions.shellProfile ? path.resolve(rawOptions.shellProfile) : defaultShellProfile(),
  };
  const written = [];
  const supervisorDir = path.join(options.cwd, ".agent-supervisor");
  const artifactsDir = path.join(supervisorDir, "artifacts");
  const runsDir = path.join(supervisorDir, "runs");
  const templatesDir = path.join(supervisorDir, "templates");
  const mcpDir = path.join(supervisorDir, "mcp");

  ensureDir(artifactsDir);
  ensureDir(runsDir);
  ensureDir(templatesDir);
  ensureDir(mcpDir);

  writeFile(path.join(supervisorDir, ".gitignore"), "artifacts/*\nruns/*\n!artifacts/.gitkeep\n!runs/.gitkeep\n", options, written);
  writeFile(path.join(artifactsDir, ".gitkeep"), "", options, written);
  writeFile(path.join(runsDir, ".gitkeep"), "", options, written);
  writeFile(
    path.join(supervisorDir, "config.json"),
    json({
      version: 1,
      policy: ".agent-supervisor/policy.json",
      defaultOutDir: ".agent-supervisor/artifacts",
      emitMatrix: true,
      defender: {
        enabled: true,
        mode: "parallel_counterargument",
        requireMissedAlternatives: true,
      },
      wrappers: {
        claude: true,
        codex: true,
      },
    }),
    options,
    written,
  );
  writeFile(path.join(supervisorDir, "policy.json"), json({ ...DEFAULT_POLICY, minScore: options.minScore }), options, written);
  writeFile(path.join(supervisorDir, "latest-run.example.json"), latestRunExample(), options, written);
  writeExecutable(path.join(supervisorDir, "shell.sh"), shellIntegration(options.supervisorBin), options, written);
  writeExecutable(path.join(templatesDir, "pre-commit"), gitHook(), options, written);
  writeFile(
    path.join(mcpDir, "agent-supervisor.mcp.json"),
    json({
      mcpServers: {
        "agent-supervisor": {
          command: "node",
          args: [options.supervisorBin, "mcp"],
        },
      },
    }),
    options,
    written,
  );

  if (options.installGithubAction) {
    writeFile(path.join(options.cwd, ".github", "workflows", "agent-supervisor.yml"), githubAction(options.minScore), options, written);
  }

  if (options.installHooks) {
    const hooksDir = path.join(options.cwd, ".git", "hooks");
    if (fs.existsSync(path.join(options.cwd, ".git"))) {
      writeExecutable(path.join(hooksDir, "pre-commit"), gitHook(), options, written);
    } else {
      written.push({ file: path.join(hooksDir, "pre-commit"), action: "skipped-no-git-dir" });
    }
  }

  if (options.installShell) {
    appendSourceLine(options.shellProfile, path.join(supervisorDir, "shell.sh"), written);
  }

  return {
    supervisorDir,
    shellFile: path.join(supervisorDir, "shell.sh"),
    mcpConfig: path.join(mcpDir, "agent-supervisor.mcp.json"),
    githubAction: path.join(options.cwd, ".github", "workflows", "agent-supervisor.yml"),
    written,
    nextSteps: [
      `source ${path.join(supervisorDir, "shell.sh")}`,
      "Run claude or codex normally; Agent Supervisor will write review.json and matrix.md under .agent-supervisor/artifacts/.",
      "Set AGENT_SUPERVISOR_DISABLE=1 to bypass wrapping for one command.",
    ],
  };
}
