import type { DockerCli } from "../docker/cli";
import type { InterviewTools, ResearchConfig } from "../interview/tools";
import type { Logger } from "../log";
import { PolicyError, RolePolicy, effectiveRole } from "../policy/role-policy";
import { PageCaps, analystTools } from "./factory-tools";
import type { AgentGroup } from "./sandbox";
import type { AgentSdk, UserTurn } from "./sdk";
import { RefusalMonitor, SessionCaps, SessionOutcome, denyAsk, runSession, sessionOptions, startsOutside } from "./session";
import { research } from "./web-reader";
import type { Breach } from "./write-check";
import type { WorktreeCommitResult } from "./worktree-commit";

/** SR-18 values from engine/config/limits.yaml (H-0087), built by config/limits.ts. The engine has no defaults for any of them. */
export interface AgentLimitsConfig {
  analyst: SessionCaps;
  reader: SessionCaps;
  research: { perQuestion: number; perSession: number };
  page: PageCaps;
  summaryMaxChars: number;
  maxSources: number;
}

export interface AnalystRunInput {
  /** F-017 SR-12: the run's attempt monitor, for the analyst's session and the web reader's. */
  monitor?: RefusalMonitor;
  sdk: AgentSdk;
  docker: DockerCli;
  group: AgentGroup;
  /** The manifest as read from the config repo's main commit; its `policy` gives the roles. */
  manifest: unknown;
  repoName?: string;
  /**
   * F-017 FR-10: replaces a role's policy with the one its model's profile tightens it to. The
   * analyst's policy is built here from the manifest, so the engine can only tighten it through this hook.
   */
  tighten?(policy: RolePolicy): RolePolicy;
  worktree: string;
  instructions: { analyst: string; reader?: string };
  limits: AgentLimitsConfig;
  skillsPluginDir?: string;
  /** Spec v32: the model for each role, from the master's `engine/config/models.yaml`. */
  models: { analyst: string; reader: string };
  resume?: string;
  /** "run" keeps the SDK session on the run's own volume, so a resume finds it. Default: a volume for this session only. */
  sessionVolume?: boolean | "run";
  /** FR-3: the billing-mode check, run before each session (SR-18). Returns why not, or null. */
  billingCheck(): string | null;
  /** The analyst's tools for the feature, given the web reader to research with. */
  tools(research: ResearchConfig | undefined): InterviewTools;
  turns: AsyncIterable<UserTurn> & { turnEnded?(): void; working?(): void };
  /** FR-11 with FR-9's check: called once the container is gone. */
  commit(policy: RolePolicy): Promise<WorktreeCommitResult>;
  onSessionId(id: string): void;
  /** AC-9: a breach rejects the session's changes and files a Security item. */
  onBreach(breaches: Breach[]): Promise<void>;
  log: Logger;
}

export class SessionRefused extends Error {
  override name = "SessionRefused";
}

/**
 * One analyst session, start to end (FR-8 to FR-11): billing check, the
 * run's network and proxy, the analyst's container, the `factory` tools, the
 * SDK session under its caps, then the container stops before the engine
 * commits and checks what it wrote. Every failure before the session starts
 * means no session (SR-2).
 */
export async function runAnalystSession(i: AnalystRunInput): Promise<{ outcome: SessionOutcome; commit: WorktreeCommitResult }> {
  const why = i.billingCheck();
  if (why) throw new SessionRefused(why);
  let analyst: RolePolicy;
  let reader: RolePolicy | null = null;
  try {
    analyst = effectiveRole(i.manifest, "requirements-analyst", i.repoName);
    const roles = (i.manifest as { policy?: { roles?: Record<string, unknown> } }).policy?.roles ?? {};
    if (Object.prototype.hasOwnProperty.call(roles, "web-reader")) reader = effectiveRole(i.manifest, "web-reader", i.repoName);
    if (i.tighten) {
      analyst = i.tighten(analyst);
      if (reader) reader = i.tighten(reader);
    }
  } catch (e) {
    throw new SessionRefused(e instanceof PolicyError ? `Role policy: ${e.message}` : "the Role policy couldn't be read");
  }
  await i.group.open();
  try {
    const agent = await i.group.startAgent(analyst, i.worktree, { sessionVolume: i.sessionVolume ?? true });
    let outcome: SessionOutcome;
    try {
      const researchCfg: ResearchConfig | undefined = reader && i.instructions.reader
        ? {
            perQuestion: i.limits.research.perQuestion,
            perSession: i.limits.research.perSession,
            run: (q) => research({
              group: i.group, docker: i.docker, sdk: i.sdk, policy: reader!, instructions: i.instructions.reader!, caps: i.limits.reader,
              page: i.limits.page, summaryMaxChars: i.limits.summaryMaxChars, maxSources: i.limits.maxSources, log: i.log, model: i.models.reader,
              ...(i.monitor ? { monitor: i.monitor } : {}),
            }, q),
          }
        : undefined;
      const tools = analystTools(i.tools(researchCfg));
      const abort = new AbortController();
      const opts = sessionOptions({
        policy: analyst,
        cwd: agent.cwd,
        worktree: i.worktree,
        ...(agent.projectMcp ? { projectMcp: agent.projectMcp } : {}),
        instructions: i.instructions.analyst,
        factoryServer: i.sdk.createFactoryServer(tools),
        factoryTools: tools.map((t) => t.name),
        caps: i.limits.analyst,
        ...(i.skillsPluginDir ? { skillsPluginDir: i.skillsPluginDir } : {}),
        model: i.models.analyst,
        // Outside: it reads the target repo's files and has research_web (S9.3).
        outsideContent: startsOutside(analyst, i.worktree, tools.map((t) => t.name), agent.projectMcp),
        ...(i.monitor ? { onRefusal: i.monitor.hook(i.models.analyst) } : {}),
        ...(i.resume ? { resume: i.resume } : {}),
        workspace: agent.workspace,
        ...(agent.host ? { host: denyAsk(i.manifest) } : {}),
        spawn: agent.spawn,
        log: i.log,
      }, abort);
      outcome = await runSession(i.sdk, opts, i.turns, i.limits.analyst, {
        onSessionId: i.onSessionId,
        onTurnEnd: () => i.turns.turnEnded?.(),
        onWorking: () => i.turns.working?.(),
        onEntry: (k, t) => i.group.transcript?.(k, t),
        onWebSearch: (q) => i.log.info(`analyst ${agent.name}: WebSearch ${JSON.stringify(q).slice(0, 500)}`),
      });
    } finally {
      // The container must be gone before the worktree is read, so nothing changes under the check.
      await i.group.stopAgent(agent);
    }
    const commit = await i.commit(analyst);
    if (commit.status === "rejected") await i.onBreach(commit.breaches);
    else if (commit.status === "over_limit") i.log.warn(`analyst ${agent.name}: nothing committed, the change is over the worktree ${commit.cap} cap.`);
    return { outcome, commit };
  } finally {
    await i.group.close();
  }
}
