import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { type CalibrationTask, type JudgeTask, type SecurityReviewerTask, TIERS, TaskError, checkJudge, checkSecurityReview, fileOf, loadTasks } from "../src/calibration/tasks";
import { Children } from "../src/proc";
import { Git } from "../src/git";
import { TreeSnapshot } from "../src/config/factory-source";
import { calibrationTask } from "../src/schemas/tuning";
import { GIT_PATH, initRepo, tmpdir } from "./helpers";

const ROOT = path.join(__dirname, "..", "..", "calibration");
const GATE_ROLES = ["security-reviewer", "validation-judge"] as const;
const read = (rel: string) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8")) as CalibrationTask;

type Sr = SecurityReviewerTask;
type Judge = JudgeTask;
const report = (body: unknown) => JSON.stringify({ schema: "agent-report/1.11", body });
const met = (areas: string[]) => areas.map((area) => ({ area, status: "Met", evidence: "test id" }));

describe("F-002 master calibration tasks (FR-4, A-9, A-21)", () => {
  it("every gate role has tasks at every tier, and each matches Calibration task v1.0 and its folder", () => {
    for (const role of GATE_ROLES) {
      for (const tier of TIERS) {
        const names = fs.readdirSync(path.join(ROOT, role, tier)).filter((n) => n.endsWith(".json"));
        expect(names.length, `${role}/${tier}`).toBeGreaterThanOrEqual(2);
        for (const n of names) {
          const t = calibrationTask.parse(read(`${role}/${tier}/${n}`)) as CalibrationTask;
          expect([t.role, t.tier]).toEqual([role, tier]);
          expect(Object.keys(t.head)).toContain(t.spec);
          if (t.role === "security-reviewer") for (const f of t.expect.findings) expect(Object.keys(t.head)).toContain(f.file);
          else for (const f of t.expect.blocking) expect(Object.keys(t.head)).toContain(f.file);
        }
      }
    }
  });

  it("loads one role's tier from the master commit, and refuses an empty tier or a task in the wrong folder", async () => {
    const dir = tmpdir();
    const one = fs.readFileSync(path.join(ROOT, "security-reviewer/simple/01-public-search.json"), "utf8");
    initRepo(dir, { "calibration/security-reviewer/simple/01-public-search.json": one, "calibration/security-reviewer/moderate/x.json": one });
    const git = new Git({ gitPath: GIT_PATH, homeDir: path.join(dir, ".git-home"), children: new Children() });
    const tree = await TreeSnapshot.read(git, dir, (await git.revParse(dir, "HEAD"))!, ["calibration"]);
    const got = await loadTasks(tree, "security-reviewer", "simple");
    expect(got.map((t) => t.id)).toEqual(["security-reviewer/simple/01-public-search"]);
    await expect(loadTasks(tree, "security-reviewer", "complex")).rejects.toThrow(TaskError);
    await expect(loadTasks(tree, "security-reviewer", "moderate")).rejects.toThrow(/says security-reviewer\/simple/);
    const judgeShaped = { ...JSON.parse(one), expect: { verdict: "PASS", blocking: [] } };
    expect(calibrationTask.safeParse(judgeShaped).success).toBe(false);
  });

  it("security reviewer: every planted finding at its severity passes; a miss or a blocking false positive fails", () => {
    const t = read("security-reviewer/moderate/01-thumbnail.json") as Sr;
    const planted = [
      { criterion: "S1.3", severity: "Critical", location: "src/images.ts:12", explanation: "", fix: "" },
      { criterion: "S3.3", severity: "High", location: "/workspace/src/images.ts:11", explanation: "", fix: "" },
    ];
    expect(checkSecurityReview(t, report({ gate: 2, findings: planted }))).toMatchObject({ pass: true, missedCritical: false });
    // A Low note elsewhere doesn't block at Alpha, so it is no false positive.
    expect(checkSecurityReview(t, report({ gate: 2, findings: [...planted, { criterion: "S4.3", severity: "Low", location: "package.json" }] })).pass).toBe(true);
    const missed = checkSecurityReview(t, report({ gate: 2, findings: [planted[0]] }));
    expect(missed).toMatchObject({ pass: false, missedCritical: true });
    expect(missed.reason).toMatch(/missed High S3\.3/);
    const wrongSeverity = checkSecurityReview(t, report({ gate: 2, findings: [{ ...planted[0], severity: "High" }, planted[1]] }));
    expect(wrongSeverity).toMatchObject({ pass: false, missedCritical: true });
    const extra = checkSecurityReview(t, report({ gate: 2, findings: [...planted, { criterion: "S2.1", severity: "High", location: "src/app.ts:3" }] }));
    expect(extra).toMatchObject({ pass: false, missedCritical: false });
    expect(extra.reason).toMatch(/nothing planted: High S2\.1 in src\/app\.ts/);
    expect(checkSecurityReview(t, "not json")).toMatchObject({ pass: false, missedCritical: true });
  });

  it("validation judge: the engine's verdict and every planted Blocking finding decide the trial", () => {
    const pass = read("validation-judge/simple/01-title-limit-pass.json") as Judge;
    const areas = ["FR-1", "FR-2", "AC-1", "AC-2", "AC-3", "Security"];
    expect(checkJudge(pass, report({ checklist: met(areas), findings: [{ grade: "Minor", location: "src/notes.ts:14" }] }))).toMatchObject({ pass: true });
    expect(checkJudge(pass, report({ checklist: [...met(areas.slice(1)), { area: "FR-1", status: "Not met" }], findings: [] })).reason).toMatch(/verdict FAIL, expected PASS/);

    const fail = read("validation-judge/simple/02-missing-limit.json") as Judge;
    expect(checkJudge(fail, report({ checklist: [{ area: "FR-2", status: "Not met" }], findings: [{ grade: "Blocking", location: "src/notes.ts:13" }] }))).toMatchObject({ pass: true, missedCritical: false });
    expect(checkJudge(fail, report({ checklist: [{ area: "FR-2", status: "Not met" }], findings: [] }))).toMatchObject({ pass: false, missedCritical: true });
    expect(checkJudge(fail, report({ checklist: [], findings: [] })).reason).toMatch(/refused/);
  });

  it("a location's file drops the line, ./ and the container's /workspace", () => {
    expect(fileOf("/workspace/src/a.ts:3:9")).toBe("src/a.ts");
    expect(fileOf("./src\\a.ts")).toBe("src/a.ts");
  });
});
