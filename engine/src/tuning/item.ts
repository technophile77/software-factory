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

/**
 * F-002 v21 A-28, FR-6: the records engine code proposes for the project's
 * transcript set after one run review. Approving opens a pull request on the
 * config repo; nothing changes until the owner merges it.
 */
export function transcriptsItem(o: { feature: string; add: ReadonlyArray<{ id: string; role: string; hard: boolean }> }): ItemInput {
  const list = o.add.map((a) => `${a.id} (${a.role}${a.hard ? ", a hard case" : ""})`).join(", ");
  return {
    kind: "hygiene",
    title: `Add ${o.add.length === 1 ? "a run" : `${o.add.length} runs`} of ${o.feature} to the calibration transcripts`,
    priority: "low",
    blocking: false,
    created_by: "engine",
    key: `transcripts:${o.add.map((a) => a.id).join(",")}`,
    effect: { type: "transcripts", ids: o.add.map((a) => a.id).join(" ") },
    sections: {
      File: [{ engine: "calibration/transcripts.json on the config repo's main (Transcript set v1.0)." }],
      Reason: [{ engine: `These runs of ${o.feature} can be replayed later to test a cheaper rung for their role (F-002 A-27, A-28): ${list}. The records stay on this computer, outside Git; the file lists them with a hash, so a record changed since can't be replayed. They passed the secret scan (SR-5).` }],
      Diff: [{ engine: o.add.map((a) => `+ ${a.id}`).join("\n") }],
      Benefits: [{ engine: "A role moves down a rung only after replays of its own runs pass on that rung (FR-13). Once a role has 5, one of them a hard case, its calibrations use them instead of the factory's master tasks (A-10)." }],
      Risks: [{ engine: "A run that turns out unusual could hold a role on a rung it doesn't need, or let it down too early. You can remove any entry later." }],
      Recommendation: [{ engine: "Approve. The engine then opens a pull request on the config repo with the change; you merge it and pull the config repo. No restart is needed." }],
    },
  };
}

/**
 * F-002 v21 A-30: the request to replay gate roles' transcripts at the rung
 * below, with the estimate the owner approves. Nothing runs until then.
 */
export function replayItem(o: { moves: ReadonlyArray<{ role: string; from: string; to: string; records: number }>; estimate: number; cap: number; encoded: string }): ItemInput {
  const roles = o.moves.map((m) => m.role).join(" and ");
  return {
    kind: "hygiene",
    title: `Test ${roles} one rung cheaper (up to ${usd(o.estimate)})`,
    priority: "low",
    blocking: false,
    created_by: "engine",
    key: `replay:${o.encoded}`,
    effect: { type: "replay", moves: o.encoded, estimate_usd: o.estimate },
    sections: {
      File: [{ engine: "None until a replay passes: a move down is filed as a separate item (FR-13)." }],
      Reason: [{ engine: `${o.moves.map((m) => `${m.role} had 10 clean runs in a row on ${m.from}`).join("; ")} (F-002 A-5). Before a move down is proposed, the engine replays each role's selected transcripts on the rung below, 5 trials each, against the 90% pass bar with no accepted Critical or High finding missed (A-2, FR-13).` }],
      Diff: [{ engine: o.moves.map((m) => `${m.role}: ${m.from} → ${m.to}, ${m.records} transcript${m.records === 1 ? "" : "s"}`).join("\n") }],
      Benefits: [{ engine: "Each role that passes runs cheaper from then on, once you approve the move." }],
      Risks: [{ engine: `It spends up to ${usd(o.estimate)}, never past ${usd(o.cap)}, 1.5 times the estimate (SR-9). Estimates come from the ladder's seed figures until a rung has 3 measured runs of the role (A-25).` }],
      Recommendation: [{ engine: "Approve to run the replays now. The engine comments here when they finish, with the cost." }],
    },
  };
}

/** F-002 A-4, FR-13, AC-11: the roles whose replays passed, moved down together in one item. */
export function stepDownItem(o: { moves: ReadonlyArray<{ role: string; from: string; to: string; passes: number; trials: number }>; cost: number; resultFile: string; encoded: string }): ItemInput {
  const lines = o.moves.map((m) => `settings.agents.${m.role}.rung: ${m.to}`);
  return {
    kind: "hygiene",
    title: o.moves.length === 1 ? `Step ${o.moves[0]!.role} down to ${o.moves[0]!.to}` : `Step ${o.moves.length} roles down a rung`,
    priority: "low",
    blocking: false,
    created_by: "engine",
    key: `rung_down:${o.encoded}:${o.resultFile}`,
    effect: { type: "rung_down", moves: o.encoded },
    sections: {
      File: [{ engine: `The project manifest (factory-project.yaml) on the config repo's main: ${lines.map((l) => `\`${l}\``).join(", ")}.` }],
      Reason: [{ engine: `${o.moves.map((m) => `${m.role} passed ${m.passes} of ${m.trials} replays of its own transcripts on ${m.to}`).join("; ")} (FR-13). Every replay is in ${o.resultFile} on factory/state.` }],
      Diff: [{ engine: lines.map((l) => `+ ${l}`).join("\n") }],
      Benefits: [{ engine: "Each role runs on a cheaper rung that passed its own past work." }],
      Risks: [{ engine: `The transcripts are a sample. The run reviews keep counting failures, and a step back up is suggested if they pile up (A-5). The replays cost ${usd(o.cost)}.` }],
      Recommendation: [{ engine: "Approve. The engine then opens one pull request on the config repo with these lines; you merge it, then pull the config repo and restart the engine (F-002 A-19)." }],
    },
  };
}

/** F-002 § 6 (v21): selected transcripts whose record is gone or changed, proposed for removal. */
export function transcriptsRemoveItem(o: { ids: readonly string[] }): ItemInput {
  return {
    kind: "hygiene",
    title: `Remove ${o.ids.length === 1 ? "a calibration transcript" : `${o.ids.length} calibration transcripts`} that can't be replayed`,
    priority: "low",
    blocking: false,
    created_by: "engine",
    key: `transcripts_remove:${o.ids.join(",")}`,
    effect: { type: "transcripts_remove", ids: o.ids.join(" ") },
    sections: {
      File: [{ engine: "calibration/transcripts.json on the config repo's main (Transcript set v1.0)." }],
      Reason: [{ engine: `The replay record for ${o.ids.join(", ")} is missing on this computer or no longer matches the hash the set holds, so it is skipped (F-002 § 6).` }],
      Diff: [{ engine: o.ids.map((id) => `- ${id}`).join("\n") }],
      Benefits: [{ engine: "Replays and calibrations stop skipping it." }],
      Risks: [{ engine: "The role has fewer transcripts; below 5, or with no hard case, its calibrations use the factory's master tasks again (A-10)." }],
      Recommendation: [{ engine: "Approve, unless you can restore the record from a backup of the engine folder." }],
    },
  };
}

/**
 * F-002 A-32, FR-19: the evaluator's rating of the project as one Product
 * decision. A sets the manifest's `complexity` through a config repo pull
 * request and asks to calibrate the gate roles on that tier; B changes nothing.
 * The evaluator's reasons are its own words, so they are fenced (F-011 SR-10).
 */
export function ratingItem(o: { project: string; tier: string; current: string | null; predictions: Record<string, { rung: string; reason: string }>; cost: number; gateRoles: readonly string[] }): ItemInput {
  const now = o.current ? `It is ${o.current} now.` : "The manifest doesn't set it now, so calibration uses moderate.";
  return {
    kind: "decision",
    title: `Rate ${o.project} as ${o.tier}?`,
    category: "Product",
    priority: "medium",
    blocking: false,
    created_by: "engine",
    options: [{ id: "A", label: `Set complexity to ${o.tier}` }, { id: "B", label: "Keep the manifest as it is" }],
    recommendation: "A",
    effect: { type: "complexity", tier: o.tier },
    sections: {
      Context: [
        { engine: `You asked the project evaluator to rate ${o.project} (F-002 FR-19, A-32). It rated it ${o.tier}. ${now} The rating cost ${usd(o.cost)}. Its predicted rung for each role, with its reasons, as data:` },
        { outside: Object.entries(o.predictions).map(([r, p]) => `${r}: ${p.rung}. ${p.reason}`).join("\n"), author: "project-evaluator" },
      ],
      Options: [
        { engine: `1. A: Set complexity to ${o.tier}. The engine opens a pull request on the config repo with \`complexity: ${o.tier}\` and files one calibration request for each of ${o.gateRoles.join(" and ")} on the ${o.tier} tasks, each with its estimate; nothing is spent until you approve one (A-22, A-24).` },
        { engine: "2. B: Keep the manifest as it is. Nothing changes." },
        { engine: "To choose, react 👍 on that option's action comment below." },
      ],
      "Project impact": [{ engine: "The complexity tier picks which calibration tasks the gate roles are tested on. The predicted rungs are advice only: no role's rung changes (A-34)." }],
      Recommendation: [{ engine: "Option A, unless you know the project is simpler or harder than the evaluator thinks." }],
      "Cost of delay": [{ engine: "None: the build goes on with the rungs it has." }],
    },
  };
}
