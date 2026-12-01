import { describe, expect, it } from "vitest";
import { judgeCallType, ownerAnswer, ownerAnswersNote } from "../src/build/review";

describe("F-015 FR-37: the owner's answers to the judge's questions reach the judge", () => {
  it("AC-69: an answer keeps the questions, the chosen option and the note; the judge's next turn lists every answer, oldest first", () => {
    const a = ownerAnswer('needs the owner: "FR-27 required checks"\nneeds the owner: "Test tools"', "Send it to the test engineer to change the tests", " Use the factory-<job> names. Use Hypothesis; keep the stdlib fuzzer. ");
    expect(a).toEqual({ questions: ['needs the owner: "FR-27 required checks"', 'needs the owner: "Test tools"'], choice: "Send it to the test engineer to change the tests", note: "Use the factory-<job> names. Use Hypothesis; keep the stdlib fuzzer." });
    expect(ownerAnswer(undefined, "C", "  ")).toEqual({ questions: [], choice: "C" });
    const note = ownerAnswersNote([
      { action: "needs_human", at: "t0" },
      { action: "to_test_engineer", at: "t1", item: "D-0080", owner_answer: a },
      { action: "to_pull_request", at: "t2", item: "D-0081", owner_answer: ownerAnswer('needs the owner: "Export format"', "Accept it as it is and open the pull request", "CSV.") },
    ]);
    expect(note).toHaveLength(1);
    expect(note[0]).toContain("don't ask them again");
    const lines = note[0]!.split("\n").slice(1).map((l) => JSON.parse(l));
    expect(lines.map((l) => l.item)).toEqual(["D-0080", "D-0081"]);
    expect(lines[0]).toMatchObject({ note: "Use the factory-<job> names. Use Hypothesis; keep the stdlib fuzzer." });
    expect(ownerAnswersNote([{ action: "to_developer", at: "t", item: "D-1" }])).toEqual([]);
  });

  it("AC-69: a judge call filed as builddecision before the change is the owner's after a restart; other build decisions aren't", () => {
    expect(judgeCallType("builddecision", "F-005: the validation judge needs your call")).toBe("judgecall");
    expect(judgeCallType("builddecision", "F-005: developer and test engineer disagree on a test")).toBe("builddecision");
    expect(judgeCallType("buildtesting", "F-005: the validation judge needs your call")).toBe("buildtesting");
    expect(judgeCallType("judgecall", "anything")).toBe("judgecall");
  });
});
