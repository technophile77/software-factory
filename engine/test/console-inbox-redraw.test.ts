import { describe, expect, it } from "vitest";
import { INBOX_REDRAW_MS, TerminalInterview, type Timing } from "../src/terminal/interview";

type Obj = Record<string, unknown>;

/** A clock the test moves: sleeps resolve once it passes their end. */
function fakeTiming(): Timing & { advance(ms: number): Promise<void> } {
  let now = 0;
  const waits: Array<{ at: number; go: () => void }> = [];
  return {
    now: () => now,
    sleep: (ms) => new Promise<void>((go) => waits.push({ at: now + ms, go })),
    async advance(ms) {
      now += ms;
      for (const w of waits.splice(0).filter((x) => (x.at <= now ? (x.go(), false) : true))) waits.push(w);
      for (let i = 0; i < 20; i++) await Promise.resolve();
    },
  };
}

describe("the windowed inbox menu follows the engine (F-021, F-027 FR-8)", () => {
  const item = (id: string, review = false) => ({ id, kind: "decision", title: `Item ${id}`, priority: "high", blocking: !review, rev: 1, ...(review ? { review: true } : {}) });

  async function run(typing: () => boolean) {
    let items: Obj[] = [item("D-0042"), item("D-0045"), item("D-0047")];
    const runner = async (op: string): Promise<Obj> => {
      if (op === "inbox_list") return { ok: true, items };
      return { ok: true };
    };
    let out = "";
    let answer: ((l: string | null) => void) | null = null;
    const io = { windowed: true, typing, write: (t: string) => void (out += t), line: (q: string) => ((out += q), new Promise<string | null>((r) => (answer = r))) };
    const timing = fakeTiming();
    const t = new TerminalInterview(runner as never, io, "| ", timing);
    const done = t.inboxMain();
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(out).toContain("1. D-0042 decision, high, blocking: Item D-0042");
    // The orchestrator decides D-0042 and the engine closes D-0045.
    items = [item("D-0042", true), item("D-0047")];
    await timing.advance(INBOX_REDRAW_MS);
    return { out: () => out, answer: () => answer!, done, timing };
  }

  it("redraws the menu when an item becomes a Review or closes", async () => {
    const r = await run(() => false);
    expect(r.out()).toContain("The inbox changed.");
    expect(r.out()).toContain("Review D-0042 decision, high: Item D-0042");
    const after = r.out().split("The inbox changed.")[1]!;
    expect(after).not.toContain("D-0045");
    // The last menu: 1 D-0042, 2 D-0047, 3 cancel, 4 links, 5 stop.
    r.answer()("5");
    expect(await r.done).toBe(0);
  });

  it("leaves the menu alone while the owner is typing", async () => {
    const r = await run(() => true);
    expect(r.out()).not.toContain("The inbox changed.");
    r.answer()("6");
    expect(await r.done).toBe(0);
  });
});
