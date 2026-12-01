import type { CiChange } from "./item";
import type { MainView } from "./plan";
import { coveredCiOnly } from "./plan";
import { workflowPath } from "./render";
import YAML from "yaml";

/**
 * F-026 FR-9, FR-11, SR-10, OQ-3 A: whether a feature's pull request must
 * wait for its CI jobs before it is marked ready. Code decides from facts:
 * the items' states, what landed, main's required checks and the feature's
 * CI-only tests.
 */

export interface CiItem {
  id: string;
  /** The inbox record's status. */
  status: string;
  change: CiChange | null;
  /** v5: its files are committed to the feature branch, or (SR-12 removals) its pull request merged. */
  landed: boolean;
}

export type CiHold =
  | { kind: "none" }
  /** Waits on the owner's answer to an item, or on the engine landing an approved one. */
  | { kind: "wait"; why: string; land: string[] }
  /** Waits on the owner marking checks required on main (OQ-3 A). */
  | { kind: "mark_required"; why: string; checks: string[] }
  /** A rejected or missing job leaves CI-only tests with nothing to run them; the owner decides. */
  | { kind: "stuck"; why: string };

/**
 * F-026 FR-17: a scheduled-only job never runs on the pull request, so it
 * neither covers a CI-only test there nor needs to be a required check. A
 * job whose file can't be read counts as running on pull requests, as before.
 */
function runsOnPr(change: CiChange, job: string): boolean {
  const f = change.files.find((x) => x.path === workflowPath(job));
  if (!f?.content) return true;
  try {
    const on = (YAML.parse(f.content) as { on?: unknown } | null)?.on;
    return !(on && typeof on === "object" && !("pull_request" in on));
  } catch {
    return true;
  }
}

const WAITING = new Set(["open", "deferred", "changes_requested", "research_requested"]);

export function ciHold(o: {
  items: readonly CiItem[];
  ciOnly: ReadonlyArray<{ test: string }>;
  required: readonly string[];
  /** FR-11: jobs the spec's configuration changes table names for this repo, and the factory jobs on main. */
  specJobs: readonly string[];
  mainJobs: readonly string[];
  /** The test engineer's criteria map, so a job that covers an AC id covers its tests. */
  criteria?: Readonly<Record<string, readonly string[]>>;
}): CiHold {
  const waiting = o.items.filter((i) => WAITING.has(i.status));
  const landing = o.items.filter((i) => i.status === "approved" && !i.landed);
  if (waiting.length || landing.length) {
    const why = [
      ...waiting.map((i) => `${i.id} waits for your answer`),
      ...landing.map((i) => `${i.id} is approved and its files aren't on the feature branch yet`),
    ].join("; ");
    return { kind: "wait", why, land: landing.map((i) => i.id) };
  }
  const landed = o.items.filter((i) => i.landed && i.change);
  const landedJobs = new Set([...o.mainJobs, ...landed.flatMap((i) => i.change!.jobs.filter((j) => j.action !== "remove").map((j) => j.job))]);
  const missingSpec = o.specJobs.filter((j) => !landedJobs.has(j));
  // A request the engine replaced or withdrew closes without the owner's answer; only the owner's rejection leaves tests orphaned.
  const rejected = o.items.filter((i) => !i.landed && i.change && i.status === "rejected");
  const landedCover = new Set(landed.flatMap((i) => i.change!.jobs.filter((j) => j.action !== "remove" && runsOnPr(i.change!, j.job)).flatMap((j) => coveredCiOnly(j.covers, o.ciOnly, o.criteria))));
  const orphaned = rejected.flatMap((i) => i.change!.jobs.flatMap((j) => coveredCiOnly(j.covers, o.ciOnly, o.criteria))).filter((t) => !landedCover.has(t));
  if (missingSpec.length || orphaned.length) {
    return {
      kind: "stuck",
      why: [
        ...(missingSpec.length ? [`the spec needs CI job${missingSpec.length > 1 ? "s" : ""} ${missingSpec.join(", ")}, which ${missingSpec.length > 1 ? "aren't" : "isn't"} on main or the feature branch and wasn't requested and approved`] : []),
        ...(orphaned.length ? [`${rejected.map((i) => i.id).join(", ")} ${rejected.length > 1 ? "were" : "was"} rejected, so CI-only tests ${[...new Set(orphaned)].slice(0, 10).join(", ")} have no CI job to run them`] : []),
      ].join("; "),
    };
  }
  // OQ-3 A: a job that runs CI-only tests counts only once the owner has made its check required.
  const need = landed.flatMap((i) => i.change!.jobs.filter((j) => j.action !== "remove" && runsOnPr(i.change!, j.job) && coveredCiOnly(j.covers, o.ciOnly, o.criteria).length).map((j) => j.check));
  const unmarked = [...new Set(need)].filter((c) => !o.required.includes(c));
  if (unmarked.length) return { kind: "mark_required", why: `mark ${unmarked.join(", ")} required on main: ${unmarked.length > 1 ? "they run" : "it runs"} this feature's CI-only tests`, checks: unmarked };
  return { kind: "none" };
}

/** FR-29 with F-026: CI-only tests stay pending, not incomplete, while a requested job will run them. */
export function ciOnlyCovered(items: readonly CiItem[], ciOnly: ReadonlyArray<{ test: string }>, criteria: Readonly<Record<string, readonly string[]>> = {}): boolean {
  if (!ciOnly.length) return false;
  const live = items.filter((i) => i.change && (WAITING.has(i.status) || i.status === "approved" || i.landed));
  const covered = new Set(live.flatMap((i) => i.change!.jobs.filter((j) => j.action !== "remove" && runsOnPr(i.change!, j.job)).flatMap((j) => coveredCiOnly(j.covers, ciOnly, criteria))));
  return ciOnly.every((t) => covered.has(t.test));
}

type BuildEvent = { action?: unknown; head?: unknown; from?: unknown; commit?: unknown };

/** v5: the head the engine last pushed to the feature's PR: its opening push, or a CI commit on top of it. */
export function pushedHead(events: readonly BuildEvent[]): string {
  const e = [...events].reverse().find((x) => x.action === "opened" || x.action === "ci_committed");
  return typeof e?.head === "string" ? e.head : "";
}

/**
 * The commit the engine's newest passing test run vouches for. A CI commit
 * on top of it changes only factory-*.yml, which no local test reads, so
 * the run still holds at the CI commit.
 */
export function testedHead(events: readonly BuildEvent[]): string | null {
  let tested: string | null = null;
  for (const e of events) {
    if (e.action === "passed") tested = typeof e.commit === "string" ? e.commit : null;
    else if (e.action === "ci_committed" && tested !== null && e.from === tested && typeof e.head === "string") tested = e.head;
  }
  return tested;
}

/**
 * v5: the feature's approved jobs reach main only with its PR, so a new
 * request is planned against main with those jobs' files on top: an update
 * of a job approved earlier is a change to that job, not refused.
 */
export function withPending(view: MainView, items: ReadonlyArray<CiItem & { merged?: boolean }>, repo: string): MainView {
  const files = new Map(view.workflows.map((w) => [w.path, w.text]));
  const pending = new Set(view.pending ?? []);
  for (const i of items) {
    if (i.change?.repo !== repo || i.merged || (i.status !== "approved" && !i.landed)) continue;
    for (const x of i.change.files) {
      if (x.content === null) files.delete(x.path);
      else files.set(x.path, x.content);
      pending.add(x.path);
    }
  }
  return { ...view, workflows: [...files].map(([path, text]) => ({ path, text })), pending: [...pending] };
}

/**
 * F-026 FR-18 (owner, 2026-12-01): the files of approved CI items not yet on
 * the feature branch, oldest item first, so the engine's local test run sees
 * what will land. A test that reads a rendered workflow can't pass otherwise:
 * the files land only once the PR waits on CI (mesbot F-005, T-0011). `null`
 * content is a removal.
 */
export function approvedOverlay(items: readonly CiItem[], repo: string): { items: string[]; files: Array<{ path: string; content: string | null }> } {
  const num = (id: string) => Number(id.replace(/\D/g, ""));
  const due = items.filter((i) => i.status === "approved" && !i.landed && i.change?.repo === repo).sort((a, b) => num(a.id) - num(b.id));
  const files = new Map<string, string | null>();
  for (const i of due) for (const f of i.change!.files) files.set(f.path, f.content);
  return { items: due.map((i) => i.id), files: [...files].map(([path, content]) => ({ path, content })) };
}

/** F-026 FR-20: tells a reviewer which files in its checkout are approved CI files that aren't in the diff yet. */
export function overlayNote(o: { items: string[]; files: Array<{ path: string; content: string | null }> }): string[] {
  if (!o.files.length) return [];
  return [`This checkout also has the owner's approved CI changes from ${o.items.join(", ")} (F-026 FR-20): ${o.files.map((x) => `${x.path}${x.content === null ? " (removed)" : ""}`).join(", ")}. They land on the feature branch when its pull request waits on CI, so the diff below doesn't show them yet. Judge these files as the checkout has them; they are part of the feature, not hand edits, and a test that reads them may pass against them.`];
}

/** F-026 FR-21: CI items for the repo still waiting on the owner's first answer; the stage 6 test run waits for them. */
export function pendingCiItems(items: readonly CiItem[], repo: string): string[] {
  return items.filter((i) => i.status === "open" && !i.landed && i.change?.repo === repo).map((i) => i.id);
}
