import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import { writeFileAtomic } from "../fsutil";
import { jsonFileContent, parseJsonFile } from "../schemas/json-file";

/**
 * F-027 FR-14: the owner's pause of delegation, per project, in the engine
 * folder so it survives a restart and never touches the manifest. Only
 * engine code writes it (SR-6).
 */

export const PAUSE_SCHEMA = "delegation-pause/1.0";
export const PAUSE_FILE = "delegation-pause.json";

export const delegationPause = z.strictObject({
  schema: z.literal(PAUSE_SCHEMA),
  projects: z.record(z.string().max(200), z.strictObject({ paused_at: z.string().max(40) })),
});

export class PauseStore {
  private readonly file: string;

  constructor(home: string) {
    this.file = path.join(home, PAUSE_FILE);
  }

  private read(): z.infer<typeof delegationPause> {
    let raw: Buffer;
    try {
      raw = fs.readFileSync(this.file);
    } catch {
      return { schema: PAUSE_SCHEMA, projects: {} };
    }
    // A damaged file can't say delegation is on, so it reads as every project paused.
    try {
      return parseJsonFile(this.file, raw, delegationPause);
    } catch {
      return { schema: PAUSE_SCHEMA, projects: { "*": { paused_at: "" } } };
    }
  }

  paused(project: string): boolean {
    const p = this.read().projects;
    return project in p || "*" in p;
  }

  pausedAt(project: string): string | null {
    const p = this.read().projects;
    return p[project]?.paused_at ?? p["*"]?.paused_at ?? null;
  }

  set(project: string, paused: boolean, at: string): void {
    const cur = this.read();
    const projects = { ...cur.projects };
    if (paused) projects[project] = { paused_at: at };
    else {
      delete projects[project];
      // Writing the file again replaces a damaged one's catch-all; projects the owner paused keep their own entries.
      delete projects["*"];
    }
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileAtomic(this.file, jsonFileContent(this.file, { schema: PAUSE_SCHEMA, projects }, delegationPause));
  }
}
