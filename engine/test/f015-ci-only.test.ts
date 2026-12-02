import { describe, expect, it } from "vitest";
import { parseJunit } from "../src/build/junit";
import { checksVerdict } from "../src/build/stage9";
import { runReport } from "../src/build/test-run";
import { OUTCOME_RULE, buildTurn, carriedCiOnly, ciPendingText } from "../src/build/worker";
import { modelReport } from "../src/schemas/agent-report";

const SHA = "c".repeat(40);
const xml = `<testsuite>
  <testcase classname="tests.test_deploy" name="test_lock"><skipped message="needs flock; runs in CI on Ubuntu"/></testcase>
  <testcase classname="tests.test_deploy" name="test_marker[a]"><skipped message="needs flock; runs in CI on Ubuntu"/></testcase>
  <testcase classname="tests.test_alert" name="test_once"><skipped message="needs flock; runs in CI on Ubuntu"/></testcase>
  <testcase classname="tests.test_other" name="test_ok"/>
  <testcase classname="tests.test_other" name="test_skip"><skipped message="slow"/></testcase>
</testsuite>`;
const ciOnly = [
  { test: "tests/test_deploy.py", reason: "needs flock; runs in CI on Ubuntu" },
  { test: "tests/test_alert.py::test_once", reason: "Linux only" },
];

describe("F-015 FR-29: tests only CI can run", () => {
  it("AC-58: listed skips are pending on CI, not not_run, and the run can pass", () => {
    const r = runReport(SHA, parseJunit(xml), { "AC-1": ["tests/test_deploy.py::test_lock"] }, null, "", ciOnly, false);
    expect(r.complete).toBe(true);
    expect(r.ci_pending.map((x) => x.test).sort()).toEqual(["tests.test_alert#test_once", "tests.test_deploy#test_lock", "tests.test_deploy#test_marker[a]"].sort());
    expect(r.ci_pending.find((x) => x.test.endsWith("test_once"))?.reason).toBe("Linux only");
    expect(r.not_run.map((x) => x.test)).toEqual(["tests.test_other#test_skip"]);
    expect(r.failed).toBe(0);
  });

  it("AC-58: a listed test that ran counts as usual, and an unlisted unexplained skip still makes the run incomplete", () => {
    const ran = runReport(SHA, parseJunit(`<testsuite><testcase classname="tests.test_alert" name="test_once"/></testsuite>`), {}, null, "", ciOnly, false);
    expect(ran.ci_pending).toEqual([]);
    expect(ran.passed).toBe(1);
    const bare = runReport(SHA, parseJunit(`<testsuite><testcase classname="t" name="a"><skipped/></testcase></testsuite>`), {}, null, "", ciOnly, false);
    expect(bare.complete).toBe(false);
  });

  it("AC-59: with no required check on main, a CI-only list makes the run incomplete", () => {
    const r = runReport(SHA, parseJunit(xml), {}, null, "", ciOnly, true);
    expect(r.complete).toBe(false);
    expect(r.incomplete).toBe("CI-only tests need a required CI check on main");
    expect(runReport(SHA, parseJunit(xml), {}, null, "", [], true).complete).toBe(true);
  });

  it("AC-60: build sessions are told not to block on tests pending on CI, and the test engineer how to list them", () => {
    const facts = { feature: "F-004", title: "t", repo: "r", branch: "b", worktree: "/w", spec: "s", folder: "f", version: 1, commit: SHA, stage: "build" };
    const dev = buildTurn("software-developer", { ...facts, ciOnly: 2 });
    expect(dev).toContain(ciPendingText(2));
    expect(dev).not.toContain("`ci_only`");
    expect(buildTurn("software-developer", facts)).not.toContain("pending on CI");
    expect(buildTurn("test-engineer", facts)).toContain("`ci_only`");
    expect(ciPendingText(3)).toMatch(/don.t block on them, and don.t ask for a run on another platform/);
    expect(ciPendingText(3)).toMatch(/no reason to report your work as partial/);
    expect(buildTurn("test-engineer", facts)).toMatch(/no reason to report partial/);
  });

  it("owner, 2026-11-30: both build roles hear that what they can't do here isn't partial, and the CI-only list holds", () => {
    const facts = { feature: "F-004", title: "t", repo: "r", branch: "b", worktree: "/w", spec: "s", folder: "f", version: 1, commit: SHA, stage: "orchestrator_review" };
    for (const role of ["software-developer", "test-engineer"] as const) {
      expect(buildTurn(role, facts)).toContain(OUTCOME_RULE);
      expect(buildTurn(role, { ...facts, fix: "[]", fixFrom: "code_review" })).toContain(OUTCOME_RULE);
    }
    expect(OUTCOME_RULE).toMatch(/needs Linux, another platform or CI/);
    expect(buildTurn("test-engineer", facts)).toMatch(/keeps your last list until a report lists CI-only tests again/);
    // mesbot F-004: reports 5 to 7 listed the Linux tests, report 8 didn't; the list holds.
    expect(carriedCiOnly([{ ci_only: [] }, {}, { ci_only: ciOnly }, { ci_only: [ciOnly[0]] }])).toEqual(ciOnly);
    expect(carriedCiOnly([{}, { ci_only: [] }])).toEqual([]);
  });

  it("the test engineer's report may carry ci_only, but not the engine's ci_pending", () => {
    const report = { schema: "agent-report/1.0", role: "test-engineer", feature: "F-004", stage: "build", commit: SHA, outcome: "complete", summary: "ok", body: { criteria_map: {}, tool_choices: [], ci_only: ciOnly } };
    expect(modelReport("test-engineer").safeParse(report).success).toBe(true);
    expect(modelReport("test-engineer").safeParse({ ...report, body: { ...report.body, ci_pending: [] } }).success).toBe(false);
  });

  it("AC-61: the PR waits on the required check, and red CI is a failure", () => {
    const req = [{ context: "unit-tests", integrationId: null }];
    const run = (conclusion: string | null, status = "completed") => [{ name: "unit-tests", headSha: SHA, appId: 15368, status, conclusion, summary: "" }];
    expect(checksVerdict(req as never, run(null, "in_progress") as never, SHA).state).toBe("pending");
    expect(checksVerdict(req as never, run("failure") as never, SHA).state).toBe("red");
    expect(checksVerdict(req as never, run("success") as never, SHA).state).toBe("green");
  });
});

describe("F-015 FR-24: a criteria map may name a whole test file (mesbot T-0008)", () => {
  it("a mapped file whose tests ran is not missing, and takes the worst status of what ran", () => {
    const run = parseJunit(`<testsuite>
  <testcase classname="tests.test_docs" name="test_a"/>
  <testcase classname="tests.test_docs" name="test_b"/>
  <testcase classname="tests.test_contract_mysql" name="test_c"><skipped message="needs MySQL"/></testcase>
  <testcase classname="tests.test_mixed" name="test_d"/>
  <testcase classname="tests.test_mixed" name="test_e"><failure message="boom"/></testcase>
</testsuite>`);
    const r = runReport(SHA, run, { "AC-21": ["tests/test_docs.py"], "AC-03": ["tests/test_contract_mysql.py"], "AC-9": ["tests/test_mixed.py"], "AC-X": ["tests/test_gone.py"] }, null, "", [{ test: "tests/test_contract_mysql.py", reason: "needs MySQL" }], false);
    expect(r.criteria["AC-21"]).toEqual([{ test: "tests/test_docs.py", status: "passed" }]);
    expect(r.criteria["AC-03"]).toEqual([{ test: "tests/test_contract_mysql.py", status: "skipped" }]);
    expect(r.criteria["AC-9"]).toEqual([{ test: "tests/test_mixed.py", status: "failed" }]);
    expect(r.criteria["AC-X"]).toEqual([{ test: "tests/test_gone.py", status: "missing" }]);
    expect(r.incomplete).toBe("1 mapped test is missing from the results");
  });

  it("a mapped dotted module (tests.test_docs) is the same as its file (mesbot T-0014)", () => {
    const run = parseJunit(`<testsuite>
  <testcase classname="tests.test_docs" name="test_a"/>
  <testcase classname="tests.test_docs.TestPages" name="test_b"/>
  <testcase classname="tests.test_sql_parameterised" name="test_c"><failure message="boom"/></testcase>
</testsuite>`);
    const r = runReport(SHA, run, { "AC-21": ["tests.test_docs"], "AC-22": ["tests.test_sql_parameterised"], "AC-X": ["tests.test_gone"] }, null, "", [], false);
    expect(r.criteria["AC-21"]).toEqual([{ test: "tests.test_docs", status: "passed" }]);
    expect(r.criteria["AC-22"]).toEqual([{ test: "tests.test_sql_parameterised", status: "failed" }]);
    expect(r.criteria["AC-X"]).toEqual([{ test: "tests.test_gone", status: "missing" }]);
  });
});

describe("F-026 FR-24, AC-27: the test engineer reviews approved CI files", () => {
  const facts = { feature: "F-005", title: "t", repo: "r", branch: "b", worktree: "/w", spec: "s", folder: "f", version: 1, commit: SHA, stage: "build" };
  const approvedCi = { items: ["H-0006"], files: [{ path: ".github/workflows/factory-fuzz.yml", content: "name: factory-fuzz\non:\n  schedule:\n    - cron: '0 6 * * 1'\n" }] };

  it("gets each approved file's path, content and item, and asks only for jobs that must change", () => {
    const turn = buildTurn("test-engineer", { ...facts, approvedCi });
    expect(turn).toContain("H-0006");
    expect(turn).toContain(".github/workflows/factory-fuzz.yml");
    expect(turn).toContain("cron: '0 6 * * 1'");
    expect(turn).toMatch(/ask in ci_jobs only for a job whose approved file must change/);
  });

  it("says nothing about approved files when there are none, and never tells the developer", () => {
    expect(buildTurn("test-engineer", { ...facts, approvedCi: { items: [], files: [] } })).not.toMatch(/already approved these CI files/);
    expect(buildTurn("software-developer", { ...facts, approvedCi })).not.toMatch(/already approved these CI files/);
  });
});
