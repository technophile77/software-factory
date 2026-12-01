import * as fs from "node:fs";
import * as path from "node:path";
import type { Git } from "../git";
import type { CalibrationTask } from "./tasks";

/** Commits in a fixture repo carry no person's name: they are the master task's, not anyone's work. */
const IDENTITY = { name: "factory calibration", email: "calibration@factory.invalid" };

export interface Fixture {
  path: string;
  gitDir: string;
  base: string;
  head: string;
}

/** Fixture paths were checked by the schema; this keeps a write inside the folder even if that check changes. */
function inside(root: string, rel: string): string {
  const p = path.resolve(root, rel);
  if (!p.startsWith(root + path.sep)) throw new Error(`fixture path ${JSON.stringify(rel)} leaves its folder`);
  return p;
}

function writeTree(root: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    const p = inside(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  }
}

/**
 * F-002 A-23: the task's repo in `dir` (which must not exist), one commit for
 * `base` and one for `head`, so the role reviews the diff between them as it
 * would a feature branch.
 */
export async function materialize(git: Git, dir: string, task: Pick<CalibrationTask, "base" | "head">): Promise<Fixture> {
  const root = path.resolve(dir);
  fs.mkdirSync(root, { recursive: false });
  await git.out(root, ["init", "-q", "-b", "main"]);
  writeTree(root, task.base);
  await git.out(root, ["add", "-A"]);
  await git.out(root, ["commit", "-q", "--no-verify", "-m", "base"], { identity: IDENTITY });
  const base = await git.out(root, ["rev-parse", "HEAD"]);
  for (const rel of Object.keys(task.base)) if (!(rel in task.head)) fs.rmSync(inside(root, rel));
  writeTree(root, task.head);
  await git.out(root, ["add", "-A"]);
  await git.out(root, ["commit", "-q", "--no-verify", "--allow-empty", "-m", "head"], { identity: IDENTITY });
  const head = await git.out(root, ["rev-parse", "HEAD"]);
  return { path: root, gitDir: path.join(root, ".git"), base, head };
}
