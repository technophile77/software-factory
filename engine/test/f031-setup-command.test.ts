import * as fs from "node:fs";
import * as path from "node:path";
import { Secret, TOTP } from "otpauth";
import { describe, expect, it } from "vitest";
import { SessionManager } from "../src/channel/sessions";
import { MemoryLogger } from "../src/log";
import { OwnerCodes } from "../src/owner-codes/codes";
import { CLEAR_SCREEN_AND_SCROLLBACK, twofaCommand, type TwofaIo } from "../src/owner-codes/command";
import { CodesControl } from "../src/owner-codes/control";
import { memoryCodeSlot } from "../src/secrets";
import { CLIENT_ID, FakeClock, FakeGitHub, OWNER_ID, settle, tmpdir } from "./helpers";

type Obj = Record<string, unknown>;
const ME = 4242;

const codeAt = (secret: string, clock: FakeClock) =>
  new TOTP({ secret: Secret.fromBase32(secret), algorithm: "SHA1", digits: 6, period: 30 }).generate({ timestamp: clock.now() });

function io(tty: boolean, typed: string[]): TwofaIo & { text: () => string } {
  let out = "";
  return {
    tty,
    out: (t) => void (out += t),
    err: (t) => void (out += t),
    ask: async (q) => ((out += q), typed.shift() ?? null),
    text: () => out,
  };
}

/** Every file under `dir`, read as text. */
function allText(dir: string): string {
  let out = "";
  for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (e.isFile()) out += fs.readFileSync(path.join(e.parentPath, e.name), "utf8");
  }
  return out;
}

describe("factory-engine 2fa (F-031 FR-2)", () => {
  it("AC-2: setup and reset refuse without a terminal and ask the engine nothing", async () => {
    for (const sub of ["setup", "reset"] as const) {
      const calls: string[] = [];
      const t = io(false, []);
      expect(await twofaCommand(sub, t, async (op) => (calls.push(op), { ok: true }))).toBe(2);
      expect(calls).toEqual([]);
      expect(t.text()).toContain("only in a terminal");
    }
  });

  it("AC-14, AC-12: setup clears the screen after the confirming code; no log, record or file but the secret's slot holds the secret or a code", async () => {
    const clock = new FakeClock();
    const home = tmpdir("f031-home-");
    const slot = memoryCodeSlot();
    const log = new MemoryLogger();
    const codes = new OwnerCodes(home, slot, clock, (_e, d) => log.info(d));
    const gh = new FakeGitHub();
    const control = new CodesControl(codes, gh, clock, log, () => ({ githubId: OWNER_ID, oauthClientId: CLIENT_ID, login: "owner" }));
    let op = "";
    let secret = "";
    const typedCodes: string[] = [];
    const run = async (name: string, req: Obj): Promise<Obj> => {
      if (name === "twofa_begin") {
        const b = await control.begin("setup", ME);
        op = b.op;
        gh.approver = OWNER_ID;
        await clock.advance(5000);
        for (let i = 0; i < 20; i++) await settle();
        return { ok: true, ...b, approval_display: "Open https://github.com/login/device and enter ABCD-1234." };
      }
      if (name === "twofa_await") {
        const shown = await control.await(op, 0, ME);
        secret = shown.secret as string;
        return { ok: true, ...shown };
      }
      if (name === "twofa_confirm") return { ok: true, ...(await control.confirm(op, req.code, ME)) };
      throw new Error(name);
    };
    const t = io(true, []);
    t.ask = async (q) => {
      const c = codeAt(secret, clock);
      typedCodes.push(c);
      return (void q, c.slice(0, 3) + " " + c.slice(3));
    };
    expect(await twofaCommand("setup", t, run)).toBe(0);
    const out = t.text();
    const cleared = out.lastIndexOf(CLEAR_SCREEN_AND_SCROLLBACK);
    expect(cleared).toBeGreaterThan(out.indexOf(secret.slice(0, 4)));
    expect(out.slice(cleared)).not.toContain(secret.slice(0, 4) + " " + secret.slice(4, 8));
    expect(out.slice(cleared)).toContain("Authenticator codes are on");

    // A code sign-in, a wrong code and a right one, through a session.
    await clock.advance(30_000);
    const m = new SessionManager("a", { githubId: OWNER_ID, oauthClientId: CLIENT_ID }, new FakeGitHub(), clock, log, async () => undefined, { every: "session" }, codes);
    const s = await m.openConsole(ME);
    const right = codeAt(secret, clock);
    const bad = String((Number(right) + 1) % 1_000_000).padStart(6, "0");
    await m.submitCode(s.session, bad, ME).catch(() => undefined);
    await m.submitCode(s.session, right, ME);
    typedCodes.push(right, bad);

    expect(slot.value).toBe(secret);
    const written = log.text() + allText(home);
    expect(written).not.toContain(secret);
    expect(written).not.toContain(Buffer.from(Secret.fromBase32(secret).bytes).toString("hex"));
    for (const c of typedCodes) expect(written).not.toContain(c);
  });
});
