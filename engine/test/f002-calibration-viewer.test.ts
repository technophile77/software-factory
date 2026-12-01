import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { describe, expect, it } from "vitest";
import { childEnv } from "../src/calibration/protocol";
import { LOOPBACK_PRELOAD, VIEWER_PORT, promptfooCli, viewerLaunch } from "../src/calibration/viewer";
import { projectFolderKey, promptfooDir } from "../src/engine";

describe("F-002 FR-25: the local viewer for calibration trials", () => {
  it("runs promptfoo's own viewer on the project's folder, with the calibration child's environment and nothing else", () => {
    const l = viewerLaunch({ configDir: "/e/promptfoo/abc", port: VIEWER_PORT });
    expect(l.env).toEqual(childEnv("/e/promptfoo/abc"));
    expect(l.args.slice(2)).toEqual([promptfooCli(), "view", "-n", "--port", "15500"]);
    expect(fs.existsSync(promptfooCli())).toBe(true);
  });

  it("the project's folder is the one the engine's calibrations write to", () => {
    expect(promptfooDir("/e", "proj")).toBe(`/e/promptfoo/${projectFolderKey("proj")}`);
    expect(projectFolderKey("proj")).toMatch(/^[0-9a-f]{16}$/);
  });

  it("listens on 127.0.0.1 only, however the server asks to listen", () => {
    const code = `const http = await import("node:http");
      const out = [];
      for (const f of [(s, cb) => s.listen(0, cb), (s, cb) => s.listen({ port: 0 }, cb), (s, cb) => s.listen(0, "0.0.0.0", cb), (s, cb) => s.listen({ port: 0, host: "::" }, cb)]) {
        const s = http.createServer();
        await new Promise((r) => f(s, r));
        out.push(s.address().address);
        s.close();
      }
      console.log(JSON.stringify(out));`;
    const l = viewerLaunch({ configDir: "/x", port: 1 });
    const out = execFileSync(l.command, [l.args[0]!, l.args[1]!, "--input-type=module", "-e", code], { env: {} }).toString();
    expect(JSON.parse(out)).toEqual(["127.0.0.1", "127.0.0.1", "127.0.0.1", "127.0.0.1"]);
    expect(LOOPBACK_PRELOAD).toContain("127.0.0.1");
  });
});
