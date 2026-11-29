import { describe, expect, it } from "vitest";
import { lateNote, recordedChoices, specWithChoices } from "../src/build/late-choices";

const SPEC = `# Feature: x

- **Spec version:** 5

## 9. Security considerations
| Id | Requirement | Source (analyst / Security and Testability Review) | Status |
|---|---|---|---|
| SEC-7 | a | analyst | Approved |
| SEC-8 | b | analyst | Approved |

## 10. Interface requirements
none

## 12. Change log
| Version | Date | Change | Approved by |
|---|---|---|---|
| 5 | 2026-11-20 | Signed off | Owner |
`;
const B = { n: 3, criterion: "S4.5", item: "D-0050", option: "B", label: "PR review | no direct pushes" };

describe("F-015 FR-32: owner choices after sign-off", () => {
  it("only findings that needed the owner and were only recorded count", () => {
    const rec = (n: number, needs_owner: boolean, recorded?: boolean) => ({ n, criterion: "S1", severity: "High", fix: "", explanation: "", needs_owner, ...(recorded ? { recorded } : {}) });
    expect(recordedChoices([rec(1, true, true), rec(2, true), rec(3, false, true)]).map((r) => r.n)).toEqual([1]);
  });

  it("AC-65: the note lists answered choices only, label word for word", () => {
    expect(lateNote([{ n: 1, criterion: "S1", item: "D-1" }])).toEqual([]);
    const [note] = lateNote([B]);
    expect(note).toMatch(/^Owner decisions after sign-off/);
    expect(note).toContain('"label":"PR review | no direct pushes"');
    expect(note).toMatch(/don't mark it Needs owner/);
  });

  it("AC-65: section 9 gains a row continuing the id prefix, and one change-log row, once", () => {
    const out = specWithChoices(SPEC, [B, { n: 4, criterion: "S1", item: "D-0051" }], "2026-11-29");
    expect(out).toContain("| SEC-8 | b | analyst | Approved |\n| SEC-9 | S4.5: the owner chose option B: PR review \\| no direct pushes | Security and Testability Review #3; D-0050 | Approved |\n\n## 10.");
    expect(out).toMatch(/\| 5 \| 2026-11-29 \| Section 9 gained the owner's choices .*Security and Testability Review #3\. Not signed off again \| Owner \(D-0050\) \|\n$/);
    expect(out).not.toContain("D-0051");
    expect(specWithChoices(out, [B], "2026-11-30")).toBe(out);
  });

  it("a backslash in a label can't undo the pipe escaping", () => {
    const out = specWithChoices(SPEC, [{ ...B, label: "a\\| b" }], "2026-11-29");
    expect(out).toContain("option B: a\\\\\\| b |");
  });

  it("a spec with an empty section 9 gets the table", () => {
    const out = specWithChoices("- **Spec version:** 2\n\n## 9. Security considerations\n\n## 10. X\n", [B], "2026-11-29");
    expect(out).toContain("| SR-1 | S4.5: the owner chose option B");
  });
});
