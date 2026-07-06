import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function xmlEscape(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function mdCell(value) {
  return String(value ?? "")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, "<br>");
}

function markdownMatrix(review) {
  const rows = (review.runMatrix ?? [])
    .map((row) => [
      row.label,
      row.score,
      row.status,
      row.parentEvidence,
      row.defenderCounterargument,
      (row.betterOptions ?? []).join("; ") || "No better option identified.",
      row.nextAction,
    ].map(mdCell));
  return [
    "# Human / Agent / Defender Matrix",
    "",
    `- Review: \`${review.id}\``,
    `- Verdict: **${review.verdict}**`,
    `- Score: **${review.overallScore}**`,
    "",
    "## Defender Stance",
    "",
    review.defender?.stance ?? "Challenge the parent-agent run before accepting it.",
    "",
    "## Matrix",
    "",
    "| Dimension | Score | Status | Parent evidence | Defender counterargument | Better options | Next action |",
    "|---|---:|---|---|---|---|---|",
    ...rows.map((row) => `| ${row.join(" | ")} |`),
    "",
    "## Human Would Have Expected",
    "",
    ...((review.defender?.humanWouldHaveExpected ?? []).map((item) => `- ${item}`)),
    "",
    "## Missed Alternatives",
    "",
    ...((review.defender?.missedAlternatives ?? []).length ? review.defender.missedAlternatives.map((item) => `- ${item}`) : ["- None detected."]),
    "",
  ].join("\n");
}

function markdownReview(review) {
  const findingRows = review.findings.length
    ? review.findings.map((item) => `- **${item.severity}** ${item.title}: ${item.detail}${item.evidence ? `\n  Evidence: \`${item.evidence}\`` : ""}`).join("\n")
    : "- No findings.";
  const scoreRows = review.scores
    .map((score) => `| ${score.label} | ${score.score} | ${score.rationale} |`)
    .join("\n");
  const matrixRows = (review.runMatrix ?? [])
    .map((row) => `| ${mdCell(row.label)} | ${row.score} | ${mdCell(row.status)} | ${mdCell(row.defenderCounterargument)} | ${mdCell(row.nextAction)} |`)
    .join("\n");
  return [
    `# Agent Supervisor Review`,
    "",
    `- Review: \`${review.id}\``,
    `- Agent: ${review.agentName}`,
    `- Verdict: **${review.verdict}**`,
    `- Score: **${review.overallScore}**`,
    `- Created: ${review.createdAt}`,
    "",
    "## Prompt",
    "",
    review.rubric.prompt,
    "",
    "## Scores",
    "",
    "| Criterion | Score | Rationale |",
    "|---|---:|---|",
    scoreRows,
    "",
    "## Human / Agent / Defender Matrix",
    "",
    "| Dimension | Score | Status | Defender counterargument | Next action |",
    "|---|---:|---|---|---|",
    matrixRows,
    "",
    "## Teacher Nudges",
    "",
    ...review.nudges.map((nudge) => `- ${nudge}`),
    "",
    "## Findings",
    "",
    findingRows,
    "",
    "## Required Checks",
    "",
    ...review.rubric.requiredChecks.map((check) => `- ${check}`),
    "",
  ].join("\n");
}

function junit(review) {
  const failures = review.findings.filter((item) => item.severity === "blocker" || item.severity === "warning");
  const testcases = review.scores.map((score) => {
    const related = review.findings.find((item) => item.id === `low-${score.key}`);
    return related
      ? `<testcase name="${xmlEscape(score.key)}"><failure message="${xmlEscape(related.title)}">${xmlEscape(related.detail)}</failure></testcase>`
      : `<testcase name="${xmlEscape(score.key)}" />`;
  });
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<testsuite name="agent-supervisor" tests="${review.scores.length}" failures="${failures.length}">`,
    ...testcases,
    `</testsuite>`,
    "",
  ].join("\n");
}

function auditRecord(review, previousHash = "") {
  const payload = {
    event: "agent_supervisor.review",
    reviewId: review.id,
    createdAt: review.createdAt,
    verdict: review.verdict,
    score: review.overallScore,
    inputDigest: review.inputDigest,
    previousHash,
  };
  const contentHash = crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  return { ...payload, contentHash };
}

export function writeArtifacts(review, outDir) {
  const dir = path.resolve(outDir);
  ensureDir(dir);
  fs.writeFileSync(path.join(dir, "review.json"), JSON.stringify(review, null, 2));
  fs.writeFileSync(path.join(dir, "review.md"), markdownReview(review));
  fs.writeFileSync(path.join(dir, "matrix.md"), markdownMatrix(review));
  fs.writeFileSync(path.join(dir, "eval.json"), JSON.stringify(review.evalDraft, null, 2));
  fs.writeFileSync(path.join(dir, "junit.xml"), junit(review));
  const auditPath = path.join(dir, "audit.jsonl");
  let previousHash = "";
  if (fs.existsSync(auditPath)) {
    const last = fs.readFileSync(auditPath, "utf8").trim().split(/\r?\n/).filter(Boolean).pop();
    if (last) {
      try {
        previousHash = JSON.parse(last).contentHash ?? "";
      } catch {
        previousHash = "";
      }
    }
  }
  fs.appendFileSync(auditPath, `${JSON.stringify(auditRecord(review, previousHash))}\n`, { mode: 0o600 });
  return {
    dir,
    files: {
      reviewJson: path.join(dir, "review.json"),
      reviewMarkdown: path.join(dir, "review.md"),
      matrixMarkdown: path.join(dir, "matrix.md"),
      evalJson: path.join(dir, "eval.json"),
      junitXml: path.join(dir, "junit.xml"),
      auditJsonl: auditPath,
    },
  };
}

export function githubComment(review) {
  const icon = review.verdict === "on_track" ? "PASS" : review.verdict === "needs_steering" ? "WARN" : "BLOCK";
  return [
    `## Agent Supervisor: ${icon} ${review.overallScore}/100`,
    "",
    `Verdict: **${review.verdict}**`,
    "",
    "### Teacher nudges",
    ...review.nudges.slice(0, 5).map((nudge) => `- ${nudge}`),
    "",
    "### Defender counterarguments",
    ...((review.defender?.counterArguments ?? []).length
      ? review.defender.counterArguments.slice(0, 4).map((item) => `- **${item.against}**: ${item.argument}`)
      : ["- No major counterargument found."]),
    "",
    "### Findings",
    ...(review.findings.length ? review.findings.map((item) => `- **${item.severity}** ${item.title}: ${item.detail}`) : ["- No findings."]),
    "",
    `<details><summary>Rubric scores</summary>`,
    "",
    "| Criterion | Score |",
    "|---|---:|",
    ...review.scores.map((score) => `| ${score.label} | ${score.score} |`),
    "",
    `</details>`,
    "",
  ].join("\n");
}

export function terminalMatrix(review) {
  const rows = (review.runMatrix ?? []).map((row) => {
    const option = (row.betterOptions ?? [])[0] ?? row.nextAction;
    return `${row.status.toUpperCase().padEnd(5)} ${String(row.score).padStart(3)}/100 ${row.label}: ${row.defenderCounterargument} Next: ${option}`;
  });
  return [
    "",
    `Agent Supervisor Matrix: ${review.verdict} ${review.overallScore}/100`,
    ...rows,
    "",
  ].join("\n");
}
