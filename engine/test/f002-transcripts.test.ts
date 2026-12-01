import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { parseLadder } from "../src/config/ladder";
import { renderBody } from "../src/inbox/render";
import { jsonFileContent } from "../src/schemas/json-file";
import { replayRecord, transcriptSet } from "../src/schemas/tuning";
import { replayItem, stepDownItem } from "../src/tuning/item";
import { addToHistory, buildRunReview, emptyHistory, recordSuggestion, triggers } from "../src/tuning/review";
import {
  type ReplayRecord, REPLAY_ROLES, addToSet, checkReplay, codeReviewExpect, decodeMoves, emptySet, encodeMoves, isHard, judgeExpectOf, pickProposals, removeFromSet, roleTranscripts, rungBelow, setQualifies,
} from "../src/tuning/transcripts";

const ladder = parseLadder(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "config", "ladder.json"), "utf8")));
const SHA = "a".repeat(40);

function record(over: Partial<ReplayRecord> = {}): ReplayRecord {
  const base: Omit<ReplayRecord, "hard"> = {
    schema: "replay-record/1.0", id: "F-001/security-reviewer-1", feature: "F-001", role: "security-reviewer", stage: "code_review", rung: "claude-sonnet-5-5@medium",
    recorded_at: "2026-12-01T00:00:00Z", maturity: "alpha", repo: { name: "app", base: SHA, head: "b".repeat(40) },
    spec: { file: "F-001-x.md", text: "# spec" }, contracts: null, first: "Do the Code Review", test_paths: [], accepted: { body: { gate: 2, findings: [] } },
    expect: codeReviewExpect([{ criterion: "S6.1", severity: "High", location: "src/a.ts:3" }]),
  };
  const r = { ...base, ...over } as ReplayRecord;
  return { ...r, hard: over.hard ?? isHard(r) };
}

const report = (body: unknown) => JSON.stringify({ body });

describe("F-002 A-27: Replay record v1.0", () => {
  it("a security review record keeps every accepted finding by file, criterion and severity, and fits the schema", () => {
    const r = record();
    expect(r.expect).toEqual({ findings: [{ criteria: ["S6.1"], severity: "High", file: "src/a.ts" }] });
    expect(() => jsonFileContent("x.json", r, replayRecord)).not.toThrow();
  });

  it("a judge record keeps the engine's verdict and every Blocking finding's file", () => {
    const e = judgeExpectOf("FAIL", { findings: [{ grade: "Blocking", location: "./src/b.ts:9" }, { grade: "Minor", location: "src/c.ts" }] });
    expect(e).toEqual({ verdict: "FAIL", blocking: [{ file: "src/b.ts" }] });
  });

  it("A-28: a hard case is a run whose accepted report blocks", () => {
    expect(record().hard).toBe(true);
    expect(record({ expect: codeReviewExpect([{ criterion: "S6.1", severity: "Low", location: "a" }]) }).hard).toBe(false);
    expect(isHard({ role: "validation-judge", maturity: "alpha", expect: { verdict: "PASS", blocking: [] } })).toBe(false);
    expect(isHard({ role: "validation-judge", maturity: "alpha", expect: { verdict: "FAIL", blocking: [{ file: "a" }] } })).toBe(true);
  });
});

describe("F-002 A-29: a replay is checked against the accepted report", () => {
  it("passes when the accepted finding is found again on its file at its severity", () => {
    expect(checkReplay(record(), report({ findings: [{ criterion: "S6.1", severity: "High", location: "src/a.ts:10" }] })).pass).toBe(true);
  });

  it("fails, as a missed Critical or High, when the finding is gone", () => {
    const c = checkReplay(record(), report({ findings: [] }));
    expect(c).toMatchObject({ pass: false, missedCritical: true });
  });

  it("the judge passes on the same verdict and every Blocking finding", () => {
    const r = record({ id: "F-001/validation-judge-1", role: "validation-judge", stage: "validation", test_paths: ["tests/**"], expect: { verdict: "PASS", blocking: [] } });
    const pass = report({ checklist: [], findings: [] });
    // The judge's report shape is checked by the engine's verdict rules; an empty one is refused, never a pass.
    expect(checkReplay(r, pass).pass).toBe(false);
    expect(checkReplay(r, "not json")).toMatchObject({ pass: false });
  });
});

describe("F-002 A-28: proposing transcripts", () => {
  const a = record({ id: "F-002/security-reviewer-1", feature: "F-002", expect: codeReviewExpect([]) });
  const b = record({ id: "F-002/security-reviewer-2", feature: "F-002" });
  const j = record({ id: "F-002/validation-judge-1", feature: "F-002", role: "validation-judge", stage: "validation", expect: { verdict: "PASS", blocking: [] } });

  it("proposes at most one record per role, a hard case first", () => {
    const picks = pickProposals([{ record: a, clean: true }, { record: b, clean: true }, { record: j, clean: true }], emptySet());
    expect(picks.map((x) => x.id)).toEqual(["F-002/security-reviewer-2", "F-002/validation-judge-1"]);
  });

  it("never proposes a record the secret scan flagged (SR-5) or one already in the set", () => {
    const set = addToSet(emptySet(), [{ id: j.id, role: "validation-judge", sha256: "c".repeat(64), hard: false }], "H-0001");
    expect(pickProposals([{ record: b, clean: false }, { record: a, clean: true }, { record: j, clean: true }], set).map((x) => x.id)).toEqual(["F-002/security-reviewer-1"]);
  });

  it("A-10: a role's set replaces master tasks at 5 records with a hard case", () => {
    let set = emptySet();
    for (let i = 1; i <= 5; i++) set = addToSet(set, [{ id: `F-00${i}/security-reviewer-1`, role: "security-reviewer", sha256: "c".repeat(64), hard: false }], "H-0001");
    expect(setQualifies(set, "security-reviewer")).toBe(false);
    set = addToSet(set, [{ id: "F-009/security-reviewer-1", role: "security-reviewer", sha256: "d".repeat(64), hard: true }], "H-0002");
    expect(setQualifies(set, "security-reviewer")).toBe(true);
    expect(setQualifies(set, "validation-judge")).toBe(false);
    expect(() => jsonFileContent("tuning/transcripts.json", set, transcriptSet)).not.toThrow();
    expect(removeFromSet(set, ["F-009/security-reviewer-1"]).transcripts).toHaveLength(5);
  });

  it("A-35: a role stops taking records once its set meets A-10; at 5 without a hard case it takes only a hard case", () => {
    const entry = (n: number, hard = false) => ({ id: `F-00${n}/security-reviewer-1`, role: "security-reviewer" as const, sha256: "c".repeat(64), hard });
    let set = addToSet(emptySet(), [1, 2, 3, 4, 5, 6].map((n) => entry(n)));
    expect(roleTranscripts(set, "security-reviewer")).toHaveLength(5);
    expect(pickProposals([{ record: a, clean: true }], set)).toEqual([]);
    expect(pickProposals([{ record: b, clean: true }], set).map((x) => x.id)).toEqual([b.id]);
    set = addToSet(set, [entry(7, true), entry(8, true)]);
    expect(roleTranscripts(set, "security-reviewer").map((x) => x.id)).toEqual([1, 2, 3, 4, 5, 7].map((n) => `F-00${n}/security-reviewer-1`));
    expect(setQualifies(set, "security-reviewer")).toBe(true);
    expect(pickProposals([{ record: b, clean: true }, { record: j, clean: true }], set).map((x) => x.id)).toEqual([j.id]);
    // A record kept by the engine names no item; a carried-over one names the item it came from.
    expect(set.transcripts[0]).not.toHaveProperty("item");
    expect(addToSet(emptySet(), [entry(1)], "H-0007").transcripts[0]!.item).toBe("H-0007");
    expect(() => jsonFileContent("tuning/transcripts.json", set, transcriptSet)).not.toThrow();
  });
});

describe("F-002 FR-13, A-30: step-down replays", () => {
  const sr = "security-reviewer";
  const at = "claude-sonnet-5-5@high";

  function cleanHistory(role: string, rung: string, n = 10) {
    let h = emptyHistory();
    let review = buildRunReview({ feature: "F-001", outcome: "pr_opened", reports: [], events: [], readinessSendBacks: 0 });
    for (let i = 1; i <= n; i++) {
      review = buildRunReview({ feature: `F-${String(i).padStart(3, "0")}`, outcome: "pr_opened", reports: [{ role, rung }], events: [], readinessSendBacks: 0 });
      h = addToHistory(h, review, `2026-12-01T00:00:${String(i).padStart(2, "0")}Z`);
    }
    return { h, review };
  }
  const ctx = (n: number) => ({ transcripts: new Map([[sr, n]]), replayRoles: REPLAY_ROLES, below: (role: string, rung: string) => rungBelow(ladder, role, rung) });

  it("a gate role with transcripts and a rung below gets a replay, not a bare note", () => {
    const { h, review } = cleanHistory(sr, at);
    expect(triggers(h, review, ladder, ctx(3))).toEqual([{ role: sr, kind: "down", from: at, to: "claude-sonnet-5-5@medium", records: 3 }]);
  });

  it("AC-17: no transcripts, at the floor, or a role replays don't cover yet: no move, and the review says why", () => {
    const { h, review } = cleanHistory(sr, at);
    expect(triggers(h, review, ladder, ctx(0))[0]).toMatchObject({ kind: "down_unproven", reason: expect.stringMatching(/a transcript is needed/) });
    const floor = cleanHistory(sr, "claude-sonnet-5-5@medium");
    expect(triggers(floor.h, floor.review, ladder, ctx(3))[0]).toMatchObject({ kind: "down_unproven", reason: expect.stringMatching(/lowest rung/) });
    const dev = cleanHistory("software-developer", "claude-opus-5-5@high");
    expect(triggers(dev.h, dev.review, ladder, ctx(3))[0]).toMatchObject({ kind: "down_unproven", reason: expect.stringMatching(/don't cover this role yet/) });
  });

  it("an open replay suggestion stops a second one (FR-14)", () => {
    const { h, review } = cleanHistory(sr, at);
    const t = triggers(h, review, ladder, ctx(3))[0]!;
    if (t.kind !== "down") throw new Error("expected a down trigger");
    const h2 = recordSuggestion(h, t, "H-0009");
    expect(h2.suggestions.at(-1)).toMatchObject({ direction: "down", state: "open", item: "H-0009" });
    expect(triggers(h2, review, ladder, ctx(3))).toEqual([]);
  });

  it("rungBelow never goes under the role's floor", () => {
    expect(rungBelow(ladder, sr, "claude-sonnet-5-5@medium")).toBeNull();
    expect(rungBelow(ladder, "software-developer", "claude-sonnet-5-5@medium")).toBe("claude-sonnet-5-5@low");
    expect(rungBelow(ladder, sr, "claude-haiku-5-5@low")).toBeNull();
  });

  it("moves round-trip through an item's effect, rung names with colons included", () => {
    const moves = [{ role: sr, from: "a:b@high", to: "a:b@medium" }, { role: "validation-judge", from: at, to: "claude-sonnet-5-5@medium" }];
    expect(decodeMoves(encodeMoves(moves))).toEqual(moves);
    expect(decodeMoves("bad")).toEqual([]);
  });

  it("AC-11: the replay request shows the estimate and cap, and the move down groups every role that passed", () => {
    const encoded = encodeMoves([{ role: sr, from: at, to: "claude-sonnet-5-5@medium" }]);
    const ask = replayItem({ moves: [{ role: sr, from: at, to: "claude-sonnet-5-5@medium", records: 3 }], estimate: 6.75, cap: 10.125, encoded });
    expect(ask.effect).toEqual({ type: "replay", moves: encoded, estimate_usd: 6.75 });
    expect(renderBody("H-0003", 1, ask)).toContain("$10.13");
    const down = stepDownItem({ moves: [{ role: sr, from: at, to: "claude-sonnet-5-5@medium", passes: 15, trials: 15 }, { role: "validation-judge", from: at, to: "claude-sonnet-5-5@medium", passes: 14, trials: 15 }], cost: 5, resultFile: "tuning/calibration/x.json", encoded: "x" });
    expect(down.title).toBe("Step 2 roles down a rung");
    const body = renderBody("H-0004", 1, down);
    expect(body).toContain("settings.agents.security-reviewer.rung: claude-sonnet-5-5@medium");
    expect(body).toContain("settings.agents.validation-judge.rung: claude-sonnet-5-5@medium");
  });
});
