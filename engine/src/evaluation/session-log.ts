import * as fs from "node:fs";
import * as path from "node:path";
import { ensureOwnerDir } from "../fsutil";

/**
 * F-032 FR-6, FR-7: a refused-call item keeps its session's Claude Code log
 * until the owner answers it, so the owner can read everything the agent saw
 * and did, tool output included. The copy lives in the engine's private
 * folder (SR-1) and is read only through the console channel.
 */

/** FR-7: a kept log goes after this long even while its item stays open. */
export const KEEP_LOG_MS = 30 * 24 * 60 * 60_000;
/** A log larger than this is kept as its last part, with a note: the newest steps are the ones next to the call. */
export const MAX_KEPT_LOG_BYTES = 50 * 1024 * 1024;
/** Entries one channel page returns, and the most characters it may hold. */
export const LOG_PAGE_ENTRIES = 50;
export const LOG_PAGE_CHARS = 60_000;
/** A tool's output is shown up to this many characters per entry; the file keeps all of it. */
const RESULT_CHARS = 4000;

/** Every `.jsonl` file under `root`, found to a few levels (Claude Code keeps them under `.claude/projects/<folder>/`). */
function logFiles(root: string, depth = 0): string[] {
  if (depth > 4) return [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const e of entries) {
    const full = path.join(root, e.name);
    if (e.isDirectory()) out.push(...logFiles(full, depth + 1));
    else if (e.isFile() && e.name.endsWith(".jsonl")) out.push(full);
  }
  return out;
}

/**
 * FR-6: copies a session home's Claude Code logs into `dest`, owner-only.
 * Returns how many files were kept; 0 when the home holds none.
 */
export function keepSessionLogs(sessionHome: string, dest: string, maxBytes = MAX_KEPT_LOG_BYTES): number {
  const files = logFiles(path.join(sessionHome, ".claude"));
  if (files.length === 0) return 0;
  ensureOwnerDir(dest);
  let n = 0;
  for (const f of files) {
    // One open file is sized and read, so what is copied is what was measured.
    const fd = fs.openSync(f, "r");
    let out: Buffer;
    try {
      const size = fs.fstatSync(fd).size;
      const take = Math.min(size, maxBytes);
      const buf = Buffer.alloc(take);
      const got = fs.readSync(fd, buf, 0, take, size - take);
      if (size <= maxBytes) out = buf.subarray(0, got);
      else {
        // Only the newest part fits; it starts at a line boundary so every kept line still parses.
        const nl = buf.indexOf(10);
        const note = JSON.stringify({ type: "factory-note", text: `The engine kept the last ${maxBytes} of ${size} bytes of this log.` }) + "\n";
        out = Buffer.concat([Buffer.from(note), buf.subarray(nl + 1, got)]);
      }
    } finally {
      fs.closeSync(fd);
    }
    fs.writeFileSync(path.join(dest, `${String(++n).padStart(2, "0")}-${path.basename(f)}`), out, { mode: 0o600 });
  }
  return n;
}

/**
 * FR-7: deletes each kept log folder under `root` whose item is no longer
 * open, or that is older than KEEP_LOG_MS. Returns the item ids deleted.
 */
export async function sweepKeptLogs(root: string, isOpen: (item: string) => Promise<boolean>, now: number): Promise<string[]> {
  let names: string[];
  try {
    names = fs.readdirSync(root);
  } catch {
    return [];
  }
  const gone: string[] = [];
  for (const id of names) {
    if (!/^[A-Z]-\d{4,8}$/.test(id)) continue;
    const dir = path.join(root, id);
    const old = now - fs.statSync(dir).mtimeMs > KEEP_LOG_MS;
    if (old || !(await isOpen(id))) {
      fs.rmSync(dir, { recursive: true, force: true });
      gone.push(id);
    }
  }
  return gone;
}

/** One readable entry of a kept log. */
function entryLines(raw: string): string[] {
  let e: Record<string, unknown>;
  try {
    e = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return [];
  }
  const at = typeof e.timestamp === "string" ? `[${e.timestamp}] ` : "";
  if (e.type === "factory-note") return [`${at}Engine: ${String(e.text)}`];
  if (e.type !== "user" && e.type !== "assistant") return [];
  const msg = (e.message ?? {}) as { content?: unknown };
  const who = e.type === "assistant" ? "Agent" : "Engine";
  const content = typeof msg.content === "string" ? [{ type: "text", text: msg.content }] : Array.isArray(msg.content) ? msg.content : [];
  const out: string[] = [];
  for (const c of content as Array<Record<string, unknown>>) {
    if (c.type === "text" && typeof c.text === "string") out.push(`${at}${who}: ${c.text}`);
    else if (c.type === "tool_use") out.push(`${at}Tool call: ${String(c.name)} ${JSON.stringify(c.input ?? {})}`);
    else if (c.type === "tool_result") {
      const r = typeof c.content === "string"
        ? c.content
        : Array.isArray(c.content) ? (c.content as Array<Record<string, unknown>>).map((x) => (typeof x.text === "string" ? x.text : "")).join("\n") : "";
      out.push(`${at}Tool result${c.is_error ? " (error)" : ""}: ${r.length > RESULT_CHARS ? `${r.slice(0, RESULT_CHARS)} [${r.length} characters in all]` : r}`);
    }
  }
  return out;
}

/**
 * FR-8: one page of a kept log, as plain text entries starting at entry
 * `offset`. `next` is null at the end. The text is the agent's and its
 * tools': the console and app show it as plain text only (SR-3).
 */
export function readKeptLog(dir: string, offset: number): { entries: string[]; next: number | null; total: number } | null {
  const files = logFiles(dir).sort();
  if (files.length === 0) return null;
  const all: string[] = [];
  for (const f of files) {
    for (const line of fs.readFileSync(f, "utf8").split("\n")) if (line.trim()) all.push(...entryLines(line));
  }
  const entries: string[] = [];
  let size = 0;
  let i = offset;
  for (; i < all.length && entries.length < LOG_PAGE_ENTRIES; i++) {
    if (size + all[i]!.length > LOG_PAGE_CHARS && entries.length > 0) break;
    entries.push(all[i]!.slice(0, LOG_PAGE_CHARS));
    size += all[i]!.length;
  }
  return { entries, next: i < all.length ? i : null, total: all.length };
}
