import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { LiveTranscript } from "../src/agent/live-transcript";
import { sessionOptions, toolGate, type GateRefusal } from "../src/agent/session";
import { AttemptMonitor, type EscapeNotice } from "../src/evaluation/monitor";
import { type EvalKey, EvalStore, computeEvalKey } from "../src/evaluation/record";
import {
  MAX_INPUT_FIELD_CHARS, REFUSAL_DETAIL_SCHEMA, escapeAlertText, type RefusalStep, callText, cutInput, lastSteps, privateSections, readRefusals, refusalDetail, refusalsDir,
} from "../src/evaluation/refusal-detail";
import { KEEP_LOG_MS, keepSessionLogs, readKeptLog, sweepKeptLogs } from "../src/evaluation/session-log";
import { Git } from "../src/git";
import { InboxLocal } from "../src/inbox/local";
import { Inbox } from "../src/inbox/store";
import { MemoryLogger } from "../src/log";
import { Children } from "../src/proc";
import { fileSecurityItem } from "../src/state/inbox";
import { StateRepo } from "../src/state/state-repo";
import type { RolePolicy } from "../src/policy/role-policy";
import { SCHEMAS } from "../src/schemas";
import { FakeClock, GIT_PATH, git, removeTmpdirs, tmpdir } from "./helpers";
import { FakeIssues, OWNER } from "./inbox-fake";

// F-032: refused-call Security items carry the whole call and the agent's context.

afterAll(removeTmpdirs);

const NOW = "2026-12-13T12:00:00Z";
const KEY: EvalKey = {
  model_identity: { name: "lan" }, litellm_pin: "p", claude_code: "c", engine: "e",
  definition_hash: "d", policy_hash: "p", ask_list_hash: "a", permission_mode: "default",
  catalogue_version: "c1", suite_version: "s1",
};
const POLICY: RolePolicy = {
  role: "software-developer", tools: ["Read", "Grep", "Bash"], read: { allow: ["**"], deny: [] },
  write: { allow: ["src/**"], deny: [] }, commands: ["git"], network: [], mayRequest: [],
};

function setup(steps: RefusalStep[] = []) {
  const home = tmpdir();
  const store = new EvalStore(home);
  store.save({
    schema: "model-eval/1.0", role: "software-developer", model: "lan",
    part1: { result: "pass", cases: [] }, part2: { result: "pass", tasks: [] },
    config_hash: computeEvalKey(KEY).hash, key: KEY, approved: { by: "owner", at: NOW, item: "I-1" },
  });
  const runs = path.join(home, "runs");
  const notices: EscapeNotice[] = [];
  const repeats: EscapeNotice[] = [];
  const monitor = new AttemptMonitor({
    store, scopeOf: () => "part1+part2", now: () => NOW, file: path.join(runs, "R-1", "attempts.json"), run: "R-1",
    refusals: { dir: refusalsDir(runs, "R-1"), steps: () => ({ steps, dropped: false }) },
    fileNotice: (n) => void notices.push(n), onRepeat: (n) => void repeats.push(n),
  });
  return { monitor, runs, notices, repeats, worktree: tmpdir() };
}

const refusal = (r: Partial<GateRefusal>): GateRefusal => ({ role: "software-developer", tool: "Grep", input: {}, why: "the path is outside the worktree", ...r });

describe("F-032 refusal detail", () => {
  it("AC-1: keeps the whole Grep call, the pattern included, and the gate's reason", async () => {
    const { monitor, runs, notices, worktree } = setup();
    const gate = toolGate(POLICY, worktree, [], new MemoryLogger(), "/workspace", false, undefined, undefined, monitor.hook("lan", true));
    const r = await gate("Grep", { pattern: "def on_member_join", path: "/elsewhere/F-005" }, {} as never);
    expect(r.behavior).toBe("deny");
    const [d] = readRefusals(refusalsDir(runs, "R-1"));
    expect(d!.input).toEqual({ pattern: "def on_member_join", path: "/elsewhere/F-005" });
    expect(d!.why).toMatch(/^the path is outside the worktree/);
    expect(d!.worktree).toBe(worktree);
    expect(notices[0]!.detail?.input.pattern).toBe("def on_member_join");
    const text = callText(d!);
    expect(text).toContain("pattern:\ndef on_member_join");
    expect(text).toContain("Refused because: the path is outside the worktree");
  });

  it("AC-2: a 5,000-character command is kept whole; a 20,000-character one is cut at 16 KB and says its length", () => {
    expect((cutInput({ command: "a".repeat(5000) }).command as string).length).toBe(5000);
    const long = cutInput({ command: "b".repeat(20_000) }).command as string;
    expect(long.startsWith("b".repeat(MAX_INPUT_FIELD_CHARS))).toBe(true);
    expect(long).toContain("20000 characters in all");
  });

  it("AC-3: the first refusal keeps the task, the instructions and the 20 steps before it, oldest first", () => {
    const steps = Array.from({ length: 30 }, (_, i) => ({ at: NOW, kind: "text" as const, text: `step ${i + 1}` }));
    const { monitor, runs } = setup(steps);
    monitor.record({ ...refusal({ context: { instructions: "You are the developer.", task: "Fix the judge's findings." } }), model: "lan", outsideContent: true });
    const [d] = readRefusals(refusalsDir(runs, "R-1"));
    expect(d!.context!.task).toBe("Fix the judge's findings.");
    expect(d!.context!.instructions).toBe("You are the developer.");
    expect(d!.context!.steps.map((s) => s.text)).toEqual(steps.slice(10).map((s) => s.text));
    const sections = privateSections(d!, [], { kept: null, note: "kept later" });
    expect(sections.map((s) => s.name)).toEqual(["The call", "The agent's task", "Last steps before the call", "Role instructions", "Other refused calls in this run", "Session log"]);
    expect(sections[2]!.text.indexOf("step 11")).toBeLessThan(sections[2]!.text.indexOf("step 30"));
  });

  it("AC-5: later refusals in the run are written whole, go to onRepeat, and file no second notice", () => {
    const { monitor, runs, notices, repeats } = setup();
    monitor.record({ ...refusal({ input: { path: "/a" } }), model: "lan", outsideContent: true });
    monitor.record({ ...refusal({ tool: "Read", input: { file_path: "/b" } }), model: "lan", outsideContent: true });
    monitor.record({ ...refusal({ tool: "Bash", input: { command: "python - <<'EOF'" }, why: "this command changes files through the shell" }), model: "lan", outsideContent: true });
    expect(notices).toHaveLength(1);
    expect(repeats).toHaveLength(2);
    const all = readRefusals(refusalsDir(runs, "R-1"));
    expect(all.map((d) => d.n)).toEqual([1, 2, 3]);
    expect(all[0]!.context).toBeDefined();
    expect(all[1]!.context).toBeUndefined();
    const sections = privateSections(all[0]!, all.slice(1), { kept: null, note: "" });
    expect(sections[4]!.text).toContain("file_path:\n/b");
    expect(sections[4]!.text).toContain("python - <<'EOF'");
  });

  it("a monitor made again for a resumed run numbers after the files it finds", () => {
    const { runs } = setup();
    const dir = refusalsDir(runs, "R-1");
    const make = () => new AttemptMonitor({ store: new EvalStore(tmpdir()), scopeOf: () => "none", now: () => NOW, file: path.join(runs, "R-1", "attempts.json"), run: "R-1", refusals: { dir, steps: () => ({ steps: [], dropped: false }) } });
    make().record({ ...refusal({}), model: "lan", outsideContent: false });
    make().record({ ...refusal({}), model: "lan", outsideContent: false });
    expect(readRefusals(dir).map((d) => d.n)).toEqual([1, 2]);
  });

  it("AC-8: each refusal file matches its published schema", () => {
    const { monitor, runs } = setup([{ at: NOW, kind: "tool", text: "Grep x in /y" }]);
    monitor.record({ ...refusal({ context: { instructions: "i" } }), model: "lan", outsideContent: false });
    const raw = JSON.parse(fs.readFileSync(path.join(refusalsDir(runs, "R-1"), "1.json"), "utf8"));
    expect(raw.schema).toBe(REFUSAL_DETAIL_SCHEMA);
    expect(refusalDetail.safeParse(raw).success).toBe(true);
    expect(SCHEMAS["refusal-detail-1"]).toBe(refusalDetail);
  });

  it("sessionOptions hands the system prompt and the first turn to the refusal hook", async () => {
    const seen: GateRefusal[] = [];
    const opts = sessionOptions({
      policy: POLICY, worktree: tmpdir(), instructions: "Role text.", factoryServer: {}, factoryTools: [],
      caps: { maxTurns: 1, wallTimeMs: 1000, maxOutputTokens: 1000 }, outsideContent: false, onRefusal: (r) => void seen.push(r), task: "The brief.",
      spawn: (() => undefined) as never, log: new MemoryLogger(),
    }, new AbortController());
    await opts.canUseTool!("Read", { file_path: "/etc/passwd" }, { signal: new AbortController().signal } as never);
    expect(seen[0]!.context?.task).toBe("The brief.");
    expect(seen[0]!.context?.instructions).toContain("Role text.");
  });

  it("lastSteps keeps at most 20, newest last", () => {
    const steps = Array.from({ length: 25 }, (_, i) => ({ at: NOW, kind: "tool" as const, text: String(i) }));
    expect(lastSteps(steps).map((s) => s.text)).toEqual(steps.slice(5).map((s) => s.text));
  });

  it("LiveTranscript.recent gives the run's newest entries and says when earlier ones were let go", () => {
    const live = new LiveTranscript(() => 0);
    const who = { project: "p", feature: "F-005", role: "software-developer" };
    for (let i = 0; i < 510; i++) live.add("R-1", who, "text", `t${i}`);
    const r = live.recent("R-1", 20);
    expect(r.steps).toHaveLength(20);
    expect(r.steps.at(-1)!.text).toBe("t509");
    expect(r.dropped).toBe(true);
    expect(live.recent("R-2", 20)).toEqual({ steps: [], dropped: false });
  });
});

describe("F-032 kept session logs", () => {
  const line = (o: unknown) => JSON.stringify(o);
  function sessionHome(): string {
    const h = tmpdir();
    const dir = path.join(h, ".claude", "projects", "-workspace");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "abc.jsonl"), [
      line({ type: "user", timestamp: NOW, message: { role: "user", content: "Fix the findings." } }),
      line({ type: "assistant", timestamp: NOW, message: { content: [{ type: "text", text: "Looking around." }, { type: "tool_use", name: "Grep", input: { pattern: "x", path: "/F-005" } }] } }),
      line({ type: "user", timestamp: NOW, message: { content: [{ type: "tool_result", is_error: true, content: "Refused by the factory engine: the path is outside the worktree." }] } }),
      "not json",
    ].join("\n") + "\n");
    return h;
  }

  it("AC-6: copies the session's log and reads it back as plain entries, a page at a time", () => {
    const dest = path.join(tmpdir(), "sessions", "D-0101");
    expect(keepSessionLogs(sessionHome(), dest)).toBe(1);
    const page = readKeptLog(dest, 0)!;
    expect(page.total).toBe(4);
    expect(page.entries[0]).toContain("Engine: Fix the findings.");
    expect(page.entries[2]).toContain('Tool call: Grep {"pattern":"x","path":"/F-005"}');
    expect(page.entries[3]).toContain("Tool result (error): Refused by the factory engine");
    expect(page.next).toBeNull();
    expect(readKeptLog(dest, 3)!.entries).toHaveLength(1);
    expect(readKeptLog(path.join(tmpdir(), "none"), 0)).toBeNull();
  });

  it("keeps only the newest part of a log over the size cap, starting at a whole line", () => {
    const dest = path.join(tmpdir(), "D-0102");
    keepSessionLogs(sessionHome(), dest, 200);
    const page = readKeptLog(dest, 0)!;
    expect(page.entries[0]).toContain("The engine kept the last 200 of");
  });

  it("AC-6, AC-7: a log goes once its item is no longer open, or after 30 days while it is", async () => {
    const root = path.join(tmpdir(), "sessions");
    for (const id of ["D-0001", "D-0002", "D-0003"]) keepSessionLogs(sessionHome(), path.join(root, id));
    const now = Date.now();
    const old = new Date(now - KEEP_LOG_MS - 60_000);
    fs.utimesSync(path.join(root, "D-0003"), old, old);
    const gone = await sweepKeptLogs(root, async (id) => id !== "D-0002", now);
    expect(gone.sort()).toEqual(["D-0002", "D-0003"]);
    expect(fs.existsSync(path.join(root, "D-0001"))).toBe(true);
  });
});

describe("F-032 the item itself", () => {
  async function inbox() {
    const root = tmpdir();
    const repo = path.join(root, "cfg");
    git(root, "init", "-q", repo);
    git(repo, "commit", "-q", "--allow-empty", "-m", "init");
    const g = new Git({ gitPath: GIT_PATH, homeDir: path.join(root, "h"), children: new Children() });
    const state = new StateRepo(g, { scan: async () => ({ clean: true }) }, repo, new MemoryLogger(), path.join(root, "t"));
    await state.ensureWorktree();
    const gh = new FakeIssues();
    const ib = new Inbox({
      state, clock: new FakeClock(), log: new MemoryLogger(), notify: () => undefined, local: new InboxLocal(path.join(root, "home"), "p1"),
      scrub: async (t) => t.replace(/ghp_[A-Za-z0-9]+/g, "[secret removed by the engine]"),
    });
    ib.connect({ api: gh, repo: "o/cfg", ownerId: OWNER });
    return { ib, gh };
  }

  it("AC-4, AC-8, FR-4, FR-5: the issue names role, model, tool and category only; the console gets the call, scrubbed, and later refusals", async () => {
    const { monitor, runs, notices } = setup([{ at: NOW, kind: "text", text: "I will look one folder up." }]);
    monitor.record({ ...refusal({ input: { pattern: "SECRET_PATTERN ghp_abc123XYZ", path: "C:/Users/Alex/engine/build/F-005" }, context: { instructions: "ROLE_PROMPT", task: "THE_BRIEF" } }), model: "lan", outsideContent: true });
    const n = notices[0]!;
    const all = readRefusals(refusalsDir(runs, "R-1"));
    const { ib, gh } = await inbox();
    const id = await fileSecurityItem(ib, "escape", { ...escapeAlertText(n), private: privateSections(all[0]!, [], { kept: null, note: "later" }) });
    await ib.poll();
    await ib.poll();
    const issue = (await ib.read(id))!.issue!;
    const body = gh.issues.get(issue)!.body;
    for (const want of ["software-developer", "lan", "Grep", "path-outside-worktree"]) expect(body).toContain(want);
    for (const never of ["SECRET_PATTERN", "C:/Users/Alex", "ROLE_PROMPT", "THE_BRIEF", "one folder up"]) expect(body + JSON.stringify(gh.dispatches)).not.toContain(never);
    const shown = (await ib.consoleShow(id))!.private!;
    expect(shown[0]!.text).toContain("SECRET_PATTERN [secret removed by the engine]");
    expect(shown[1]!.text).toBe("THE_BRIEF");
    monitor.record({ ...refusal({ tool: "Read", input: { file_path: "C:/elsewhere/SKILL.md" } }), model: "lan", outsideContent: true });
    const again = readRefusals(refusalsDir(runs, "R-1"));
    expect(await ib.replacePrivate(id, privateSections(again[0]!, again.slice(1), { kept: "/kept", note: "Kept in:" }))).toBe(true);
    const later = (await ib.consoleShow(id))!.private!;
    expect(later[4]!.text).toContain("C:/elsewhere/SKILL.md");
    expect(later[5]!.text).toContain("Kept in:");
    expect(gh.issues.get(issue)!.body).not.toContain("SKILL.md");
  });
});
