import { z } from "zod";
import { endpointsFile, engineFile, limitsFile, manifestFile, modelsFile, projectFile, projectsFile } from "./config";
import { ROLE_BODIES, modelReport, storedReport } from "./agent-report";
import { advisorAnswer } from "./advisor-answer";
import { factoryLease } from "./factory-lease";
import { filedAlerts } from "./filed-alerts";
import { inboxRecord } from "./inbox-record";
import { mcpServerRecord } from "./mcp-server-record";
import { consoleAnswer, inboxPrivate } from "./inbox-local";
import { prRecord } from "./pr-record";
import { reviewLinks } from "./review-links";
import { calibrationResult, runReview, tuningMetrics } from "./tuning";
import { webReaderAnswer } from "./web-reader-answer";
import { ciChange } from "../ci/item";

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
  "agent-report-1": storedReport,
  ...Object.fromEntries(Object.keys(ROLE_BODIES).map((r) => [`agent-report-1.${r}`, modelReport(r as keyof typeof ROLE_BODIES)])),
  "run-review-1": runReview,
  "tuning-metrics-1": tuningMetrics,
  "calibration-result-1": calibrationResult,
  "advisor-answer-1": advisorAnswer,
  "web-reader-answer-1": webReaderAnswer,
  "mcp-server-record-1": mcpServerRecord,
  "ci-change-1": ciChange,
  "review-links-1": reviewLinks,
  // Hand-edited YAML (FR-11): checked by the engine, published for reference.
  "factory-project-1": manifestFile,
  "factory-endpoints-1": endpointsFile,
  "factory-projects-1": projectsFile,
  "project-file-1": projectFile,
  "engine-models": modelsFile,
  "engine-limits": limitsFile,
  "engine-home": engineFile,
};

/** The JSON Schema text for one format, as committed under docs/schemas/. */
export function jsonSchemaText(name: string): string {
  return JSON.stringify(z.toJSONSchema(SCHEMAS[name]!, { target: "draft-2020-12" }), null, 2) + "\n";
}
