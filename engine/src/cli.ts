import * as fs from "node:fs";
import { mcpCheck, mcpList } from "./mcp-approval/cli";
import { findProject } from "./config/confirm";
import { checkProjectPath } from "./config/paths-file";
import { readManifest } from "./config/manifest";
import { spawn } from "node:child_process";
import { launchSpec } from "./agent/project-mcp";
import * as path from "node:path";
import * as readline from "node:readline";
import { systemClock } from "./clock";
import type { AgentRuntime } from "./agent/runtime";
import { loadAgentSdk } from "./agent/sdk-binding";
import { confirmProject } from "./config/confirm";
import { masterClone, readEngineConfig } from "./config/engine-config";
import { DockerCli, DockerError, pickEndpoint } from "./docker/cli";
import { type HostRuntime, resolveClaudeBinary } from "./agent/host";
import { PinStore } from "./config/pins";
import { type ProjectStatus, defaultEngineHome, promptfooDir, startEngine } from "./engine";
import { VIEWER_PORT, viewerLaunch } from "./calibration/viewer";
import { factoryHolder } from "./os/factory-lock";
import { factoryId } from "./state/lease";
import { ensureOwnerDir, findOnPath } from "./fsutil";
import { Git } from "./git";
import { HttpGitHub } from "./github";
import { FileLogger } from "./log";
import { realOsApi } from "./os/ffi";
import { CONSOLE_KEY, Interview } from "./mcp/operations";
import { ID_RE } from "./mcp/limits";
import { type Runner, TerminalInterview, type TerminalIo } from "./terminal/interview";
import { ConsoleModel } from "./terminal/console-model";
import { Poller, windowedIo } from "./terminal/windowed";
import { pathToFileURL } from "node:url";
import { Children } from "./proc";
import { OsCredentialStore, SecretError, canonicalSecretName, isSecretName } from "./secrets";
import { twofaCommand } from "./owner-codes/command";

const USAGE = `factory-engine <command>

  start   [--master <master repo clone>] [--home <engine folder>] [--gitleaks <path>]
          Runs the engine, one per PC. --master defaults to engine.yaml's
          master:, then the current folder. Serves every project file in
          <master>/projects/, picking up added, changed and removed files
          while it runs.
  confirm --project <project name or config repo path> [--master <path>] [--home <path>]
          Accepts a changed or new project after a GitHub device approval (SR-5).
  secret set <name>
          Stores a secret in the OS credential store, read from stdin.
          Names: model-credential, factory-token/<project name>, and
          factory-token/<project name>/<GitHub owner> for repos of an owner
          the project's main token can't reach (F-015 FR-19), and
          mcp-secret/<project>/<server>/<key> for a key a project MCP server's
          env or headers name as { secret: <key> } (F-025).
  mcp list --project <project name or config repo path> [--master <path>] [--home <path>]
          Lists the project's MCP servers, whether each is approved, and
          which roles get which of their tools (F-025).
  mcp check <server> --project <name> [--master <path>] [--home <path>]
          Starts an approved server once and prints the tools it reports,
          marking new or changed ones, which agents don't get.
  2fa setup|reset|status [--project <path>]
          Sign-in codes from an authenticator app such as Authy (F-031).
          setup shows a QR code after a GitHub sign-in as the owner; reset
          turns codes off, also after a GitHub sign-in; status says whether
          they are on. --project as for interview.
  interview [<feature id>] [--project <path>] [-v | --verbose] [--plain]
          Answers the requirements analyst's questions in this terminal (F-018).
          --project defaults to the current folder, inside the project's repo.
          Started by the software-factory plugin, not by hand.
  calibrate <role> [--project <path>]
          Asks the engine to calibrate a gate role (F-002): it files one inbox
          item with the rungs it would try and the estimated cost, and runs
          only once you approve that item. --project as for interview.
  evaluate [--project <path>]
          Asks the engine to rate the project with the project evaluator
          (F-002). It runs in the background and files its rating as one
          Product decision; choosing it sets the manifest's complexity and asks
          to calibrate the gate roles on it. --project as for interview.
  use-model <endpoint>/<model> [--role <role>]... [--project <path>]
          Moves roles (default: every role in the project's Role policy) to an
          endpoint model, each with its Claude rung as fallback (F-029). The
          engine opens one config repo pull request and starts each role's
          evaluation; the security reviewer and validation judge are also
          calibrated there once their evaluation is approved. Nothing changes
          until you merge the pull request and restart the engine.
  evaluate-model <endpoint|claude> [--role <role>]... [--project <path>]
          Evaluates roles (default: every role) on a model again, as use-model
          does, for a re-test after a model or LiteLLM change (F-029).
  calibration view --project <project name or config repo path> [--port <n>] [--master <path>] [--home <path>]
          Opens promptfoo's viewer on the project's calibration trials at
          http://127.0.0.1:<port> (default 15500), on this computer only, until
          you stop it with Ctrl+C (F-002 FR-25). The calibration result files on
          factory/state stay the record.
  inbox [<item id>] [--project <path>] [-v | --verbose] [--plain]
          Lists the project's open inbox items and answers them in this terminal
          (F-021). Every item is still a GitHub issue; the first answer counts.
          Both commands open a windowed console (F-024): Tab or 1-5 switch
          windows, q quits. -v shows the Transcript window from the start (v
          switches it in the console); --plain prints line by line instead.
`;

function flags(args: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (!a.startsWith("--") || i + 1 >= args.length) throw new Error(`Unexpected argument ${a}`);
    out[a.slice(2)] = args[++i]!;
  }
  return out;
}

/**
 * Docker on a fixed local endpoint (SR-14) and the Agent SDK, loaded only when
 * a session starts. With no docker client or local daemon, every session is
 * refused with that reason, and the owner sees it in the transcript (AC-13).
 */
async function agentRuntime(home: string): Promise<AgentRuntime> {
  const dockerPath = findOnPath(process.platform === "win32" ? "docker.exe" : "docker");
  const host = await pickEndpoint(process.platform, process.env);
  const missing = !dockerPath ? "no docker client is on PATH" : !host ? "no local Docker daemon was found" : null;
  const refuse = async (): Promise<never> => {
    throw new DockerError(`Docker isn't available: ${missing}`);
  };
  const docker = missing
    ? ({ run: refuse, out: refuse, spawn: () => { throw new DockerError(`Docker isn't available: ${missing}`); } } as unknown as DockerCli)
    : new DockerCli({ dockerPath: dockerPath!, host: host!, configDir: path.join(home, "docker"), children: new Children() });
  // The bundle sits in dist/; the image's fixed files ship beside it in docker/.
  // ADR 0026: agent sessions run on this PC until Beta; Docker is left for runs on a model endpoint.
  let claude: Promise<string> | null = null;
  const onPc: HostRuntime = {
    node: process.execPath,
    claude: () => {
      claude ??= resolveClaudeBinary();
      claude.catch(() => (claude = null));
      return claude;
    },
  };
  return { docker, sdk: loadAgentSdk, dockerDir: path.join(__dirname, "..", "docker"), proxyScript: path.join(__dirname, "proxy.js"), host: onPc };
}

/** The engine's own config, outside every repo: today only the gitleaks path. */

/** Reads a secret without echoing it, so it never lands on a command line or in shell history (SR-1). */
async function readSecret(): Promise<string> {
  if (!process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const c of process.stdin) chunks.push(c as Buffer);
    return Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
  }
  process.stderr.write("Paste the secret, then press Enter (it isn't shown): ");
  return new Promise((resolve) => {
    let value = "";
    process.stdin.setRawMode(true);
    process.stdin.resume();
    const onData = (d: Buffer) => {
      for (const ch of d.toString("utf8")) {
        if (ch === "\r" || ch === "\n") {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.off("data", onData);
          process.stderr.write("\n");
          return resolve(value);
        }
        if (ch === "\u0003") process.exit(130);
        value = ch === "\u007f" ? value.slice(0, -1) : value + ch;
      }
    };
    process.stdin.on("data", onData);
  });
}

/** A spinner with the elapsed time, redrawn in place on stdout until stopped (F-018 FR-14). */
function spinner(label: string, delayMs: number, ascii: boolean): () => void {
  const frames = ascii ? ["|", "/", "-", "\\"] : ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  const start = Date.now();
  let n = 0;
  let drawn = false;
  const draw = () => {
    const s = Math.floor((Date.now() - start) / 1000);
    process.stdout.write(`\r\x1b[2K${frames[n++ % frames.length]} ${label} (${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")})`);
    drawn = true;
  };
  let timer: NodeJS.Timeout | undefined;
  const begin = setTimeout(() => {
    draw();
    timer = setInterval(draw, 100);
  }, delayMs);
  return () => {
    clearTimeout(begin);
    if (timer) clearInterval(timer);
    if (drawn) process.stdout.write("\r\x1b[2K");
  };
}

/** Lines from the terminal. Ctrl+C or Ctrl+D ends input, so the session is closed before exit (FR-9). */
function terminalIo(ascii: boolean): TerminalIo & { close(): void } {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true, historySize: 0 });
  let ended = false;
  let pending: ((l: string | null) => void) | null = null;
  const end = () => {
    ended = true;
    pending?.(null);
    pending = null;
  };
  rl.on("close", end);
  rl.on("SIGINT", () => {
    process.stdout.write("\nStopping.\n");
    rl.close();
  });
  process.once("SIGTERM", () => rl.close());
  return {
    write: (t) => process.stdout.write(t),
    line: (prompt) => new Promise((resolve) => {
      if (ended) return resolve(null);
      pending = resolve;
      rl.question(prompt, (a) => {
        pending = null;
        resolve(a);
      });
    }),
    close: () => rl.close(),
    busy: (label, delayMs) => spinner(label, delayMs, ascii),
    redraw: (text) => process.stdout.write(`\r\x1b[2K${text}`),
    aborted: () => ended,
  };
}

/**
 * F-002 A-22, A-24: asks the engine to calibrate a role. The engine files one
 * inbox item with the estimate; the calibration runs only once the owner
 * approves that item, so this command spends nothing itself.
 */
async function calibrate(args: string[]): Promise<number> {
  const role = args[0];
  let f: Record<string, string>;
  try {
    f = flags(args.slice(1));
  } catch {
    process.stderr.write(USAGE);
    return 2;
  }
  if (!role || role.startsWith("--") || Object.keys(f).some((k) => k !== "project")) {
    process.stderr.write(USAGE);
    return 2;
  }
  return consoleCall(f, async (ops, say) => {
    const r = await ops.run("calibrate", { feature: CONSOLE_KEY, role });
    if (r.ok !== true) return r;
    const usd = (n: unknown) => `$${Number(n).toFixed(2)}`;
    say(`Filed ${String(r.item)}: calibrate ${role} on the ${String(r.tier)} tasks (${String(r.tasks)} tasks, 5 trials each per rung).`);
    say(`Rungs it may try, cheapest first: ${(r.rungs as string[]).join(", ")}.`);
    say(`Estimated cost if every rung is tried: ${usd(r.estimate_usd)}; it never spends past ${usd(r.cap_usd)}.`);
    say(`Nothing runs until you approve ${String(r.item)} in the inbox.`);
    return null;
  });
}

/** F-029: `<target> [--role <role>]... [--project <path>]`, or null for a usage error. */
function modelArgs(args: string[]): { target: string; roles: string[]; project?: string } | null {
  const target = args[0];
  if (!target || target.startsWith("--")) return null;
  const roles: string[] = [];
  let project: string | undefined;
  for (let i = 1; i < args.length; i += 2) {
    const v = args[i + 1];
    if (v === undefined) return null;
    if (args[i] === "--role") roles.push(v);
    else if (args[i] === "--project" && project === undefined) project = v;
    else return null;
  }
  return { target, roles, ...(project !== undefined ? { project } : {}) };
}

/**
 * F-029 FR-5: moves roles to an endpoint model. The engine opens the config
 * repo pull request and starts the evaluations; nothing changes until the
 * owner merges it.
 */
async function useModel(args: string[]): Promise<number> {
  const a = modelArgs(args);
  if (!a) {
    process.stderr.write(USAGE);
    return 2;
  }
  return consoleCall(a.project !== undefined ? { project: a.project } : {}, async (ops, say) => {
    const r = await ops.run("use_model", { feature: CONSOLE_KEY, target: a.target, ...(a.roles.length ? { roles: a.roles } : {}) });
    if (r.ok !== true) return r;
    const evaluations = r.evaluations as string[], calibrations = r.calibrations as string[];
    say(`Opened config repo pull request #${String(r.pr)}: ${evaluations.length} role${evaluations.length === 1 ? "" : "s"} on ${a.target}, each with its Claude rung as fallback.`);
    say(`Evaluating ${evaluations.join(", ")} on ${a.target}, one after another; each report arrives in the inbox for your approval.`);
    if (calibrations.length) say(`Once ${calibrations.join(" and ")} ${calibrations.length === 1 ? "is" : "are"} approved, a calibration request on ${a.target} follows for each.`);
    say("Nothing changes until you merge the pull request, run git pull --ff-only in the config repo and restart the engine.");
    return null;
  });
}

/** F-029 FR-6: evaluates roles on a model again, in the background. */
async function evaluateModel(args: string[]): Promise<number> {
  const a = modelArgs(args);
  if (!a) {
    process.stderr.write(USAGE);
    return 2;
  }
  return consoleCall(a.project !== undefined ? { project: a.project } : {}, async (ops, say) => {
    const r = await ops.run("evaluate_model", { feature: CONSOLE_KEY, target: a.target, ...(a.roles.length ? { roles: a.roles } : {}) });
    if (r.ok !== true) return r;
    say(`Evaluating ${(r.roles as string[]).join(", ")} on ${a.target}, one after another; each report arrives in the inbox for your approval.`);
    return null;
  });
}

/** One line typed at the terminal; null when input ended. */
function askLine(prompt: string): Promise<string | null> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true, historySize: 0 });
  return new Promise((resolve) => {
    let done = false;
    rl.on("close", () => {
      if (!done) resolve(null);
    });
    rl.question(prompt, (l) => {
      done = true;
      rl.close();
      resolve(l);
    });
  });
}

/**
 * The sign-in an open asked for (ADR 0014, F-031 FR-4): an authenticator
 * code or G for GitHub when codes are set up, else GitHub's device sign-in.
 * Returns the failed result, or null once signed in (or none was asked).
 */
async function cliSignIn(ops: Interview, open: Record<string, unknown>, key: string, say: (t: string) => void): Promise<Record<string, unknown> | null> {
  if (typeof open.approval_display !== "string") return null;
  say(open.approval_display);
  if ((open.approval as { method?: string } | undefined)?.method === "totp") {
    for (;;) {
      const typed = await askLine("Code: ");
      if (typed === null) return { display: "Stopped; no session was signed in." };
      if (/^\s*g\s*$/i.test(typed)) {
        const g = await ops.run("use_github", { feature: key });
        if (g.ok !== true) return g;
        say(String(g.approval_display));
        break;
      }
      const c = await ops.run("code", { feature: key, code: typed.replace(/\s/g, "") });
      if (c.ok === true && c.approved === true) return null;
      const name = (c.error as { name?: string } | undefined)?.name;
      if (name !== "code_invalid" && name !== "code_locked" && name !== "codes_off" && name !== "bad_request") return c;
      process.stderr.write(`${typeof c.display === "string" ? c.display : "That code didn't work."}\n`);
    }
  }
  for (;;) {
    say("Waiting for your approval on GitHub...");
    const a = await ops.run("approval", { feature: key, wait_s: 120 });
    if (a.ok === true && a.approved === true) return null;
    if (a.ok !== true && (a.error as { name?: string } | undefined)?.name === "approval_pending") continue;
    return a;
  }
}

/** F-031 FR-2, FR-10: parses `2fa` and runs it against the project's engine. */
async function twofa(args: string[]): Promise<number> {
  const [sub, ...rest] = args;
  let f: Record<string, string>;
  try {
    f = flags(rest);
  } catch {
    process.stderr.write(USAGE);
    return 2;
  }
  if ((sub !== "setup" && sub !== "reset" && sub !== "status") || Object.keys(f).some((k) => k !== "project")) {
    process.stderr.write(USAGE);
    return 2;
  }
  const tty = !!process.stdin.isTTY && !!process.stdout.isTTY;
  // Checked before the engine is asked anything, so a piped setup never starts one (AC-2).
  if (sub !== "status" && !tty) return twofaCommand(sub, { tty, out: () => undefined, err: (t) => void process.stderr.write(t), ask: askLine }, async () => ({ ok: false }));
  const ops = new Interview({ os: realOsApi(), projectDir: path.resolve(f.project ?? process.cwd()) });
  return twofaCommand(sub, {
    tty,
    out: (t) => void process.stdout.write(t),
    err: (t) => void process.stderr.write(t),
    ask: askLine,
  }, (op, req) => ops.run(op, req));
}

/**
 * One request in a console session: opens it, waits for the GitHub approval
 * when one is asked, runs `body`, and closes it. `body` returns a refused
 * result to report, or null when it succeeded.
 */
async function consoleCall(f: Record<string, string>, body: (ops: Interview, say: (t: string) => void) => Promise<Record<string, unknown> | null>): Promise<number> {
  const ops = new Interview({ os: realOsApi(), projectDir: path.resolve(f.project ?? process.cwd()) });
  const say = (t: string) => process.stdout.write(t + "\n");
  const fail = (r: Record<string, unknown>) => {
    process.stderr.write(`${typeof r.display === "string" ? r.display : "The engine refused the request."}\n`);
    return 1;
  };
  const open = await ops.run("inbox_open", {});
  if (open.ok !== true) return fail(open);
  try {
    const failed = await cliSignIn(ops, open, CONSOLE_KEY, say);
    if (failed) return fail(failed);
    const refused = await body(ops, say);
    return refused ? fail(refused) : 0;
  } finally {
    await ops.run("close", { feature: CONSOLE_KEY }).catch(() => undefined);
  }
}

/**
 * F-002 A-32: asks the engine to rate the project. The rating runs in the
 * background and arrives as an inbox decision, so this command only starts it.
 */
async function evaluate(args: string[]): Promise<number> {
  let f: Record<string, string>;
  try {
    f = flags(args);
  } catch {
    process.stderr.write(USAGE);
    return 2;
  }
  if (Object.keys(f).some((k) => k !== "project")) {
    process.stderr.write(USAGE);
    return 2;
  }
  return consoleCall(f, async (ops, say) => {
    const r = await ops.run("evaluate", { feature: CONSOLE_KEY });
    if (r.ok !== true) return r;
    say("The project evaluator is rating the project. Its rating arrives in the inbox as a Product decision; nothing changes until you choose.");
    return null;
  });
}

/**
 * F-002 FR-25: promptfoo's viewer on one project's calibration trials, run in
 * the foreground until Ctrl+C. The project's name picks its folder, as the
 * engine names it.
 */
async function calibrationView(f: Record<string, string>, master: string, home: string): Promise<number> {
  const port = f.port === undefined ? VIEWER_PORT : Number(f.port);
  if (!f.project || Object.keys(f).some((k) => !["project", "port", "master", "home"].includes(k)) || !Number.isInteger(port) || port < 1024 || port > 65535) {
    process.stderr.write(USAGE);
    return 2;
  }
  const gitPath = findOnPath("git");
  if (!gitPath) throw new Error("git isn't on PATH");
  const git = new Git({ gitPath, homeDir: path.join(home, "git"), children: new Children() });
  const found = findProject(master, f.project, realOsApi());
  // The engine names the folder after the manifest's name on main, so this does too.
  const name = (await readManifest(git, await checkProjectPath(found.path, master, git))).name;
  const configDir = promptfooDir(home, name);
  if (!fs.existsSync(configDir)) {
    process.stderr.write(`${name} has no calibration trials on this computer yet.\n`);
    return 1;
  }
  const l = viewerLaunch({ configDir, port });
  process.stderr.write(`Calibration trials for ${name}: http://127.0.0.1:${port} (this computer only; Ctrl+C stops it).\n`);
  const child = spawn(l.command, l.args, { env: l.env, shell: false, windowsHide: true, stdio: ["ignore", "ignore", "inherit"] });
  for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(sig, () => child.kill(sig));
  return new Promise<number>((resolve) => {
    child.on("error", () => resolve(127));
    child.on("exit", (code, signal) => resolve(code ?? (signal ? 0 : 1)));
  });
}

/** `interview` (F-018) and `inbox` (F-021) share their checks and their terminal. */
async function interview(args: string[], command: "interview" | "inbox" = "interview"): Promise<number> {
  // F-024 FR-1, FR-7: windows unless --plain; the Transcript window from the start with -v.
  const SWITCHES = ["-v", "--verbose", "--plain"];
  const verbose = args.some((a) => a === "-v" || a === "--verbose");
  const plain = args.includes("--plain");
  const rest = args.filter((a) => !SWITCHES.includes(a));
  const feature = rest[0] && !rest[0].startsWith("--") ? rest[0] : undefined;
  let f: Record<string, string>;
  try {
    f = flags(feature ? rest.slice(1) : rest);
  } catch {
    process.stderr.write(USAGE);
    return 2;
  }
  const idOk = command === "inbox" ? /^[DTHSMNE]-\d{4,8}$/ : ID_RE;
  if (Object.keys(f).some((k) => k !== "project") || (feature !== undefined && !idOk.test(feature))) {
    process.stderr.write(USAGE);
    return 2;
  }
  // A script or a model's shell tool must not type answers for the owner (SR-3).
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write(`factory-engine ${command} runs only in a terminal, with you typing the answers.\n`);
    return 2;
  }
  const projectDir = path.resolve(f.project ?? process.cwd());
  const ops = new Interview({ os: realOsApi(), projectDir });
  const runner: Runner = (op, req) => ops.run(op, req);
  // Windows consoles without Windows Terminal may not draw box characters.
  const ascii = process.platform === "win32" && !process.env.WT_SESSION;
  const marker = ascii ? "| " : "\u2502 ";
  const lockDir = path.join(defaultEngineHome(), "run");
  const go = (t: TerminalInterview) => {
    t.factoryRunning = () => factoryHolder({ os: realOsApi(), dir: lockDir });
    t.projectArg = /\s/.test(projectDir) ? `"${projectDir}"` : projectDir;
    return command === "inbox" ? t.inboxMain(feature) : t.main(feature);
  };
  if (plain) {
    const io = terminalIo(ascii);
    try {
      return await go(new TerminalInterview(runner, io, marker));
    } finally {
      io.close();
    }
  }
  return windowed(runner, { project: path.basename(projectDir), transcript: verbose, ascii, marker }, go);
}

/** What dist/console.mjs exports (src/console-ui/screen.ts, typed there against Ink). */
interface ScreenModule {
  mount(model: ConsoleModel, o: { ascii: boolean; marker: string }): { unmount(): void };
}

/**
 * F-024: the windowed console. The screen (Ink) is ES modules only, so it is
 * its own bundle beside this one and loaded with import() (SR-4, ADR 0035).
 */
async function windowed(runner: Runner, o: { project: string; transcript: boolean; ascii: boolean; marker: string }, go: (t: TerminalInterview) => Promise<number>): Promise<number> {
  const timing = { now: () => Date.now(), sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) };
  const model = new ConsoleModel({ project: o.project, transcript: o.transcript });
  const t = new TerminalInterview(runner, windowedIo(model, timing), o.marker);
  const poller = new Poller(model, runner, () => t.sessionKey(), timing);
  // F-027 FR-14: the pause key; the title line shows the new state at the next status read.
  model.onPauseKey = () => void t.toggleDelegation().then((line) => {
    if (line) model.addLog(line);
  });
  const ui = (await import(pathToFileURL(path.join(__dirname, "console.mjs")).href)) as ScreenModule;
  const screen = ui.mount(model, { ascii: o.ascii, marker: o.marker });
  const stop = () => model.stop();
  process.once("SIGTERM", stop);
  void poller.run();
  let code = 1;
  try {
    code = await go(t);
    return code;
  } finally {
    poller.stop();
    model.stop();
    process.off("SIGTERM", stop);
    screen.unmount();
    // The alternate screen is gone; a failure's reason must still be readable.
    if (code !== 0) process.stdout.write(model.lastWritten(20) + "\n");
  }
}

/** F-023 FR-5: "B: needs setup" with the command that meets the step. */
function projectLine(p: ProjectStatus): string {
  const name = p.name ?? p.path;
  if (p.state === "needs_setup") return `${name}: needs setup (${p.reason ?? p.setup?.command ?? ""})\n`;
  return `${name}: ${p.state}${p.reason ? ` (${p.reason})` : ""}\n`;
}

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  if (cmd === "interview") return interview(rest);
  if (cmd === "inbox") return interview(rest, "inbox");
  if (cmd === "2fa") return twofa(rest);
  if (cmd === "calibrate") return calibrate(rest);
  if (cmd === "evaluate") return evaluate(rest);
  if (cmd === "use-model") return useModel(rest);
  if (cmd === "evaluate-model") return evaluateModel(rest);
  // F-025 FR-8: Claude Code starts a local MCP server through this, so the server gets only the env the engine chose.
  if (cmd === "mcp-launch") {
    let spec: ReturnType<typeof launchSpec>;
    try {
      spec = launchSpec(rest, process.env);
    } catch (e) {
      process.stderr.write(`${(e as Error).message}\n`);
      return 2;
    }
    const child = spawn(spec.command, spec.args, { cwd: spec.cwd, env: spec.env, shell: false, windowsHide: true, stdio: "inherit" });
    for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(sig, () => child.kill(sig));
    return new Promise<number>((resolve) => {
      child.on("error", () => resolve(127));
      child.on("exit", (code, signal) => resolve(code ?? (signal ? 128 : 1)));
    });
  }
  if (cmd === "secret") {
    const [sub, given] = rest;
    if (sub !== "set" || !given || !isSecretName(given)) {
      process.stderr.write(USAGE);
      return 2;
    }
    const name = canonicalSecretName(given);
    const store = new OsCredentialStore(() => realOsApi().credentials());
    try {
      await store.set(name, await readSecret());
    } catch (e) {
      process.stderr.write(`${e instanceof SecretError ? e.message : "The secret couldn't be stored."}\n`);
      return 1;
    }
    process.stderr.write(`Stored ${name}.\n`);
    return 0;
  }
  if (cmd !== "start" && cmd !== "confirm" && cmd !== "mcp" && !(cmd === "calibration" && rest[0] === "view")) {
    process.stderr.write(USAGE);
    return cmd === "--help" ? 0 : 2;
  }
  // `mcp list` and `mcp check <server>` put their words before the flags.
  const f = flags(cmd === "mcp" ? rest.slice(rest[0] === "check" ? 2 : 1) : cmd === "calibration" ? rest.slice(1) : rest);
  const home = f.home ? path.resolve(f.home) : defaultEngineHome();
  ensureOwnerDir(home);
  let master: string;
  try {
    master = masterClone(f.master, readEngineConfig(home).master, process.cwd());
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n`);
    return 2;
  }
  if (cmd === "confirm") {
    if (!f.project) {
      process.stderr.write(USAGE);
      return 2;
    }
    const log = new FileLogger(path.join(home, "logs"), systemClock);
    const gitPath = findOnPath("git");
    if (!gitPath) throw new Error("git isn't on PATH");
    const git = new Git({ gitPath, homeDir: path.join(home, "git"), children: new Children() });
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
    try {
      const ok = await confirmProject({
        masterRepo: master, projectPath: f.project, git, github: new HttpGitHub({ log }),
        pins: new PinStore(home), os: realOsApi(), clock: systemClock, log, factoryId: factoryId(home),
        io: { say: (l) => process.stderr.write(l + "\n"), ask: (q) => new Promise((r) => rl.question(q, r)) },
      });
      return ok ? 0 : 1;
    } finally {
      rl.close();
    }
  }
  // F-025 FR-12: what the project's MCP servers are, who gets them, and what a server reports now.
  if (cmd === "mcp") {
    const sub = rest[0];
    const server = sub === "check" ? rest[1] : undefined;
    if (!f.project || (sub !== "list" && sub !== "check") || (sub === "check" && (!server || server.startsWith("--")))) {
      process.stderr.write(USAGE);
      return 2;
    }
    const gitPath = findOnPath("git");
    if (!gitPath) throw new Error("git isn't on PATH");
    const git = new Git({ gitPath, homeDir: path.join(home, "git"), children: new Children() });
    const found = findProject(master, f.project, realOsApi());
    const configRepo = await checkProjectPath(found.path, master, git);
    const deps = {
      git, configRepo, manifest: await readManifest(git, configRepo), secrets: new OsCredentialStore(() => realOsApi().credentials()),
      mcpRoot: path.join(home, "mcp"), env: process.env, say: (l: string) => process.stdout.write(l + "\n"),
    };
    return sub === "list" ? mcpList(deps) : mcpCheck(deps, server!);
  }
  if (cmd === "calibration") return calibrationView(f, master, home);
  const engineConfig = readEngineConfig(home);
  const gitleaks = f.gitleaks ?? engineConfig.gitleaks;
  if (!gitleaks || !path.isAbsolute(gitleaks)) {
    process.stderr.write("Give the gitleaks binary's absolute path with --gitleaks or `gitleaks:` in engine.yaml.\n");
    return 2;
  }
  // F-023 FR-1: the lock is in the default engine folder whatever --home says, so a second engine always finds it.
  const engine = await startEngine({
    masterRepo: master, engineHome: home, gitleaks: { path: gitleaks }, push: true, agents: await agentRuntime(home),
    factoryLock: { dir: path.join(defaultEngineHome(), "run") },
    ...(engineConfig.reviewLink ? { reviewLink: engineConfig.reviewLink } : {}),
    onProject: (p) => process.stderr.write(projectLine(p)),
  });
  for (const p of engine.projects) process.stderr.write(projectLine(p));
  const stop = () => void engine.stop();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  await engine.stopped;
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e) => {
    process.stderr.write(`factory-engine: ${(e as Error).message}\n`);
    process.exit(1);
  },
);
