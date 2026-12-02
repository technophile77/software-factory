import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { KIND_PREFIX, type Kind } from "../src/inbox/model";
import { renderLabels } from "../src/inbox/render";

// The config repo's workflow is the only thing that turns a dispatched item into an issue, and the
// engine's tests use a fake of it. These checks hold the real template's id and label rules to
// what the engine sends, so a new kind or label can't pass every test and then fail on GitHub.
const TEMPLATE = path.join(__dirname, "..", "..", "templates", "config-repo", ".github", "workflows", "factory-inbox.yml");
const text = fs.readFileSync(TEMPLATE, "utf8");

/** The bash `[[ "$item" =~ ... ]]` id rule, as a JS regex. */
function idRule(): RegExp {
  const m = /\[\[ "\$item" =~ (\S+) \]\]/.exec(text);
  if (!m) throw new Error("the template has no item id check");
  return new RegExp(m[1]!.replace("[0-9]", "\\d"));
}

/** The jq `test("...")` label rule; jq's Oniguruma and JS agree on this subset. */
function labelRule(): RegExp {
  const m = /all\(\.\[\]; type == "string" and test\("([^"]+)"\)\)/.exec(text);
  if (!m) throw new Error("the template has no label check");
  return new RegExp(m[1]!);
}

const KINDS = Object.keys(KIND_PREFIX) as Kind[];

describe("the config repo's factory-inbox workflow template", () => {
  it("accepts an id of every kind the engine files", () => {
    const re = idRule();
    for (const k of KINDS) expect(re.test(`${KIND_PREFIX[k]}-0001`), k).toBe(true);
    expect(re.test("X-0001")).toBe(false);
    expect(re.test("E-001")).toBe(false);
  });

  it("accepts every label the engine renders, for every kind, review state and priority", () => {
    const re = labelRule();
    for (const kind of KINDS) {
      for (const status of ["open", "decided"]) {
        for (const blocking of [false, true]) {
          const labels = renderLabels({ kind, category: "Security", effective_priority: "critical", blocking, status } as Parameters<typeof renderLabels>[0]);
          for (const l of labels) expect(re.test(l), `${kind}/${status}: ${l}`).toBe(true);
        }
      }
    }
  });

  it("still refuses a label the engine never sends", () => {
    const re = labelRule();
    for (const bad of ["kind:", "kind:-x", "kind:a--b", "Kind:decision", "factory-inbox ", "priority:high;x"]) expect(re.test(bad), bad).toBe(false);
  });

  it("queues runs per item, so items filed seconds apart aren't cancelled, and skips an item it already posted", () => {
    expect(text).toContain("group: factory-inbox-${{ github.event.client_payload.item }}");
    expect(text).toContain("cancel-in-progress: false");
    expect(text).toMatch(/startswith\("<!-- factory-item: '"\$item"' rev '"\$rev"' -->"\)/);
  });
});
