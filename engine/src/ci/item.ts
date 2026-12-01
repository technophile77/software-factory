import { z } from "zod";
import type { ItemInput, Part } from "../inbox/model";
import catalog from "./catalog.json";
import { diffHash } from "../inbox/auto-merge";
import { type MainView, type PlannedFile, type PlannedJob, planJobs, prFiles } from "./plan";
import { checkName } from "./render";

/**
 * F-026 FR-7, SR-6, SR-12: the hygiene item for one repo's planned CI jobs,
 * and the change record the engine keeps on factory/state until the owner
 * answers. The item's diff hash is the approval's identity: what lands must
 * be exactly what the owner was shown.
 */

export const CI_CHANGE_SCHEMA = "ci-change/1.0";

export const ciChange = z.strictObject({
  schema: z.literal(CI_CHANGE_SCHEMA),
  feature: z.string().regex(/^F-\d{3,6}$/),
  repo: z.string().regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/),
  /** The main commit the plan was made from. */
  base: z.string().regex(/^[0-9a-f]{40}$/),
  jobs: z.array(z.strictObject({ job: z.string().max(40), action: z.enum(["add", "update", "remove"]), covers: z.array(z.string().max(300)).max(200), check: z.string().max(60) })).min(1).max(20),
  files: z.array(z.strictObject({ path: z.string().max(300), content: z.string().max(100_000).nullable(), before: z.string().max(100_000).nullable() })).min(1).max(20),
  diff: z.string().regex(/^[0-9a-f]{64}$/),
});
export type CiChange = z.infer<typeof ciChange>;

/** The approval's identity for these files (FR-7). */
export const filesDiff = (files: readonly PlannedFile[]) => diffHash(prFiles(files));

export function changeRecord(feature: string, repo: string, base: string, jobs: readonly PlannedJob[]): CiChange {
  const files = jobs.map((j) => j.file);
  return {
    schema: CI_CHANGE_SCHEMA, feature, repo, base,
    jobs: jobs.map((j) => ({ job: j.request.job, action: j.request.action, covers: j.request.covers, check: checkName(j.request.job) })),
    files: files.map((f) => ({ path: f.path, content: f.content, before: f.before })),
    diff: filesDiff(files),
  };
}

const AUTHOR = "the test engineer";
const RENDERED = "the engine, from the test engineer's request";

/** Lines in one file set and not the other, by path: how far a new render is from the approved one. */
function distance(a: CiChange["files"], b: readonly PlannedFile[]): number {
  const lines = (x: string | null | undefined) => new Set((x ?? "").split("\n"));
  let n = 0;
  for (const path of new Set([...a.map((f) => f.path), ...b.map((f) => f.path)])) {
    const x = lines(a.find((f) => f.path === path)?.content);
    const y = lines(b.find((f) => f.path === path)?.content);
    for (const l of x) if (!y.has(l)) n++;
    for (const l of y) if (!x.has(l)) n++;
  }
  return n;
}

/**
 * FR-16: the item's jobs rendered again with today's templates and catalog,
 * from the test engineer's requests (newest first). The request that
 * renders the approved diff, or else the one closest to it, is the item's;
 * null when no request names the same jobs.
 */
export function rerender(rec: CiChange, requests: ReadonlyArray<readonly unknown[]>, repo: string, view: MainView): PlannedJob[] | null {
  const key = (xs: ReadonlyArray<{ job: string; action: string }>) => xs.map((x) => `${x.action} ${x.job}`).sort().join("\n");
  const want = key(rec.jobs);
  let best: { jobs: PlannedJob[]; d: number } | null = null;
  for (const raw of requests) {
    const jobs = planJobs(raw, repo, view).jobs.filter((j) => rec.jobs.some((r) => r.job === j.request.job));
    if (key(jobs.map((j) => ({ job: j.request.job, action: j.request.action }))) !== want) continue;
    if (filesDiff(jobs.map((j) => j.file)) === rec.diff) return jobs;
    const d = distance(rec.files, jobs.map((j) => j.file));
    if (!best || d < best.d) best = { jobs, d };
  }
  return best?.jobs ?? null;
}

export function ciJobsItem(o: { feature: string; repo: string; jobs: readonly PlannedJob[]; record: string; diff: string; key: string; again?: boolean }): ItemInput {
  const names = o.jobs.map((j) => j.request.job);
  const flagged = o.jobs.filter((j) => j.flags.length);
  const file: Part[] = o.jobs.map((j) => ({ engine: `- \`${j.file.path}\`: ${j.request.action} job \`${j.request.job}\`, check \`${checkName(j.request.job)}\`${j.request.action !== "remove" && "template" in j.request ? `, template \`${j.request.template}\`` : ""}.` }));
  const diff: Part[] = o.jobs.flatMap((j): Part[] => [
    { engine: `**${j.file.path}**${j.file.before === null ? " (new file)" : j.file.content === null ? " (removed)" : ""}` },
    ...(j.file.before !== null ? [{ engine: "Current content:" }, { outside: j.file.before, author: "the file on main" }] : []),
    ...(j.file.content !== null ? [{ engine: j.file.before !== null ? "Proposed content:" : "Content:" }, { outside: j.file.content, author: RENDERED }] : []),
  ]);
  const risks: Part[] = [
    { engine: catalog.risks.common },
    ...[...new Set(o.jobs.flatMap((j) => (j.request.action === "remove" ? [] : [j.request.template])))].map((t) => ({ engine: `${t}: ${catalog.risks[t]}` })),
    ...o.jobs.flatMap((j): Part[] => {
      if (j.request.action === "remove" || (j.request.template !== "test-command" && j.request.template !== "coverage")) return [];
      const p = j.request.params as { services: string[]; env: Record<string, string>; measure?: string };
      return [
        ...(p.services.length ? [{ engine: `\`${j.request.job}\` uses ${p.services.map((x) => `\`${x}\``).join(", ")}. ${catalog.risks.services}` }] : []),
        ...(Object.keys(p.env).length ? [{ engine: `\`${j.request.job}\` sets ${Object.keys(p.env).map((x) => `\`${x}\``).join(", ")}. ${catalog.risks.env}` }] : []),
        ...(p.measure === "branch" ? [{ engine: `\`${j.request.job}\`: ${catalog.risks.branch}` }] : []),
      ];
    }),
    ...o.jobs.filter((j) => j.scheduled).map((j) => ({ engine: `\`${j.request.job}\` runs on a weekly schedule, up to ${j.timeout} minutes a run. ${catalog.risks.schedule}` })),
    ...o.jobs.filter((j) => j.scheduledOnly).map((j) => ({ engine: `\`${j.request.job}\`: ${catalog.risks.scheduled_only}` })),
    ...o.jobs.filter((j) => j.request.action !== "remove" && j.request.template === "gitleaks" && j.request.params.pr_range).map((j) => ({ engine: `\`${j.request.job}\`: ${catalog.risks.pr_range}` })),
    ...o.jobs.flatMap((j): Part[] => {
      if (j.request.action === "remove" || j.request.template !== "test-command" || !j.request.params.artifacts.length) return [];
      return [{ engine: `\`${j.request.job}\` uploads ${j.request.params.artifacts.map((a) => `\`${a.path}\` as \`${a.name}\``).join(", ")}. ${catalog.risks.artifacts}` }];
    }),
    ...flagged.map((j) => ({ engine: `\`${j.request.job}\`'s commands name a network tool, an address or a package index the catalog flags: ${j.flags.map((x) => `\`${x.replace(/`/g, "'")}\``).join(", ")}. On a private repo such a command could send the code out.` })),
  ];
  const recommendation: Part[] = flagged.length
    ? [{ engine: `Reject: ${flagged.map((j) => `\`${j.request.job}\``).join(", ")} ${flagged.length > 1 ? "have" : "has"} a flagged command (F-026 SR-6). Rejecting sends your note to the test engineer.` }]
    : o.jobs.every((j) => j.request.action === "remove")
    ? [{ engine: `Approve. The engine then pushes these files on their own branch with the CI token, opens a pull request and merges it once its required checks pass and its files are exactly these.` }]
    : [{ engine: `Approve. The engine then commits these files to ${o.feature}'s branch with the CI token, so the jobs run on ${o.feature}'s pull request and reach main when you merge it. Then mark ${o.jobs.filter((j) => j.request.action !== "remove" && !j.scheduledOnly).map((j) => `\`${checkName(j.request.job)}\``).join(", ") || "nothing new"} required on main in GitHub's branch settings if ${o.feature} relies on ${o.jobs.length > 1 ? "them" : "it"}.` }];
  return {
    kind: "hygiene",
    title: `CI jobs for ${o.feature} in ${o.repo}: ${names.join(", ")}`.slice(0, 200),
    priority: "medium",
    blocking: false,
    repo: o.repo,
    feature: o.feature,
    created_by: "engine",
    key: o.key,
    effect: { type: "ci_jobs", feature: o.feature, repo: o.repo, record: o.record, diff: o.diff },
    links: [{ kind: "file", ref: o.record }, { kind: "url", ref: `https://github.com/${o.repo}/settings/branches` }],
    sections: {
      File: [
        ...(o.again ? [{ engine: `You approved an earlier version of these files. The engine's CI templates or catalog changed since, so it rendered the same requests again before landing them, and the files changed. These are the files that would land now; your approval is asked again because it was for the files you were shown (F-026 FR-16).` }] : []),
        ...file,
      ],
      Reason: o.jobs.map((j) => ({ outside: `${j.request.job}: ${j.request.reason}${j.request.covers.length ? `\nCovers: ${j.request.covers.join(", ")}` : ""}`, author: AUTHOR })),
      Diff: diff,
      Benefits: [{ engine: `${o.feature}'s tests and checks run in ${o.repo}'s CI on every pull request, so tests that can't run on your PC are still run before a merge.` }],
      Risks: risks,
      Recommendation: recommendation,
    },
  };
}
