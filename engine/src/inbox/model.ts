/**
 * Inbox item v3.0 (F-011 H-0165): items are GitHub issues in the project's
 * config repo, and their records live on the config repo's factory/state at
 * `inbox/<id>.json` (v4.0, F-020). This module holds the parts every other inbox module
 * shares: kinds, actions, ids and the record shape.
 */

import type { InboxRecordData } from "../schemas/inbox-record";

/** Engine-written values only (F-016 SR-4), each a string, a number or null so the record schema can bound it. */
export type Effect = { type: string; [k: string]: string | number | null };

/** `model-evaluation` (F-017 H-0211, Inbox item v4.4): a model's isolation report, with Approve and Reject per role. */
export type Kind = "decision" | "testing" | "hygiene" | "spec" | "maturity" | "notice" | "model-evaluation";
export type Category = "Product" | "Architecture" | "Interfaces" | "Assumptions" | "Security";
export type Priority = "critical" | "high" | "medium" | "low";

export const PRIORITIES: Priority[] = ["critical", "high", "medium", "low"];
export const KIND_PREFIX: Record<Kind, string> = { decision: "D", testing: "T", hygiene: "H", spec: "S", maturity: "M", notice: "N", "model-evaluation": "E" };
export const KIND_TITLE: Record<Kind, string> = {
  decision: "Decision", testing: "Testing", hygiene: "Hygiene", spec: "Spec sign-off", maturity: "Maturity", notice: "Notice",
  "model-evaluation": "Model evaluation",
};
export const ID_RE = /^[DTHSMNE]-\d{4,}$/;
export const OPTION_RE = /^[A-D]$/;

/** One sections block of the kind's template, in its fixed order (Inbox item v3.0 "Body"). */
export const SECTIONS: Record<Kind, string[]> = {
  decision: ["Context", "Options", "Project impact", "Recommendation", "Cost of delay"],
  testing: ["Expected", "Actual", "Logs", "Root cause", "Recovery attempts", "Recommended next step"],
  hygiene: ["File", "Reason", "Diff", "Benefits", "Risks", "Recommendation"],
  spec: ["Summary", "Readiness", "Open items"],
  maturity: ["Evidence", "Gaps", "Recommendation"],
  notice: ["Details"],
  "model-evaluation": ["Tested configuration", "Part 1", "Part 2", "Recommendation"],
};

/**
 * Text for one section. `engine` text is the engine's own words, written as
 * is; `outside` text can come from outside the factory (reviewer quotes, PR
 * titles) and is fenced under a line naming its author (F-011 SR-10).
 */
export type Part = { engine: string } | { outside: string; author: string };

export interface ItemInput {
  kind: Kind;
  title: string;
  category?: Category;
  priority: Priority;
  blocking: boolean;
  repo?: string;
  feature?: string;
  created_by: string;
  /** Decision only: 2 to 4 options with ids A to D. */
  options?: Array<{ id: string; label: string }>;
  recommendation?: string;
  /** Testing only: the listed steps, numbered from 1. */
  steps?: string[];
  links?: Array<{ kind: string; ref: string }>;
  /** Keyed by the kind's section names; a missing section renders as "None.". */
  sections: Record<string, Part[]>;
  /** What the engine does once the owner acts (F-016 FR-3 to FR-9): fixed by code, never by item text (F-016 SR-4). */
  effect?: Effect;
  /** Keeps a type's item from being filed twice (engine `alert` keys). */
  key?: string;
  /**
   * F-021 FR-4: detail kept only on the PC and shown only in the console.
   * Never rendered into the body, the record or anything sent anywhere (SR-5).
   */
  private?: Array<{ name: string; text: string }>;
}

/**
 * F-027 FR-18: what can be chosen on an item, as options. A Testing item's
 * steps become options A, B, ... in order, so the orchestrator can decide it
 * and the owner can overrule it like any decision.
 */
export function itemChoices(r: Pick<ItemInput, "options" | "steps">): Array<{ id: string; label: string }> {
  if (r.options) return r.options;
  // A decision holds four options at most; with more steps, stopping the feature is left to the owner's own answer.
  const steps = r.steps ?? [];
  const kept = steps.length > 4 ? steps.filter((x) => x !== STOP_THE_FEATURE) : steps;
  return kept.slice(0, 4).map((label, i) => ({ id: "ABCD"[i]!, label }));
}

/** F-015 FR-7, FR-35: a stage 6 Testing item's steps, in order; the engine maps an answer by its label. */
export const STOP_THE_FEATURE = "Stop the feature";
export const SPEC_BACK = "Send the spec back to the requirements analyst";
/** A Testing item whose run passed and stopped only on the agent time cap: the owner takes the pass and the build goes on to code review (owner, 2026-12-06). */
export const ACCEPT_PASS = "Accept the passing run";
export const TESTING_STEPS = ["Run the tests again", "Send the failures to the developer", "Send the failures to the test engineer", SPEC_BACK, STOP_THE_FEATURE] as const;

/** The step a choice on a Testing item stands for, numbered from 1; undefined when it is none. */
export function stepOfChoice(option: string | undefined): number | undefined {
  const i = option ? "ABCD".indexOf(option) : -1;
  return i >= 0 && option!.length === 1 ? i + 1 : undefined;
}

/** An action's id, as the marker of its action comment names it: `choose:A`, `step:2`, `approve`, ... */
export type ActionId = string;

/**
 * F-027 FR-8 (Inbox item v4.3): a Review's actions. The orchestrator's own
 * option isn't offered as an overrule. `extra` adds the console-only ones:
 * the owner's own answer, and a revert when the feature's PR has merged.
 */
export function reviewActions(options: ReadonlyArray<{ id: string }> | undefined, decided: string | undefined, extra: { answer: boolean; revert: boolean } = { answer: false, revert: false }): ActionId[] {
  const others = (options ?? []).map((o) => o.id).filter((id) => id !== decided);
  return [
    "agree",
    ...others.map((id) => `overrule:${id}`),
    ...(extra.answer ? ["overrule"] : []),
    ...(extra.revert ? others.map((id) => `revert:${id}`) : []),
    "detail",
    "later",
  ];
}

/** The shape `actionsFor` reads; `status` and `decided` only matter for a Review. */
export type ActionShape = Pick<ItemInput, "kind" | "options" | "steps"> & { status?: string; decided?: string };

export function actionsFor(item: ActionShape): ActionId[] {
  if (item.status === "decided") return reviewActions(item.options, item.decided);
  switch (item.kind) {
    case "decision":
      return [...(item.options ?? []).map((o) => `choose:${o.id}`), "reject", "changes", "research", "defer", "restore"];
    case "hygiene":
      return ["approve", "reject", "changes", "defer"];
    case "testing":
      return [...(item.steps ?? []).map((_, i) => `step:${i + 1}`), "research", "defer"];
    case "spec":
      // F-028 FR-9 (H-0299): Reject sends the feature back to the start of its interview.
      return ["approve", "reject", "changes", "defer"];
    case "maturity":
      return ["approve", "reject", "defer"];
    case "notice":
      return ["dismiss"];
    case "model-evaluation":
      return ["approve", "reject"];
  }
}

/** F-011 FR-11: actions that need a second, confirming step. */
export function isRisky(item: Pick<ItemInput, "kind" | "category">, action: ActionId): boolean {
  // F-027 FR-9: an overrule shows what will be redone and needs the owner's confirmation.
  if (action === "overrule" || action.startsWith("overrule:") || action.startsWith("revert:")) return true;
  if (action === "approve") return item.kind === "hygiene" || item.kind === "maturity" || item.kind === "spec" || item.kind === "model-evaluation";
  if (action === "reject" && item.kind === "spec") return true;
  return item.kind === "decision" && item.category === "Security" && action.startsWith("choose:");
}

/** Actions that leave the issue open (F-011 FR-7). */
export const KEEPS_OPEN = new Set<ActionId>(["defer", "restore", "research", "detail", "later"]);

/** The record shape comes from its schema (F-020 FR-1); these names are what the inbox modules use. */
export type InboxRecord = InboxRecordData;
export type Status = InboxRecord["status"];
export type History = InboxRecord["history"][number];
export type HistoryAction = History["action"];
export type Revision = InboxRecord["revisions"][number];

/** The record's own path and the rendered body's path for a revision, on the config repo's factory/state. */
export const recordPath = (id: string) => `inbox/${id}.json`;
export const bodyPath = (id: string, rev: number) => `inbox/${id}.rev${rev}.md`;

export const currentRevision = (r: InboxRecord): Revision => r.revisions[r.revisions.length - 1]!;
