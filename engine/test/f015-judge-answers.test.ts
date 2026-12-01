import { describe, expect, it } from "vitest";
import { judgeCallType, ownerAnswer, ownerAnswersFromItems, ownerAnswersText } from "../src/build/review";

describe("F-015 FR-37: the owner's answers to the judge's questions reach the judge", () => {
  it("AC-69: an answer keeps the questions, the chosen option and the note; the judge's next turn lists every answer from the items, oldest first, a note on Request changes included (mesbot D-0079)", () => {
    const a = ownerAnswer('needs the owner: "FR-27 required checks"\nneeds the owner: "Test tools"', "Send it to the test engineer to change the tests", " Use the factory-<job> names. Use Hypothesis; keep the stdlib fuzzer. ");
    expect(a).toEqual({ questions: ['needs the owner: "FR-27 required checks"', 'needs the owner: "Test tools"'], choice: "Send it to the test engineer to change the tests", note: "Use the factory-<job> names. Use Hypothesis; keep the stdlib fuzzer." });
    expect(ownerAnswer(undefined, "C", "  ")).toEqual({ questions: [], choice: "C" });
    const opts = [{ id: "A", label: "Send it to the developer to change the product code" }, { id: "B", label: "Send it to the test engineer to change the tests" }];
    const records = [
      { id: "D-0081", title: "F-005: the validation judge needs your call", effect: { type: "judgecall", feature: "F-005", questions: 'needs the owner: "Test tools"' }, options: opts, history: [{ at: "t3", by: "owner", action: "chosen", option: "B" }] },
      { id: "D-0079", title: "F-005: the validation judge needs your call", effect: { type: "judgecall", feature: "F-005", questions: 'needs the owner: "Interface contracts"' }, options: opts, history: [{ at: "t0", by: "engine", action: "filed" }, { at: "t1", by: "owner", action: "changes_requested", note: "Use the factory-<job> names. Use Hypothesis." }] },
      { id: "D-0070", title: "F-005: the validation judge needs your call", effect: { type: "builddecision", feature: "F-005" }, options: opts, history: [{ at: "t0", by: "owner", action: "chosen", option: "A", note: "old call, filed before judgecall" }] },
      { id: "D-0080", title: "What next for F-005?", effect: { type: "whatnext", feature: "F-005" }, history: [{ at: "t2", by: "owner", action: "chosen", option: "B", note: "not a judge call" }] },
      { id: "D-0090", title: "F-006: the validation judge needs your call", effect: { type: "judgecall", feature: "F-006" }, history: [{ at: "t2", by: "owner", action: "chosen", option: "C" }] },
    ];
    const answers = ownerAnswersFromItems(records, "F-005");
    expect(answers.map((x) => x.item)).toEqual(["D-0070", "D-0079", "D-0081"]);
    expect(answers[1]).toEqual({ item: "D-0079", at: "t1", questions: ['needs the owner: "Interface contracts"'], choice: "changes requested", note: "Use the factory-<job> names. Use Hypothesis." });
    expect(answers[2]).toMatchObject({ choice: "Send it to the test engineer to change the tests" });
    const note = ownerAnswersText(answers);
    expect(note).toHaveLength(1);
    expect(note[0]).toContain("don't ask them again");
    expect(note[0]!.split("\n").slice(1).map((l) => JSON.parse(l).item)).toEqual(["D-0070", "D-0079", "D-0081"]);
    expect(ownerAnswersText([])).toEqual([]);
  });

  it("AC-69: a judge call filed as builddecision before the change is the owner's after a restart; other build decisions aren't", () => {
    expect(judgeCallType("builddecision", "F-005: the validation judge needs your call")).toBe("judgecall");
    expect(judgeCallType("builddecision", "F-005: developer and test engineer disagree on a test")).toBe("builddecision");
    expect(judgeCallType("buildtesting", "F-005: the validation judge needs your call")).toBe("buildtesting");
    expect(judgeCallType("judgecall", "anything")).toBe("judgecall");
  });
});
