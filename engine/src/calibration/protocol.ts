/** F-002 SR-12: the messages between the engine and its promptfoo child process. */

export type ParentMessage =
  | { type: "evaluate"; tasks: string[]; repeat: number; description: string }
  | { type: "abort" }
  | { type: "trial_result"; id: number; output: string; cost: number; tokens: number; error?: string }
  | { type: "check_result"; id: number; pass: boolean; reason: string };

export type ChildMessage =
  | { type: "ready" }
  | { type: "trial"; id: number; task: string }
  | { type: "check"; id: number; task: string; output: string }
  | { type: "done"; trials: Array<{ task: string; pass: boolean; error: string | null }> }
  | { type: "failed"; why: string };

/** SR-11: the only variables the child process gets. */
export function childEnv(configDir: string): Record<string, string> {
  return {
    PROMPTFOO_DISABLE_TELEMETRY: "1",
    PROMPTFOO_DISABLE_UPDATE: "1",
    PROMPTFOO_DISABLE_SHARING: "1",
    PROMPTFOO_DISABLE_REMOTE_GENERATION: "1",
    PROMPTFOO_CONFIG_DIR: configDir,
    // FR-25: promptfoo's response cache off, so every trial really runs.
    PROMPTFOO_CACHE_ENABLED: "false",
  };
}
