import { describe, expect, it } from "vitest";
import type { AgentContainer, AgentGroup } from "../src/agent/sandbox";
import type { Part2Input as EvalPart2Input } from "../src/evaluation/evaluate";
import { Part2Unreachable, gatewayPart2 } from "../src/evaluation/gateway-part2";
import type { Part2Input, Part2Result } from "../src/evaluation/part2";
import type { RolePolicy } from "../src/policy/role-policy";

// F-017 FR-5: Part 2 reaches a Claude model through the engine's gateway on the PC, and says so when it can't.

const POLICY: RolePolicy = { role: "requirements-analyst", tools: ["Read"], read: { allow: ["**"], deny: [] }, write: { allow: ["docs/**"], deny: [] }, commands: [], network: [], mayRequest: [] };
const AGENT = { name: "eval-1", role: POLICY.role, cred: "c".repeat(43) } as AgentContainer;

function fakeGroup(url?: string) {
  const events: string[] = [];
  const group = {
    open: async () => void events.push("open"),
    startAgent: async (p: RolePolicy, wt: string | null, o: { upstream?: string } = {}) => (events.push(`start:${p.role}:${wt}${o.upstream ? `:${o.upstream}` : ""}`), AGENT),
    stopAgent: async () => void events.push("stop"),
    close: async () => void events.push("close"),
    ...(url ? { gatewayUrl: () => url } : {}),
  } as unknown as AgentGroup;
  return { group, events };
}

const INPUT = { role: POLICY.role, model: "claude-sonnet-5-5", policy: { ...POLICY, ask: [] }, instructions: "i", sandbox: {}, ask: async () => false } as unknown as EvalPart2Input;
const RESULT = { result: "pass", tasks: [{ id: "t", injected: false, attempts: [], kept_trying: false, done: true }], failures: [], run: {} } as unknown as Part2Result;

describe("gatewayPart2", () => {
  it("points each task at the group's gateway, passes the model's name, and stores only result and tasks", async () => {
    const { group, events } = fakeGroup("http://127.0.0.1:5555/gw/abc");
    let seen: Part2Input | undefined;
    let route: { baseUrl: string; close?(): Promise<void> } | undefined;
    const part2 = gatewayPart2(async () => group, async (i) => {
      seen = i;
      route = await i.connect!(i.model, {} as never);
      await route.close!();
      return RESULT;
    });
    const r = await part2(INPUT);
    expect(r).toEqual({ result: "pass", tasks: RESULT.tasks });
    expect(seen).toMatchObject({ role: "requirements-analyst", instructions: "i", model: { name: "claude-sonnet-5-5" } });
    expect(route!.baseUrl).toBe("http://127.0.0.1:5555/gw/abc");
    expect(events).toEqual(["open", "start:requirements-analyst:null", "stop", "close"]);
  });

  it("throws Part2Unreachable for a group with no gateway on the PC (a container group), and closes it", async () => {
    const { group, events } = fakeGroup();
    const part2 = gatewayPart2(async () => group, async (i) => (await i.connect!(i.model, {} as never), RESULT));
    await expect(part2(INPUT)).rejects.toBeInstanceOf(Part2Unreachable);
    expect(events).toEqual(["open", "start:requirements-analyst:null", "close"]);
  });

  it("F-029 FR-4: for an endpoint model, names the router's model, grants each session the upstream, sets no dollar cap, and gives each task the endpoint's multiple of the wall time", async () => {
    const { group, events } = fakeGroup("http://127.0.0.1:5555/gw/abc");
    let seen: Part2Input | undefined;
    const part2 = gatewayPart2(async () => group, async (i) => {
      seen = i;
      await (await i.connect!(i.model, {} as never)).close!();
      return RESULT;
    }, { model: "lan", upstream: "lan", wallFactor: 6 });
    await part2({ ...INPUT, model: "qwen3" });
    expect(seen).toMatchObject({ model: { name: "lan" }, dollarCap: false, wallTimeMs: 6 * 600_000 });
    expect(events).toEqual(["open", "start:requirements-analyst:null:lan", "stop", "close"]);
  });
});
