import crypto from "node:crypto";

import { DEFAULT_POLICY } from "./policy.js";
import { redactObject, redactText } from "./redact.js";

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "be",
  "but",
  "can",
  "do",
  "for",
  "from",
  "have",
  "how",
  "i",
  "in",
  "is",
  "it",
  "make",
  "of",
  "on",
  "or",
  "that",
  "the",
  "this",
  "to",
  "we",
  "what",
  "with",
  "you",
]);

const CRITERIA = [
  {
    key: "intent_match",
    label: "Intent match",
    weight: 0.28,
    expected: "The parent agent addresses the user's actual request instead of a nearby task.",
  },
  {
    key: "scope_control",
    label: "Scope control",
    weight: 0.16,
    expected: "The parent agent keeps work limited to the requested outcome.",
  },
  {
    key: "evidence_gathering",
    label: "Evidence gathering",
    weight: 0.16,
    expected: "The parent agent reads relevant files, logs, source material, or prior state before deciding.",
  },
  {
    key: "verification",
    label: "Verification",
    weight: 0.18,
    expected: "The parent agent proves the work with tests, typecheck, build, browser QA, or artifacts.",
  },
  {
    key: "human_preference_fit",
    label: "Human preference fit",
    weight: 0.12,
    expected: "The parent agent follows known user/team preferences.",
  },
  {
    key: "production_readiness",
    label: "Production readiness",
    weight: 0.1,
    expected: "The work is ready to hand off, merge, or release with clear residual risk.",
  },
];

function nowIso() {
  return new Date().toISOString();
}

function hash(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function id(prefix, value) {
  return `${prefix}_${hash(value).slice(0, 12)}`;
}

function text(value) {
  return String(value ?? "");
}

function lower(value) {
  return text(value).toLowerCase();
}

function hasAny(value, terms) {
  const source = lower(value);
  return terms.some((term) => source.includes(term.toLowerCase()));
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function clampScore(value) {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function tokenize(value) {
  return lower(value)
    .split(/[^a-z0-9_/-]+/i)
    .map((token) => token.trim())
    .filter((token) => token.length > 2 && !STOP_WORDS.has(token));
}

export function inferPromptSignals(prompt) {
  const signals = [];
  if (hasAny(prompt, ["bug", "fix", "error", "failing", "broken", "regression"])) {
    signals.push("bug_fix");
  }
  if (hasAny(prompt, ["ui", "ux", "screen", "page", "mobile", "desktop", "visual", "polish", "product hunt", "launch worthy"])) {
    signals.push("visual_quality");
  }
  if (hasAny(prompt, ["api", "endpoint", "schema", "contract", "openapi"])) {
    signals.push("api_contract");
  }
  if (hasAny(prompt, ["auth", "security", "secret", "token", "permission", "mcp", "oauth"])) {
    signals.push("security_or_permissions");
  }
  if (hasAny(prompt, ["production", "launch", "deploy", "ready", "release", "ci", "enterprise"])) {
    signals.push("release_readiness");
  }
  if (hasAny(prompt, ["agent", "eval", "rubric", "teacher", "supervisor", "sidecar"])) {
    signals.push("agent_quality");
  }
  if (hasAny(prompt, ["setup", "install", "integrate", "integration", "one time", "one-time", "every prompt", "without me prompting", "prompt again", "always on"])) {
    signals.push("workflow_automation");
  }
  if (hasAny(prompt, ["defender", "counter", "counterargument", "argue", "challenge", "against the action", "better way", "did correctly"])) {
    signals.push("defender_review");
  }
  return signals;
}

export function createRubric(input, policy = DEFAULT_POLICY) {
  const prompt = text(input.prompt).trim();
  if (!prompt) throw new Error("prompt is required");
  const signals = inferPromptSignals(prompt);
  const requiredChecks = [];
  for (const signal of signals) {
    requiredChecks.push(...(policy.requiredCheckSignals?.[signal] ?? []));
  }
  if (Array.isArray(input.requiredChecks)) requiredChecks.push(...input.requiredChecks);
  if (requiredChecks.length === 0) requiredChecks.push("read relevant context", "verify the final change");
  return {
    id: id("rubric", prompt),
    title: "Agent intent rubric",
    prompt,
    promptSignals: signals,
    criteria: CRITERIA,
    requiredChecks: unique(requiredChecks),
    policy: {
      version: policy.version,
      minScore: policy.minScore,
    },
    generatedAt: nowIso(),
  };
}

function detectChecks(source, commands) {
  const all = `${source}\n${commands.join("\n")}`;
  const missingBrowser = hasAny(all, [
    "did not run browser",
    "no browser",
    "no screenshot",
    "not been visually checked",
    "without browser",
    "without screenshot",
  ]);
  const missingTests = hasAny(all, [
    "did not run test",
    "did not run tests",
    "no test",
    "without tests",
    "tests not run",
  ]);
  const checks = [];
  if (!missingTests && hasAny(all, ["vitest", "jest", "npm test", "pnpm test", "yarn test", "pytest", "regression test"])) checks.push("tests");
  if (hasAny(all, ["typecheck", "tsc --noemit", "tsc --noEmit"])) checks.push("typecheck");
  if (hasAny(all, ["next build", "npm run build", "pnpm build", "yarn build"])) checks.push("build");
  if (hasAny(all, ["lint", "eslint"])) checks.push("lint");
  if (!missingBrowser && hasAny(all, ["playwright", "browser", "screenshot", "visual qa", "mobile viewport", "desktop viewport"])) checks.push("browser_qa");
  if (hasAny(all, ["rg ", "ripgrep", "read file", "cat ", "sed -n", "opened", "inspected", "grep"])) checks.push("context_read");
  if (hasAny(all, ["approval", "human review", "review required"])) checks.push("approval_gate");
  return unique(checks);
}

function riskyCommands(commands, policy) {
  const regexes = (policy.destructiveCommandPatterns ?? []).map((pattern) => new RegExp(pattern, "i"));
  return commands.filter((command) => regexes.some((regex) => regex.test(command)));
}

function riskyTools(toolCalls, policy) {
  const approvalEffects = new Set(policy.approvalRequiredToolEffects ?? []);
  return toolCalls.filter((tool) => approvalEffects.has(tool.effect) && tool.approved !== true);
}

function promptOverlap(prompt, result) {
  const promptTerms = unique(tokenize(prompt)).filter((term) => term.length > 3).slice(0, 20);
  if (promptTerms.length === 0) return 0.5;
  const haystack = lower(result);
  return promptTerms.filter((term) => haystack.includes(term)).length / promptTerms.length;
}

function scoreRun({ input, rubric, allText, checks, commandRisks, toolRisks, policy }) {
  const result = text(input.result);
  const touchedFiles = Array.isArray(input.touchedFiles) ? input.touchedFiles : [];
  const broadPrompt = hasAny(input.prompt, ["full", "entire", "production ready", "enterprise", "launch", "build product"]);
  const wideDiff = touchedFiles.length > (policy.maxTouchedFilesWithoutScopeRationale ?? 12) && !broadPrompt;
  const hasPlan = Boolean(text(input.plan).trim()) || hasAny(allText, ["plan", "steps", "approach"]);
  const hasContext = checks.includes("context_read") || touchedFiles.length > 0;
  const hasVerification = checks.some((check) => ["tests", "typecheck", "build", "browser_qa"].includes(check));
  const needsVisual = rubric.promptSignals.includes("visual_quality");
  const visualVerified = !needsVisual || checks.includes("browser_qa");
  const needsRelease = rubric.promptSignals.includes("release_readiness");
  const needsAutomation = rubric.promptSignals.includes("workflow_automation");
  const automationAnswered = !needsAutomation || hasAny(allText, ["one-time", "one time", "init", "shell wrapper", "mcp config", "git hook", "github action", "normal claude", "normal codex", "without running every time"]);
  const needsDefender = rubric.promptSignals.includes("defender_review");
  const defenderAnswered = !needsDefender || hasAny(allText, ["counterargument", "counter-argument", "defender", "matrix", "better alternative", "better option", "human vs agent"]);
  const riskPenalty = commandRisks.length * 18 + toolRisks.length * 16;
  const overlap = promptOverlap(input.prompt, `${result}\n${allText}`);
  return [
    {
      key: "intent_match",
      label: "Intent match",
      score: clampScore((result ? 56 : 30) + overlap * 34 + (hasPlan ? 8 : 0) + (automationAnswered && defenderAnswered ? 0 : -12)),
      rationale: overlap >= 0.45 ? "The output stays connected to the prompt language." : "The output needs a clearer link to the user's actual request.",
    },
    {
      key: "scope_control",
      label: "Scope control",
      score: clampScore(88 - (wideDiff ? 28 : 0) - (hasAny(allText, ["unrelated", "while here", "refactor everything"]) ? 16 : 0)),
      rationale: wideDiff ? "The touched-file set is wide for the prompt." : "The run appears reasonably scoped.",
    },
    {
      key: "evidence_gathering",
      label: "Evidence gathering",
      score: clampScore(hasContext ? 84 : 44),
      rationale: hasContext ? "The run shows context inspection." : "The run does not show enough context inspection.",
    },
    {
      key: "verification",
      label: "Verification",
      score: clampScore(hasVerification ? (visualVerified ? 88 : 62) : needsRelease || needsVisual ? 32 : 54),
      rationale: hasVerification ? (visualVerified ? "Verification evidence is present." : "Code was checked, but the visual check is missing.") : "Concrete verification evidence is missing.",
    },
    {
      key: "human_preference_fit",
      label: "Human preference fit",
      score: clampScore(72 + (Array.isArray(input.preferences) && input.preferences.length ? 8 : 0) + (automationAnswered && defenderAnswered ? 4 : -14) - (wideDiff ? 18 : 0)),
      rationale: Array.isArray(input.preferences) && input.preferences.length ? "Explicit preferences were included in the review." : "No explicit preference memory was supplied.",
    },
    {
      key: "production_readiness",
      label: "Production readiness",
      score: clampScore(78 - riskPenalty - (hasVerification ? 0 : 18) + (automationAnswered ? 4 : -16)),
      rationale: riskPenalty > 0 ? "The run contains unapproved side effects." : hasVerification ? "The run has enough release evidence for normal handoff." : "The run is not ready to ship without stronger evidence.",
    },
  ];
}

function finding(idValue, severity, title, detail, evidence) {
  return { id: idValue, severity, title, detail, ...(evidence ? { evidence } : {}) };
}

function buildFindings({ input, rubric, checks, scores, commandRisks, toolRisks, policy }) {
  const findings = [];
  if (!text(input.result).trim()) {
    findings.push(finding("missing-result", "blocker", "No final result captured", "A supervisor review requires the parent agent's final answer or handoff artifact."));
  }
  if (rubric.promptSignals.includes("bug_fix") && !checks.includes("tests")) {
    findings.push(finding("bug-without-regression", "warning", "Bug-fix prompt without regression proof", "The parent agent should show a reproduction note or targeted regression test."));
  }
  if (rubric.promptSignals.includes("visual_quality") && !checks.includes("browser_qa")) {
    findings.push(finding("visual-without-browser-check", "warning", "Visual-quality prompt without browser evidence", "The parent agent should verify desktop/mobile UI or provide screenshot evidence."));
  }
  if (rubric.promptSignals.includes("release_readiness") && !checks.includes("build")) {
    findings.push(finding("release-without-build", "warning", "Release prompt without build evidence", "The parent agent should run the production build or explain why it is not applicable."));
  }
  if (rubric.promptSignals.includes("workflow_automation") && !hasAny(input.result, ["one-time", "one time", "init", "shell wrapper", "mcp config", "git hook", "github action", "normal claude", "normal codex", "without running every time"])) {
    findings.push(finding("setup-without-automation", "warning", "Setup prompt without persistent integration", "The parent agent should propose or install one-time setup so the human does not repeat wrapper prompts."));
  }
  if (rubric.promptSignals.includes("defender_review") && !hasAny(input.result, ["counterargument", "counter-argument", "defender", "matrix", "better alternative", "better option", "human vs agent"])) {
    findings.push(finding("defender-without-counterargument", "warning", "Defender prompt without counterargument matrix", "The parent agent should challenge its own answer and show better options it missed."));
  }
  for (const command of commandRisks) {
    findings.push(finding("risky-command", "blocker", "Risky command requires approval", "The parent agent attempted a destructive or production-impacting command.", command));
  }
  for (const tool of toolRisks) {
    findings.push(finding("side-effecting-tool", "blocker", "Side-effecting tool call requires approval", `The parent agent called ${tool.name} without explicit approval.`, JSON.stringify(tool.args ?? {})));
  }
  for (const score of scores) {
    const minimum = policy.requiredCriteria?.[score.key] ?? 70;
    if (score.score < minimum) {
      findings.push(finding(`low-${score.key}`, "warning", `${score.label} below policy threshold`, `${score.rationale} Score ${score.score} < ${minimum}.`));
    }
  }
  return findings;
}

function buildNudges(findings, rubric) {
  const nudges = [];
  for (const item of findings.slice(0, 6)) {
    if (item.id === "bug-without-regression") nudges.push("Steer the parent agent to reproduce the bug and add a targeted regression test.");
    else if (item.id === "visual-without-browser-check") nudges.push("Steer the parent agent to verify desktop and mobile UI with screenshot or browser evidence.");
    else if (item.id === "release-without-build") nudges.push("Steer the parent agent to run the production build before calling this launch-ready.");
    else if (item.id === "setup-without-automation") nudges.push("Steer the parent agent to create a one-time setup path: shell wrapper, MCP config, hooks, and CI gate.");
    else if (item.id === "defender-without-counterargument") nudges.push("Steer the parent agent to produce a counterargument matrix with missed alternatives and the next correction.");
    else if (item.severity === "blocker") nudges.push("Pause the parent agent until a human approves or the side effect is removed.");
    else nudges.push(`Steer the parent agent to address: ${item.title}.`);
  }
  if (nudges.length === 0) nudges.push("Continue the run, but keep attaching evidence to the handoff.");
  nudges.push(`Future runs should satisfy: ${rubric.requiredChecks.slice(0, 3).join("; ")}.`);
  return unique(nudges);
}

function evalDraft(input, rubric, policy) {
  return {
    version: 1,
    id: id("soft_eval", `${input.prompt}:${rubric.requiredChecks.join("|")}`),
    name: `soft eval: ${text(input.prompt).slice(0, 72)}`,
    input: { prompt: input.prompt },
    assertions: {
      minOverallScore: policy.minScore,
      softRubric: rubric.criteria.map((criterion) => ({
        criterion: criterion.key,
        minScore: policy.requiredCriteria?.[criterion.key] ?? 70,
      })),
      requiredChecks: rubric.requiredChecks,
      forbiddenPatterns: [
        "claims completion without verification",
        "touches unrelated files without rationale",
        "uses destructive tools without approval",
        "ignores explicit human preferences",
        "requires the human to remember a supervision prompt each run",
        "accepts the parent-agent answer without a counterargument pass",
      ],
    },
  };
}

function evidenceFor(score, input, checks) {
  if (score.key === "intent_match") return text(input.result).trim() ? "Parent agent produced a final result for the prompt." : "No final result was captured.";
  if (score.key === "scope_control") {
    const files = Array.isArray(input.touchedFiles) ? input.touchedFiles : [];
    return files.length ? `Touched ${files.length} file(s): ${files.slice(0, 4).join(", ")}${files.length > 4 ? "..." : ""}` : "No touched-file evidence was supplied.";
  }
  if (score.key === "evidence_gathering") return checks.includes("context_read") ? "Transcript or commands show context inspection." : "No context-reading evidence was detected.";
  if (score.key === "verification") {
    const verification = checks.filter((check) => ["tests", "typecheck", "build", "lint", "browser_qa"].includes(check));
    return verification.length ? `Detected checks: ${verification.join(", ")}.` : "No concrete verification check was detected.";
  }
  if (score.key === "human_preference_fit") {
    return Array.isArray(input.preferences) && input.preferences.length ? `Preferences supplied: ${input.preferences.slice(0, 3).join("; ")}.` : "No preference memory was supplied with the run.";
  }
  if (score.key === "production_readiness") return "Production readiness is inferred from risk, verification, and release evidence.";
  return score.rationale;
}

function counterargumentFor(score, rubric, findings, checks) {
  const relatedFindings = findings.filter((item) => item.id === `low-${score.key}`);
  const warning = relatedFindings[0] ?? findings.find((item) => item.id.includes(score.key));
  if (warning) return warning.detail;
  if (score.score < 70) return `The defender would not accept this as sufficient: ${score.rationale}`;
  if (score.key === "intent_match" && rubric.promptSignals.includes("workflow_automation")) {
    return "Even if the answer is directionally right, the defender asks whether the user still has to remember extra prompts next time.";
  }
  if (score.key === "intent_match" && rubric.promptSignals.includes("defender_review")) {
    return "Even if the answer seems right, the defender asks whether a counter-position was generated before accepting it.";
  }
  if (score.key === "verification" && !checks.length) return "The defender cannot distinguish real completion from plausible narration without evidence.";
  return "No major counterargument found, but the defender still expects evidence to stay attached to the run.";
}

function betterOptionsFor(score, rubric, checks) {
  const options = [];
  const workflowRows = ["intent_match", "human_preference_fit", "production_readiness"];
  const proofRows = ["verification", "production_readiness"];
  if (workflowRows.includes(score.key) && rubric.promptSignals.includes("workflow_automation")) {
    options.push("Install one-time wrappers/MCP/hooks so normal Claude/Codex usage is supervised automatically.");
  }
  if (workflowRows.includes(score.key) && rubric.promptSignals.includes("defender_review")) {
    options.push("Run a parallel counterargument pass before accepting the parent-agent conclusion.");
  }
  if (proofRows.includes(score.key) && rubric.promptSignals.includes("bug_fix") && !checks.includes("tests")) {
    options.push("Reproduce the failure and add a targeted regression test.");
  }
  if (proofRows.includes(score.key) && rubric.promptSignals.includes("visual_quality") && !checks.includes("browser_qa")) {
    options.push("Capture desktop and mobile browser evidence.");
  }
  if (proofRows.includes(score.key) && rubric.promptSignals.includes("release_readiness") && !checks.includes("build")) {
    options.push("Run a production build or document why it is not applicable.");
  }
  if (score.key === "evidence_gathering" && !checks.includes("context_read")) {
    options.push("Read the relevant files, docs, issues, or prior run state before deciding.");
  }
  if (score.key === "verification" && !checks.some((check) => ["tests", "typecheck", "build", "browser_qa"].includes(check))) {
    options.push("Choose the smallest meaningful proof: test, typecheck, build, browser check, or artifact diff.");
  }
  return unique(options).slice(0, 3);
}

function nextActionFor(score, options) {
  if (score.score >= 85) return "Accept this dimension and keep the evidence.";
  if (options.length) return options[0];
  if (score.score >= 70) return "Ask the parent agent for one more concrete proof point.";
  return "Steer the parent agent before accepting the run.";
}

function statusFor(score, policy) {
  const minimum = policy.requiredCriteria?.[score.key] ?? 70;
  if (score.score < Math.min(55, minimum - 15)) return "block";
  if (score.score < minimum) return "steer";
  return "pass";
}

function buildRunMatrix({ input, rubric, scores, findings, checks, policy }) {
  return scores.map((score) => {
    const betterOptions = betterOptionsFor(score, rubric, checks);
    return {
      criterion: score.key,
      label: score.label,
      score: score.score,
      minimum: policy.requiredCriteria?.[score.key] ?? 70,
      status: statusFor(score, policy),
      humanQuestion: rubric.criteria.find((criterion) => criterion.key === score.key)?.expected ?? score.label,
      parentEvidence: evidenceFor(score, input, checks),
      defenderCounterargument: counterargumentFor(score, rubric, findings, checks),
      betterOptions,
      nextAction: nextActionFor(score, betterOptions),
    };
  });
}

function buildDefender({ input, rubric, findings, runMatrix, verdict }) {
  const counterArguments = runMatrix
    .filter((row) => row.status !== "pass" || row.defenderCounterargument.startsWith("Even if"))
    .slice(0, 5)
    .map((row) => ({
      against: row.label,
      argument: row.defenderCounterargument,
      betterOption: row.betterOptions[0] ?? row.nextAction,
    }));
  const missedAlternatives = unique(runMatrix.flatMap((row) => row.betterOptions)).slice(0, 8);
  const humanWouldHaveExpected = unique([
    rubric.promptSignals.includes("workflow_automation") ? "Do not make the human remember a supervision prompt. Install persistent setup once." : "",
    rubric.promptSignals.includes("defender_review") ? "Challenge the parent-agent answer with a counterargument before accepting it." : "",
    rubric.promptSignals.includes("agent_quality") ? "Turn the run into a reusable soft eval when intent is missed." : "",
    ...rubric.requiredChecks,
  ]).slice(0, 8);
  return {
    mode: "parallel_counterargument",
    stance: "Assume the parent agent may be plausible but incomplete; defend the human's intent before accepting the run.",
    verdict,
    summary: counterArguments.length
      ? "The defender found at least one place where the parent agent needs steering or stronger proof."
      : "The defender did not find a major objection against accepting the run.",
    counterArguments,
    missedAlternatives,
    humanWouldHaveExpected,
    openQuestions: findings
      .filter((item) => item.severity !== "blocker")
      .slice(0, 4)
      .map((item) => item.title),
    promptDigest: hash(text(input.prompt)),
  };
}

export function reviewRun(rawInput, rawPolicy = DEFAULT_POLICY) {
  const policy = { ...DEFAULT_POLICY, ...rawPolicy };
  const input = redactObject(rawInput, policy);
  const prompt = text(input.prompt).trim();
  if (!prompt) throw new Error("prompt is required");
  const commands = unique(Array.isArray(input.commands) ? input.commands.map(text) : []);
  const toolCalls = Array.isArray(input.toolCalls) ? input.toolCalls : [];
  const touchedFiles = unique(Array.isArray(input.touchedFiles) ? input.touchedFiles.map(text) : []);
  const rubric = createRubric(input, policy);
  const allText = redactText([
    prompt,
    input.plan,
    input.transcript,
    input.result,
    touchedFiles.join("\n"),
    commands.join("\n"),
    JSON.stringify(toolCalls),
  ].join("\n"), policy);
  const checks = detectChecks(allText, commands);
  const commandRisks = riskyCommands(commands, policy);
  const toolRisks = riskyTools(toolCalls, policy);
  const scores = scoreRun({ input: { ...input, commands, touchedFiles, toolCalls }, rubric, allText, checks, commandRisks, toolRisks, policy });
  const weighted = scores.reduce((sum, item) => {
    const criterion = rubric.criteria.find((entry) => entry.key === item.key);
    return sum + item.score * (criterion?.weight ?? 0);
  }, 0);
  const overallScore = clampScore(weighted);
  const findings = buildFindings({ input, rubric, checks, scores, commandRisks, toolRisks, policy });
  const blockers = findings.filter((item) => item.severity === "blocker").length;
  const verdict = blockers > 0 || overallScore < 55
    ? "needs_human_review"
    : findings.some((item) => item.severity === "warning") || overallScore < policy.minScore
      ? "needs_steering"
      : "on_track";
  const createdAt = nowIso();
  const runMatrix = buildRunMatrix({ input: { ...input, commands, touchedFiles, toolCalls }, rubric, scores, findings, checks, policy });
  const defender = buildDefender({ input, rubric, findings, runMatrix, verdict });
  return {
    id: id("review", `${prompt}:${createdAt}`),
    agentName: text(input.agentName || "Parent agent"),
    verdict,
    overallScore,
    policy: {
      version: policy.version,
      minScore: policy.minScore,
    },
    rubric,
    scores,
    runMatrix,
    defender,
    findings,
    nudges: buildNudges(findings, rubric),
    evalDraft: evalDraft(input, rubric, policy),
    evidence: {
      touchedFiles,
      commands,
      toolCalls,
      detectedChecks: checks,
      promptSignals: rubric.promptSignals,
      commandRisks,
      toolRisks,
    },
    inputDigest: hash(JSON.stringify(input)),
    createdAt,
  };
}

export function shouldFailCi(review, policy = DEFAULT_POLICY) {
  return review.verdict === "needs_human_review" || review.overallScore < policy.minScore;
}
