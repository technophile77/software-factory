// F-015 FR-38: open Architecture decisions the build needs are asked before any agent runs, and the answers reach the build roles.
import { buildSync } from "esbuild";
import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { AgentRuntime } from "../src/agent/runtime";
import type { AgentSdk, SdkMessage } from "../src/agent/sdk";
import type { DockerCli } from "../src/docker/cli";
import { buildDecisions, buildDecisionsCheck } from "../src/readiness/checks";
import { FakeDocker } from "./fakes";
import { GitHttp } from "./git-http";
import { FACTORY_TOKEN, addProjectFile, git, tmpdir } from "./helpers";
import { FakeIssues } from "./inbox-fake";
import { type Script, boot, interview, scriptedSdk, spec, stageOf, world } from "./agents-harness";
import { act, analyst, items, orchestrator, pollUntil, reviewer, start } from "./signoff-flow";
import type { PullsApi } from "../src/build/pulls";

const table = (rows: string[]) => [
  "## 7. Dependencies", "None.", "",
  "### Decisions the build needs", "| Id | Decision | Options | Status |", "|---|---|---|---|", ...rows, "",
].join("\n");

const withTable = (text: string, rows: string[]) => text.replace("## 7. Dependencies\nNone.\n", `${table(rows)}\n`);

describe("F-015 FR-38: the decisions table", () => {
  it("AC-72: an Open row passes the gate; a row the engine can't read fails it, naming the row", () => {
    const ok = withTable(spec("F-001", 3), ["| AD-1 | Language and runtime | Python 3.12; Node 22 | Open |", "| AD-2 | Package manager | npm; pnpm | Decided: npm |"]);
    expect(buildDecisions(ok)).toEqual([
      { id: "AD-1", decision: "Language and runtime", options: ["Python 3.12", "Node 22"], open: true },
      { id: "AD-2", decision: "Package manager", options: ["npm", "pnpm"], open: false },
    ]);
    expect(buildDecisionsCheck(ok)).toMatchObject({ name: "build_decisions_table", passed: true });
    expect(buildDecisionsCheck(spec("F-001", 3)).passed).toBe(true);

    const bad = buildDecisionsCheck(withTable(spec("F-001", 3), [
      "| AD-1 | Language | Python | Open |",
      "| AD-2 |  | a; b | Open |",
      "| AD-3 | Store | a; b | Maybe |",
      "| AD-4 | Queue | a; b; c; d | Open |",
    ]));
    expect(bad.passed).toBe(false);
    expect(bad.evidence).toContain("AD-1 has fewer than two Options");
    expect(bad.evidence).toContain("AD-2 has no Decision");
    expect(bad.evidence).toContain("AD-3's Status isn't");
    expect(bad.evidence).toContain("AD-4 has more than 3 Options");
  });
});

let proxyJs = "";
const servers: GitHttp[] = [];
beforeAll(() => {
  proxyJs = path.join(tmpdir(), "proxy.js");
  buildSync({ entryPoints: [path.join(__dirname, "..", "src", "proxy", "main.ts")], bundle: true, platform: "node", format: "cjs", target: "node22", outfile: proxyJs, logLevel: "silent" });
});
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
});

const onPc = (d: FakeDocker, sdk: AgentSdk): AgentRuntime => ({
  docker: d as unknown as DockerCli, sdk: async () => sdk, dockerDir: path.join(__dirname, "..", "docker"), proxyScript: proxyJs, platform: process.platform,
  host: { node: process.execPath, claude: async () => "/opt/claude" },
});

async function serve(w: ReturnType<typeof world>): Promise<void> {
  const root = path.join(w.root, "remote");
  const bare = (name: string) => path.join(root, "example-org", `${name}.git`);
  fs.mkdirSync(path.join(root, "example-org"), { recursive: true });
  git(w.root, "init", "-q", "--bare", "-b", "main", bare("acme-config"));
  git(w.config, "push", "-q", bare("acme-config"), "main");
  const src = path.join(w.root, "acme-web-src");
  fs.mkdirSync(src);
  git(src, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(src, "README.md"), "acme web\n");
  git(src, "add", "-A");
  git(src, "commit", "-qm", "init");
  git(w.root, "clone", "-q", "--bare", src, bare("acme-web"));
  const srv = await new GitHttp(root, FACTORY_TOKEN).start();
  servers.push(srv);
  git(w.config, "remote", "set-url", "origin", `${srv.base}/example-org/acme-config`);
  w.github.webBase = srv.base;
  addProjectFile(w.master, "acme", w.config, `${srv.base}/example-org/acme-config`);
}

const ROWS = [
  "| AD-1 | Language and runtime | Python 3.12; Node 22 | Open |",
  "| AD-2 | Where the CSV is written | Standard output; A file named by the caller | Open |",
  "| AD-3 | Package manager | npm; pnpm | Decided: npm |",
];

/** A feature whose signed-off spec leaves AD-1 and AD-2 open, with the signing-off engine stopped. */
async function signedOff(manifest?: (yaml: string) => string) {
  const w = world({}, { orchestrator: true, build: true });
  if (manifest) {
    fs.writeFileSync(path.join(w.config, "factory-project.yaml"), manifest(fs.readFileSync(path.join(w.config, "factory-project.yaml"), "utf8")));
    git(w.config, "commit", "-qam", "delegation");
  }
  await serve(w);
  const d = new FakeDocker();
  const id = { value: "" };
  const gh = new FakeIssues();
  const opened = { issueOpen: async () => true } as unknown as PullsApi;
  const first = await start(w, d, { analyst: analyst(w, () => id.value, undefined, (f) => withTable(spec(f, 3), ROWS)), reviewer: reviewer(d, () => id.value), orchestrator: orchestrator(d, () => id.value) }, gh, undefined, { pulls: () => opened });
  await interview(w, first.e, first.c, () => id.value, (f) => (id.value = f));
  await pollUntil(w, "the sign-off issue", () => items(w).some((i) => i.record.kind === "spec") && gh.issues.size === 1);
  await act(w, gh, 1, "approve");
  await pollUntil(w, "build_and_test_prep", () => stageOf(first.e, id.value) === "build_and_test_prep");
  first.c.close();
  await first.e.stop();
  return { w, d, gh, feature: id.value };
}

/** A role that keeps its first turn and stops without a report, so the build stops right after it. */
function firstTurnOnly(seen: string[]) {
  return async function* (sc: Script, n: number): AsyncGenerator<SdkMessage> {
    seen.push((await sc.next())!);
    yield { type: "result", subtype: "success", session_id: `dev-${n}`, num_turns: 1 } as SdkMessage;
  };
}

const archItems = (w: ReturnType<typeof world>) => items(w).filter((i) => i.record.effect?.type === "archopen");

describe("F-015 FR-38: open Architecture decisions before the build", () => {
  it("AC-70, AC-71: one item per Open row, no agent until both are answered, none filed again after a restart, and the developer gets the answers", async () => {
    const { w, d, gh, feature } = await signedOff();
    const dev: string[] = [];
    const first = scriptedSdk({ analyst: async function* () {}, reviewer: async function* () {}, developer: firstTurnOnly(dev), tester: async function* () {} });
    const one = await boot(w, onPc(d, first.sdk), { issues: () => gh });
    await pollUntil(w, "the two decision items", () => archItems(w).length === 2 && archItems(w).every((i) => i.record.issue !== undefined), 30);
    const [ad1, ad2] = archItems(w).sort((a, b) => String(a.record.effect.row).localeCompare(String(b.record.effect.row)));
    expect(ad1!.record).toMatchObject({
      kind: "decision", category: "Architecture", feature, recommendation: "A",
      options: [{ id: "A", label: "Python 3.12" }, { id: "B", label: "Node 22" }, { id: "C", label: "Send the spec back to the requirements analyst" }],
      effect: { type: "archopen", feature, row: "AD-1", decision: "Language and runtime" },
    });
    expect(ad2!.record.effect).toMatchObject({ row: "AD-2" });
    expect(one.e.feature("acme", feature)!.state.build.actions).toEqual([]);
    expect(first.count.developer ?? 0).toBe(0);

    // One answer, then a restart: nothing is filed again, and the build still waits.
    await act(w, gh, ad1!.record.issue, "choose:B", false);
    await pollUntil(w, "AD-1 answered", () => one.e.feature("acme", feature)!.state.archDecisions.get("AD-1")?.choice === "Node 22", 30);
    await one.e.stop();
    const two = await boot(w, onPc(d, first.sdk), { issues: () => gh });
    await w.clock.advance(60_000);
    await new Promise((r) => setTimeout(r, 300));
    expect(archItems(w)).toHaveLength(2);
    expect(first.count.developer ?? 0).toBe(0);

    await act(w, gh, ad2!.record.issue, "choose:A", false);
    await pollUntil(w, "the developer's first turn", () => dev.length === 1, 30);
    expect(archItems(w)).toHaveLength(2);
    expect(dev[0]).toContain("Architecture decisions made for this feature before the build (F-015 FR-38)");
    expect(dev[0]).toContain(JSON.stringify({ row: "AD-1", decision: "Language and runtime", choice: "Node 22", item: ad1!.id }));
    expect(dev[0]).toContain(JSON.stringify({ row: "AD-2", decision: "Where the CSV is written", choice: "Standard output", item: ad2!.id }));
    expect(two.e.feature("acme", feature)!.state.build.actions[0]).toBe("dependencies_merged");
  }, 150_000);

  it("AC-73: sending the spec back returns the feature to the interview", async () => {
    const { w, d, gh, feature } = await signedOff();
    const s = scriptedSdk({ analyst: async function* () {}, reviewer: async function* () {}, developer: firstTurnOnly([]), tester: async function* () {} });
    const one = await boot(w, onPc(d, s.sdk), { issues: () => gh });
    await pollUntil(w, "the decision items", () => archItems(w).length === 2 && archItems(w).every((i) => i.record.issue !== undefined), 30);
    const ad1 = archItems(w).find((i) => i.record.effect.row === "AD-1")!;
    await act(w, gh, ad1.record.issue, "choose:C", false);
    await pollUntil(w, "the interview again", () => stageOf(one.e, feature) === "requirements_interview", 30);
    expect(one.e.feature("acme", feature)!.state.returns.at(-1)).toMatchObject({ why: "owner_note", item: ad1.id });
    expect(one.e.feature("acme", feature)!.state.archDecisions.size).toBe(0);
    expect(s.count.developer ?? 0).toBe(0);
  }, 150_000);

  it("AC-73: the orchestrator answers under the delegation setting; the owner's overrule reruns the build from stage 5 with the new choice", async () => {
    const { w, d, gh, feature } = await signedOff((yaml) => yaml
      .replace("    url: https://github.com/example-org/acme-web\n", "    url: https://github.com/example-org/acme-web\n    maturity: rapid-prototype\n")
      .replace(/(\n    mode: \w+\n)/, "$1  delegate_decisions_up_to: rapid-prototype\n"));
    const decide = async function* (sc: Script, n: number): AsyncGenerator<SdkMessage> {
      const turn = (await sc.next())!;
      // A build stop is kept stopped, so the developer runs again only for the overrule.
      const folder = /read-only folder (\S+): item\.json/.exec(turn)?.[1];
      const stop = !!folder && JSON.parse(fs.readFileSync(path.join(folder, "item.json"), "utf8")).effect?.type !== "archopen";
      yield {
        type: "result", subtype: "success", session_id: `orchestrator-${n}`, num_turns: 2,
        structured_output: {
          schema: "agent-report/1.0", role: "orchestrator", feature, stage: "decide", commit: /commit "([0-9a-f]{40})"/.exec(turn)?.[1] ?? "", outcome: "complete", summary: "The spec's recommendation.",
          body: {
            gate: "decide", choice: stop ? "B" : "A", reasons: [{ text: "The spec recommends it.", source: "item.md" }],
            agrees_with_recommendation: !stop, ...(stop ? { disagreement: "A rerun would stop the same way." } : {}), precedents: [],
            flags: { credentials: false, auth_or_permissions: false, network_access: false, new_dependency: false, personal_data: false, outside_action: false, irreversible: false },
          },
        },
      } as SdkMessage;
    };
    // The developer stops without a report; the orchestrator keeps the build stopped, so nothing loops.
    const dev: string[] = [];
    const working = async function* (sc: Script, n: number): AsyncGenerator<SdkMessage> {
      dev.push((await sc.next())!);
      yield { type: "result", subtype: "success", session_id: `dev-${n}`, num_turns: 1 } as SdkMessage;
    };
    const s = scriptedSdk({ analyst: async function* () {}, reviewer: async function* () {}, developer: working, tester: async function* () {}, orchestrator: decide });
    const one = await boot(w, onPc(d, s.sdk), { issues: () => gh });
    await pollUntil(w, "both decided by the orchestrator", () => archItems(w).length === 2 && archItems(w).every((i) => i.record.decided_by === "orchestrator"), 40);
    await pollUntil(w, "the developer's first turn", () => dev.length === 1, 30);
    expect(dev[0]).toContain(JSON.stringify({ row: "AD-1", decision: "Language and runtime", choice: "Python 3.12", item: archItems(w).find((i) => i.record.effect.row === "AD-1")!.id }));

    const ad1 = () => archItems(w).find((i) => i.record.effect.row === "AD-1")!;
    await pollUntil(w, "the review's issue", () => ad1().record.issue !== undefined, 30);
    await act(w, gh, ad1().record.issue, "overrule:B");
    await pollUntil(w, "the developer again", () => dev.length === 2, 40);
    expect(dev[1]).toContain(JSON.stringify({ row: "AD-1", decision: "Language and runtime", choice: "Node 22", item: ad1().id }));
    expect(one.e.feature("acme", feature)!.state.build.actions[0]).toBe("dependencies_merged");
    expect(archItems(w)).toHaveLength(2);
  }, 200_000);
});
