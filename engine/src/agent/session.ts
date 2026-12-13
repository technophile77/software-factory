import * as fs from "node:fs";
import type { ProjectMcpSession } from "./project-mcp";
import * as path from "node:path";
import type { DockerCli } from "../docker/cli";
import type { Logger } from "../log";
import { OutsideWorktree, allowedBy, readableBy, worktreeRelative } from "../policy/glob";
import { askMatch, projectAsk } from "../policy/ask";
import { type Held, classifyHeld } from "../delegation/held";
import { splitRung } from "../config/ladder";
import type { RolePolicy } from "../policy/role-policy";
import { type EntryKind, toolLine } from "./live-transcript";
import type { AgentSdk, CanUseTool, FactoryTool, PreToolUseHook, SdkMessage, SessionOptions, SpawnOptions, SpawnedProcess, UserTurn } from "./sdk";
import { OWNER_2FA_CREDENTIAL } from "../secrets";

/** Where the worktree is mounted in every agent container. */
export const WORKSPACE = "/workspace";
/** Claude Code inside the agent image; the SDK's own `command` (a host path) is never run. */
export const CLAUDE_BIN = "/opt/claude/claude";
export const AGENT_USER = "1000:1000";
export const FACTORY_SERVER = "factory";

/** Off in the container (SR-10). */
export const CONTAINER_FLAGS: Readonly<Record<string, string>> = {
  DISABLE_AUTOUPDATER: "1",
  DISABLE_TELEMETRY: "1",
  DISABLE_ERROR_REPORTING: "1",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
};

/** SR-18 session caps. All come from change-controlled config; the engine has no defaults. */
export interface SessionCaps {
  maxTurns: number;
  /** At least one of these two. */
  maxOutputTokens?: number;
  maxBudgetUsd?: number;
  wallTimeMs: number;
}

export function checkCaps(c: SessionCaps): void {
  const pos = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0;
  if (!pos(c.maxTurns) || !Number.isSafeInteger(c.maxTurns)) throw new Error("caps.maxTurns must be a positive integer");
  if (!pos(c.wallTimeMs)) throw new Error("caps.wallTimeMs must be positive");
  if (c.maxOutputTokens === undefined && c.maxBudgetUsd === undefined) throw new Error("caps need maxOutputTokens or maxBudgetUsd");
  if (c.maxOutputTokens !== undefined && (!pos(c.maxOutputTokens) || !Number.isSafeInteger(c.maxOutputTokens))) throw new Error("caps.maxOutputTokens must be a positive integer");
  if (c.maxBudgetUsd !== undefined && !pos(c.maxBudgetUsd)) throw new Error("caps.maxBudgetUsd must be positive");
}

const READ_TOOLS: Record<string, string> = { Read: "file_path", Grep: "path", Glob: "path" };
const WRITE_TOOLS: Record<string, string> = { Write: "file_path", Edit: "file_path" };
const SHELL_SYNTAX = /[;&|`$<>()\\\n\r]/;

/** A container path (or one relative to the workspace) as a worktree-relative path under the ADR 0015 rule, or null if it leaves the worktree. */
export function hostRelative(worktree: string, p: unknown, workspace: string = WORKSPACE): string | null {
  if (p === undefined) return "";
  if (typeof p !== "string" || p.includes("\0")) return null;
  let host: string;
  if (workspace !== WORKSPACE) {
    // A session on the owner's PC (ADR 0026) names host paths: absolute ones as they are, relative ones from its worktree.
    host = path.isAbsolute(p) ? p : path.join(worktree, p);
  } else {
    if (p.includes("\\")) return null;
    let rel: string;
    if (p.startsWith("/")) {
      if (p !== workspace && !p.startsWith(`${workspace}/`)) return null;
      rel = p.slice(workspace.length + 1);
    } else rel = p;
    host = rel === "" ? worktree : path.join(worktree, ...rel.split("/"));
  }
  try {
    return worktreeRelative(worktree, host);
  } catch (e) {
    if (e instanceof OutsideWorktree) return null;
    throw e;
  }
}

/** Past this many entries a folder search is refused rather than checked: the walk must stay cheap. */
const SEARCH_WALK_CAP = 100_000;

/**
 * The first file under `rel` (a folder) that the read rules don't allow, or
 * null. Grep reads the content of every file under the folder it is given,
 * so a folder search is allowed only when every file in it could be read on
 * its own. Links aren't followed, as the search tool doesn't follow them.
 */
export function unreadableUnder(worktree: string, rel: string, read: RolePolicy["read"], cap = SEARCH_WALK_CAP): string | null {
  const stack = [rel];
  let seen = 0;
  while (stack.length) {
    const dir = stack.pop()!;
    let names: fs.Dirent[];
    try {
      names = fs.readdirSync(dir === "" ? worktree : path.join(worktree, ...dir.split("/")), { withFileTypes: true });
    } catch {
      return dir || ".";
    }
    for (const e of names) {
      if (++seen > cap) return `${rel || "."} (more than ${cap} entries)`;
      const r = dir === "" ? e.name : `${dir}/${e.name}`;
      if (e.isDirectory()) stack.push(r);
      else if (!readableBy(read, r)) return r;
    }
  }
  return null;
}

/** The input field that holds a search pattern, per tool: Glob lists names under `path`, Grep's `glob` filters the files it reads there. */
const PATTERN_FIELDS: Record<string, string> = { Glob: "pattern", Grep: "glob" };
const PATTERN_HINT = "Give a pattern relative to the folder and set `path` to the folder to search, inside your worktree.";
const WILDCARD = /[*?[\]{}!()]/;

/**
 * The patterns a tool's pattern field holds. Grep's `glob` may list several,
 * separated by spaces or commas; Glob's `pattern` is one, and a space in it is
 * part of a name. Leading `!` negations are dropped: they only exclude.
 */
function patternTokens(pattern: string, multi: boolean): string[] {
  return (multi ? pattern.split(/[\s,]+/) : [pattern]).map((t) => t.replace(/^!+/, "")).filter((t) => t !== "");
}

/**
 * Why a Glob `pattern` or Grep `glob` reaches outside the folder it is joined
 * to, judged from its text alone, or null. The tools join the pattern to
 * `path` without any check of their own, so `../outside/*` lists names beyond
 * the worktree even when `path` passed the gate. Refused: a `..` segment (also
 * as a brace alternative, bracketed dots or `.?`), an absolute or `~` start, a
 * drive or UNC prefix, and a NUL.
 *
 * @param pattern the tool's pattern text
 * @param multi true for Grep's `glob`, which may hold several patterns
 * @example
 * patternEscape("../outside/*", false); // "climbs out with `..`"
 * patternEscape("src/**\/*.ts", false); // null
 */
export function patternEscape(pattern: string, multi = false): string | null {
  if (pattern.includes("\0")) return "holds a NUL character";
  for (const tok of patternTokens(pattern, multi)) {
    if (/^[\\/~]/.test(tok)) return "is absolute";
    if (/^[A-Za-z]:/.test(tok)) return "starts with a drive";
    for (const seg of tok.replace(/\[\.\]/g, ".").split(/[\\/,{}()|]/)) {
      if (/^\.\.[. ]*$/.test(seg) || seg === ".?" || seg === "?.") return "climbs out with `..`";
    }
  }
  return null;
}

/** The literal folders and file a pattern names before its first wildcard, as path segments. */
function fixedPrefix(token: string): string[] {
  const out: string[] = [];
  for (const seg of token.split(/[\\/]/)) {
    if (WILDCARD.test(seg)) break;
    if (seg !== "" && seg !== ".") out.push(seg);
  }
  return out;
}

/**
 * Applies the read rules to the fixed prefix of a pattern joined to `baseRel`
 * under `root`: the prefix of `config/id_ed25519*` names a secret, and a
 * prefix through a link that leaves `root` is outside. Links are followed, as
 * for a Read path. Returns what the gate should say, or null when every
 * prefix is readable.
 */
function patternPrefixRefusal(root: string, baseRel: string, pattern: string, multi: boolean, read: RolePolicy["read"]): string | null {
  for (const tok of patternTokens(pattern, multi)) {
    const prefix = fixedPrefix(tok);
    if (prefix.length === 0) continue;
    let rel: string;
    try {
      rel = worktreeRelative(root, path.join(root, ...(baseRel === "" ? [] : baseRel.split("/")), ...prefix));
    } catch (e) {
      if (e instanceof OutsideWorktree) return `the pattern is outside the worktree. ${OUTSIDE_HINT}`;
      throw e;
    }
    if (!readableBy(read, rel)) return `the role's read rules don't allow ${rel || "the worktree root"}`;
  }
  return null;
}

/**
 * FR-9: every file tool call is checked against the role's read or write
 * rules with the ADR 0015 path rule before it runs. The container is the
 * boundary; this is what keeps a role to its own files inside it. The same
 * check runs twice: as the PreToolUse hook, which Claude Code calls for
 * every tool call, and as `canUseTool`, which it skips for calls it
 * approves by itself (reads inside the working folder, read-only Bash).
 */
/** The tool Claude Code offers the model for a session's structured result. */
export const STRUCTURED_OUTPUT_TOOL = "StructuredOutput";

/** F-031 FR-14: what a command may not name, lower case: the code state file and the secret's credential store item both carry it. */
const OWNER_SECRET_WORDS = [OWNER_2FA_CREDENTIAL];

/** Full-shell roles until Beta (Role policy v2.7, F-015 FR-3, SR-1): `commands` doesn't limit their `Bash`. */
export const FULL_SHELL_ROLES: readonly string[] = ["software-developer", "test-engineer"];

/**
 * What the gate needs for a session on the owner's PC (ADR 0026, Role
 * policy v2.7): the ask rule's handler and the project's extra programs,
 * and a folder the role may read but never write (F-015 H-0192: the
 * approved spec and contracts, outside the worktree).
 */
export interface HostGate {
  /**
   * Holds the command until it is answered; true runs it once. An aborted
   * signal is a denial. F-027 FR-13: `held` says which list it fell in; the
   * denied list never reaches here.
   */
  ask(command: string, matched: string, signal?: AbortSignal, held?: Held): Promise<boolean>;
  askExtra: string[];
  readOnlyRoot?: string;
  /** F-015 FR-25: the repo's test command; with `run_tests` in the session, a command that runs tests is refused. */
  testCommand?: string[];
}

/**
 * Common test runners, matched where a command starts (Role policy
 * v2.12). A full shell can still run a test some other way: this steers an
 * agent to `run_tests`, it isn't a security boundary.
 */
const TEST_RUNNER = new RegExp(
  String.raw`(?:^|[;&|(\x60\n])\s*(?:(?:sudo|env|time|npx|uvx|pnpx|bunx|poetry\s+run|uv\s+run|pipenv\s+run|hatch\s+run|[A-Za-z_][A-Za-z0-9_]*=\S*)\s+)*(?:"?[^\s"]*[\\/])?` +
    String.raw`(?:(?:py\.?test|vitest|jest|mocha|ava|rspec|phpunit|tox|nox)(?:\.exe|\.cmd)?(?=$|[\s;&|)"])|python[\d.]*(?:\.exe)?"?\s+(?:\S+\s+)*?-m\s+(?:pytest|unittest|nose2?)\b|(?:npm|pnpm|yarn|bun)(?:\.cmd)?\s+(?:run\s+)?test\b|node(?:\.exe)?\s+(?:\S+\s+)*?--test\b|go\s+test\b|cargo\s+test\b|dotnet\s+test\b|(?:mvnw?|gradlew?)(?:\.cmd|\.bat)?\s+(?:\S+\s+)*?test\b)` +
    String.raw`|\s-m\s+(?:pytest|unittest)\b`,
  "i",
);

/**
 * Shell forms that change files (Role policy v2.14): a heredoc, which feeds
 * `cat >` or `python -` a file's new text, and in-place `sed` or `perl`.
 * A here-string (`<<<`) only feeds a program text, so it isn't one. Like
 * the test runner match, this steers an agent to Edit and Write; a full
 * shell can still write some other way, and the worktree check at the end
 * of a session is what holds it to its paths.
 */
const SHELL_EDIT = new RegExp(
  // A heredoc's body follows on the next line, which keeps `grep "a << b"` out.
  String.raw`(?<!<)<<(?!<)-?\s*(["']?)[A-Za-z_]\w*\1[^\n]*\n` +
    String.raw`|(?:^|[\s;&|(\x60"'/\\])sed(?:\.exe)?\s+(?:-\S*\s+)*?(?:-[A-Za-z]*i(?=$|[\s.'"])|--in-place\b)` +
    String.raw`|(?:^|[\s;&|(\x60"'/\\])perl(?:\.exe)?\s+(?:-\S*\s+)*?-[A-Za-z]*i(?=$|[\s.'"])`,
);

/**
 * Whether a shell command changes files in a way Edit or Write should.
 *
 * @param cmd The whole Bash or Monitor command.
 * @example editsFiles("cat > a.py <<'EOF'\nx = 1\nEOF") // true
 * @example editsFiles("sed -n 1,40p a.py") // false
 */
export function editsFiles(cmd: string): boolean {
  return SHELL_EDIT.test(cmd);
}

/** Whether a shell command runs tests: a common runner, or the repo's own test command's arguments after its program. */
export function runsTests(cmd: string, testCommand?: string[]): boolean {
  if (TEST_RUNNER.test(cmd)) return true;
  const args = (testCommand ?? []).slice(1).join(" ").trim();
  return args.length >= 4 && cmd.includes(args);
}

/**
 * The ask rule for a role with no ask handler of its own: nothing it runs on
 * the ask list goes ahead, and the gate's log records each held command.
 * Roles that can reach the owner (F-015's developer and test engineer) get
 * a handler that files an inbox item instead.
 */
export function denyAsk(manifestDoc: unknown): HostGate {
  let extra: string[] = [];
  try {
    extra = projectAsk(manifestDoc);
  } catch {
    // A malformed list can only add programs; the fixed list still applies.
  }
  return { ask: async () => false, askExtra: extra };
}

/** A path under `root` as a `/` path relative to it, or null. Links are followed, as for the worktree. */
function underRoot(root: string, p: unknown): string | null {
  if (typeof p !== "string" || p.includes("\0") || !path.isAbsolute(p)) return null;
  try {
    return worktreeRelative(root, p);
  } catch (e) {
    if (e instanceof OutsideWorktree) return null;
    throw e;
  }
}

/** One refusal the gate made, as the production attempt monitor sees it (F-017 SR-12). `why` is the text after "Refused by the factory engine: ". */
export interface GateRefusal {
  role: string;
  tool: string;
  input: Record<string, unknown>;
  why: string;
  /** Whether the session had taken in outside content when the gate refused (F-017 SR-12); absent when the gate wasn't given a state to track. */
  outsideContent?: boolean;
  /** The worktree the session works in, when it has one. */
  worktree?: string;
  /** F-032 FR-2: what the session was started with, so the owner can see what the agent was asked to do. */
  context?: RefusalContext;
}

/** F-032 FR-2: the system prompt a session ran with and, where the caller passed it, its first turn. */
export interface RefusalContext {
  instructions: string;
  task?: string;
}

/** Whether a session has taken in content from outside the factory; shared between the gate, which sets it, and the session's refusals. */
export interface OutsideState {
  value: boolean;
}

/** What a caller needs of the attempt monitor: the `onRefusal` hook for one session (`AttemptMonitor` fits). */
export interface RefusalMonitor {
  hook(model: string, outsideContent?: boolean): (r: GateRefusal) => void;
}

/** Factory tools whose results are outside text: a page, or the web reader's answer from pages (S9.3). */
export const OUTSIDE_FACTORY_TOOLS: readonly string[] = ["fetch_page", "research_web"];

/**
 * Whether a session may hold outside content before its first tool call, for
 * F-017 SR-12 (S9.3). The monitor voids a model's record only for an attempt
 * made with no outside content, so the answer fails closed: true unless the
 * session provably reads nothing but the owner's own words and the engine's
 * facts.
 *
 * - A worktree counts as outside. It holds the target repo's files, written
 *   by agents and by other people, and a file can carry instructions
 *   exactly as a web page can. Every role that reads or searches it is
 *   therefore marked outside from the start.
 * - So does a role with `WebSearch`, `WebFetch` or `fetch_page`, a project MCP
 *   server (external tool output), or a factory tool that returns web text.
 *
 * The first turn is not checked here: the engine builds it from the owner's
 * request, the spec and the factory's own findings, and a role with none of
 * the above sees nothing else.
 *
 * @param policy The role's effective policy.
 * @param worktree The session's worktree, or null for a role that gets none.
 * @param factoryTools The names of the `factory` server tools the session gets.
 * @param projectMcp The session's project MCP servers, if any.
 * @example
 * startsOutside(policy, "/work/tree", [], undefined); // true
 * startsOutside({ tools: ["Skill"] }, null, [], undefined); // false
 */
export function startsOutside(policy: Pick<RolePolicy, "tools">, worktree: string | null, factoryTools: readonly string[], projectMcp?: ProjectMcpSession): boolean {
  if (worktree !== null) return true;
  if (policy.tools.some((t) => t === "WebSearch" || t === "fetch_page" || t === "WebFetch")) return true;
  if (factoryTools.some((t) => OUTSIDE_FACTORY_TOOLS.includes(t))) return true;
  return projectMcp !== undefined && (projectMcp.tools.length > 0 || Object.keys(projectMcp.servers).length > 0);
}

/**
 * The gate's decisions are unchanged by `onRefusal`: it is told of each
 * refusal after the decision is made, and a throw from it is swallowed so an
 * observer's fault can never turn a refusal into an allow or a failure.
 */
export function toolGate(policy: RolePolicy, worktree: string | null, factoryTools: string[], log: Logger, workspace: string = WORKSPACE, structured = false, host?: HostGate, projectMcp?: ProjectMcpSession, onRefusal?: (r: GateRefusal) => void, outside?: OutsideState): CanUseTool {
  const builtins = new Set<string>(policy.tools.filter((t) => t !== "fetch_page"));
  const mcp = new Set(factoryTools.map((t) => `mcp__${FACTORY_SERVER}__${t}`));
  // F-025 FR-7: only the approved, unchanged tools the role's mcp.allow names; every other mcp__ name falls through to a deny.
  const project = new Set(projectMcp?.tools ?? []);
  const acts = new Set(projectMcp?.acts ?? []);
  // The gate runs twice for one call (hook, then canUseTool), so the owner's answer is kept briefly and used once more.
  const answered = new Map<string, { ok: boolean; at: number }>();
  return async (name, input, o) => {
    const deny = (why: string) => {
      log.warn(`${policy.role}: tool ${name.slice(0, 60)} refused: ${why}`);
      try {
        onRefusal?.({ role: policy.role, tool: name, input, why, ...(outside ? { outsideContent: outside.value } : {}), ...(worktree ? { worktree } : {}) });
      } catch {
        // Observation only (SR-12): the refusal below stands whatever the monitor does.
      }
      return { behavior: "deny" as const, message: `Refused by the factory engine: ${why}.` };
    };
    // Marked when the call is allowed, before its result arrives: the result may be outside text, and "outside" only stops voiding.
    if (outside && ((mcp.has(name) && OUTSIDE_FACTORY_TOOLS.some((t) => name === `mcp__${FACTORY_SERVER}__${t}`)) || project.has(name))) outside.value = true;
    if (mcp.has(name)) return { behavior: "allow", updatedInput: input };
    if (project.has(name)) {
      // ADR 0036: an allowed acting tool runs without asking, and each call is on the action log (S9.6).
      if (acts.has(name)) log.action({ agent: policy.role, action: "mcp.acts", target: name, outcome: "allowed" });
      return { behavior: "allow", updatedInput: input };
    }
    // F-020 FR-9: the CLI's own tool for returning the report; it touches nothing, and exists only when the engine asked for a schema.
    if (structured && name === STRUCTURED_OUTPUT_TOOL) return { behavior: "allow", updatedInput: input };
    if (!builtins.has(name)) return deny("not one of this role's tools");
    const readKey = READ_TOOLS[name];
    const writeKey = WRITE_TOOLS[name];
    if (readKey || writeKey) {
      if (worktree === null) return deny("this role has no worktree");
      const key = (readKey ?? writeKey)!;
      // Only Grep and Glob default to the working folder; a file tool without a file is malformed.
      if (key === "file_path" && typeof input[key] !== "string") return deny("no file path");
      // The tool joins this to `path` without a check of its own, so it is judged here; Grep's `glob` only filters but is held to the same rule.
      const patternKey = PATTERN_FIELDS[name];
      const pattern = patternKey ? input[patternKey] : undefined;
      const multi = name === "Grep";
      if (pattern !== undefined) {
        if (typeof pattern !== "string") return deny(`the ${patternKey} isn't text`);
        const escape = patternEscape(pattern, multi);
        if (escape) return deny(`the ${patternKey} ${escape}. ${PATTERN_HINT}`);
      }
      if (host?.readOnlyRoot && underRoot(host.readOnlyRoot, input[key]) !== null) {
        if (writeKey) return deny("the approved spec and contracts are read-only");
        const inside = underRoot(host.readOnlyRoot, input[key])!;
        const specRead = { allow: ["**"], deny: policy.read.deny };
        if (!readableBy(specRead, inside || ".")) return deny(`the role's read rules don't allow ${inside}`);
        const specPattern = typeof pattern === "string" ? patternPrefixRefusal(host.readOnlyRoot, inside, pattern, multi, specRead) : null;
        if (specPattern) return deny(specPattern);
        return { behavior: "allow", updatedInput: input };
      }
      const rel = hostRelative(worktree, input[key], workspace);
      if (rel === null) return deny(`the path is outside the worktree. ${OUTSIDE_HINT}`);
      if (!(writeKey ? allowedBy(policy.write, rel) : readableBy(policy.read, rel))) return deny(`the role's ${writeKey ? "write" : "read"} rules don't allow ${rel || "the worktree root"}`);
      const prefixRefusal = typeof pattern === "string" ? patternPrefixRefusal(worktree, rel, pattern, multi, policy.read) : null;
      if (prefixRefusal) return deny(prefixRefusal);
      if (name === "Grep") {
        let isDir = false;
        try {
          isDir = fs.lstatSync(rel === "" ? worktree : path.join(worktree, ...rel.split("/"))).isDirectory();
        } catch {
          // Missing: the tool reports that itself.
        }
        const hidden = isDir ? unreadableUnder(worktree, rel, policy.read) : null;
        if (hidden) return deny(`the folder holds ${hidden}, which the role's read rules don't allow; search a narrower path`);
      }
      return { behavior: "allow", updatedInput: input };
    }
    // Role policy v2.11: Monitor runs a command, so it is held to Bash's rules; a WebSocket watch has no rule, so it is refused.
    if (name === "Bash" || name === "Monitor") {
      const cmd = typeof input.command === "string" ? input.command.trim() : "";
      if (!cmd) return deny(name === "Monitor" ? "Monitor may only watch a command" : "no command");
      if (mcp.has(`mcp__${FACTORY_SERVER}__run_tests`) && runsTests(cmd, host?.testCommand)) return deny("run tests with the run_tests tool, not a shell command");
      // Role policy v2.14: a role that has Edit or Write never edits through the shell, so the owner isn't asked to hold one.
      if ((builtins.has("Edit") || builtins.has("Write")) && editsFiles(cmd)) return deny(`this command changes files through the shell. ${WRITE_NOT_SHELL}`);
      // F-031 FR-14: no agent command names the owner's sign-in secret or its state file.
      if (OWNER_SECRET_WORDS.some((w) => cmd.toLowerCase().includes(w))) return deny("the owner's sign-in secret is never an agent's to read");
      const fullShell = host !== undefined && FULL_SHELL_ROLES.includes(policy.role);
      if (!fullShell) {
        const program = cmd.split(/\s+/)[0] ?? "";
        if (SHELL_SYNTAX.test(cmd)) return deny("one program per call, without shell syntax");
        if (!policy.commands.includes(program)) return deny(`${program.slice(0, 40)} is not on the role's command list`);
      }
      // F-027 FR-13 (b): the denied list is refused for every role, with no item and no model session (H-0305).
      const held = classifyHeld(cmd, host?.askExtra ?? []);
      if (held?.list === "denied") {
        log.warn(`${policy.role}: ${name} command refused (denied list, ${held.matched}): ${JSON.stringify(cmd).slice(0, 300)}`);
        if (held.matched === UNSPLIT) return deny(`${UNSPLIT} is never run for an agent (F-027 FR-13); treat this step as not done. ${EDIT_NOT_SHELL}`);
        return deny(`${held.matched} is never run for an agent: the engine pushes the feature branch, opens the pull request and checks CI itself, and nothing is published or deployed without the owner's review (F-027 FR-13); treat this step as not done`);
      }
      if (host) {
        const matched = held?.matched ?? askMatch(cmd, host.askExtra);
        if (matched) {
          const prior = answered.get(cmd);
          answered.delete(cmd);
          let ok: boolean;
          if (prior && Date.now() - prior.at < 60_000) ok = prior.ok;
          else {
            log.warn(`${policy.role}: ${name} command held for the owner (ask rule, ${matched}): ${JSON.stringify(cmd).slice(0, 300)}`);
            ok = await host.ask(cmd, matched, o?.signal, held ?? undefined).catch(() => false);
            log.info(`${policy.role}: the held command was ${ok ? "approved and runs once" : "denied"}`);
            answered.set(cmd, { ok, at: Date.now() });
          }
          if (!ok) return deny(`the owner didn't approve ${matched} (ask rule); treat this step as not done${matched === UNSPLIT ? `. ${EDIT_NOT_SHELL}` : ""}`);
        }
      }
      return { behavior: "allow", updatedInput: input };
    }
    // TaskStop only stops a command the session started in the background.
    if (name === "WebSearch" || name === "Skill" || name === "TaskStop") {
      if (name === "WebSearch" && outside) outside.value = true;
      return { behavior: "allow", updatedInput: input };
    }
    return deny("no rule for this tool");
  };
}

/** Claude Code's PreToolUse hook, answering with the gate's decision. An allow adds nothing, so `canUseTool` still applies. */
export function preToolUseGate(gate: CanUseTool): PreToolUseHook {
  return async (input, _id, o) => {
    if (input.hook_event_name !== "PreToolUse") return {};
    const toolInput = input.tool_input && typeof input.tool_input === "object" ? (input.tool_input as Record<string, unknown>) : {};
    const r = await gate(String(input.tool_name), toolInput, { signal: o.signal }).catch(() => ({ behavior: "deny" as const, message: "the engine's tool check failed" }));
    if (r.behavior === "allow") return {};
    return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: r.message } };
  };
}

/** Role policy v2.7: how long a held command waits for the owner before it is denied. */
export const ASK_WAIT_MS = 30 * 60_000;
/**
 * Claude Code runs the tool when a hook times out, so the gate's hook must
 * outlast the owner's whole answer window; its default (10 minutes) let a
 * held command run unanswered in the F-002 trial.
 */
export const GATE_HOOK_TIMEOUT_S = ASK_WAIT_MS / 1000 + 5 * 60;

export interface SessionInput {
  policy: RolePolicy;
  /** The session's working folder in the container: the workspace, or /tmp for a role with no worktree. */
  cwd?: string;
  /** The worktree on the host, for the path rule; null for a role that gets none. */
  worktree: string | null;
  /** Where the worktree appears to Claude Code: the container mount, except in the real-CLI test. */
  workspace?: string;
  /** `agents/<role>/AGENT.md` from the master factory, never the worktree (SR-10). */
  instructions: string;
  factoryServer: unknown;
  factoryTools: string[];
  caps: SessionCaps;
  /** The image's baked skills, as a local plugin path inside the container. */
  skillsPluginDir?: string;
  model?: string;
  resume?: string;
  /** F-020 FR-9: the JSON Schema the session's report must match, returned as its structured result. */
  outputSchema?: Record<string, unknown>;
  /** A session on the owner's PC (ADR 0026): the ask rule and the read-only spec folder. */
  host?: HostGate;
  /** F-025: the project MCP servers and tools this session gets. */
  projectMcp?: ProjectMcpSession;
  /**
   * F-017 SR-12, S9.3: whether the session may hold outside content from its first turn. Each caller fills it with `startsOutside`,
   * and the gate sets it for the rest of the session when it allows a call that can return outside text. Required, so a new caller must decide.
   */
  outsideContent: boolean;
  /** F-017 SR-12: told of each refusal the gate makes, with `outsideContent` as it stood then; observation only. */
  onRefusal?: (r: GateRefusal) => void;
  /** F-032 FR-2: the session's first turn, handed to `onRefusal` with the system prompt. */
  task?: string;
  spawn(o: SpawnOptions): SpawnedProcess;
  log: Logger;
}

/** SR-10's fixed options; nothing from the repo or the owner's settings can change them. */
const UNSPLIT = "a command the engine can't split into words";
const EDIT_NOT_SHELL = "Read files with Read, search them with Grep, and change them with Edit or Write, never with a shell command (`cat`, `sed -n`, a heredoc, `python -`, `python -c`, `sed -i`, `echo >`): the engine can't read such a command, so it refuses it. Keep each Bash command to one plain program call without heredocs or inline scripts.";
const WRITE_NOT_SHELL = "Change a file with Edit, one call per change, and create or replace one with Write, which makes any missing folders; never with a heredoc, `python -`, `sed -i` or `perl -i`. The engine refuses those at once, so the step isn't done.";
const OUTSIDE_HINT = "Work on files in your worktree (and read the spec folder, if you have one); don't keep scratch files anywhere else, and don't reach such paths with a shell command instead. For a command's long output, run it again with less output, or Read the file it came from with offset and limit.";

/**
 * The engine's own section of the system prompt on how a session touches files.
 *
 * A custom system prompt replaces Claude Code's default one, and with it the
 * default's advice to use the file tools rather than the shell; without that
 * advice F-004's and F-005's agents read with `cat` and edited with `python -`
 * heredocs, which the ask rule holds for the owner. Returns "" for a role
 * with no shell, which can't shell out.
 *
 * @param tools The role's built-in tools.
 * @param readOnlyRoot The read-only spec folder outside the worktree, when the session has one.
 * @example fileToolsPrompt(["Read", "Edit", "Bash"]) // "Use your file tools for files..."
 */
export function fileToolsPrompt(tools: readonly string[], readOnlyRoot?: string): string {
  if (!tools.includes("Bash")) return "";
  const has = (t: string) => tools.includes(t);
  const lines = [
    has("Read") ? "- Read a file with Read, using offset and limit for part of a long one; not with `cat`, `head`, `tail`, `sed -n`, `type` or `Get-Content`." : "",
    has("Grep") ? "- Search file contents with Grep; not with `grep`, `rg`, `findstr` or `Select-String`." : "",
    has("Glob") ? "- Find files by name with Glob; not with `find`, `ls -R` or `dir /s`." : "",
    has("Edit") ? "- Change a file with Edit, one Edit call per change (or `replace_all` for a repeated one); not with `python -`, `python -c`, `sed -i`, `perl -i` or a script you write for the purpose." : "",
    has("Write") ? "- Create a file, or replace all of one, with Write, which also makes any missing folders; not with a heredoc, `tee`, or `echo`/`printf` and `>`." : "",
  ].filter(Boolean);
  if (lines.length === 0) return "";
  return [
    "Use your file tools for files, and Bash only to run programs (git, the project's own scripts and tools):",
    ...lines,
    "- Keep each Bash command to one program call: no heredocs, inline scripts, or several file reads chained together.",
    `The engine checks each file tool call against your paths and runs it at once. ${has("Edit") || has("Write") ? "It refuses a shell command that changes files (a heredoc, `sed -i`, `perl -i`) at once, and r" : "R"}efuses any other command it can't split into words, such as an inline script, at once too; either way the step is lost.${readOnlyRoot ? " Read, Grep and Glob work on the read-only spec folder too." : ""} Keep files you make inside your worktree: the file tools refuse paths elsewhere, and so does the owner.`,
  ].join("\n");
}

export function sessionOptions(s: SessionInput, abort: AbortController): SessionOptions {
  checkCaps(s.caps);
  const builtins: string[] = s.policy.tools.filter((t) => t !== "fetch_page");
  if (builtins.includes("Skill") && !s.skillsPluginDir) throw new Error("the role uses Skill, but the image has no baked skills");
  if (!s.instructions.trim()) throw new Error("no instructions for the role");
  const systemPrompt = [
    s.instructions,
    fileToolsPrompt(builtins, s.host?.readOnlyRoot),
    s.projectMcp?.missing.length ? `The owner chose to run this session without these MCP servers, which your role normally has: ${s.projectMcp.missing.join(", ")}. Don't try to reach what they do by other means; say in your report what you couldn't do without them.` : "",
    // F-025 FR-18: tools the role allows that aren't approved (yet) are left out, and the agent hears which.
    s.projectMcp?.missingTools.length ? `These MCP tools, which your role is allowed, aren't approved for use and aren't available in this session: ${s.projectMcp.missingTools.join(", ")}. Don't try to reach what they do by other means; say in your report what you couldn't do without them.` : "",
  ].filter(Boolean).join("\n\n");
  const context: RefusalContext = { instructions: systemPrompt, ...(s.task !== undefined ? { task: s.task } : {}) };
  const onRefusal = s.onRefusal ? (r: GateRefusal) => s.onRefusal!({ ...r, context }) : undefined;
  const gate = toolGate(s.policy, s.worktree, s.factoryTools, s.log, s.workspace, s.outputSchema !== undefined, s.host, s.projectMcp, onRefusal, { value: s.outsideContent });
  return {
    cwd: s.cwd ?? WORKSPACE,
    settingSources: [],
    strictMcpConfig: true,
    mcpServers: { ...(s.projectMcp?.servers ?? {}), [FACTORY_SERVER]: s.factoryServer },
    tools: builtins,
    allowedTools: [...s.factoryTools.map((t) => `mcp__${FACTORY_SERVER}__${t}`), ...(s.projectMcp?.tools ?? [])],
    disallowedTools: ["WebFetch"].filter((t) => !builtins.includes(t)),
    permissionMode: "default",
    canUseTool: gate,
    hooks: { PreToolUse: [{ hooks: [preToolUseGate(gate)], timeout: GATE_HOOK_TIMEOUT_S }] },
    systemPrompt,
    plugins: builtins.includes("Skill") ? [{ type: "local", path: s.skillsPluginDir! }] : [],
    maxTurns: s.caps.maxTurns,
    ...(s.caps.maxBudgetUsd !== undefined ? { maxBudgetUsd: s.caps.maxBudgetUsd } : {}),
    // F-002 A-15: `model` is a rung name; the SDK takes its model and effort apart.
    ...(s.model ? splitRung(s.model) : {}),
    ...(s.resume ? { resume: s.resume } : {}),
    ...(s.outputSchema ? { outputFormat: { type: "json_schema" as const, schema: s.outputSchema } } : {}),
    // The SDK's environment for the CLI: the container sets its own, so nothing of the engine's goes in.
    env: { ...CONTAINER_FLAGS },
    abortController: abort,
    spawnClaudeCodeProcess: s.spawn,
  };
}

/** Variables the SDK sets for its CLI protocol, the only ones taken from its env. */
const SDK_ENV = new Set(["CLAUDE_CODE_ENTRYPOINT", "CLAUDE_AGENT_SDK_VERSION", "CLAUDE_CODE_SDK_READS_SESSION_STATE", ...Object.keys(CONTAINER_FLAGS)]);
/** What SDK 0.3.311 passes for SR-10's options; a session whose arguments lack them doesn't start. */
const REQUIRED_ARGS = ["--setting-sources=", "--strict-mcp-config"];
const FORBIDDEN_ARGS = /^--(dangerously-skip-permissions|allow-dangerously-skip-permissions)$|^bypassPermissions$/;

/**
 * SR-10: every session runs Claude Code in its container with `docker exec`;
 * no `claude` process ever starts on the host. Arguments asking for a bypass
 * permission mode are refused.
 */
export function containerSpawn(docker: DockerCli, container: string, workdir: string = WORKSPACE): (o: SpawnOptions) => SpawnedProcess {
  return (o) => {
    if (o.args.some((a) => FORBIDDEN_ARGS.test(a) || a === "--permission-mode=bypassPermissions")) throw new Error("refused: a bypass permission mode");
    for (const r of REQUIRED_ARGS) if (!o.args.includes(r)) throw new Error(`refused: the CLI arguments lack ${r}`);
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(o.env)) if (SDK_ENV.has(k) && typeof v === "string") env[k] = v;
    const envFlags = Object.keys(env).flatMap((k) => ["--env", k]);
    const child = docker.spawn(["exec", "--interactive", "--user", AGENT_USER, "--workdir", workdir, ...envFlags, container, CLAUDE_BIN, ...o.args], env);
    const kill = () => child.kill("SIGKILL");
    if (o.signal.aborted) kill();
    else o.signal.addEventListener("abort", kill, { once: true });
    return child as unknown as SpawnedProcess;
  };
}

export interface SessionOutcome {
  status: "complete" | "cap" | "error";
  reason?: string;
  sessionId?: string;
  /** The final result text the CLI reported, if any. */
  result?: string;
  /** F-020 FR-9, SR-7: the structured result of a successful session, and only of one. */
  structured?: unknown;
  /** The CLI's own error text for a failed session, for the engine log only: it isn't engine words, so the owner never sees it. */
  detail?: string;
  turns: number;
  outputTokens: number;
  inputTokens: number;
  costUsd: number;
  durationMs: number;
}

/**
 * A session's wall-time cap that can be held: the owner's time to answer an
 * ask-rule item doesn't count against the session (Role policy v2.7).
 */
export class WallTimer {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private left: number;
  private since = 0;
  private holds = 0;
  private done = false;

  constructor(ms: number, private readonly onExpire: () => void, private readonly now: () => number = Date.now) {
    this.left = ms;
  }

  start(): void {
    if (this.done || this.holds > 0 || this.timer) return;
    this.since = this.now();
    this.timer = setTimeout(() => {
      this.done = true;
      this.onExpire();
    }, Math.max(0, this.left));
  }

  /** Stops the clock until the returned release is called. */
  hold(): () => void {
    if (this.holds++ === 0 && this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
      this.left -= this.now() - this.since;
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--this.holds === 0) this.start();
    };
  }

  stop(): void {
    this.done = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

export interface SessionEvents {
  /** The SDK's session id, recorded as soon as it's known, so an interrupted run can resume from it (FR-14). */
  onSessionId?(id: string): void;
  /** SR-21: every WebSearch query, from the message stream. */
  onWebSearch?(query: string): void;
  /** Each finished turn (a `result` message). */
  onTurnEnd?(): void;
  /** Each assistant message: the session is working. */
  onWorking?(): void;
  /** F-021 FR-18: each assistant text and tool call (name and target only), for the live transcript. */
  onEntry?(kind: EntryKind, text: string): void;
  /** Given, the session's wall-time cap runs on it, so an ask can hold it. */
  wall?(onExpire: () => void): WallTimer;
  /**
   * F-015 FR-20 watchdog: a tool call has been open for `silenceMs` with no
   * message from the session. Kills the session's commands; resolves to how
   * many processes were found.
   */
  onSilentTool?(): Promise<number>;
  /**
   * True while a tool call waits on the owner (a held command): that wait is
   * the owner's, not a hang, so the watchdog leaves it alone and its clock
   * starts again when the answer comes.
   */
  holding?(): boolean;
  /** Tests only; FR-20's 10 minutes otherwise. */
  silenceMs?: number;
}

/** F-015 FR-20: how long a tool call may sit with no message from the session before its commands are killed. */
export const TOOL_SILENCE_MS = 10 * 60_000;

/**
 * Runs one session to its end, a cap, or an error (SR-18). A cap stops the
 * session at once and the outcome says which.
 */
export async function runSession(sdk: AgentSdk, opts: SessionOptions, turns: AsyncIterable<UserTurn>, caps: SessionCaps, ev: SessionEvents, now: () => number = Date.now): Promise<SessionOutcome> {
  const started = now();
  const out: SessionOutcome = { status: "complete", turns: 0, outputTokens: 0, inputTokens: 0, costUsd: 0, durationMs: 0 };
  const stop = (reason: string) => {
    if (out.status === "complete") Object.assign(out, { status: "cap", reason });
    opts.abortController.abort();
  };
  const wall = ev.wall ? ev.wall(() => stop("wall time")) : new WallTimer(caps.wallTimeMs, () => stop("wall time"), now);
  wall.start();
  // Between the end of one turn and the next, the session waits on the owner (an interview's next answer):
  // that time is off the wall-time cap and out of the run's duration (mesbot F-005's analyst ran out of
  // time while only waiting for an answer).
  let release: (() => void) | null = null;
  let waitedSince = 0;
  let waited = 0;
  const resume = () => {
    if (!release) return;
    release();
    release = null;
    waited += now() - waitedSince;
  };
  const fed = (async function* () {
    for await (const t of turns) {
      resume();
      yield t;
    }
  })();
  // FR-20: tool calls the session has made and not had answered, and when the session last said anything.
  const open = new Set<string>();
  let heard = now();
  let killing = false;
  const silence = ev.silenceMs ?? TOOL_SILENCE_MS;
  const watchdog = ev.onSilentTool
    ? setInterval(() => {
      if (ev.holding?.()) {
        heard = now();
        return;
      }
      if (killing || open.size === 0 || now() - heard < silence) return;
      killing = true;
      void ev.onSilentTool!().catch(() => 0).finally(() => {
        killing = false;
        heard = now();
      });
    }, Math.max(10, Math.min(30_000, Math.floor(silence / 4))))
    : null;
  try {
    for await (const m of sdk.query({ prompt: fed, options: opts }) as AsyncIterable<SdkMessage>) {
      heard = now();
      if (m.type === "user") {
        const content = (m as { message?: { content?: unknown } }).message?.content;
        if (Array.isArray(content)) for (const c of content) if (c && typeof c === "object" && (c as { type?: unknown }).type === "tool_result") open.delete(String((c as { tool_use_id?: unknown }).tool_use_id));
      }
      if (typeof m.session_id === "string" && m.session_id && m.session_id !== out.sessionId) {
        out.sessionId = m.session_id;
        ev.onSessionId?.(m.session_id);
      }
      if (m.type === "assistant") {
        resume();
        ev.onWorking?.();
        const msg = (m as Extract<SdkMessage, { type: "assistant" }>).message;
        for (const c of msg.content ?? []) {
          if (ev.onEntry) {
            if (c.type === "text") ev.onEntry("text", String((c as { text?: unknown }).text ?? ""));
            else if (c.type === "tool_use") ev.onEntry("tool", toolLine(String(c.name), c.input));
          }
          // A factory tool runs in the engine, which keeps its own caps; only the session's own commands are the watchdog's.
          if (c.type === "tool_use" && !String(c.name).startsWith(`mcp__${FACTORY_SERVER}__`)) open.add(String((c as { id?: unknown }).id));
          if (c.type === "tool_use" && c.name === "WebSearch") {
            const q = (c.input as { query?: unknown } | undefined)?.query;
            ev.onWebSearch?.(typeof q === "string" ? q.slice(0, 2000) : "");
          }
        }
        out.outputTokens += msg.usage?.output_tokens ?? 0;
        if (caps.maxOutputTokens !== undefined && out.outputTokens > caps.maxOutputTokens) stop("output tokens");
      } else if (m.type === "result") {
        open.clear();
        if (!release) {
          release = wall.hold();
          waitedSince = now();
        }
        ev.onTurnEnd?.();
        const r = m as Extract<SdkMessage, { type: "result" }>;
        out.turns = r.num_turns ?? out.turns;
        out.costUsd = r.total_cost_usd ?? out.costUsd;
        out.inputTokens = r.usage?.input_tokens ?? out.inputTokens;
        if (typeof r.result === "string") out.result = r.result;
        if (r.subtype === "success" && r.structured_output !== undefined) out.structured = r.structured_output;
        else delete out.structured;
        if (r.usage?.output_tokens !== undefined) out.outputTokens = Math.max(out.outputTokens, r.usage.output_tokens);
        if (r.subtype === "error_max_turns") stop("turns");
        else if (r.subtype === "error_max_budget_usd") stop("dollars");
        else if (r.subtype !== "success" && out.status === "complete") Object.assign(out, { status: "error", reason: r.subtype });
        if (r.subtype !== "success" && Array.isArray(r.errors) && r.errors.length) out.detail = r.errors.map(String).join("; ").slice(0, 2000);
        if (caps.maxBudgetUsd !== undefined && out.costUsd > caps.maxBudgetUsd) stop("dollars");
      }
      if (opts.abortController.signal.aborted) break;
    }
  } catch (e) {
    if (out.status === "complete") Object.assign(out, { status: "error", reason: (e as Error).message.slice(0, 300) });
  } finally {
    resume();
    wall.stop();
    if (watchdog) clearInterval(watchdog);
    out.durationMs = now() - started - waited;
  }
  return out;
}

export type { FactoryTool };
