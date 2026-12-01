import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { type HostGate, toolGate } from "../src/agent/session";
import { CodeRepo, featureBranches } from "../src/build/code-repo";
import { buildMachine } from "../src/build/lifecycle";
import { decideTurn, folderDigest, reviewItem, whyOwner, writeDecideFolder, type DelegationFacts } from "../src/delegation/decide";
import { DENIED_PROGRAMS, OWNER_ONLY_PROGRAMS, classifyHeld } from "../src/delegation/held";
import { PauseStore } from "../src/delegation/pause";
import { DelegationTableError, FLAGS, checkTable, loadTable, lookup } from "../src/delegation/policy";
import { PrecedentSeal, commandPrecedent, contentHash, emptyPrecedents, matchingPrecedents, nextPrecedentId, parsePrecedents, precedentsContent, sourceKey, type Precedent } from "../src/delegation/precedents";
import { checkDecide } from "../src/delegation/report";
import { reworkPlan, reworkWords } from "../src/delegation/rework";
import { Git } from "../src/git";
import { InboxLocal } from "../src/inbox/local";
import { actionsFor, currentRevision, isRisky, itemChoices, stepOfChoice, type ItemInput } from "../src/inbox/model";
import { parseCommand } from "../src/inbox/commands";
import { renderLabels } from "../src/inbox/render";
import { Inbox } from "../src/inbox/store";
import { InterviewState } from "../src/interview/model";
import { MemoryLogger } from "../src/log";
import { ENGINE_WRITE_DENIES, SECRET_DENIES, type RolePolicy, effectiveRole } from "../src/policy/role-policy";
import { Children } from "../src/proc";
import { StateRepo } from "../src/state/state-repo";
import { analystReturnTurn } from "../src/st-review/flow";
import { FakeClock, GIT_PATH, git, removeTmpdirs, tmpdir } from "./helpers";
import { FakeIssues, OWNER } from "./inbox-fake";
import { policyDoc } from "./policy-fixture";

afterAll(removeTmpdirs);

const table = loadTable();
const SHA = "a".repeat(40);
const noFlags = Object.fromEntries(FLAGS.map((f) => [f, false])) as Record<(typeof FLAGS)[number], boolean>;
const report = (body: Record<string, unknown> = {}) => ({
  schema: "agent-report/1.0", role: "orchestrator", feature: "F-001", stage: "decide", commit: SHA, outcome: "complete", summary: "Chose A.",
  body: { gate: "decide", choice: "A", reasons: [{ text: "The spec's AC-3 needs the developer.", source: "spec section 4" }], agrees_with_recommendation: true, precedents: [], flags: noFlags, ...body },
});
const precedent = (o: Partial<Precedent> = {}): Precedent => ({
  id: "P-0001", item: "D-0003", source: "decision/builddecision", question: "Who fixes it?", orchestrator_option: "A: developer",
  owner_option_or_answer: "B: test engineer", at: "2026-11-29T00:00:00Z", ...o,
});

describe("F-027 policy table and floor (FR-1, FR-2, SR-1, SR-3)", () => {
  it("AC-3: the shipped table passes, and the engine refuses a table that delegates any floor item", () => {
    expect(table.version).toBeGreaterThanOrEqual(1);
    const floors: Array<Record<string, string>> = [
      { kind: "hygiene" }, { kind: "spec" }, { kind: "maturity" },
      { kind: "decision", effect_type: "pins" }, { kind: "decision", effect_type: "mcpapprove" }, { kind: "decision", effect_type: "ci_jobs" },
      { kind: "decision", effect_type: "st_review_risk" }, { kind: "decision", effect_type: "st_review_choice" }, { kind: "decision", effect_type: "automergehold" },
      { kind: "decision", effect_type: "hygiene_pr" }, { kind: "decision", effect_type: "spec_signoff" },
      { kind: "decision", category: "Security" }, { kind: "decision", effect_type: "builddecision", category: "Security" },
      { kind: "decision" },
    ];
    for (const match of floors) {
      const t = { ...table, sources: [{ match, who: "delegable", rework: "build" }, ...table.sources] };
      expect(() => checkTable(t), JSON.stringify(match)).toThrow(DelegationTableError);
    }
    expect(() => checkTable({ ...table, flags: { ...table.flags, credentials: "maybe" } })).toThrow(DelegationTableError);
    expect(() => checkTable({ ...table, schema: "decision-delegation/2.0" })).toThrow(DelegationTableError);
  });

  it("AC-3, SR-1: Security items stay with the owner whatever the table says, except a breach restart and a list (c) held command", () => {
    expect(lookup(table, { kind: "decision", category: "Security", effectType: "pins" }).who).toBe("owner");
    expect(lookup(table, { kind: "decision", category: "Security", effectType: "buildretry" }).who).toBe("owner");
    expect(lookup(table, { kind: "decision", category: "Security" }).who).toBe("owner");
    expect(lookup(table, { kind: "decision", category: "Security", effectType: "breach" })).toMatchObject({ who: "delegable", rework: "build" });
    expect(lookup(table, { kind: "decision", category: "Security", effectType: "ask", held: "orchestrator" })).toMatchObject({ who: "delegable", rework: "command" });
    expect(lookup(table, { kind: "decision", category: "Security", effectType: "ask", held: "owner" }).who).toBe("owner");
    expect(lookup(table, { kind: "decision", category: "Product", effectType: "builddecision" })).toMatchObject({ who: "delegable", rework: "build" });
    // F-015 FR-37 (owner, 2026-12-01): the judge's questions for the owner are never delegated, whatever a table says.
    expect(lookup(table, { kind: "decision", category: "Product", effectType: "judgecall" })).toMatchObject({ who: "owner", floor: "judgecall items are always the owner's" });
    expect(() => checkTable({ ...table, sources: [{ match: { kind: "decision", effect_type: "judgecall" }, who: "delegable", rework: "build" }, ...table.sources] })).toThrow(/floor item delegable/);
    expect(lookup(table, { kind: "decision", category: "Architecture" })).toMatchObject({ who: "delegable", rework: "spec" });
    expect(lookup(table, { kind: "decision", category: "Product", effectType: "automergehold" }).who).toBe("owner");
    expect(lookup(table, { kind: "decision", category: "Product", effectType: "something_new" }).who).toBe("owner");
    // FR-18: who fixes failing tests next is a build call.
    expect(lookup(table, { kind: "testing", effectType: "buildtesting" })).toMatchObject({ who: "delegable", rework: "build" });
    // AC-14 (FR-17): a build stop filed as Product is delegable; one kept as Security (secret found, MCP skip) isn't.
    expect(lookup(table, { kind: "decision", category: "Product", effectType: "buildstop" })).toMatchObject({ who: "delegable", rework: "build" });
    expect(lookup(table, { kind: "decision", category: "Security", effectType: "buildstop" }).who).toBe("owner");
  });
});

describe("F-027 who decides (FR-3, FR-7, FR-12, FR-14, SR-6, SR-7)", () => {
  const facts = (o: Partial<DelegationFacts> = {}): DelegationFacts => ({
    lookup: lookup(table, { kind: "decision", category: "Product", effectType: "builddecision" }), noDelegate: false,
    setting: "rapid-prototype", level: "rapid-prototype", paused: false, precedentsBroken: false,
    feature: { signedOff: true, cancelled: false }, earlierBreach: false, orchestrator: true, overBudget: false, ...o,
  });

  it("AC-1, AC-2: the orchestrator decides only when the setting covers the repo's level", () => {
    expect(whyOwner(facts(), "builddecision")).toBeNull();
    expect(whyOwner(facts({ level: "alpha" }), "builddecision")).toMatch(/doesn't cover/);
    expect(whyOwner(facts({ setting: null }), "builddecision")).toMatch(/doesn't cover/);
    expect(whyOwner(facts({ setting: "alpha", level: "rapid-prototype" }), "builddecision")).toBeNull();
  });

  it("FR-7, FR-12, FR-14, SR-6, SR-7: every other reason keeps the item with the owner", () => {
    expect(whyOwner(facts({ paused: true }), "builddecision")).toMatch(/paused/);
    expect(whyOwner(facts({ precedentsBroken: true }), "builddecision")).toMatch(/precedent/);
    expect(whyOwner(facts({ feature: { signedOff: false, cancelled: false } }), "builddecision")).toMatch(/signed off/);
    expect(whyOwner(facts({ feature: null }), "builddecision")).toMatch(/no feature/);
    expect(whyOwner(facts({ overBudget: true }), "builddecision")).toMatch(/agent time/);
    expect(whyOwner(facts({ orchestrator: false }), "builddecision")).toMatch(/orchestrator model/);
    expect(whyOwner(facts({ noDelegate: true }), "builddecision")).toMatch(/for the owner/);
    const breach = facts({ lookup: lookup(table, { kind: "decision", category: "Security", effectType: "breach" }) });
    expect(whyOwner(breach, "breach")).toBeNull();
    // AC-9: a second breach in the same feature is the owner's.
    expect(whyOwner({ ...breach, earlierBreach: true }, "breach")).toMatch(/second rules breach/);
    // FR-18: a Testing item is the orchestrator's unless it decided the feature's last one, which the owner let stand.
    const testing = facts({ lookup: lookup(table, { kind: "testing", effectType: "buildtesting" }) });
    expect(whyOwner(testing, "buildtesting")).toBeNull();
    expect(whyOwner({ ...testing, earlierTesting: true }, "buildtesting")).toMatch(/last Testing item/);
    expect(whyOwner(facts({ lookup: lookup(table, { kind: "decision", category: "Security" }) }), undefined)).toMatch(/Security/);
  });

  it("AC-11: a pause survives a restart until resumed, and a damaged pause file reads as paused", () => {
    const home = tmpdir();
    new PauseStore(home).set("acme", true, "2026-11-29T05:00:00Z");
    const again = new PauseStore(home);
    expect(again.paused("acme")).toBe(true);
    expect(again.paused("other")).toBe(false);
    again.set("acme", false, "2026-11-29T05:01:00Z");
    expect(new PauseStore(home).paused("acme")).toBe(false);
    fs.writeFileSync(path.join(home, "delegation-pause.json"), "{ not json");
    expect(new PauseStore(home).paused("acme")).toBe(true);
  });
});

describe("F-027 held commands (FR-13, FR-15)", () => {
  it("AC-10: the three lists, in code, with the strictest list winning", () => {
    expect(classifyHeld("git push origin main")?.list).toBe("denied");
    expect(classifyHeld("git -C x push")?.list).toBe("denied");
    expect(classifyHeld("railway up")?.list).toBe("denied");
    expect(classifyHeld("gam print users")?.list).toBe("denied");
    expect(classifyHeld("npm publish")?.list).toBe("denied");
    expect(classifyHeld("docker build . && git push")?.list).toBe("denied");
    expect(classifyHeld("gh pr create")?.list).toBe("denied");
    expect(classifyHeld("ssh host uptime")?.list).toBe("denied");
    expect(classifyHeld("aws s3 ls")?.list).toBe("denied");
    expect(classifyHeld("echo `whoami`")?.list).toBe("denied");
    expect(classifyHeld("docker build .")).toMatchObject({ list: "orchestrator", program: "docker", subcommand: "build" });
    expect(classifyHeld("git remote -v")).toMatchObject({ list: "orchestrator", program: "git", subcommand: "remote" });
    expect(classifyHeld("stripe charges list", ["stripe"])).toMatchObject({ list: "orchestrator", program: "stripe", subcommand: "charges" });
    expect(classifyHeld("npm test")).toBeNull();
    // The owner's lists, exactly (FR-13): widening or moving one needs his approval.
    expect([...DENIED_PROGRAMS].sort()).toEqual(["aws", "az", "bq", "doppler", "fly", "flyctl", "gam", "gcloud", "gh", "gsutil", "helm", "heroku", "kubectl", "netlify", "op", "pulumi", "railway", "ssh", "terraform", "vault", "vercel"]);
    expect(OWNER_ONLY_PROGRAMS).toEqual([]);
  });

  it("AC-10: the gate refuses a denied command with no item, and hands the rest over with their list", async () => {
    const wt = tmpdir();
    const asked: Array<{ cmd: string; list?: string }> = [];
    const host: HostGate = { ask: async (cmd, _m, _s, held) => (asked.push({ cmd, ...(held ? { list: held.list } : {}) }), false), askExtra: [] };
    const policy: RolePolicy = { role: "software-developer", tools: ["Read", "Bash"], read: { allow: ["**"], deny: [...SECRET_DENIES] }, write: { allow: [], deny: [] }, commands: [], network: [], mayRequest: [] };
    const gate = toolGate(policy, wt, [], new MemoryLogger(), wt, false, host);
    const sig = { signal: new AbortController().signal };
    for (const cmd of ["git push", "railway up", "gam info", "gh repo view", "ssh host uptime", "aws s3 ls"]) {
      const r = await gate("Bash", { command: cmd }, sig);
      expect(r.behavior).toBe("deny");
      expect((r as { message: string }).message).toMatch(/never run for an agent/);
    }
    expect(asked).toEqual([]);
    expect((await gate("Bash", { command: "echo `whoami`" }, sig)).behavior).toBe("deny");
    expect((await gate("Bash", { command: "docker build ." }, sig)).behavior).toBe("deny");
    expect(asked).toEqual([{ cmd: "docker build .", list: "orchestrator" }]);
  });

  it("AC-12: an overruled `docker push` denies the next one by code; another subcommand isn't matched", () => {
    const f = { ...emptyPrecedents(), precedents: [precedent({ source: "decision/ask", command: { program: "docker", subcommand: "push", role: "software-developer" } })] };
    expect(commandPrecedent(f, "docker push registry/app:1")?.id).toBe("P-0001");
    expect(commandPrecedent(f, "/usr/bin/docker --debug push x")?.id).toBe("P-0001");
    expect(commandPrecedent(f, "docker build .")).toBeNull();
  });
});

describe("F-027 the decide report (FR-4, FR-5, FR-16)", () => {
  const o = { options: ["A", "B", "C"], recommendation: "A", precedents: [] as Precedent[], flagsRoute: true };

  it("FR-5: a valid report naming one of the item's options passes", () => {
    const c = checkDecide(table, report(), o);
    expect(c.ok).toBe(true);
  });

  it("AC-4: a flag the table keeps for the owner, an option not in the item, or a schema failure applies nothing", () => {
    const flagged = checkDecide(table, report({ flags: { ...noFlags, new_dependency: true } }), o);
    expect(flagged).toMatchObject({ ok: false, flags: ["new_dependency"], security: true });
    expect(checkDecide(table, report({ flags: { ...noFlags, irreversible: true } }), o)).toMatchObject({ ok: false, security: false });
    expect(checkDecide(table, report({ choice: "D" }), o)).toMatchObject({ ok: false, why: expect.stringMatching(/isn't one of/) });
    expect(checkDecide(table, { ...report(), extra: 1 }, o)).toMatchObject({ ok: false, why: expect.stringMatching(/schema/) });
    expect(checkDecide(table, report({ agrees_with_recommendation: false }), o)).toMatchObject({ ok: false, why: expect.stringMatching(/without saying why/) });
    expect(checkDecide(table, report({ choice: "B" }), o)).toMatchObject({ ok: false, why: expect.stringMatching(/doesn't match/) });
    // SR-2: a report can't claim the owner chose; there is no field for it.
    expect(checkDecide(table, report({ owner_chose: "A" }), o).ok).toBe(false);
  });

  it("FR-13: a held command's flags are reported, never routed", () => {
    const c = checkDecide(table, report({ flags: { ...noFlags, credentials: true } }), { ...o, flagsRoute: false });
    expect(c).toMatchObject({ ok: true, flags: ["credentials"] });
  });

  it("AC-13: a report that leaves out a matching precedent fails; citing it passes; the decide input holds it", () => {
    const file = { ...emptyPrecedents(), precedents: [precedent(), precedent({ id: "P-0002", source: "decision/whatnext" })] };
    const matching = matchingPrecedents(file, sourceKey({ kind: "decision", effectType: "builddecision" }));
    expect(matching.map((p) => p.id)).toEqual(["P-0001"]);
    expect(checkDecide(table, report(), { ...o, precedents: matching })).toMatchObject({ ok: false, why: expect.stringMatching(/P-0001/) });
    expect(checkDecide(table, report({ precedents: [{ id: "P-0001", use: "set_aside", why: "That was the test engineer's fixture." }] }), { ...o, precedents: matching }).ok).toBe(true);
    const root = tmpdir();
    const files = writeDecideFolder(path.join(root, "d"), { item: { id: "D-0009" } as never, body: "the item", private: [], precedents: matching, earlier: [], sources: [], spec: null });
    expect(files).toContain("precedents.json");
    expect(JSON.parse(fs.readFileSync(path.join(root, "d", "precedents.json"), "utf8"))[0].id).toBe("P-0001");
    expect(decideTurn({ id: "D-0009", feature: "F-001", commit: SHA, root, files, options: ["A", "B"], precedents: matching, held: false })).toMatch(/P-0001/);
  });

  it("hands the session each build role's write rules, so work goes to a role that can do it", () => {
    const root = tmpdir();
    const roles = { "software-developer": { allow: ["*.py"], deny: ["tests/**", "pytest.ini"] }, "test-engineer": { allow: ["tests/**"], deny: [".github/**"] } };
    const files = writeDecideFolder(path.join(root, "d"), { item: { id: "D-0048" } as never, body: "x", private: [], precedents: [], earlier: [], sources: [], spec: null, roles });
    expect(files).toContain("roles.json");
    expect(JSON.parse(fs.readFileSync(path.join(root, "d", "roles.json"), "utf8"))).toEqual(roles);
    const turn = decideTurn({ id: "D-0048", feature: "F-005", commit: SHA, root, files, options: ["A", "B", "C", "D"], precedents: [], held: false });
    expect(turn).toMatch(/roles\.json lists the files/);
    expect(turn).toMatch(/CI-job work goes to the test engineer/);
    // A held command is about the command, not who works next.
    expect(decideTurn({ id: "D-0049", feature: "F-005", commit: SHA, root, files, options: ["A", "B"], precedents: [], held: true })).not.toMatch(/roles\.json lists/);
    // FR-18: a Testing item's steps are named as its options, without the owner's stop.
    const t = decideTurn({ id: "T-0004", feature: "F-005", commit: SHA, root, files, options: ["A", "B", "C"], precedents: [], held: false, steps: [{ id: "A", label: "Run the tests again" }, { id: "B", label: "Send the failures to the developer" }, { id: "C", label: "Send the failures to the test engineer" }] });
    expect(t).toMatch(/C = Send the failures to the test engineer/);
    expect(t).toMatch(/Stopping the feature is the owner's alone/);
  });

  it("SR-5: the folder digest changes when the session writes anything", () => {
    const root = path.join(tmpdir(), "d");
    writeDecideFolder(root, { item: { id: "D-0009" } as never, body: "x", private: [], precedents: [], earlier: [], sources: [{ ref: "runs/F-001/x.json", content: "{}" }], spec: { name: "docs/features/F-001.md", text: "spec" } });
    const before = folderDigest(root);
    expect(folderDigest(root)).toBe(before);
    fs.writeFileSync(path.join(root, "new.txt"), "x");
    expect(folderDigest(root)).not.toBe(before);
  });
});

describe("F-027 precedents file (FR-16, SR-6)", () => {
  it("writes and reads back, numbers ids, and seals its hash in the engine folder", () => {
    const f = { ...emptyPrecedents(), precedents: [precedent()] };
    const content = precedentsContent(f);
    expect(parsePrecedents(content)).toEqual(f);
    expect(nextPrecedentId(f)).toBe("P-0002");
    expect(() => parsePrecedents('{"schema":"decision-precedents/1.0","precedents":[{"id":"x"}]}')).toThrow();
    const seal = new PrecedentSeal(path.join(tmpdir(), "seal.json"));
    seal.set("acme", contentHash(content));
    expect(seal.get("acme")).toBe(contentHash(content));
    expect(seal.get("other")).toBeUndefined();
  });

  it("SR-6: every role's policy denies writes to the delegation files", () => {
    for (const role of ["orchestrator", "requirements-analyst", "software-developer", "test-engineer"]) {
      const p = effectiveRole(policyDoc(), role);
      for (const d of ENGINE_WRITE_DENIES) expect(p.write.deny).toContain(d);
    }
  });
});

describe("F-027 overrules (FR-9)", () => {
  const now = { exists: true, cancelled: false, merged: false, building: true };

  it("AC-5, AC-6: code works out the rework from the rule and where the feature is", () => {
    expect(reworkPlan("spec", now, false)).toEqual({ kind: "spec" });
    expect(reworkPlan("build", now, false)).toEqual({ kind: "build" });
    expect(reworkPlan("build", { ...now, merged: true }, false)).toEqual({ kind: "after_merge", revert: false });
    expect(reworkPlan("spec", { ...now, merged: true }, true)).toEqual({ kind: "after_merge", revert: true });
    expect(reworkPlan("build", { ...now, cancelled: true }, false)).toMatchObject({ kind: "record" });
    expect(reworkPlan("command", now, false)).toEqual({ kind: "command" });
    expect(reworkPlan("build", { ...now, building: false }, false)).toMatchObject({ kind: "record" });
    expect(reworkWords({ kind: "after_merge", revert: false }, "F-001")).toMatch(/new branch from main/);
    expect(reworkWords({ kind: "after_merge", revert: true }, "F-001")).toMatch(/reverted/);
    expect(reworkWords({ kind: "spec" }, "F-001")).toMatch(/sign it off again/);
  });

  it("FR-9: an overrule stops the build from any working state, and the owner's answer sends it on", () => {
    for (const actions of [["dependencies_merged"], ["dependencies_merged", "done", "done", "branches_merged"], ["dependencies_merged", "failed"]]) {
      const { machine } = buildMachine([...actions, "overruled"]);
      expect(machine.state()).toBe("blocked");
      expect(buildMachine([...actions, "overruled", "to_developer"]).machine.state()).toBe("fixing_product");
    }
    expect(buildMachine(["dependencies_merged", "done", "done", "branches_merged", "passed", "clean", "pass", "opened", "green", "owner_merged", "overruled"]).refused?.action).toBe("overruled");
  });

  it("AC-6: a rework after the merge builds on new branches; AC-5: a spec rework needs sign-off again", () => {
    expect(featureBranches("F-001", "feature/F-001-x")).toEqual({ feature: "feature/F-001-x", dev: "feature/F-001/dev", test: "feature/F-001/test" });
    expect(featureBranches("F-001", "feature/F-001-x", 2)).toEqual({ feature: "feature/F-001-x-rework-2", dev: "feature/F-001/rework-2/dev", test: "feature/F-001/rework-2/test" });
    const s = new InterviewState();
    const at = "2026-11-29T00:00:00Z";
    s.apply({ type: "spec_signed_off", item: "S-0001", commit: SHA, version: 3, at } as never);
    s.apply({ type: "build", action: "dependencies_merged", at } as never);
    s.apply({ type: "build_rework", cycle: 1, item: "D-0004", rework: { item: "D-0004", answer: "B" }, at } as never);
    expect(s.build).toMatchObject({ actions: [], events: [], cycle: 1, rework: { item: "D-0004", answer: "B" } });
    expect(s.readiness.signedOff).not.toBeNull();
    s.apply({ type: "build_rework", cycle: 1, respec: true, item: "D-0005", at } as never);
    expect(s.readiness.signedOff).toBeNull();
    expect(s.build.rework).toBeUndefined();
    expect(analystReturnTurn("F-001", "docs/features/F-001.md", [{ why: "review_overruled", item: "D-0005", label: "Use Postgres" }])).toMatch(/overruled a decision the orchestrator made/);
    // F-015 FR-35: a spec sent back from a Testing item carries the item as data, and the analyst is told to read it first.
    const back = analystReturnTurn("F-005", "docs/features/F-005.md", [{ why: "owner_note", item: "T-0005", note: "sent back", evidence: "## Actual\n\n19 failed in tests/test_ci_workflow.py" }]);
    expect(back).toMatch(/Read it before you ask anything/);
    expect(back).toMatch(/factory-<job>\.yml/);
    expect(back).toContain("19 failed in tests/test_ci_workflow.py");
  });

  it("AC-6: a revert is engine code: one commit on a new branch from main that undoes the merge", async () => {
    const root = tmpdir();
    const src = path.join(root, "src");
    fs.mkdirSync(src);
    git(src, "init", "-q", "-b", "main");
    fs.writeFileSync(path.join(src, "a.txt"), "one\n");
    git(src, "add", "-A");
    git(src, "commit", "-qm", "init");
    git(src, "checkout", "-qb", "feature");
    fs.writeFileSync(path.join(src, "a.txt"), "two\n");
    git(src, "commit", "-qam", "change");
    git(src, "checkout", "-q", "main");
    git(src, "merge", "-q", "--no-ff", "-m", "merge feature", "feature");
    const merge = git(src, "rev-parse", "HEAD").trim();
    const g = new Git({ gitPath: GIT_PATH, homeDir: path.join(root, "h"), children: new Children() });
    const repo = new CodeRepo(g, path.join(root, "repo"), { url: src, base: "https://github.com" });
    await repo.init();
    await repo.fetchMain("token");
    const identity = { name: "Owner", email: "owner@example.com" };
    const sha = await repo.revertOnMain("revert/F-001-D-0004", merge, path.join(root, "wt"), identity as never, "Revert F-001");
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    expect(git(repo.localDir, "show", `${sha}:a.txt`).trim()).toBe("one");
    expect(git(repo.localDir, "rev-parse", `${sha}^`).trim()).toBe(merge);
  });
});

describe("F-027 reviews in the inbox (FR-6, FR-8, FR-10, FR-11)", () => {
  const item = (o: Partial<ItemInput> = {}): ItemInput => ({
    kind: "decision", title: "F-001: the judge needs a human review", category: "Product", priority: "high", blocking: true, created_by: "engine", feature: "F-001",
    options: [{ id: "A", label: "Send it to the developer" }, { id: "B", label: "Send it to the test engineer" }, { id: "C", label: "Open the pull request" }],
    recommendation: "A", effect: { type: "builddecision", feature: "F-001" },
    sections: { Context: [{ engine: "The judge returned NEEDS HUMAN REVIEW." }] }, ...o,
  });
  let inbox: Inbox;
  let gh: FakeIssues;
  let filed: string[];

  beforeEach(async () => {
    const root = tmpdir();
    const repo = path.join(root, "cfg");
    git(root, "init", "-q", repo);
    git(repo, "commit", "-q", "--allow-empty", "-m", "init");
    const g = new Git({ gitPath: GIT_PATH, homeDir: path.join(root, "h"), children: new Children() });
    const state = new StateRepo(g, { scan: async () => ({ clean: true }) }, repo, new MemoryLogger(), path.join(root, "t"));
    await state.ensureWorktree();
    gh = new FakeIssues();
    filed = [];
    let seed = 0;
    inbox = new Inbox({
      state, clock: new FakeClock(), log: new MemoryLogger(), notify: () => undefined, local: new InboxLocal(path.join(root, "home"), "p1"),
      random: (n) => Buffer.from(Array.from({ length: n }, () => seed++)),
      onFiled: (id) => filed.push(id),
      review: { reworkWords: () => "the feature goes back to the stage that decision sent it from", canRevert: () => false },
    });
    inbox.connect({ api: gh, repo: "o/cfg", ownerId: OWNER });
  });

  const decide = async (id: string, priv: Array<{ name: string; text: string }> = []) => {
    const r = (await inbox.read(id))!;
    const review = reviewItem(r, {
      option: "B", body: { gate: "decide", choice: "B", reasons: [{ text: "The failing case is in the test fixture.", source: "runs/F-001/validation/validation-judge-1.json" }], agrees_with_recommendation: false, disagreement: "The developer's code matches the spec.", precedents: [], flags: noFlags },
      why: "", reportRef: "runs/F-001/decide/orchestrator-1.json", redo: "the feature goes back", private: priv, flags: [], original: "The item as filed.",
    });
    return inbox.decide(id, { option: "B", reportSha: "f".repeat(64), policyVersion: table.version, rule: 0, review });
  };

  const decideAs = async (id: string, option: "A" | "B" | "C") => {
    const r = (await inbox.read(id))!;
    const review = reviewItem(r, {
      option, body: { gate: "decide", choice: option, reasons: [{ text: `Choice ${option} for ${id}.`, source: "item.md" }], agrees_with_recommendation: option === "A", precedents: [], flags: noFlags, ...(option === "A" ? {} : { disagreement: "No." }) },
      why: "", reportRef: "runs/F-001/decide/orchestrator-1.json", redo: "the feature goes back", private: [], flags: [],
    });
    return inbox.decide(id, { option, reportSha: "f".repeat(64), policyVersion: table.version, rule: 0, review });
  };

  it("AC-16, FR-19 (a): a repeat of an open review's choice folds into it; agreeing the review closes both; another choice opens its own review", async () => {
    const one = await inbox.file(item());
    await inbox.poll();
    await inbox.poll();
    await decideAs(one, "B");
    const two = await inbox.file(item());
    await inbox.poll();
    await inbox.poll();
    await decideAs(two, "B");
    const second = (await inbox.read(two))!;
    expect(second).toMatchObject({ status: "decided", folded_into: one });
    expect(second.history.map((h) => h.action)).toContain("folded");
    expect(gh.issues.get(second.issue!)!.state).toBe("closed");
    const first = (await inbox.read(one))!;
    expect(first.title).toMatch(/ \(×2\)$/);
    const shown = (await inbox.consoleShow(one))!;
    expect(shown.body).toContain(`${one}, decided`);
    expect(shown.body).toContain(`${two}, decided`);
    expect(shown.body).toContain(`Choice B for ${two}.`);
    expect((await inbox.consoleList()).map((r) => r.id)).toEqual([one]);
    expect((await inbox.openReviews()).map((r) => r.id)).toEqual([one]);
    // The folded item's choice is still carried out like any decision.
    expect((await inbox.pendingEffects()).map((x) => x.record.id).sort()).toEqual([one, two].sort());

    const three = await inbox.file(item());
    await decideAs(three, "C");
    expect((await inbox.read(three))!.folded_into).toBeUndefined();
    expect((await inbox.openReviews()).map((r) => r.id).sort()).toEqual([one, three].sort());

    await inbox.consoleAnswer({ id: one, rev: currentRevision(first).rev, action: "agree", session: 1, signedIn: false });
    await inbox.closeFolded(one);
    expect((await inbox.read(two))!.status).toBe("closed");
    expect((await inbox.openReviews()).map((r) => r.id)).toEqual([three]);
  });

  it("AC-16, FR-19 (b): alike open reviews from before folding each offer Agree with all, which agrees them and no other", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) ids.push(await inbox.file(item()));
    // As filed before FR-19: three alike reviews, each open on its own, and one with another choice.
    for (const id of ids.slice(0, 3)) {
      await decideAs(id, "B");
      const r = (await inbox.read(id))!;
      if (r.folded_into) {
        delete r.folded_into;
        r.history = r.history.filter((h) => h.action !== "folded");
        await (inbox as unknown as { write(r: unknown, m: string): Promise<void> }).write(r, "as before FR-19");
      }
    }
    await decideAs(ids[3]!, "C");
    const shown = (await inbox.consoleShow(ids[0]!))!;
    expect(shown.actions.map((a) => a.action)).toContain("agree_all:3");
    expect(shown.actions.find((a) => a.action === "agree_all:3")!.label).toBe("Agree with all 3 like this");
    await inbox.consoleAnswer({ id: ids[0]!, rev: shown.rev, action: "agree_all:3", session: 1, signedIn: false });
    for (const id of ids.slice(0, 3)) expect((await inbox.read(id))!.history.some((h) => h.by === "owner" && h.action === "review_agreed")).toBe(true);
    expect((await inbox.read(ids[3]!))!.status).toBe("decided");
    expect((await inbox.consoleShow(ids[3]!))!.actions.map((a) => a.action)).not.toContain("agree_all:1");
  });

  it("FR-4: each filed item is handed to the engine once it is committed", async () => {
    const id = await inbox.file(item());
    expect(filed).toEqual([id]);
  });

  it("AC-1, AC-8, FR-6, FR-11: an applied decision becomes a non-blocking Review with its audit trail, and is never the owner's approval", async () => {
    const id = await inbox.file(item());
    const rec = (await decide(id))!;
    expect(rec.entry).toMatchObject({ by: "engine", action: "decided", option: "B", report_sha256: "f".repeat(64) });
    const r = (await inbox.read(id))!;
    expect(r).toMatchObject({ status: "decided", decided_by: "orchestrator", blocking: false });
    expect(r.history.map((h) => h.action)).toEqual(["filed", "delegated", "decided", "revised"]);
    expect(r.history[1]).toMatchObject({ policy_version: table.version, rule: 0 });
    expect(r.history.some((h) => h.by === "owner")).toBe(false);
    expect(renderLabels(r)).toContain("factory-review");
    // The decided entry is carried out like an owner's answer (FR-6), so the feature goes on without waiting.
    expect((await inbox.pendingEffects()).map((p) => p.entry.action)).toEqual(["decided"]);
    expect(inbox.waitingOn("F-001")).toEqual([]);
    expect(actionsFor({ kind: "decision", options: r.options!, status: "decided", decided: "B" })).toEqual(["agree", "overrule:A", "overrule:C", "detail", "later"]);
  });

  it("AC-8: with private detail, the issue shows no reasons or detail; the console shows both", async () => {
    const id = await inbox.file(item({ private: [{ name: "Command", text: "docker push registry.example.com/secret-app" }] }));
    await decide(id, [{ name: "Command", text: "docker push registry.example.com/secret-app" }]);
    await inbox.poll();
    await inbox.poll();
    const issue = (await inbox.read(id))!.issue!;
    const body = gh.issues.get(issue)!.body;
    expect(body).not.toMatch(/secret-app/);
    expect(body).not.toMatch(/test fixture/);
    const shown = (await inbox.consoleShow(id))!;
    expect(shown.private!.map((x) => x.name)).toEqual(["Command", "The orchestrator's reasons"]);
    expect(shown.actions.map((a) => a.action)).toEqual(["agree", "overrule:A", "overrule:C", "overrule", "detail", "later"]);
  });

  it("section 6: an owner who answered first wins, and the orchestrator's choice is discarded", async () => {
    const id = await inbox.file(item());
    await inbox.consoleAnswer({ id, rev: 1, action: "choose:A", session: 1, signedIn: false });
    expect(await decide(id)).toBeNull();
    expect((await inbox.read(id))!.status).not.toBe("decided");
  });

  it("FR-8, FR-11: /agree closes the Review; /overrule asks for the confirm code first", async () => {
    const id = await inbox.file(item());
    await inbox.poll();
    await inbox.poll();
    await decide(id);
    await inbox.poll();
    const issue = (await inbox.read(id))!.issue!;
    gh.say(issue, "/agree");
    const got = await inbox.poll();
    expect(got.map((g) => g.entry.action)).toEqual(["review_agreed"]);
    expect((await inbox.read(id))!.status).toBe("approved");
    expect(isRisky({ kind: "decision", category: "Product" }, "overrule:A")).toBe(true);
    expect(parseCommand("/overrule C\nThe PR is what I want.")).toEqual({ kind: "action", action: "overrule:C", note: "The PR is what I want." });
  });

  it("FR-9, FR-11: a console overrule needs its confirmation and records from and to", async () => {
    const id = await inbox.file(item());
    await decide(id);
    const rev = (await inbox.read(id))!.revisions.at(-1)!.rev;
    expect(await inbox.consoleAnswer({ id, rev, action: "overrule", session: 1, signedIn: false })).toEqual({ refused: "not allowed" });
    const c = await inbox.consoleAnswer({ id, rev, action: "overrule:C", note: "Ship it.", session: 1, signedIn: false });
    expect("confirm" in c).toBe(true);
    expect((await inbox.read(id))!.status).toBe("decided");
    const done = await inbox.consoleConfirm({ id, rev, code: (c as { confirm: { code: string } }).confirm.code, session: 1, signedIn: false });
    expect("recorded" in done && done.recorded.entry).toMatchObject({ by: "owner", action: "overruled", option: "C", from: "B", to: "C", note: "Ship it." });
  });

  it("FR-18: a Testing item's steps become options; the orchestrator's choice and an overrule each name a step", async () => {
    const steps = ["Run the tests again", "Send the failures to the developer", "Send the failures to the test engineer", "Stop the feature"];
    const id = await inbox.file({
      kind: "testing", title: "F-001: tests need you", priority: "high", blocking: true, created_by: "engine", feature: "F-001",
      steps, effect: { type: "buildtesting", feature: "F-001" }, sections: {},
    });
    expect(filed).toEqual([id]);
    const r = (await inbox.read(id))!;
    expect(itemChoices(r).map((x) => `${x.id} ${x.label}`)).toEqual(steps.map((x, i) => `${"ABCD"[i]} ${x}`));
    const review = reviewItem(r, {
      option: "C", body: { gate: "decide", choice: "C", reasons: [{ text: "Only the test engineer may write the CI workflow tests.", source: "roles.json" }], agrees_with_recommendation: true, precedents: [], flags: noFlags },
      why: "", reportRef: "runs/F-001/decide/orchestrator-1.json", redo: "the build stops and goes on as you choose", private: [], flags: [],
    });
    expect(review).toMatchObject({ kind: "decision", category: "Product", recommendation: "C" });
    const rec = (await inbox.decide(id, { option: "C", reportSha: "f".repeat(64), policyVersion: table.version, rule: 0, review }))!;
    expect(stepOfChoice(rec.entry.option)).toBe(3);
    const after = (await inbox.read(id))!;
    expect(after).toMatchObject({ status: "decided", blocking: false });
    expect(after.options!.map((x) => x.id)).toEqual(["A", "B", "C", "D"]);
    const rev = after.revisions.at(-1)!.rev;
    const c = await inbox.consoleAnswer({ id, rev, action: "overrule:B", session: 1, signedIn: false });
    const done = await inbox.consoleConfirm({ id, rev, code: (c as { confirm: { code: string } }).confirm.code, session: 1, signedIn: false });
    expect("recorded" in done && done.recorded.entry).toMatchObject({ action: "overruled", from: "C", to: "B" });
    expect(stepOfChoice("B")).toBe(2);
    // F-015 FR-35: with the spec step there are five; a decision holds four, so stopping stays the owner's own answer.
    expect(itemChoices({ steps: [...steps.slice(0, 3), "Send the spec back to the requirements analyst", "Stop the feature"] }).map((x) => x.label))
      .toEqual([...steps.slice(0, 3), "Send the spec back to the requirements analyst"]);
    expect(stepOfChoice(undefined)).toBeUndefined();
  });

  it("AC-7, FR-10: a promotion can't be approved while a Review is open", async () => {
    const id = await inbox.file(item());
    await decide(id);
    const m = await inbox.file({ kind: "maturity", title: "Promote to alpha", priority: "high", blocking: false, created_by: "engine", sections: {} });
    expect(await inbox.consoleAnswer({ id: m, rev: 1, action: "approve", session: 1, signedIn: false })).toEqual({ refused: "reviews open" });
    const rev = (await inbox.read(id))!.revisions.at(-1)!.rev;
    await inbox.consoleAnswer({ id, rev, action: "agree", session: 1, signedIn: false });
    expect("confirm" in (await inbox.consoleAnswer({ id: m, rev: 1, action: "approve", session: 1, signedIn: false }))).toBe(true);
  });

  it("FR-10: Later and Ask for more detail leave the Review open", async () => {
    const id = await inbox.file(item());
    await decide(id);
    const rev = (await inbox.read(id))!.revisions.at(-1)!.rev;
    await inbox.consoleAnswer({ id, rev, action: "later", session: 1, signedIn: false });
    expect((await inbox.read(id))!.status).toBe("decided");
    await inbox.consoleAnswer({ id, rev, action: "detail", session: 1, signedIn: false });
    expect((await inbox.read(id))!.status).toBe("decided");
    expect((await inbox.openReviews()).map((r) => r.id)).toEqual([id]);
  });

  it("FR-5: an item a security flag kept for the owner moves to the Security category", async () => {
    const id = await inbox.file(item());
    await inbox.recategorize(id, "Security");
    expect((await inbox.read(id))!.category).toBe("Security");
  });
});
