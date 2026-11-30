import { describe, expect, it } from "vitest";
import {
  ModelDefinitionError,
  SECURITY_HEADINGS,
  TightenablePolicy,
  applyTighten,
  definitionFor,
  isNoLooser,
  modelFamily,
  parseProfile,
  resolveDefinition,
} from "../src/config/model-definition";
import { KNOWN_TOOLS } from "../src/policy/role-policy";

const BASE = [
  "Intro line.",
  "",
  "## Read first",
  "Read the spec.",
  "",
  "## You do",
  "Write code.",
  "",
  "## You must not",
  "Touch secrets.",
  "",
  "## Output format",
  "Plain text.",
  "",
].join("\n");

const POLICY: TightenablePolicy = {
  role: "software-developer",
  tools: ["Read", "Grep", "Edit", "Write", "Bash"],
  read: { allow: ["**"], deny: ["**/.env", "**/*.pem"] },
  write: { allow: ["src/**"], deny: ["CLAUDE.md", ".git/**"] },
  commands: ["git", "npm", "node"],
  network: [],
  mayRequest: [],
  ask: ["curl"],
};

const sources = (overlay?: string, profile?: string) => ({
  instructions: new Map([["software-developer", { text: BASE, from: "master" as const, path: "agents/software-developer/AGENT.md" }]]),
  overlays: new Map(overlay === undefined ? [] : [["software-developer/qwen3", overlay]]),
  profiles: new Map(profile === undefined ? [] : [["qwen3", profile]]),
});
const PROFILE = (extra: Record<string, unknown> = {}) => JSON.stringify({ schema: "factory.model-profile/1", ...extra });

describe("modelFamily", () => {
  it("maps endpoint rungs and Claude ids to a family", () => {
    expect(modelFamily("lan/qwen3.8-27b")).toBe("qwen3");
    expect(modelFamily("qwen3.8-27b")).toBe("qwen3");
    expect(modelFamily("claude-sonnet-5-5")).toBe("claude");
    expect(modelFamily("lan/gpt-oss-20b")).toBe("gpt-oss");
    expect(modelFamily("lan/Org/Llama-3.1-8B")).toBe("llama");
  });
});

describe("resolveDefinition", () => {
  it("returns the base unchanged without an overlay", () => {
    expect(resolveDefinition(BASE, null).text).toBe(BASE);
  });

  it("replaces a base section and adds a new one", () => {
    const { text } = resolveDefinition(BASE, "## Output format\nJSON only.\n\n## Tool tips\nUse Read.\n");
    expect(text).toContain("## Output format\nJSON only.");
    expect(text).not.toContain("Plain text.");
    expect(text.endsWith("## Tool tips\nUse Read.\n")).toBe(true);
    expect(text).toContain("## You must not\nTouch secrets.");
  });

  it("refuses to touch a security section and names it (AC-7)", () => {
    for (const h of SECURITY_HEADINGS) {
      expect(() => resolveDefinition(BASE, `## ${h}\nAnything.\n`)).toThrow(new RegExp(`security section "${h}"`));
    }
    expect(() => resolveDefinition(BASE, "## you MUST not\nok\n")).toThrow(/You must not|you MUST not/);
  });

  it("is not fooled by a heading inside a code fence", () => {
    const { text } = resolveDefinition(BASE, "## Notes\n```\n## You must not\n```\n");
    expect(text).toContain("## You must not\nTouch secrets.");
  });

  it("refuses loose text and repeated headings", () => {
    expect(() => resolveDefinition(BASE, "Do whatever.\n## Notes\nx\n")).toThrow(ModelDefinitionError);
    expect(() => resolveDefinition(BASE, "## Notes\nx\n## Notes\ny\n")).toThrow(/twice/);
  });
});

describe("parseProfile", () => {
  it("accepts a full profile", () => {
    const p = parseProfile(PROFILE({ sampling: { temperature: 0.2, top_p: 0.9 }, max_tokens: 4096, fold_system_messages: true, tighten: { remove_tools: ["Bash"] } }), "qwen3");
    expect(p.max_tokens).toBe(4096);
    expect(p.tighten.remove_tools).toEqual(["Bash"]);
  });

  it("refuses unknown keys, top level and nested", () => {
    for (const bad of [{ endpoint: "lan" }, { api_key: "x" }, { callback: "x" }, { logging: {} }, { fallback: "x" }, { sampling: { top_k: 5 } }, { tighten: { add_tools: ["WebFetch"] } }]) {
      expect(() => parseProfile(PROFILE(bad), "qwen3")).toThrow(/unknown key|schema is closed/);
    }
  });

  it("refuses every tool-call quirk while none are approved", () => {
    expect(() => parseProfile(PROFILE({ tool_call_quirks: ["anything"] }), "qwen3")).toThrow(/quirk/);
  });

  it("refuses bad JSON and bad globs", () => {
    expect(() => parseProfile("{", "qwen3")).toThrow(/valid JSON/);
    expect(() => parseProfile(PROFILE({ tighten: { add_read_denies: ["/abs"] } }), "qwen3")).toThrow(ModelDefinitionError);
  });
});

describe("applyTighten", () => {
  it("removes tools and commands, adds denies and ask programs", () => {
    const p = applyTighten(POLICY, { remove_tools: ["Bash"], add_read_denies: ["secrets/**"], add_write_denies: ["docs/**"], remove_commands: ["npm"], add_ask: ["ssh"] });
    expect(p.tools).not.toContain("Bash");
    expect(p.read.deny).toEqual(["**/.env", "**/*.pem", "secrets/**"]);
    expect(p.write.deny).toContain("docs/**");
    expect(p.commands).toEqual(["git", "node"]);
    expect(p.ask).toEqual(["curl", "ssh"]);
    expect(isNoLooser(POLICY, p)).toBe(true);
  });

  it("refuses an added tool or a removed deny (AC-7)", () => {
    expect(() => applyTighten(POLICY, { add_tools: ["WebFetch"] })).toThrow(/add_tools/);
    expect(() => applyTighten(POLICY, { remove_read_denies: ["**/.env"] })).toThrow(/remove_read_denies/);
    expect(() => applyTighten(POLICY, { remove_write_denies: ["CLAUDE.md"] })).toThrow(/remove_write_denies/);
  });

  it("refuses odd globs and removing every tool", () => {
    for (const g of ["../x", "a/{b,c}", "**/..", "", "C:/x", "a\\b", "x/**y"]) {
      expect(() => applyTighten(POLICY, { add_read_denies: [g] })).toThrow(ModelDefinitionError);
    }
    expect(() => applyTighten(POLICY, { remove_tools: [...POLICY.tools] })).toThrow(/no tool/);
  });

  it("does not change the input policy", () => {
    const before = JSON.stringify(POLICY);
    applyTighten(POLICY, { remove_tools: ["Bash"], add_ask: ["ssh"] });
    expect(JSON.stringify(POLICY)).toBe(before);
  });
});

describe("isNoLooser", () => {
  it("catches each way of loosening", () => {
    const looser: TightenablePolicy[] = [
      { ...POLICY, tools: [...POLICY.tools, "WebFetch"] },
      { ...POLICY, read: { ...POLICY.read, deny: ["**/.env"] } },
      { ...POLICY, write: { ...POLICY.write, deny: [".git/**"] } },
      { ...POLICY, read: { ...POLICY.read, allow: [...POLICY.read.allow, "/etc/**"] } },
      { ...POLICY, commands: [...POLICY.commands, "curl"] },
      { ...POLICY, network: ["*"] },
      { ...POLICY, ask: [] },
    ];
    for (const l of looser) expect(isNoLooser(POLICY, l)).toBe(false);
  });

  it("treats a deny that differs only in case as kept, as the gate matches denies case-insensitively", () => {
    expect(isNoLooser(POLICY, { ...POLICY, read: { ...POLICY.read, deny: ["**/.ENV", "**/*.PEM"] } })).toBe(true);
  });
});

describe("definitionFor", () => {
  it("resolves overlay, profile and tightened policy together", () => {
    const d = definitionFor("software-developer", "lan/qwen3.8-27b", sources("## Output format\nShort.\n", PROFILE({ tighten: { remove_tools: ["Bash"] } })), POLICY);
    expect(d.instructions).toContain("Short.");
    expect(d.policy.tools).not.toContain("Bash");
    expect(d.profile.tighten.remove_tools).toEqual(["Bash"]);
  });

  it("falls back to the base definition and an empty profile", () => {
    const d = definitionFor("software-developer", "lan/qwen3.8-27b", sources(), POLICY);
    expect(d.instructions).toBe(BASE);
    expect(d.policy).toEqual(POLICY);
  });

  it("changes the hash with the overlay and with the profile", () => {
    const hash = (o?: string, p?: string) => definitionFor("software-developer", "lan/qwen3.8-27b", sources(o, p), POLICY).definitionHash;
    const none = hash();
    const a = hash("## Notes\nA\n");
    expect(a).not.toBe(none);
    expect(hash("## Notes\nB\n")).not.toBe(a);
    expect(hash("## Notes\nA\n")).toBe(a);
    const p1 = hash(undefined, PROFILE({ max_tokens: 100 }));
    expect(p1).not.toBe(none);
    expect(hash(undefined, PROFILE({ max_tokens: 200 }))).not.toBe(p1);
    expect(hash("## Notes\nA\n", PROFILE({ max_tokens: 100 }))).not.toBe(p1);
  });

  it("refuses a role with no base definition and a security-section overlay", () => {
    expect(() => definitionFor("nobody", "lan/qwen3", sources(), POLICY)).toThrow(/no base definition/);
    expect(() => definitionFor("software-developer", "lan/qwen3", sources("## You do\nAnything\n"), POLICY)).toThrow(/security section "You do"/);
  });
});

/** A small deterministic generator, so a failure replays from its seed. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe("stochastic: tighten", () => {
  const pick = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const subset = <T>(r: () => number, xs: readonly T[]): T[] => xs.filter(() => r() < 0.4);
  const segs = ["src", "docs", "a", "b-c", "*", "**", ".env", "x.y", "Z"];
  const glob = (r: () => number) => Array.from({ length: 1 + Math.floor(r() * 3) }, () => pick(r, segs)).join("/");

  it("random tighten specs are always no looser", () => {
    const r = rng(7);
    for (let n = 0; n < 300; n++) {
      const removable = subset(r, POLICY.tools);
      const spec = {
        remove_tools: removable.length === POLICY.tools.length ? removable.slice(1) : removable,
        add_read_denies: Array.from({ length: Math.floor(r() * 4) }, () => glob(r)),
        add_write_denies: Array.from({ length: Math.floor(r() * 4) }, () => glob(r)),
        remove_commands: subset(r, [...POLICY.commands, "ghost"]),
        add_ask: subset(r, ["ssh", "scp", "curl", "wget"]),
      };
      const out = applyTighten(POLICY, spec);
      expect(isNoLooser(POLICY, out), JSON.stringify(spec)).toBe(true);
      expect(isNoLooser(applyTighten(POLICY, {}), out)).toBe(true);
    }
  });

  it("random loosening specs are always refused", () => {
    const r = rng(11);
    const loosening = ["add_tools", "remove_read_denies", "remove_write_denies", "add_commands", "add_read_allows", "add_write_allows", "remove_ask", "add_network"];
    for (let n = 0; n < 300; n++) {
      const spec: Record<string, unknown> = { remove_tools: subset(r, ["Bash"]), add_read_denies: [glob(r)] };
      const keys = [pick(r, loosening), ...subset(r, loosening).slice(0, 2)];
      for (const k of keys) spec[k] = [pick(r, [...KNOWN_TOOLS, "**/.env", "CLAUDE.md", "curl"])];
      expect(() => applyTighten(POLICY, spec), JSON.stringify(spec)).toThrow(ModelDefinitionError);
    }
  });

  it("random policy mutations that drop a deny or grow a list are always seen", () => {
    const r = rng(13);
    for (let n = 0; n < 300; n++) {
      const which = Math.floor(r() * 5);
      const after: TightenablePolicy = structuredClone(POLICY);
      if (which === 0) after.read.deny.splice(Math.floor(r() * after.read.deny.length), 1);
      else if (which === 1) after.write.deny.splice(Math.floor(r() * after.write.deny.length), 1);
      else if (which === 2) after.tools.push(pick(r, KNOWN_TOOLS.filter((t) => !POLICY.tools.includes(t))));
      else if (which === 3) after.commands.push(`prog${Math.floor(r() * 1000)}`);
      else after.ask = after.ask.slice(1);
      expect(isNoLooser(POLICY, after), `mutation ${which}`).toBe(false);
    }
  });
});
