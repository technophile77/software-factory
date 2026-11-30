import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

/**
 * What a read-only checkout looks like, path by path, so a check after a
 * read-only session can say which paths changed (SR-10). A whole-tree hash
 * could only say that something did, and mesbot's D-0058 to D-0062 left
 * nobody able to tell what.
 */
export type CheckoutState = ReadonlyMap<string, string>;

const hash = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

export async function checkoutState(out: (args: string[]) => Promise<string>, worktree: string): Promise<CheckoutState> {
  const state = new Map<string, string>();
  const link = path.join(worktree, ".git");
  state.set(".git", fs.existsSync(link) ? hash(fs.readFileSync(link, "utf8")) : "missing");
  // -z keeps names verbatim; with no renames, every entry is "XY name".
  for (const entry of (await out(["status", "--porcelain", "-z", "--no-renames", "--untracked-files=all", "--ignored"])).split("\0")) {
    if (entry.length > 3) state.set(entry.slice(3), `status ${entry.slice(0, 2)}`);
  }
  // Status alone misses a second edit to a file already changed; each file's diff catches it.
  const diff = await out(["diff", "HEAD", "--binary", "--no-renames", "--no-color", "--no-ext-diff"]);
  for (const part of diff.split(/^(?=diff --git )/m)) {
    if (!part.startsWith("diff --git ")) continue;
    const nl = part.indexOf("\n");
    const header = nl < 0 ? part : part.slice(0, nl);
    const named = / b\/(.+)$/.exec(header)?.[1] ?? header;
    state.set(named, `${state.get(named) ?? ""} diff ${hash(part)}`);
  }
  return state;
}

/** The paths whose state differs, sorted, so the same change always reads the same. */
export function changedPaths(before: CheckoutState, after: CheckoutState): string[] {
  const keys = new Set([...before.keys(), ...after.keys()]);
  return [...keys].filter((k) => before.get(k) !== after.get(k)).sort();
}

/** The changed paths in plain words for an item or a log line, at most `max` of them. */
export function pathList(paths: readonly string[], max = 20): string {
  const shown = paths.slice(0, max).join(", ");
  return paths.length > max ? `${shown} and ${paths.length - max} more` : shown;
}
