import type { ItemInput } from "../inbox/model";
import type { Trigger } from "./review";

/**
 * FR-12, AC-10, AC-15: the Configuration hygiene item proposing one rung up
 * for a role, with the runs that triggered it. The effect names the change;
 * nothing changes until the owner approves (A-4).
 */
export function stepUpItem(t: Extract<Trigger, { kind: "up" }>): ItemInput {
  const line = t.to ? `settings.agents.${t.role}.rung: ${t.to}` : null;
  return {
    kind: "hygiene",
    title: t.to ? `Step ${t.role} up to ${t.to}` : `${t.role} keeps failing on the top rung`,
    priority: "medium",
    blocking: false,
    created_by: "engine",
    key: `rung_up:${t.role}:${t.from}`,
    effect: { type: "rung_change", role: t.role, from: t.from, to: t.to, direction: "up" },
    sections: {
      File: [{ engine: `The project manifest (factory-project.yaml) on the config repo's main: ${line ? `\`${line}\`` : "no change"}.` }],
      Reason: [{ engine: `${t.role} on ${t.from} had ${t.why} (F-002 A-5). The runs: ${t.evidence.join(", ")}.` }],
      Diff: [{ engine: line ? `+ ${line}` : "None: there is no rung above this one on the factory's ladder." }],
      Benefits: [{ engine: t.to ? `${t.role} runs on ${t.to}, which should fail less and cause fewer fix cycles.` : "None from a rung change." }],
      Risks: [{ engine: t.to ? `Each ${t.role} run costs more on ${t.to}. The run reviews keep counting its failures, and a move back down needs ${t.role}'s own transcripts to pass first (FR-13).` : "Leaving it as it is keeps the failures coming." }],
      Recommendation: [{ engine: t.to ? `Approve. The engine then opens a pull request on the config repo with this line; you merge it, then pull the config repo and restart the engine (F-002 A-19).` : `Reject, and look at ${t.role}'s instructions and the failures in these runs instead: a stronger model isn't available (AC-15).` }],
    },
  };
}

const usd = (n: number) => `$${n.toFixed(2)}`;

/**
 * F-002 A-22, A-24: the request to run a calibration, with the estimate the
 * owner approves (FR-8). Nothing runs until it is approved.
 */
export function calibrateItem(o: { role: string; tier: string; rungs: readonly string[]; tasks: number; trials: number; estimate: number; cap: number; master: string }): ItemInput {
  return {
    kind: "hygiene",
    title: `Calibrate ${o.role} on the ${o.tier} tasks (up to ${usd(o.estimate)})`,
    priority: "low",
    blocking: false,
    created_by: "engine",
    effect: { type: "calibrate", role: o.role, tier: o.tier, rungs: o.rungs.join(" "), estimate_usd: o.estimate, master: o.master },
    sections: {
      File: [{ engine: "None until a rung passes: the result is filed as a separate item proposing the role's rung (FR-9)." }],
      Reason: [{ engine: `You asked to calibrate ${o.role} (F-002 A-22). It runs the factory's ${o.tasks} ${o.tier} calibration tasks for the role, ${o.trials} trials per rung, from the cheapest rung up, and stops at the first rung where 90% of trials pass and no planted Critical or High defect is missed (A-2).` }],
      Diff: [{ engine: `Rungs it may try, cheapest first: ${o.rungs.join(", ")}.` }],
      Benefits: [{ engine: `${o.role} gets the cheapest rung that does its job on these tasks, measured rather than guessed.` }],
      Risks: [{ engine: `It spends up to ${usd(o.estimate)} if every rung is tried; most climbs stop earlier. It never spends past ${usd(o.cap)}, 1.5 times the estimate (SR-9). Estimates come from the ladder's seed figures until a rung has 3 measured runs of the role (A-25).` }],
      Recommendation: [{ engine: "Approve to start it now. The engine comments here when it finishes, with the cost." }],
    },
  };
}

/** F-002 FR-9: a calibration's proposed rung, as a rung change the owner approves like a step-up. */
export function calibratedItem(o: { role: string; from: string | null; to: string; passes: number; trials: number; cost: number; resultFile: string }): ItemInput {
  const line = `settings.agents.${o.role}.rung: ${o.to}`;
  return {
    kind: "hygiene",
    title: `Set ${o.role} to ${o.to}, from calibration`,
    priority: "medium",
    blocking: false,
    created_by: "engine",
    key: `rung_calibrated:${o.role}:${o.to}:${o.resultFile}`,
    effect: { type: "rung_change", role: o.role, from: o.from, to: o.to, direction: "calibration" },
    sections: {
      File: [{ engine: `The project manifest (factory-project.yaml) on the config repo's main: \`${line}\`.` }],
      Reason: [{ engine: `${o.to} was the cheapest rung to pass ${o.role}'s calibration: ${o.passes} of ${o.trials} trials passed. Every rung tried, with its score and cost, is in ${o.resultFile} on factory/state (FR-9).` }],
      Diff: [{ engine: `+ ${line}` }],
      Benefits: [{ engine: `${o.role} runs on the cheapest rung that passed its tasks.` }],
      Risks: [{ engine: `The tasks are a sample. The run reviews keep counting ${o.role}'s failures on ${o.to} and suggest a step up if they pile up (A-5). The calibration cost ${usd(o.cost)}.` }],
      Recommendation: [{ engine: "Approve. The engine then opens a pull request on the config repo with this line; you merge it, then pull the config repo and restart the engine (F-002 A-19)." }],
    },
  };
}
