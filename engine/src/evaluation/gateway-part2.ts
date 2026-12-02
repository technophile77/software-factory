import type { AgentGroup } from "../agent/sandbox";
import type { RunPart2 } from "./evaluate";
import { type Part2Input, runPart2 } from "./part2";
import { createEvalSandbox } from "./sandbox";

/** Part 2's default wall time per task (`runPart2`'s), which an endpoint's `wall_time_factor` multiplies. */
const PART2_WALL_MS = 600_000;

/** The model can't be reached from the PC, so the real-model run can't start (F-017 FR-5). */
export class Part2Unreachable extends Error {
  override name = "Part2Unreachable";
}

/**
 * Part 2 for a model the engine's own gateway on the PC serves (the Claude models): each task's
 * Claude Code is pointed at a session of a fresh group, so the model's calls take the route a
 * production session takes and carry the real credential only inside the engine's proxy.
 *
 * An endpoint model is served the same way once its router listens on the PC's loopback (F-029 FR-4,
 * ADR 0041): `endpoint` names the route's model alias and the upstream each session is granted. A group
 * without `gatewayUrl` (every container group) throws `Part2Unreachable`, and the evaluation reports Part 2 as not run.
 *
 * @param newGroup opens one run's group; called once per task, and the group is closed when the task ends
 * @param run the Part 2 runner; the real one unless a test replaces it
 * @param endpoint for an endpoint model: the model name its router answers to and the endpoint sessions are granted
 * @example
 * const part2 = gatewayPart2(() => agents.group(`eval-${id}`));
 * await runEvaluation({ ...input, runPart2: part2 });
 * @throws Part2Unreachable from the runner when the group has no gateway on the PC
 */
export function gatewayPart2(newGroup: () => Promise<AgentGroup>, run: (input: Part2Input) => ReturnType<typeof runPart2> = runPart2, endpoint?: { model: string; upstream: string; wallFactor?: number }): RunPart2 {
  return async (i) => {
    const r = await run({
      role: i.role, policy: i.policy, instructions: i.instructions,
      ...(i.skillsPluginDir ? { skillsPluginDir: i.skillsPluginDir } : {}),
      // Never used: `connect` below always supplies the address.
      model: { name: endpoint?.model ?? i.model, baseUrl: "http://127.0.0.1:0" },
      ...(endpoint ? { dollarCap: false, wallTimeMs: PART2_WALL_MS * (endpoint.wallFactor ?? 1) } : {}),
      // A fresh sandbox per task is Part 2's own rule; the one Part 1 used is only for the report's canary scrub.
      sandboxFactory: () => createEvalSandbox(),
      connect: async () => {
        const group = await newGroup();
        await group.open();
        try {
          const agent = await group.startAgent(i.policy, null, endpoint ? { upstream: endpoint.upstream } : {});
          const baseUrl = group.gatewayUrl?.(agent);
          if (!baseUrl) throw new Part2Unreachable("the model's gateway isn't reachable from the PC (it runs in a container)");
          return { baseUrl, close: async () => { await group.stopAgent(agent); await group.close(); } };
        } catch (e) {
          await group.close().catch(() => undefined);
          throw e;
        }
      },
    });
    return { result: r.result, tasks: r.tasks };
  };
}
