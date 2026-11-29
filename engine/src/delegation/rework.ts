import type { Rework } from "./policy";

/**
 * F-027 FR-9 (proposal 0035 section 6): what an overrule redoes, worked out
 * by code from the policy table's rework rule and where the feature is now.
 */

export type ReworkPlan =
  /** Nothing to redo: the owner's answer only replaces the record (or the feature is gone). */
  | { kind: "record"; why: string }
  /** A held command: it already ran or was refused; the overrule becomes a precedent only. */
  | { kind: "command" }
  /** The analyst revises the spec with the owner's answer; sign-off again, then stages 3 to 9. */
  | { kind: "spec" }
  /** The feature goes back to the stage the decision sent it from, with the owner's answer. */
  | { kind: "build" }
  /** The PR merged: a rework run on a new branch from main and a new PR, or a revert when chosen. */
  | { kind: "after_merge"; revert: boolean };

export interface FeatureNow {
  /** Null when the item has no feature. */
  exists: boolean;
  cancelled: boolean;
  /** The feature's PR merged (its build is closed). */
  merged: boolean;
  /** The feature is still in the build (stages 5 to 9), not back in the interview. */
  building: boolean;
}

export function reworkPlan(rule: Rework, now: FeatureNow, revert: boolean): ReworkPlan {
  if (rule === "command") return { kind: "command" };
  if (rule === "none") return { kind: "record", why: "the policy table names nothing to redo" };
  if (!now.exists) return { kind: "record", why: "the decision has no feature" };
  // Section 6 edge case: an overrule in a cancelled feature is recorded, with no rework.
  if (now.cancelled) return { kind: "record", why: "the feature was cancelled" };
  if (now.merged) return { kind: "after_merge", revert };
  if (rule === "spec") return { kind: "spec" };
  if (!now.building) return { kind: "record", why: "the feature is back in its interview, which takes up the answer" };
  return { kind: "build" };
}

/** What the console shows before the owner confirms (FR-9). */
export function reworkWords(plan: ReworkPlan, feature: string | undefined): string {
  const f = feature ?? "the feature";
  switch (plan.kind) {
    case "record": return `nothing is redone (${plan.why}); your answer replaces the orchestrator's in the record`;
    case "command": return "the command can't be undone; your answer becomes a precedent, and code refuses the same command from now on";
    case "spec": return `the analyst revises ${f}'s spec with your answer, you sign it off again, then stages 3 to 9 run again`;
    case "build": return `${f} goes back to the stage that decision sent it from, with your answer`;
    case "after_merge": return plan.revert
      ? `${f}'s merged pull request is reverted on main, with a new pull request for you to merge`
      : `a rework run of ${f} starts on a new branch from main, with your answer, and opens a new pull request`;
  }
}
