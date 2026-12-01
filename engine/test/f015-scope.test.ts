import { describe, expect, it } from "vitest";
import { ASK_PROGRAMS } from "../src/policy/ask";
import { buildTurn } from "../src/build/worker";

const facts = { feature: "F-005", title: "t", repo: "mesbot", github: "MindsEyeSociety/mesbot", branch: "feature/F-005/dev", worktree: "/w", spec: "s", folder: "f", version: 1, commit: "c".repeat(40), stage: "build" };

describe("F-015 FR-36: a build turn states its scope, not a list of commands", () => {
  it("AC-68: every build turn gives the repo's address, what done is, what others own, and what to do at the edge", () => {
    const turns = (["software-developer", "test-engineer"] as const).flatMap((role) => [
      buildTurn(role, facts),
      buildTurn(role, { ...facts, fix: "[]", fixFrom: "validation" }),
      buildTurn(role, { ...facts, fix: "[]", fixFrom: "conflict" }),
    ]);
    for (const t of turns) {
      expect(t).toContain("on GitHub as MindsEyeSociety/mesbot (https://github.com/MindsEyeSociety/mesbot)");
      expect(t).toMatch(/The scope of this session: your work is done when/);
      expect(t).toMatch(/the engine owns git commits, remotes and pushes, the pull request, GitHub and its issues, CI runs and deployment/);
      expect(t).toMatch(/the owner owns credentials, accounts and approvals/);
      expect(t).toMatch(/write it in your report's not_done and say who can do it, rather than trying it/);
      // The owner chose scope over a list: no held program is named.
      for (const prog of ASK_PROGRAMS) expect(t).not.toMatch(new RegExp(`\\b${prog}\\b`));
    }
    expect(buildTurn("software-developer", facts)).toMatch(/the test engineer owns the tests and test configuration/);
    expect(buildTurn("test-engineer", facts)).toMatch(/the software developer owns the product code/);
  });
});
