import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import { writeFileAtomic } from "../fsutil";
import { jsonFileContent, parseJsonFile } from "../schemas/json-file";
import { programName, splitWords } from "../policy/ask";

/**
 * F-027 FR-15, FR-16: every overrule becomes a precedent the orchestrator
 * must read and cite; an overruled held command is then denied by code.
 * Only engine code writes the file (SR-6).
 */

export const PRECEDENTS_SCHEMA = "decision-precedents/1.0";
/** On the config repo's factory/state. */
export const PRECEDENTS_PATH = "precedents.json";

const text = (max: number) => z.string().max(max);
const itemId = z.string().regex(/^[DTHSMNE]-\d{4,}$/);

export const precedent = z.strictObject({
  id: z.string().regex(/^P-\d{4,}$/),
  item: itemId,
  /** The decision source as the policy table names it: `<kind>/<effect type>` or `<kind>/<category>`. */
  source: text(100),
  question: text(500),
  orchestrator_option: text(500),
  owner_option_or_answer: text(4000),
  note: text(4000).optional(),
  command: z.strictObject({ program: text(64), subcommand: text(64).optional(), role: text(64) }).optional(),
  at: text(40),
});
export type Precedent = z.infer<typeof precedent>;

export const decisionPrecedents = z.strictObject({
  schema: z.literal(PRECEDENTS_SCHEMA),
  precedents: z.array(precedent).max(2000),
});
export type PrecedentFile = z.infer<typeof decisionPrecedents>;

export const emptyPrecedents = (): PrecedentFile => ({ schema: PRECEDENTS_SCHEMA, precedents: [] });

export function parsePrecedents(raw: Buffer | string | null): PrecedentFile {
  return raw === null ? emptyPrecedents() : parseJsonFile(PRECEDENTS_PATH, raw, decisionPrecedents);
}

export function precedentsContent(f: PrecedentFile): string {
  return jsonFileContent(PRECEDENTS_PATH, f, decisionPrecedents);
}

export const contentHash = (content: string | Buffer | null): string => crypto.createHash("sha256").update(content ?? "").digest("hex");

export function nextPrecedentId(f: PrecedentFile): string {
  const max = f.precedents.reduce((m, p) => Math.max(m, Number(p.id.slice(2))), 0);
  return `P-${String(max + 1).padStart(4, "0")}`;
}

/** The decision source a precedent and an item share (FR-16). */
export function sourceKey(s: { kind: string; effectType?: string; category?: string }): string {
  return `${s.kind}/${s.effectType ?? s.category ?? "-"}`;
}

/** FR-16: the precedents a decide report must name, relied on or set aside: those of the same source. */
export function matchingPrecedents(f: PrecedentFile, source: string): Precedent[] {
  return f.precedents.filter((p) => p.source === source);
}

/**
 * FR-15: the precedent that denies a held command by code: same program and,
 * when the precedent names one, the same subcommand within the next few
 * words (as the ask rule reads them). Role doesn't narrow it: the owner
 * overruled the command, not who ran it.
 */
export function commandPrecedent(f: PrecedentFile, command: string): Precedent | null {
  const words = splitWords(command);
  if (!words) return null;
  const ns = words.map(programName);
  for (const p of f.precedents) {
    const c = p.command;
    if (!c) continue;
    for (let i = 0; i < ns.length; i++) {
      if (ns[i] !== c.program) continue;
      if (!c.subcommand || ns.slice(i + 1, i + 8).includes(c.subcommand)) return p;
    }
  }
  return null;
}

/**
 * SR-6: the hash of the precedent file as the engine last wrote it, kept in
 * the engine folder. At start a file whose hash differs, or that fails its
 * schema, sends every decision of the project to the owner.
 */
export class PrecedentSeal {
  constructor(private readonly file: string) {}

  read(): Record<string, string> {
    try {
      const v = JSON.parse(fs.readFileSync(this.file, "utf8")) as { schema?: string; projects?: Record<string, string> };
      return v.schema === "precedent-seal/1.0" && v.projects && typeof v.projects === "object" ? v.projects : {};
    } catch {
      return {};
    }
  }

  get(project: string): string | undefined {
    return this.read()[project];
  }

  set(project: string, hash: string): void {
    const projects = { ...this.read(), [project]: hash };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileAtomic(this.file, JSON.stringify({ schema: "precedent-seal/1.0", projects }, null, 2) + "\n");
  }
}
