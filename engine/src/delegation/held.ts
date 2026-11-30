import { ASK_PROGRAMS, ASK_SUBCOMMANDS, programName, splitWords } from "../policy/ask";

/**
 * F-027 FR-13 (owner, 2026-11-29 02:25Z to 03:35Z): the held commands in
 * three lists, in code. The lists are the owner's own words; widening or
 * moving an entry needs his approval.
 */

/** (b) Refused for every role, with no item and no model session (H-0305). */
export const DENIED_PROGRAMS: readonly string[] = [
  "vercel", "netlify", "fly", "flyctl", "heroku", "doppler", "op", "vault", "gam", "railway",
  // The owner-only list until 2026-11-30, when the owner had them refused too.
  "gh", "ssh", "terraform", "aws", "az", "gcloud", "gsutil", "bq", "kubectl", "helm", "pulumi",
];
export const DENIED_SUBCOMMANDS: readonly (readonly [string, string])[] = [
  ["git", "push"], ["npm", "publish"], ["twine", "upload"], ["cargo", "publish"], ["npm", "login"], ["git", "credential"],
];
/** (a) Always the owner's, blocking as before. Empty since 2026-11-30; a command the engine can't split still lands here. */
export const OWNER_ONLY_PROGRAMS: readonly string[] = [];

export type HeldList = "denied" | "owner" | "orchestrator";

export interface Held {
  list: HeldList;
  /** What matched, as the ask rule names it: a program, or `program subcommand`. */
  matched: string;
  program: string;
  subcommand?: string;
}

const UNSPLIT = "a command the engine can't split into words";

/** Every word of a command as the ask rule reads it (folders, `.exe` and case dropped; backslashes read both ways). */
function names(words: string[]): string[] {
  return words.flatMap((w) => (w.includes("\\") ? [programName(w), programName(w.replace(/\\/g, ""))] : [programName(w)]));
}

/** `prog sub` within the next few words, so options in between still match (as the ask rule). */
function subcommandAt(ns: string[], prog: string, sub: string): boolean {
  for (let i = 0; i < ns.length; i++) {
    if (ns[i] !== prog) continue;
    for (let j = i + 1; j < ns.length && j < i + 8; j++) if (ns[j] === sub) return true;
  }
  return false;
}

/**
 * Which list a held command falls in, or null when nothing in it is held.
 * Every match in the command counts, and the strictest list wins: a command
 * that runs `docker` and `git push` is denied. A command the engine can't
 * split stays with the owner, as before: it could hide anything on the lists.
 */
export function classifyHeld(command: string, extra: readonly string[] = []): Held | null {
  const words = splitWords(command);
  if (words === null) return { list: "owner", matched: UNSPLIT, program: UNSPLIT };
  const ns = names(words);
  for (const [prog, sub] of DENIED_SUBCOMMANDS) if (subcommandAt(ns, prog, sub)) return { list: "denied", matched: `${prog} ${sub}`, program: prog, subcommand: sub };
  for (const n of ns) if (DENIED_PROGRAMS.includes(n)) return { list: "denied", matched: n, program: n };
  for (const n of ns) if (OWNER_ONLY_PROGRAMS.includes(n)) return { list: "owner", matched: n, program: n };
  const rest = new Set([...ASK_PROGRAMS, ...extra.map((e) => e.toLowerCase())]);
  for (const [prog, sub] of ASK_SUBCOMMANDS) if (subcommandAt(ns, prog, sub)) return { list: "orchestrator", matched: `${prog} ${sub}`, program: prog, subcommand: sub };
  for (let i = 0; i < ns.length; i++) {
    const n = ns[i]!;
    if (!rest.has(n)) continue;
    // The subcommand is the next word that isn't an option, for precedents (FR-15).
    const sub = ns.slice(i + 1).find((w) => w && !w.startsWith("-"));
    return { list: "orchestrator", matched: n, program: n, ...(sub ? { subcommand: sub } : {}) };
  }
  return null;
}
