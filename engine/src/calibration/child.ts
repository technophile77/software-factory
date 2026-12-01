/*
 * F-002 FR-22 to FR-25, SR-11, SR-12: the promptfoo side of calibration, in
 * its own Node process. The engine starts it with an empty environment (only
 * the PROMPTFOO_* settings) and talks to it over the IPC pipe. Every model
 * call promptfoo makes goes to the one custom provider below, which asks the
 * engine to run the trial; every check is an assertion that asks the engine
 * too. This process never holds a credential and makes no network call of its own.
 */
import type { ChildMessage, ParentMessage } from "./protocol";

const send = (m: ChildMessage) => process.send!(m);
const waiting = new Map<number, (m: ParentMessage) => void>();
let next = 0;
let abort: AbortController | null = null;

type Ask = { type: "trial"; task: string } | { type: "check"; task: string; output: string };

function ask(m: Ask): Promise<ParentMessage> {
  const id = ++next;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    send({ ...m, id } as ChildMessage);
  });
}

async function run(m: Extract<ParentMessage, { type: "evaluate" }>): Promise<void> {
  // Loaded only here, so a broken promptfoo install fails this run, not the engine.
  const pf = (await import("promptfoo")) as unknown as { evaluate?: Evaluate; default?: { evaluate: Evaluate } };
  const evaluate = pf.evaluate ?? pf.default!.evaluate;
  abort = new AbortController();
  const provider = {
    id: () => "factory-engine",
    callApi: async (_prompt: string, ctx: { vars: Record<string, string> }) => {
      const r = await ask({ type: "trial", task: ctx.vars.task! });
      if (r.type !== "trial_result") return { error: "the engine answered something else" };
      // A trial the engine couldn't run is an error, never a failed answer (§ 6: "environment").
      if (r.error) return { error: r.error };
      return { output: r.output, cost: r.cost, tokenUsage: { total: r.tokens, prompt: r.tokens, completion: 0 } };
    },
  };
  const tests = m.tasks.map((task) => ({
    vars: { task },
    assert: [{
      type: "javascript",
      value: async (output: string) => {
        const r = await ask({ type: "check", task, output });
        return r.type === "check_result" ? { pass: r.pass, score: r.pass ? 1 : 0, reason: r.reason } : { pass: false, score: 0, reason: "no check result" };
      },
    }],
  }));
  const res = await evaluate(
    // FR-25: kept in promptfoo's own database under PROMPTFOO_CONFIG_DIR, for the local viewer.
    { description: m.description, prompts: ["{{task}}"], providers: [provider], tests, writeLatestResults: true, sharing: false },
    { maxConcurrency: 1, cache: false, repeat: m.repeat, abortSignal: abort.signal, showProgressBar: false },
  );
  const summary = await res.toEvaluateSummary();
  send({
    type: "done",
    trials: summary.results.map((r) => ({ task: String(r.vars?.task ?? ""), pass: r.success === true, error: r.error ? String(r.error).slice(0, 500) : null })),
  });
}

type Evaluate = (
  suite: Record<string, unknown>,
  options: Record<string, unknown>,
) => Promise<{ toEvaluateSummary(): Promise<{ results: Array<{ vars?: Record<string, unknown>; success?: boolean; error?: unknown }> }> }>;

process.on("message", (raw) => {
  const m = raw as ParentMessage;
  if (m.type === "evaluate") {
    run(m).catch((e) => send({ type: "failed", why: String((e as Error)?.message ?? e).slice(0, 500) }));
  } else if (m.type === "abort") {
    abort?.abort();
  } else if ("id" in m) {
    const w = waiting.get(m.id);
    waiting.delete(m.id);
    w?.(m);
  }
});
send({ type: "ready" });
