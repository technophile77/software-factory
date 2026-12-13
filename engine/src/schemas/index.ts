import { z } from "zod";
import { ladderSchema } from "../config/ladder";
import { endpointsFile, engineFile, limitsFile, manifestFile, modelsFile, projectFile, projectsFile } from "./config";
import { ROLE_BODIES, modelReport, storedReport } from "./agent-report";
import { advisorAnswer } from "./advisor-answer";
import { engineIndex } from "./engine-index";
import { factoryLease } from "./factory-lease";
import { filedAlerts } from "./filed-alerts";
import { inboxRecord } from "./inbox-record";
import { mcpServerRecord } from "./mcp-server-record";
import { consoleAnswer, inboxPrivate } from "./inbox-local";
import { modelEval } from "./model-eval";
import { prRecord } from "./pr-record";
import { reviewLinks } from "./review-links";
import { owner2fa } from "./owner-2fa";
import { calibrationResult, calibrationTask, replayRecord, roleHistory, runReview, transcriptSet, tuningMetrics } from "./tuning";
import { webReaderAnswer } from "./web-reader-answer";
import { ciChange } from "../ci/item";
import { refusalDetail } from "../evaluation/refusal-detail";
import { decisionDelegation } from "../delegation/policy";
import { decisionPrecedents } from "../delegation/precedents";
import { delegationPause } from "../delegation/pause";
import { decideReport } from "../delegation/report";

/**
 * Every JSON format the engine owns, by the name and major version its
 * `schema` field carries (F-020 FR-1, FR-2). `scripts/write-schemas.ts`
 * writes each to `docs/schemas/<name>.schema.json`; a test fails when a
 * committed file differs.
 */
export const SCHEMAS: Record<string, z.ZodType> = {
  "inbox-record-4": inboxRecord,
  "inbox-private-1": inboxPrivate,
  "console-answer-1": consoleAnswer,
  "pr-record-1": prRecord,
  "filed-alerts-1": filedAlerts,
  "factory-lease-1": factoryLease,
  "engine-index-1": engineIndex,
  "agent-report-1": storedReport,
  ...Object.fromEntries(Object.keys(ROLE_BODIES).map((r) => [`agent-report-1.${r}`, modelReport(r as keyof typeof ROLE_BODIES)])),
  "run-review-1": runReview,
  "role-history-1": roleHistory,
  "tuning-metrics-1": tuningMetrics,
  "calibration-result-1": calibrationResult,
  "calibration-task-1": calibrationTask,
  "replay-record-1": replayRecord,
  "transcript-set-1": transcriptSet,
  "advisor-answer-1": advisorAnswer,
  "web-reader-answer-1": webReaderAnswer,
  "mcp-server-record-1": mcpServerRecord,
  "ci-change-1": ciChange,
  "review-links-1": reviewLinks,
  "owner-2fa-1": owner2fa,
  // F-027: the delegation table, the precedents, the pause, and the orchestrator's decide report (Agent report v1.9).
  "decision-delegation-1": decisionDelegation,
  "decision-precedents-1": decisionPrecedents,
  "delegation-pause-1": delegationPause,
  "agent-report-1.orchestrator-decide": decideReport,
  "model-eval-1": modelEval,
  // F-032 FR-3: one refused call, with the session's context for the first in a run.
  "refusal-detail-1": refusalDetail,
  // Hand-edited YAML (FR-11): checked by the engine, published for reference.
  "factory-project-1": manifestFile,
  "factory-endpoints-1": endpointsFile,
  "factory-projects-1": projectsFile,
  "project-file-1": projectFile,
  "engine-models": modelsFile,
  "engine-limits": limitsFile,
  "model-ladder-1": ladderSchema,
  "engine-home": engineFile,
};

/** The JSON Schema text for one format, as committed under docs/schemas/. */
export function jsonSchemaText(name: string): string {
  return JSON.stringify(z.toJSONSchema(SCHEMAS[name]!, { target: "draft-2020-12" }), null, 2) + "\n";
}
