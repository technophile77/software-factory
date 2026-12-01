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
