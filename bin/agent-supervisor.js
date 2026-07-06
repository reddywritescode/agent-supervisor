#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import http from "node:http";

import { githubComment, initializeProject, loadPolicy, reviewRun, shouldFailCi, terminalMatrix, writeArtifacts } from "../src/index.js";
import { startMcpServer } from "../src/mcp-server.js";

function usage() {
  return `
Agent Supervisor

Usage:
  agent-supervisor review --input run.json --out artifacts/run [--policy policy.json]
  agent-supervisor init [--cwd .] [--min-score 85] [--force] [--global-shell] [--hooks] [--no-github-action]
  agent-supervisor wrap --prompt "Fix bug" --agent claude-code -- <command...>
  agent-supervisor ci --input run.json --out artifacts/ci --min-score 85
  agent-supervisor matrix --review artifacts/run/review.json
  agent-supervisor github-comment --review artifacts/ci/review.json
  agent-supervisor mcp
  agent-supervisor serve --port 8787
`;
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i];
    if (item === "--") {
      args._.push(...argv.slice(i + 1));
      break;
    }
    if (item.startsWith("--")) {
      const key = item.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        args[key] = true;
      } else {
        args[key] = next;
        i += 1;
      }
    } else {
      args._.push(item);
    }
  }
  return args;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(path.resolve(file), "utf8"));
}

function loadReviewInput(file) {
  if (!file) throw new Error("--input is required");
  return readJson(file);
}

function resolvePolicy(args) {
  const policy = loadPolicy(args.policy);
  if (args["min-score"]) policy.minScore = Number(args["min-score"]);
  return policy;
}

function runReview(args) {
  const policy = resolvePolicy(args);
  const input = loadReviewInput(args.input);
  const review = reviewRun(input, policy);
  const out = writeArtifacts(review, args.out ?? `artifacts/${review.id}`);
  console.log(JSON.stringify({ reviewId: review.id, verdict: review.verdict, score: review.overallScore, out }, null, 2));
  if (args["show-matrix"]) console.error(terminalMatrix(review));
  return review.verdict === "needs_human_review" ? 2 : 0;
}

function runCi(args) {
  const policy = resolvePolicy(args);
  const input = loadReviewInput(args.input);
  const review = reviewRun(input, policy);
  const out = writeArtifacts(review, args.out ?? "artifacts/ci");
  console.log(JSON.stringify({ reviewId: review.id, verdict: review.verdict, score: review.overallScore, failed: shouldFailCi(review, policy), out }, null, 2));
  return shouldFailCi(review, policy) ? 1 : 0;
}

function runGithubComment(args) {
  const file = args.review;
  if (!file) throw new Error("--review is required");
  const review = readJson(file);
  console.log(githubComment(review));
  return 0;
}

function runMatrix(args) {
  const file = args.review;
  if (!file) throw new Error("--review is required");
  const review = readJson(file);
  console.log(terminalMatrix(review));
  return 0;
}

function runInit(args) {
  const result = initializeProject({
    cwd: args.cwd ?? process.cwd(),
    force: args.force === true,
    installHooks: args.hooks === true,
    installShell: args["global-shell"] === true,
    installGithubAction: args["no-github-action"] !== true && args["github-action"] !== "false",
    minScore: args["min-score"],
    shellProfile: args["shell-profile"],
  });
  console.log(JSON.stringify(result, null, 2));
  return 0;
}

function wrapCommand(args) {
  if (!args.prompt) throw new Error("--prompt is required");
  const command = args._;
  if (command.length === 0) throw new Error("parent command is required after --");
  const startedAt = Date.now();
  const child = spawn(command[0], command.slice(1), {
    stdio: ["inherit", "pipe", "pipe"],
    shell: false,
  });
  let transcript = "";
  child.stdout.on("data", (chunk) => {
    const text = chunk.toString();
    transcript += text;
    process.stdout.write(text);
  });
  child.stderr.on("data", (chunk) => {
    const text = chunk.toString();
    transcript += text;
    process.stderr.write(text);
  });
  child.on("error", (error) => {
    console.error(`Agent Supervisor could not start parent command: ${error.message}`);
    process.exit(127);
  });
  child.on("close", (code) => {
    const durationMs = Date.now() - startedAt;
    const input = {
      agentName: args.agent ?? command[0],
      prompt: args.prompt,
      transcript,
      result: code === 0 ? "Parent command completed." : `Parent command exited with code ${code}.`,
      commands: [command.join(" ")],
      preferences: args.preference ? [args.preference] : [],
      metadata: { durationMs, exitCode: code },
    };
    const policy = resolvePolicy(args);
    const review = reviewRun(input, policy);
    const out = writeArtifacts(review, args.out ?? `artifacts/${review.id}`);
    console.error(`\nAgent Supervisor: ${review.verdict} ${review.overallScore}/100`);
    console.error(terminalMatrix(review));
    console.error(`Artifacts: ${out.dir}`);
    process.exit(shouldFailCi(review, policy) ? 1 : code ?? 0);
  });
}

function serve(args) {
  const port = Number(args.port ?? 8787);
  const server = http.createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === "POST" && req.url === "/reviews") {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        try {
          const input = JSON.parse(body || "{}");
          const review = reviewRun(input, loadPolicy(args.policy));
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ review }));
        } catch (error) {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: error.message }));
        }
      });
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
  });
  server.listen(port, () => {
    console.log(`Agent Supervisor HTTP API listening on http://127.0.0.1:${port}`);
  });
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  try {
    if (!command || command === "help" || command === "--help") {
      console.log(usage());
      return;
    }
    if (command === "review") process.exitCode = runReview(args);
    else if (command === "init") process.exitCode = runInit(args);
    else if (command === "ci") process.exitCode = runCi(args);
    else if (command === "matrix") process.exitCode = runMatrix(args);
    else if (command === "github-comment") process.exitCode = runGithubComment(args);
    else if (command === "wrap") wrapCommand(args);
    else if (command === "mcp") startMcpServer();
    else if (command === "serve") serve(args);
    else throw new Error(`unknown command: ${command}`);
  } catch (error) {
    console.error(error.message);
    console.error(usage());
    process.exitCode = 1;
  }
}

main();
