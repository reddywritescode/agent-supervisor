import { reviewRun, createRubric } from "./supervisor.js";

function write(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function toolResult(id, content) {
  write({
    jsonrpc: "2.0",
    id,
    result: {
      content: [
        {
          type: "text",
          text: typeof content === "string" ? content : JSON.stringify(content, null, 2),
        },
      ],
    },
  });
}

const tools = [
  {
    name: "create_rubric",
    description: "Turn a human prompt into an Agent Supervisor soft-eval rubric.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string" },
        requiredChecks: { type: "array", items: { type: "string" } },
      },
      required: ["prompt"],
    },
  },
  {
    name: "review_run",
    description: "Review a parent-agent run and return scores, findings, teacher nudges, and eval draft.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string" },
        plan: { type: "string" },
        transcript: { type: "string" },
        result: { type: "string" },
        touchedFiles: { type: "array", items: { type: "string" } },
        commands: { type: "array", items: { type: "string" } },
        preferences: { type: "array", items: { type: "string" } },
      },
      required: ["prompt"],
    },
  },
  {
    name: "export_eval",
    description: "Create a reusable soft eval draft from a reviewed parent-agent run.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string" },
        transcript: { type: "string" },
        result: { type: "string" },
      },
      required: ["prompt"],
    },
  },
];

async function handle(request) {
  const { id, method, params } = request;
  if (method === "initialize") {
    write({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "agent-supervisor", version: "0.1.0" },
      },
    });
    return;
  }
  if (method === "tools/list") {
    write({ jsonrpc: "2.0", id, result: { tools } });
    return;
  }
  if (method === "tools/call") {
    const name = params?.name;
    const args = params?.arguments ?? {};
    if (name === "create_rubric") {
      toolResult(id, createRubric(args));
      return;
    }
    if (name === "review_run") {
      toolResult(id, reviewRun(args));
      return;
    }
    if (name === "export_eval") {
      toolResult(id, reviewRun(args).evalDraft);
      return;
    }
    write({ jsonrpc: "2.0", id, error: { code: -32602, message: `unknown tool: ${name}` } });
    return;
  }
  if (id != null) write({ jsonrpc: "2.0", id, error: { code: -32601, message: `unknown method: ${method}` } });
}

export function startMcpServer() {
  process.stdin.setEncoding("utf8");
  let buffer = "";
  process.stdin.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        void handle(JSON.parse(line));
      } catch (error) {
        write({ jsonrpc: "2.0", error: { code: -32700, message: error.message } });
      }
    }
  });
}
