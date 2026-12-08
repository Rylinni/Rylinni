import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { ClaudeBrain, RefusedError } from "../src/jamie/brain.js";

interface Seen {
  headers: Record<string, string | string[] | undefined>;
  body: any;
}

let server: Server;
let base: string;
let seen: Seen[];
let replies: unknown[];

const message = (content: unknown[], stop_reason = "end_turn") => ({
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "claude-opus-5-5",
  content,
  stop_reason,
  stop_sequence: null,
  usage: { input_tokens: 100, output_tokens: 20, server_tool_use: { web_search_requests: 1 } },
});

beforeEach(async () => {
  seen = [];
  replies = [];
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      seen.push({ headers: req.headers, body: JSON.parse(raw) });
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(replies.shift()));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => new Promise<void>((r) => server.close(() => r())));

const brain = () => new ClaudeBrain({ apiKey: "test-key", model: "claude-opus-5-5", baseURL: base });

describe("ClaudeBrain", () => {
  it("plans with structured output, low effort and refusal fallbacks", async () => {
    replies.push(
      message([
        {
          type: "text",
          text: JSON.stringify({ understood: true, topic: "Capotain hat", show: "images", image_query: "capotain hat", question: "", line: "Here's a capotain." }),
        },
      ]),
    );
    const plan = await brain().plan({ transcript: "[Speaker 1] what's that hat", request: "pull that up", onScreen: null });
    expect(plan).toEqual({ understood: true, topic: "Capotain hat", show: "images", imageQuery: "capotain hat", videoQuery: "", question: "", line: "Here's a capotain." });
    const { headers, body } = seen[0];
    expect(headers["x-api-key"] ?? headers.authorization).toMatch(/^(Bearer )?test-key$/);
    expect(String(headers["anthropic-beta"])).toContain("server-side-fallback-2026-07-01");
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.fallbacks).toBe("default");
    expect(body.output_config.effort).toBe("low");
    expect(body.output_config.format.type).toBe("json_schema");
    expect(body.thinking).toBeUndefined();
    expect(body.messages[0].content).toContain('The request: "pull that up"');
  });

  it("reports refusals", async () => {
    replies.push(message([], "refusal"));
    await expect(brain().plan({ transcript: "", request: "x", onScreen: null })).rejects.toBeInstanceOf(RefusedError);
  });

  it("researches with web search, resumes a paused turn, and reads the present call", async () => {
    const searchBlocks = [
      { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "1999 tour de france winner" } },
      {
        type: "web_search_tool_result",
        tool_use_id: "srvtoolu_1",
        content: [{ type: "web_search_result", title: "1999 Tour de France", url: "https://en.wikipedia.org/wiki/1999_Tour_de_France", encrypted_content: "x", page_age: null }],
      },
    ];
    replies.push(message(searchBlocks, "pause_turn"));
    replies.push(
      message(
        [
          {
            type: "tool_use",
            id: "toolu_1",
            name: "present",
            input: { headline: "Lance Armstrong", detail: "Later stripped.", line: "Armstrong, but they took it back.", sources: [] },
          },
        ],
        "tool_use",
      ),
    );
    const plan = { understood: true, topic: "1999 Tour winner", show: "fact" as const, imageQuery: "", videoQuery: "", question: "Who won the 1999 Tour de France?", line: "" };
    const fact = await brain().research({ transcript: "", plan });
    expect(fact).toEqual({
      headline: "Lance Armstrong",
      detail: "Later stripped.",
      line: "Armstrong, but they took it back.",
      // The tool call listed no sources, so the pages it searched stand in.
      sources: [{ title: "1999 Tour de France", url: "https://en.wikipedia.org/wiki/1999_Tour_de_France" }],
    });
    expect(seen).toHaveLength(2);
    const first = seen[0].body;
    expect(first.tools.map((t: any) => t.type ?? t.name)).toEqual(["web_search_20260318", "present"]);
    expect(first.tools[1].strict).toBe(true);
    // The paused turn is sent back unchanged as the assistant's message.
    expect(seen[1].body.messages.at(-1)).toEqual({ role: "assistant", content: searchBlocks });
  });
});
