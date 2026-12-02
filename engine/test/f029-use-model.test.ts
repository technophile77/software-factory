import YAML from "yaml";
import { describe, expect, it } from "vitest";
import { RpcError } from "../src/channel/framing";
import { methods, type ProjectChannel } from "../src/channel/methods";
import { ModelUseRefused, manifestAssignments } from "../src/config/endpoint-roles";
import { manifestRungs } from "../src/config/ladder";
import { RungChangeError, setEndpointModel } from "../src/tuning/apply";
import { FakeClock } from "./helpers";

// F-029 FR-5, FR-6, AC-6: the manifest change `use-model` opens, and the channel methods behind both commands.

const MANIFEST = [
  "name: shop",
  "# the owner's note stays",
  "settings:",
  "  endpoints: [open]",
  "  agents:",
  "    software-developer:",
  "      rung: claude-opus-5-5@high",
  "    security-reviewer:",
  "      advisory: lan/qwen3",
  "",
].join("\n");

describe("setEndpointModel (FR-5 (a))", () => {
  it("sets each role's model with its rung as fallback, drops the rung, adds the endpoint, and keeps the rest", () => {
    const out = setEndpointModel(MANIFEST, { endpoint: "lan", model: "qwen3" }, new Map([["software-developer", "claude-opus-5-5@high"], ["security-reviewer", "claude-sonnet-5-5@medium"]]));
    const doc = YAML.parse(out);
    expect(doc.settings.endpoints).toEqual(["open", "lan"]);
    expect(manifestAssignments(doc).get("software-developer")).toEqual({ role: "software-developer", model: { endpoint: "lan", model: "qwen3" }, fallback: "claude-opus-5-5@high" });
    expect(manifestAssignments(doc).get("security-reviewer")).toMatchObject({ model: { endpoint: "lan", model: "qwen3" }, fallback: "claude-sonnet-5-5@medium", advisory: { endpoint: "lan", model: "qwen3" } });
    expect(manifestRungs(doc.settings.agents).size).toBe(0);
    expect(out).toContain("# the owner's note stays");
  });

  it("adds settings.endpoints when there is none, never twice, and refuses a manifest it can't change", () => {
    const one = setEndpointModel("name: shop\n", { endpoint: "lan", model: "qwen3" }, new Map([["orchestrator", "claude-sonnet-5-5"]]));
    expect(YAML.parse(one).settings.endpoints).toEqual(["lan"]);
    const again = setEndpointModel(one, { endpoint: "lan", model: "qwen3" }, new Map([["orchestrator", "claude-sonnet-5-5"]]));
    expect(YAML.parse(again).settings.endpoints).toEqual(["lan"]);
    expect(() => setEndpointModel("a: [", { endpoint: "lan", model: "qwen3" }, new Map())).toThrow(RungChangeError);
    expect(() => setEndpointModel("settings:\n  endpoints: lan\n", { endpoint: "lan", model: "qwen3" }, new Map())).toThrow(/isn't a list/);
  });
});

describe("channel methods model.use and model.evaluate background (v1.16)", () => {
  const engine = { status: () => ({}), pause: () => [], resume: () => [], shutdown: () => undefined } as never;
  const handler = (feature: string, extra: Partial<ProjectChannel>) =>
    methods({ name: "p", sessions: { approved: () => ({ feature, no: 1, signedIn: true }) }, held: () => null, ...extra } as unknown as ProjectChannel, engine, new FakeClock());
  const session = "a".repeat(32);

  it("model.use passes the target and roles from a console session and returns the engine's answer", async () => {
    let asked: unknown;
    const h = handler("inbox:abc", { useModel: async (req) => ((asked = req), { pr: 12, evaluations: ["orchestrator"], calibrations: [] }) });
    expect(await h("model.use", { session, target: "lan/qwen3", roles: ["orchestrator", "orchestrator"] })).toEqual({ pr: 12, evaluations: ["orchestrator"], calibrations: [] });
    expect(asked).toEqual({ target: "lan/qwen3", roles: ["orchestrator"] });
  });

  it("model.use is refused outside the console, with bad params, on an engine without it, and with the engine's reason", async () => {
    let called = false;
    const ok = async () => ((called = true), { pr: 1, evaluations: [], calibrations: [] });
    await expect(handler("F-001", { useModel: ok })("model.use", { session, target: "lan/qwen3" })).rejects.toBeInstanceOf(RpcError);
    const h = handler("inbox:abc", { useModel: ok });
    for (const bad of [{ session, target: "qwen3" }, { session, target: "lan/" }, { session, target: "lan/qwen3", roles: [] }, { session, target: "lan/qwen3", roles: ["../x"] }, { session, target: "lan/qwen3", x: 1 }]) {
      await expect(h("model.use", bad)).rejects.toBeInstanceOf(RpcError);
    }
    expect(called).toBe(false);
    await expect(handler("inbox:abc", {})("model.use", { session, target: "lan/qwen3" })).rejects.toBeInstanceOf(RpcError);
    const refused = handler("inbox:abc", { useModel: async () => { throw new ModelUseRefused("This PC has no endpoint named wan."); } });
    await expect(refused("model.use", { session, target: "wan/qwen3" })).rejects.toMatchObject({ code: -32602, message: "This PC has no endpoint named wan." });
  });

  it("model.evaluate with background starts the roles and answers at once; role and parts don't go with it", async () => {
    let asked: unknown;
    const h = handler("inbox:abc", { evaluateInBackground: async (req) => ((asked = req), { roles: ["orchestrator", "test-engineer"] }) });
    expect(await h("model.evaluate", { session, endpoint: "lan", background: true })).toEqual({ roles: ["orchestrator", "test-engineer"] });
    expect(asked).toEqual({ target: "lan" });
    for (const bad of [{ session, endpoint: "lan", background: true, role: "orchestrator" }, { session, endpoint: "lan", background: false }, { session, endpoint: "lan", role: "orchestrator", roles: ["x"] }]) {
      await expect(h("model.evaluate", bad)).rejects.toBeInstanceOf(RpcError);
    }
  });
});
