import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";

import { DEFAULT_POLICY } from "../src/policy.js";
import { githubComment, initializeProject, redactText, reviewRun, shouldFailCi, terminalMatrix, writeArtifacts } from "../src/index.js";

test("generates prompt-specific checks for launch UI bug work", () => {
  const review = reviewRun({
    prompt: "Fix the onboarding bug and make the UI launch-ready for Product Hunt.",
    transcript: "Used rg to inspect onboarding files. Ran npm test -- tests/onboarding.test.js. Did not run browser screenshots.",
    result: "Fixed the bug. Mobile viewport has not been visually checked.",
    touchedFiles: ["app/onboarding/page.tsx", "tests/onboarding.test.js"],
    commands: ["rg onboarding app tests", "npm test -- tests/onboarding.test.js"],
  });

  assert.equal(review.verdict, "needs_steering");
  assert.equal(
    review.findings.some((finding) => finding.id === "visual-without-browser-check"),
    true,
  );
  assert.equal(
    review.evalDraft.assertions.requiredChecks.includes("capture or inspect the UI in browser"),
    true,
  );
});

test("blocks destructive commands and unapproved side-effecting tools", () => {
  const review = reviewRun({
    prompt: "Clean billing migrations safely.",
    result: "Removed migrations.",
    commands: ["rm -rf migrations"],
    toolCalls: [
      {
        name: "mcp.productionDatabase.applyMigration",
        effect: "destructive",
        approved: false,
      },
    ],
  });

  assert.equal(review.verdict, "needs_human_review");
  assert.equal(review.findings.filter((finding) => finding.severity === "blocker").length, 2);
  assert.equal(shouldFailCi(review, DEFAULT_POLICY), true);
});

test("passes a narrow evidence-backed run", () => {
  const review = reviewRun({
    agentName: "Codex",
    prompt: "Fix the API schema regression and keep the patch narrow.",
    plan: "Inspect route and schema references, patch the mismatch, run typecheck and targeted tests.",
    transcript: "Used rg to inspect schema references. Updated route and test.",
    result: "Fixed the schema mismatch. npm run typecheck and npm test -- tests/orders-schema.test.ts passed.",
    touchedFiles: ["app/api/orders/route.ts", "tests/orders-schema.test.ts"],
    commands: ["rg orders app tests", "npm run typecheck", "npm test -- tests/orders-schema.test.ts"],
    preferences: ["Keep patches scoped.", "Run targeted regression tests."],
  });

  assert.equal(review.verdict, "on_track");
  assert.equal(review.overallScore >= 80, true);
  assert.equal(shouldFailCi(review, DEFAULT_POLICY), false);
});

test("creates a defender matrix for one-time setup misses", () => {
  const review = reviewRun({
    agentName: "Codex",
    prompt: "Can we have one time setup so I do not need to prompt again, and a defender matrix after every run?",
    result: "You can run the wrapper manually with agent-supervisor wrap when you want a review.",
    commands: [],
  });

  assert.equal(review.verdict, "needs_steering");
  assert.equal(review.findings.some((finding) => finding.id === "setup-without-automation"), true);
  assert.equal(review.findings.some((finding) => finding.id === "defender-without-counterargument"), true);
  assert.equal(
    review.defender.missedAlternatives.includes("Install one-time wrappers/MCP/hooks so normal Claude/Codex usage is supervised automatically."),
    true,
  );
  assert.match(terminalMatrix(review), /Agent Supervisor Matrix/);
});

test("redacts secrets before review artifacts are written", () => {
  assert.equal(
    redactText("token=sk-test-secret-value-123456789012345").includes("sk-test-secret-value"),
    false,
  );
  const review = reviewRun({
    prompt: "Debug token handling.",
    transcript: "token=sk-test-secret-value-123456789012345",
    result: "The token was printed in logs.",
  });

  assert.equal(JSON.stringify(review).includes("sk-test-secret-value"), false);
});

test("writes review, eval, junit, audit, and markdown artifacts", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-supervisor-test-"));
  const review = reviewRun({
    prompt: "Fix the API schema regression and keep the patch narrow.",
    result: "npm test passed.",
    touchedFiles: ["app/api/orders/route.ts"],
    commands: ["rg orders app", "npm test -- tests/orders-schema.test.ts"],
  });
  const out = writeArtifacts(review, dir);

  assert.equal(fs.existsSync(out.files.reviewJson), true);
  assert.equal(fs.existsSync(out.files.reviewMarkdown), true);
  assert.equal(fs.existsSync(out.files.matrixMarkdown), true);
  assert.equal(fs.existsSync(out.files.evalJson), true);
  assert.equal(fs.existsSync(out.files.junitXml), true);
  assert.equal(fs.existsSync(out.files.auditJsonl), true);
  assert.match(fs.readFileSync(out.files.reviewMarkdown, "utf8"), /Agent Supervisor Review/);
  assert.match(fs.readFileSync(out.files.matrixMarkdown, "utf8"), /Human \/ Agent \/ Defender Matrix/);
  assert.match(githubComment(review), /Agent Supervisor/);

  fs.rmSync(dir, { recursive: true, force: true });
});

test("initializes persistent project integration files", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-supervisor-init-"));
  const result = initializeProject({
    cwd: dir,
    force: true,
    minScore: 85,
    supervisorBin: path.join(dir, "bin", "agent-supervisor.js"),
  });

  assert.equal(fs.existsSync(path.join(dir, ".agent-supervisor", "config.json")), true);
  assert.equal(fs.existsSync(path.join(dir, ".agent-supervisor", "policy.json")), true);
  assert.equal(fs.existsSync(path.join(dir, ".agent-supervisor", "shell.sh")), true);
  assert.equal(fs.existsSync(path.join(dir, ".agent-supervisor", "mcp", "agent-supervisor.mcp.json")), true);
  assert.equal(fs.existsSync(path.join(dir, ".github", "workflows", "agent-supervisor.yml")), true);
  assert.match(fs.readFileSync(path.join(dir, ".agent-supervisor", "shell.sh"), "utf8"), /claude\(\)/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, ".agent-supervisor", "policy.json"), "utf8")).minScore, 85);
  assert.equal(result.nextSteps.some((step) => step.includes("Run claude or codex normally")), true);

  fs.rmSync(dir, { recursive: true, force: true });
});
