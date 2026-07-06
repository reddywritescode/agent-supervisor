const DEFAULT_SECRET_PATTERNS = [
  {
    name: "generic-api-key",
    pattern: "(api[_-]?key|token|secret|password)\\s*[:=]\\s*['\\\"]?[^\\s'\\\"]+",
    replacement: "$1=<redacted>",
  },
  {
    name: "github-token",
    pattern: "gh[pousr]_[A-Za-z0-9_]{20,}",
    replacement: "<redacted-github-token>",
  },
  {
    name: "openai-key",
    pattern: "sk-[A-Za-z0-9_-]{20,}",
    replacement: "<redacted-openai-key>",
  },
  {
    name: "aws-access-key",
    pattern: "AKIA[0-9A-Z]{16}",
    replacement: "<redacted-aws-access-key>",
  },
];

export function buildRedactors(policy = {}) {
  const configured = Array.isArray(policy.redactionPatterns)
    ? policy.redactionPatterns
    : [];
  return [...DEFAULT_SECRET_PATTERNS, ...configured].map((item) => ({
    name: item.name,
    regex: new RegExp(item.pattern, "gi"),
    replacement: item.replacement ?? "<redacted>",
  }));
}

export function redactText(value, policy = {}) {
  let text = String(value ?? "");
  for (const redactor of buildRedactors(policy)) {
    text = text.replace(redactor.regex, redactor.replacement);
  }
  return text;
}

export function redactObject(value, policy = {}) {
  if (value == null) return value;
  if (typeof value === "string") return redactText(value, policy);
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => redactObject(item, policy));
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = redactObject(item, policy);
  }
  return out;
}
