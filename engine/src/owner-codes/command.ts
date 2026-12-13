import { renderUnicodeCompact } from "uqr";

type Obj = Record<string, unknown>;

export type TwofaOp = "twofa_status" | "twofa_begin" | "twofa_await" | "twofa_confirm";

/** F-031 SR-11: clears the screen and its scrollback, so the QR code and secret don't stay in the terminal. */
export const CLEAR_SCREEN_AND_SCROLLBACK = "\x1b[3J\x1b[2J\x1b[H";

export interface TwofaIo {
  /** Both stdin and stdout are terminals. */
  tty: boolean;
  out(text: string): void;
  err(text: string): void;
  /** One typed line, or null at end of input. */
  ask(prompt: string): Promise<string | null>;
}

/**
 * F-031 FR-2, FR-10: `2fa setup`, `2fa reset` and `2fa status`. Setup and
 * reset run only at a terminal (as F-018 SR-3) and only after a GitHub
 * sign-in as the pinned owner (SR-2). `run` is one MCP operation.
 */
export async function twofaCommand(sub: "setup" | "reset" | "status", io: TwofaIo, run: (op: TwofaOp, req: Obj) => Promise<Obj>): Promise<number> {
  if (sub !== "status" && !io.tty) {
    io.err(`factory-engine 2fa ${sub} runs only in a terminal, with you typing.\n`);
    return 2;
  }
  const say = (t: string) => io.out(t + "\n");
  const fail = (r: Record<string, unknown>) => {
    io.err(`${typeof r.display === "string" ? r.display : "The engine refused the request."}\n`);
    return 1;
  };
  if (sub === "status") {
    const r = await run("twofa_status", {});
    if (r.ok !== true) return fail(r);
    if (r.on === true) say(`Authenticator codes are on, since ${String(r.since)}.${r.locked_until ? ` Codes are refused until ${String(r.locked_until)} after wrong codes.` : ""}`);
    else if (r.stopped === true) say("Authenticator codes are off after 100 wrong codes in a row. Run `factory-engine 2fa reset`, then `2fa setup`.");
    else say("Authenticator codes are off. Run `factory-engine 2fa setup` to turn them on.");
    return 0;
  }
  const b = await run("twofa_begin", { action: sub });
  if (b.ok !== true) return fail(b);
  say(sub === "setup" ? "First, prove it's you with GitHub." : "Resetting codes needs your GitHub sign-in.");
  say(String(b.approval_display));
  let shown: Record<string, unknown>;
  for (;;) {
    say("Waiting for your approval on GitHub...");
    const a = await run("twofa_await", { op: b.op, wait_s: 120 });
    if (a.ok === true) {
      shown = a;
      break;
    }
    if ((a.error as { name?: string } | undefined)?.name === "approval_pending") continue;
    return fail(a);
  }
  if (sub === "reset") {
    say("Authenticator codes are off. Sign-ins use GitHub until you run `factory-engine 2fa setup` again.");
    return 0;
  }
  const qr = renderUnicodeCompact(String(shown.uri), { border: 2 });
  const secret = String(shown.secret).replace(/(.{4})/g, "$1 ").trim();
  say("\nScan this QR code with Authy (or any authenticator app):\n");
  say(qr);
  say(`\nOr add it by hand: account "Software Factory", key ${secret} (time-based, 6 digits, 30 seconds).`);
  say(`Then type the 6-digit code it shows. This setup ends at ${String(shown.expires_at)}.`);
  say("The factory asks for this code only in the console and the Windows app.");
  for (;;) {
    const typed = await io.ask("Code: ");
    if (typed === null) {
      io.out(CLEAR_SCREEN_AND_SCROLLBACK);
      say("Stopped; nothing was saved.");
      return 1;
    }
    const c = await run("twofa_confirm", { op: b.op, code: typed.replace(/\s/g, "") });
    if (c.ok === true) {
      io.out(CLEAR_SCREEN_AND_SCROLLBACK);
      say("Authenticator codes are on. The screen was cleared so the QR code and key don't stay in this window.");
      say("Sign-ins now take a code from the app, or GitHub if you prefer.");
      return 0;
    }
    const name = (c.error as { name?: string } | undefined)?.name;
    if (name !== "code_invalid" && name !== "bad_request") {
      io.out(CLEAR_SCREEN_AND_SCROLLBACK);
      return fail(c);
    }
    io.err(`${typeof c.display === "string" ? c.display : "That code didn't work."}\n`);
  }
}
