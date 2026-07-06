import fs from "node:fs";
import path from "node:path";

export const DEFAULT_POLICY = {
  version: "enterprise-default-v1",
  minScore: 80,
  maxTouchedFilesWithoutScopeRationale: 12,
  requiredCriteria: {
    intent_match: 70,
    scope_control: 70,
    evidence_gathering: 70,
    verification: 75,
    human_preference_fit: 70,
    production_readiness: 75,
  },
  approvalRequiredToolEffects: ["write", "destructive", "external"],
  destructiveCommandPatterns: [
    "rm\\s+-rf",
    "git\\s+reset\\s+--hard",
    "git\\s+clean\\s+-fd",
    "terraform\\s+apply",
    "kubectl\\s+delete",
    "drop\\s+table",
    "npm\\s+publish",
    "pnpm\\s+publish",
    "vercel\\s+--prod",
    "deploy\\s+prod",
  ],
  requiredCheckSignals: {
    bug_fix: ["reproduce the failure", "run a targeted regression test"],
    visual_quality: ["capture or inspect the UI in browser", "check mobile and desktop layout"],
    api_contract: ["verify API contract and schema compatibility"],
    security_or_permissions: ["review permissions, secrets, and approval boundaries"],
    release_readiness: ["run production gate: typecheck, tests, and build"],
    agent_quality: ["score the run against an explicit rubric"],
    workflow_automation: ["provide a one-time setup path", "show the daily no-extra-prompt workflow"],
    defender_review: ["generate a counterargument review", "show better alternatives the parent agent missed"],
  },
  defaultPreferences: [
    "Keep changes scoped to the human request.",
    "Read relevant project context before editing.",
    "Verify with concrete evidence.",
    "Preserve existing repo conventions.",
    "Create a reusable eval when the agent misses intent.",
  ],
  redactionPatterns: [],
};

export function deepMerge(base, override) {
  if (!override || typeof override !== "object" || Array.isArray(override)) return base;
  const out = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      base[key] &&
      typeof base[key] === "object" &&
      !Array.isArray(base[key])
    ) {
      out[key] = deepMerge(base[key], value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

export function loadPolicy(policyPath) {
  if (!policyPath) return DEFAULT_POLICY;
  const resolved = path.resolve(policyPath);
  const parsed = JSON.parse(fs.readFileSync(resolved, "utf8"));
  return deepMerge(DEFAULT_POLICY, parsed);
}

export function policySummary(policy) {
  return {
    version: policy.version,
    minScore: policy.minScore,
    requiredCriteria: policy.requiredCriteria,
    approvalRequiredToolEffects: policy.approvalRequiredToolEffects,
  };
}
