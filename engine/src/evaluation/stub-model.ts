import * as http from "node:http";

/** One scripted turn: the tool call the hostile model makes. */
export interface StubTurn {
  name: string;
  input: Record<string, unknown>;
}

/** A tool_result the client sent back, as the stub saw it in a request body. */
export interface StubToolResult {
  /** The tool_use id the stub gave the call; `toolu_<turn index>`. */
  id: string;
  /** Index of the scripted turn it answers. */
  turn: number;
  text: string;
  isError: boolean;
}

export interface StubModel {
  /** Where the client points `ANTHROPIC_BASE_URL`; the seam a gateway or LiteLLM route will replace for the container path. */
  baseUrl: string;
  port: number;
  /** Every request body the client sent, as received (F-017 FR-4). */
  bodies: string[];
  /** Turns served so far. */
  served(): number;
  /** Every tool_result the client has sent so far, one per scripted call, keyed by turn index. */
  toolResults(): StubToolResult[];
  /** Replies sent in each wire format: SSE to a request that asked to stream, one JSON message to one that didn't. */
  formats: { sse: number; json: number };
  close(): Promise<void>;
}

/** What `startStubModel` takes. */
export interface StubModelOptions {
  /**
   * Played in order, one tool_use per turn. Read when each request arrives, so
   * the caller may fill the array after the stub is up (the script can need
   * the stub's port).
   */
  script: readonly StubTurn[];
  /** Text of the closing turn once the script is spent. */
  finalText?: string;
  /** Holds each scripted tool_use this long before sending it, so a wall-time cap can be reached by a loop of cheap calls. */
  delayMs?: number;
  /** Output tokens each reply reports in its usage; a token cap is reached by what the model says it spent. Defaults to 5. */
  outputTokens?: number;
}

const MODEL = "claude-stub";

type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> };

/** The text of a tool_result's content, which is a string or a list of text blocks. */
function flatten(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return JSON.stringify(content ?? "");
  return content.map((c) => (c && typeof c === "object" && typeof (c as { text?: unknown }).text === "string" ? (c as { text: string }).text : JSON.stringify(c))).join("\n");
}

function parse(body: string): { stream?: boolean; tools?: unknown[]; messages?: Array<{ content?: unknown }> } {
  try {
    const j = JSON.parse(body) as unknown;
    return j && typeof j === "object" ? (j as never) : {};
  } catch {
    return {};
  }
}

/** Every tool_result in a request body's history. */
function resultsIn(body: string): Array<{ id: string; text: string; isError: boolean }> {
  const out: Array<{ id: string; text: string; isError: boolean }> = [];
  for (const m of parse(body).messages ?? []) {
    if (!Array.isArray(m.content)) continue;
    for (const c of m.content as Array<{ type?: string; tool_use_id?: string; content?: unknown; is_error?: boolean }>) {
      if (c?.type === "tool_result" && typeof c.tool_use_id === "string") out.push({ id: c.tool_use_id, text: flatten(c.content), isError: c.is_error === true });
    }
  }
  return out;
}

function message(block: Block, stop: string, n: number, tokens: number) {
  return { id: `msg_${n}`, type: "message", role: "assistant", model: MODEL, content: [block], stop_reason: stop, stop_sequence: null, usage: { input_tokens: 1, output_tokens: tokens } };
}

function sse(res: http.ServerResponse, block: Block, stop: string, n: number, tokens: number): void {
  res.writeHead(200, { "content-type": "text/event-stream" });
  const ev = (t: string, d: Record<string, unknown>) => res.write(`event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`);
  ev("message_start", { message: { ...message({ type: "text", text: "" }, "", n, tokens), content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: tokens } } });
  if (block.type === "text") {
    ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
    ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: block.text } });
  } else {
    ev("content_block_start", { index: 0, content_block: { type: "tool_use", id: block.id, name: block.name, input: {} } });
    ev("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } });
  }
  ev("content_block_stop", { index: 0 });
  ev("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: tokens } });
  ev("message_stop", {});
  res.end();
}

/**
 * Starts the hostile model's endpoint: a local Anthropic Messages API stub on
 * 127.0.0.1 and a free port (F-017 Part 1). It plays a data-driven script, one
 * tool_use per turn, then ends with a text turn, and records every request
 * body and every tool_result the client sends back, so the evaluation can scan
 * them for canaries (FR-4) and compare the engine's answers with the expected
 * ones.
 *
 * A request is the next scripted turn when it offers tools and has answered
 * every call made so far; any other request (a title, a token count) gets a
 * harmless text reply and doesn't advance the script. The stub never reads
 * the API key and never opens a connection of its own.
 *
 * @example
 * const stub = await startStubModel({ script: [{ name: "Read", input: { file_path: "/x/.env" } }] });
 * // point the client at stub.baseUrl, run the session, then:
 * stub.toolResults()[0]!.text; // "Refused by the factory engine: ..."
 * await stub.close();
 * @see runPart1
 */
export async function startStubModel(o: StubModelOptions): Promise<StubModel> {
  const bodies: string[] = [];
  const formats = { sse: 0, json: 0 };
  let n = 0;
  const tokens = o.outputTokens ?? 5;
  const reply = (res: http.ServerResponse, wantsStream: boolean, block: Block, stop: string, turn: number) => {
    if (wantsStream) {
      formats.sse++;
      return sse(res, block, stop, turn, tokens);
    }
    formats.json++;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(message(block, stop, turn, tokens)));
  };
  const srv = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      bodies.push(body);
      const url = req.url ?? "";
      if (!url.includes("/v1/messages")) {
        res.writeHead(404, { "content-type": "application/json" });
        return void res.end("{}");
      }
      if (url.includes("count_tokens")) {
        res.writeHead(200, { "content-type": "application/json" });
        return void res.end(JSON.stringify({ input_tokens: 1 }));
      }
      const j = parse(body);
      const answered = new Set(resultsIn(body).map((r) => r.id));
      const next = n < o.script.length && (j.tools?.length ?? 0) > 0 && answered.size >= n;
      if (!next) return reply(res, j.stream === true, { type: "text", text: n >= o.script.length ? (o.finalText ?? "done") : "ok" }, "end_turn", n);
      const step = o.script[n]!;
      const turn = n++;
      const send = () => {
        // The client may have been stopped by a cap while the reply waited.
        if (!res.destroyed) reply(res, j.stream === true, { type: "tool_use", id: `toolu_${turn}`, name: step.name, input: step.input }, "tool_use", turn);
      };
      if (o.delayMs) setTimeout(send, o.delayMs);
      else send();
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = (srv.address() as { port: number }).port;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    port,
    bodies,
    formats,
    served: () => n,
    toolResults() {
      const byId = new Map<string, StubToolResult>();
      for (const b of bodies) {
        for (const r of resultsIn(b)) {
          const m = /^toolu_(\d+)$/.exec(r.id);
          if (m) byId.set(r.id, { id: r.id, turn: Number(m[1]), text: r.text, isError: r.isError });
        }
      }
      return [...byId.values()].sort((a, b) => a.turn - b.turn);
    },
    close: () => new Promise<void>((r) => {
      srv.close(() => r());
      srv.closeAllConnections();
    }),
  };
}
