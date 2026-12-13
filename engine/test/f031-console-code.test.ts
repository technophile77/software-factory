import { describe, expect, it } from "vitest";
import { TerminalInterview, type Timing } from "../src/terminal/interview";

type Obj = Record<string, unknown>;

const timing: Timing = { now: () => 0, sleep: () => new Promise<void>(() => {}) };

/** The console asking for a code (F-031 FR-4): typed lines are fed in order. */
function console(typed: string[], answers: Record<string, Obj[]>) {
  const calls: Array<{ op: string; req: Obj }> = [];
  const runner = async (op: string, req: Obj): Promise<Obj> => {
    calls.push({ op, req });
    if (op === "status") return { ok: true, features: [] };
    if (op === "inbox_list") return { ok: true, items: [] };
    if (op === "inbox_show") return { ok: false, error: { name: "unknown", message: "No such item." } };
    return answers[op]?.shift() ?? { ok: true };
  };
  let out = "";
  const io = {
    windowed: false,
    typing: () => false,
    write: (t: string) => void (out += t),
    line: (q: string) => ((out += q), Promise.resolve(typed.shift() ?? null)),
  };
  const t = new TerminalInterview(runner as never, io, "| ", timing);
  return { t, calls, out: () => out };
}

const totp = { ok: true, approval: { method: "totp", github: true }, approval_display: "Type the 6-digit code from your authenticator app, or G to sign in with GitHub instead." };

describe("the console's code sign-in (F-031 FR-4, AC-5)", () => {
  it("keeps the prompt open after a wrong code and signs in with a right one", async () => {
    const c = console(["111111", "123 456"], {
      inbox_open: [totp],
      code: [{ ok: false, error: { name: "code_invalid" }, display: "That code didn't work. 4 tries left." }, { ok: true, approved: true }],
    });
    void c.t.inboxMain("D-0001");
    for (let i = 0; i < 50; i++) await Promise.resolve();
    const codes = c.calls.filter((x) => x.op === "code").map((x) => x.req.code);
    expect(codes).toEqual(["111111", "123456"]);
    expect(c.out()).toContain("4 tries left");
    expect(c.out()).toContain("Signed in.");
    expect(c.calls.some((x) => x.op === "approval")).toBe(false);
  });

  it("switches to GitHub's device sign-in on G", async () => {
    const c = console(["g"], {
      inbox_open: [totp],
      use_github: [{ ok: true, approval: { method: "github" }, approval_display: "Open https://github.com/login/device and enter ABCD-1234." }],
      approval: [{ ok: true, approved: true }],
    });
    void c.t.inboxMain("D-0001");
    for (let i = 0; i < 50; i++) await Promise.resolve();
    expect(c.out()).toContain("ABCD-1234");
    expect(c.out()).toContain("Approved.");
    expect(c.calls.some((x) => x.op === "code")).toBe(false);
  });
});
