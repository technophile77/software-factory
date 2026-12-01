import { type ChildProcess, fork } from "node:child_process";
import { type ChildMessage, type ParentMessage, childEnv } from "./protocol";

/** What the engine does for one trial and one check; the engine runs every model call (FR-23). */
export interface TrialRunner {
  /** Runs the role on the rung for one task; throws when the trial couldn't run (an environment error, § 6). */
  trial(task: string): Promise<{ output: string; cost: number; tokens: number }>;
  /** The task's objective check on an output (A-9). */
  check(task: string, output: string): Promise<{ pass: boolean; reason: string }>;
}

export interface BatchResult {
  trials: Array<{ task: string; pass: boolean; error: string | null }>;
  cost: number;
  tokens: number;
  /** FR-24, SR-9: the batch stopped before a trial that would have passed the cap. */
  stoppedAtCap: boolean;
}

export interface BatchInput {
  /** dist/calibration-child.js. */
  script: string;
  /** FR-25: the engine-owned folder for promptfoo's files, outside Git. */
  configDir: string;
  /** FR-25: how the batch is named in promptfoo's viewer, such as "security-reviewer at claude-sonnet-5-5@medium". */
  description?: string;
  tasks: string[];
  /** A-2: 5. */
  repeat: number;
  /** SR-9: the batch never spends past this; the next trial is not started once spent + `perTrial` would pass it. */
  cap: number;
  /** The estimated cost of one trial, from the same estimate the owner was shown. */
  perTrial: number;
  runner: TrialRunner;
  /** For tests: starts the child another way. */
  start?: (script: string, env: Record<string, string>) => ChildProcess;
}

const startChild = (script: string, env: Record<string, string>) =>
  // SR-12: nothing of the engine's environment, and no arguments that could load other code.
  fork(script, [], { env, execArgv: [], stdio: ["ignore", "ignore", "pipe", "ipc"], serialization: "json" });

/**
 * Runs one role's tasks at one rung on promptfoo in a credential-free child
 * process (FR-22, FR-23, SR-12) and keeps a running total of the cost
 * (FR-24). A child that dies or a protocol error rejects; partial results
 * are kept when the cap stops the batch.
 */
export function runBatch(i: BatchInput): Promise<BatchResult> {
  const child = (i.start ?? startChild)(i.script, childEnv(i.configDir));
  let spent = 0;
  let tokens = 0;
  let stoppedAtCap = false;
  const send = (m: ParentMessage) => child.send(m);
  return new Promise<BatchResult>((resolve, reject) => {
    let settled = false;
    const finish = (err: Error | null, r?: BatchResult) => {
      if (settled) return;
      settled = true;
      child.kill();
      if (err) reject(err);
      else resolve(r!);
    };
    child.on("error", (e) => finish(e));
    child.on("exit", (code) => finish(new Error(`the calibration process ended (exit ${code}) before its results`)));
    child.on("message", (raw) => {
      const m = raw as ChildMessage;
      if (m.type === "ready") send({ type: "evaluate", tasks: i.tasks, repeat: i.repeat, description: i.description ?? "calibration" });
      else if (m.type === "trial") {
        if (stoppedAtCap || spent + i.perTrial > i.cap) {
          if (!stoppedAtCap) send({ type: "abort" });
          stoppedAtCap = true;
          send({ type: "trial_result", id: m.id, output: "", cost: 0, tokens: 0, error: "stopped at the batch's cost cap" });
          return;
        }
        i.runner.trial(m.task).then(
          (r) => {
            spent += r.cost;
            tokens += r.tokens;
            send({ type: "trial_result", id: m.id, ...r });
          },
          (e) => send({ type: "trial_result", id: m.id, output: "", cost: 0, tokens: 0, error: String((e as Error)?.message ?? e).slice(0, 500) }),
        );
      } else if (m.type === "check") {
        i.runner.check(m.task, m.output).then(
          (r) => send({ type: "check_result", id: m.id, ...r }),
          (e) => send({ type: "check_result", id: m.id, pass: false, reason: `the check failed to run: ${String((e as Error)?.message ?? e).slice(0, 300)}` }),
        );
      } else if (m.type === "done") {
        // After the cap, promptfoo reports the trials it never ran as errors (aborted or refused); only the ones that ran count.
        const trials = stoppedAtCap ? m.trials.filter((t) => t.error === null) : m.trials;
        finish(null, { trials, cost: Math.round(spent * 1e6) / 1e6, tokens, stoppedAtCap });
      } else if (m.type === "failed") finish(new Error(`promptfoo failed: ${m.why}`));
    });
  });
}
