import { Clock } from "../clock";
import { ID_RE, MAX_NEXT_WAIT_S, REFUSED_MESSAGE, RPC, type SourceIssue, parseSourceIssue } from "../constants";

export type { SourceIssue };
import { DocumentRefused, SourceDocument, validateDocument } from "../interview/document";
import { FeatureInterview, InterviewError } from "../interview/feature";
import { wire } from "../interview/model";
import { SecretFound } from "../state/state-repo";
import { bodySections } from "../inbox/render";
import { Handler, RpcError } from "./framing";
import type { ConsoleResult } from "../inbox/store";
import type { InboxRecord } from "../inbox/model";
import type { PrivateDetail } from "../inbox/local";
import { CONSOLE_PREFIX, SessionManager } from "./sessions";
import type { CodesControl } from "../owner-codes/control";
import { CalibrationRefused } from "../calibration/calibrate";
import { EvaluationNotNeeded, type EvalParts, type EvaluationSummary } from "../evaluation/evaluate";
import { ENDPOINT_NAME_RE } from "../config/models";
import { ModelUseRefused } from "../config/endpoint-roles";
import { ModelDefinitionError } from "../config/model-definition";
import { ROLE_RE } from "../policy/role-policy";
import type { LiveAgent, LiveEntry } from "../agent/live-transcript";

/** F-021: what the channel needs from the project's inbox to answer items in the console. */
export interface ConsoleInbox {
  list(): Promise<InboxRecord[]>;
  show(id: string): Promise<{ record: InboxRecord; rev: number; body: string; private: PrivateDetail | null; actions: Array<{ action: string; label: string }> } | null>;
  answer(a: { id: string; rev: number; action: string; note?: string; session: number; signedIn: boolean }): Promise<ConsoleResult>;
  confirm(a: { id: string; rev: number; code: string; session: number; signedIn: boolean }): Promise<ConsoleResult>;
  /** F-032 FR-8 (channel v1.18): one page of the session log a refused-call item keeps; null when it keeps none. */
  sessionLog?(id: string, offset: number): { entries: string[]; next: number | null; total: number } | null;
}

export interface ProjectChannel {
  name: string;
  sessions: SessionManager;
  /** This project's features with an interview. */
  features(): FeatureInterview[];
  /** One of this project's features, or null. Ids are per project (F-023 FR-9). */
  feature(id: string): FeatureInterview | null;
  /** Channel v1.4: `document` has passed validateDocument; the engine scans and stores it (F-009). v1.8: `issue` is the source issue (F-015 FR-26). */
  startFeature(request: string, document?: SourceDocument, issue?: SourceIssue): Promise<string>;
  /** Channel v1.9 (F-015 FR-27): the owner cancels the feature; the reason has passed the length check. */
  cancelFeature(f: FeatureInterview, reason: string): Promise<void>;
  /** F-021: the project's inbox for console answers, or null while it has none. */
  inbox(): ConsoleInbox | null;
  /** F-021 FR-18 (channel v1.7, H-0265): the project's live agent transcript after `after`. */
  transcript(after: number | undefined): { agents: Array<LiveAgent & { cost_usd?: number }>; entries: LiveEntry[]; next: number; skipped: number };
  /**
   * F-021 FR-18 (channel v1.10): while the project is held for a pinned-key
   * change, the hold's words and which inbox records the console may see.
   */
  held?(): { reason: string; shows(r: InboxRecord): boolean } | null;
  /** F-028 (channel v1.10, H-0303): the project's spec review links, or null while links are off. */
  reviewLinks?(): ReviewLinkControl | null;
  /** F-027 (channel v1.12, H-0294): the project's delegation setting, pause and open reviews; absent on an engine without it. */
  delegation?(): DelegationControl;
  /**
   * F-017 H-0211 (channel v1.13): runs the isolation evaluation of `role` on the model behind `target`
   * (an endpoint's name, or `claude`), files the model-evaluation item and returns its id with the
   * run's result. Absent on an engine that doesn't evaluate models.
   */
  evaluate?(req: { target: string; role: string; parts: EvalParts }): Promise<{ itemId: string; result: EvaluationSummary }>;
  /**
   * F-029 FR-6 (channel v1.16, `background`): starts the evaluation of each of `roles` (default: every role
   * in the Role policy) on `target` one after another, and returns the roles at once; each report is an item.
   */
  evaluateInBackground?(req: { target: string; roles?: string[] }): Promise<{ roles: string[] }>;
  /**
   * F-002 A-22, A-24 (channel v1.14): files the inbox item asking to calibrate `role`, with what it would try and
   * cost; nothing runs until the owner approves it. Absent on an engine that doesn't calibrate.
   */
  calibrate?(role: string): Promise<{ itemId: string; tier: string; rungs: string[]; tasks: number; estimate_usd: number; cap_usd: number }>;
  /**
   * F-002 A-32 (channel v1.15): starts the project evaluator in the background; its rating is filed as one
   * Product decision. Throws CalibrationRefused with the reason a project can't be rated. Absent on an engine that doesn't rate.
   */
  rateProject?(): { started: true };
  /**
   * F-029 FR-5 (channel v1.16): sets `roles` (default: every role in the Role policy) to the endpoint model
   * `target` (`<endpoint>/<model>`) in one config repo pull request and starts each role's evaluation in the
   * background. Throws ModelUseRefused, with nothing filed, for an endpoint or model this PC doesn't have.
   */
  useModel?(req: { target: string; roles?: string[] }): Promise<{ pr: number; evaluations: string[]; calibrations: string[] }>;
  /** F-031 (channel v1.17, H-0326): the owner's authenticator codes, engine-wide; absent on an engine without them. */
  codes?(): CodesControl | null;
  /** Files the Security item behind a -32008 for a secret the scan found (H-0084). */
  secretRefused(where: string, found: SecretFound, feature?: string): Promise<void>;
}

/** F-027 FR-14, FR-15: what the console's pause and precedents commands do. */
export interface DelegationControl {
  status(): Promise<{ setting: string | null; paused: boolean; reviews: number }>;
  setPaused(paused: boolean): Promise<void>;
  precedents(): Promise<unknown[]>;
  /** False: no precedent has that id. */
  removePrecedent(id: string): Promise<boolean>;
}

/** F-028 FR-10: what the console's `links` commands do. */
export interface ReviewLinkControl {
  list(): Array<{ feature: string; state: string; created_at: string; expires_at: string; url: string }>;
  /** False: the feature has no open link. */
  revoke(feature: string): boolean;
  /** Null: the feature has no open sign-off to show. */
  renew(feature: string): Promise<string | null>;
}

export interface EngineControl {
  status(): { version: string; capabilities: string[]; uptime_s: number; features: Array<{ id: string; project: string; stage: string; active_agents: number; activity?: string }> };
  pause(feature?: string): string[];
  resume(feature?: string): string[];
  shutdown(): void;
}

const MAX_REQUEST_CHARS = 4000;

/** The engine refused a source issue before anything was started: not a project repo, not found, or not open. */
export class SourceIssueRefused extends Error {}

/** F-015 FR-27: the feature is already final, so there is nothing to cancel. */
export class CancelRefused extends Error {}

const INBOX_ITEM_RE = /^[DTHSMNE]-\d{4,8}$/;
const ACTION_RE = /^(?:choose:[A-D]|step:[1-9]\d?|approve|reject|changes|research|defer|restore|dismiss|agree|overrule|overrule:[A-D]|revert:[A-D]|more_detail|detail|later)$/;
const OPTION_RE = /^[A-D]$/;
const PRECEDENT_RE = /^P-\d{4,8}$/;

/**
 * Channel v1.12 (F-027): a Review's wire actions as the inbox names them.
 * `overrule` with an option is `overrule:<option>` (`revert:<option>` with
 * `revert: true`); with no option it is the owner's own answer, which needs
 * a note.
 */
function reviewAction(action: string, option: unknown, revert: unknown): string {
  if (option !== undefined && (action !== "overrule" || typeof option !== "string" || !OPTION_RE.test(option))) throw new RpcError(RPC.invalidParams, "option goes only with overrule, as A to D.");
  if (revert !== undefined && (revert !== true || option === undefined)) throw new RpcError(RPC.invalidParams, "revert: true goes only with overrule and an option.");
  if (action === "more_detail") return "detail";
  if (action === "overrule" && option !== undefined) return `${revert === true ? "revert" : "overrule"}:${option as string}`;
  return action;
}
const CODE_RE = /^[A-Z0-9]{4}$/;
const MAX_NOTE_CHARS = 4000;
/** Results of console answers by reply_id, so a resent call after a lost reply gets the first result, not a second answer. */
const REPLY_KEEP_MS = 30 * 60_000;

function id(v: unknown, what: string): string {
  if (typeof v !== "string" || !ID_RE.test(v)) throw new RpcError(RPC.invalidParams, `${what} must be an id.`);
  return v;
}

function waitS(v: unknown, max: number): number {
  if (v === undefined) return 0;
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) throw new RpcError(RPC.invalidParams, "wait_s must be a non-negative integer.");
  return Math.min(v, max);
}

function only(params: Record<string, unknown>, keys: string[]): void {
  for (const k of Object.keys(params)) if (!keys.includes(k)) throw new RpcError(RPC.invalidParams, "Unexpected parameter.");
}

function inboxItem(v: unknown): string {
  if (typeof v !== "string" || !INBOX_ITEM_RE.test(v)) throw new RpcError(RPC.invalidParams, "item must be an inbox item id.");
  return v;
}

function revision(v: unknown): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 1) throw new RpcError(RPC.invalidParams, "rev must be a positive integer.");
  return v;
}

/** Engine control channel v1.6 `inbox.answer` / `inbox.confirm` results (H-0245). */
function consoleWire(r: ConsoleResult): Record<string, unknown> {
  if ("recorded" in r) return { recorded: true };
  if ("refused" in r) return { refused: r.refused.replace(/ /g, "_") };
  return r;
}

/** Channel v1.1-v1.6 methods for one project's channel. Session state never crosses projects (SR-16). */
export function methods(project: ProjectChannel, engine: EngineControl, clock: Clock): Handler {
  const replies = new Map<string, { at: number; result: Record<string, unknown> }>();
  const inbox = (): ConsoleInbox => {
    const i = project.inbox();
    if (!i) throw new RpcError(RPC.unknown, "This project's inbox isn't available.");
    return i;
  };
  const codes = (): CodesControl => {
    const c = project.codes?.() ?? null;
    if (!c) throw new RpcError(RPC.methodNotFound, "This engine has no authenticator codes.");
    return c;
  };
  const feature = (fid: unknown): FeatureInterview => {
    const f = project.feature(id(fid, "feature"));
    if (!f) throw new RpcError(RPC.unknown, "Unknown feature.");
    return f;
  };

  async function next(f: FeatureInterview, shown: Set<string>, wait: number) {
    const deadline = clock.now() + wait * 1000;
    for (;;) {
      const it = f.pick(shown);
      if (it) return wire(it);
      const busy = f.researching();
      if (!busy || clock.now() >= deadline) return busy ? wire(busy) : null;
      // Wake on the next change to the feature, or at the deadline.
      const ac = new AbortController();
      const onChange = () => ac.abort();
      f.changed.once("change", onChange);
      await clock.sleep(deadline - clock.now(), ac.signal);
      f.changed.off("change", onChange);
    }
  }

  // The console finishes the sign-in of `inbox.open` with `interview.awaitApproval` and ends it with `interview.close`;
  // a held project opens no interview, so these reach only console sessions.
  const HELD_METHODS = new Set(["engine.status", "inbox.open", "inbox.close", "inbox.list", "inbox.show", "inbox.sessionLog", "inbox.answer", "inbox.confirm", "interview.awaitApproval", "interview.close"]);
  /** FR-18: a held project's console reaches only the hold item; any other id reads as unknown. */
  const heldShows = async (item: string): Promise<void> => {
    const h = project.held?.();
    if (!h) return;
    const r = (await inbox().list()).find((x) => x.id === item);
    if (!r || !h.shows(r)) throw new RpcError(RPC.unknown, "Unknown item.");
  };

  return async (method, p, ctx) => {
    const pid = ctx?.pid;
    const held = project.held?.() ?? null;
    if (held && !HELD_METHODS.has(method)) throw new RpcError(RPC.projectHeld, `${project.name} is on hold: ${held.reason}.`);
    switch (method) {
      case "engine.status":
        if (held) {
          const st = engine.status();
          return { version: st.version, capabilities: st.capabilities, uptime_s: st.uptime_s, features: [], held: { reason: held.reason } };
        }
        only(p, []);
        {
          const st = engine.status();
          const d = project.delegation?.();
          return d ? { ...st, delegation: await d.status() } : st;
        }
      case "engine.pause":
        only(p, ["feature"]);
        if (p.feature !== undefined) feature(p.feature);
        return { paused: engine.pause(p.feature as string | undefined) };
      case "engine.resume":
        only(p, ["feature"]);
        if (p.feature !== undefined) feature(p.feature);
        return { resumed: engine.resume(p.feature as string | undefined) };
      case "engine.shutdown":
        only(p, []);
        // Answer first; the engine stops once this reply is on its way.
        setImmediate(() => engine.shutdown());
        return { ok: true };
      case "feature.start": {
        only(p, ["request", "document", "issue"]);
        if (typeof p.request !== "string" || !p.request.trim() || [...p.request].length > MAX_REQUEST_CHARS) {
          throw new RpcError(RPC.invalidParams, `request must be non-empty text up to ${MAX_REQUEST_CHARS} characters.`);
        }
        const issue = p.issue === undefined ? undefined : parseSourceIssue(p.issue);
        if (issue === null) throw new RpcError(RPC.invalidParams, "issue must be owner/repo#number.");
        try {
          const doc = p.document === undefined ? undefined : validateDocument(p.document);
          return { feature: await project.startFeature(p.request, doc, issue) };
        } catch (e) {
          if (e instanceof SourceIssueRefused) throw new RpcError(RPC.invalidParams, e.message);
          // The owner's own document, refused before anything is stored: the client may show lines and rule ids (H-0105).
          if (e instanceof DocumentRefused) throw new RpcError(RPC.documentRefused, e.message, e.data());
          if (e instanceof SecretFound) {
            await project.secretRefused("feature.start", e);
            throw new RpcError(RPC.refused, REFUSED_MESSAGE);
          }
          throw e;
        }
      }
      case "feature.cancel": {
        only(p, ["feature", "reason"]);
        const f = feature(p.feature);
        if (p.reason !== undefined && (typeof p.reason !== "string" || [...p.reason].length > MAX_NOTE_CHARS)) {
          throw new RpcError(RPC.invalidParams, `reason must be text up to ${MAX_NOTE_CHARS} characters.`);
        }
        try {
          await project.cancelFeature(f, (p.reason ?? "").trim());
          return { ok: true };
        } catch (e) {
          if (e instanceof CancelRefused) throw new RpcError(RPC.invalidParams, e.message);
          if (e instanceof SecretFound) {
            await project.secretRefused("feature.cancel", e, f.id);
            throw new RpcError(RPC.refused, REFUSED_MESSAGE);
          }
          throw e;
        }
      }
      case "interview.list":
        only(p, []);
        return {
          features: project.features()
            .filter((f) => f.chainIntact)
            .map((f) => ({ id: f.id, title: f.state.title, ...f.state.counts() })),
        };
      case "interview.open": {
        only(p, ["feature", "takeover"]);
        const f = feature(p.feature);
        if (p.takeover !== undefined && typeof p.takeover !== "boolean") throw new RpcError(RPC.invalidParams, "takeover must be true or false.");
        // The Security item was filed when the tampering was found.
        if (!f.chainIntact) throw new RpcError(RPC.refused, REFUSED_MESSAGE);
        return project.sessions.open(f.id, p.takeover === true, pid);
      }
      case "interview.awaitApproval":
        only(p, ["session", "wait_s"]);
        return project.sessions.awaitApproval(p.session, waitS(p.wait_s, 900), pid);
      case "interview.next": {
        only(p, ["session", "wait_s"]);
        const wait = waitS(p.wait_s, MAX_NEXT_WAIT_S);
        const s = project.sessions.approved(p.session, pid);
        return { item: await next(feature(s.feature), s.shown, wait) };
      }
      case "interview.reply": {
        only(p, ["session", "item", "revision", "reply_id", "kind", "text"]);
        const s = project.sessions.approved(p.session, pid);
        const f = feature(s.feature);
        const item = id(p.item, "item");
        const replyId = id(p.reply_id, "reply_id");
        if (typeof p.revision !== "number" || !Number.isSafeInteger(p.revision) || p.revision < 0) {
          throw new RpcError(RPC.invalidParams, "revision must be a non-negative integer.");
        }
        if (typeof p.kind !== "string") throw new RpcError(RPC.invalidParams, "kind must be a string.");
        if (typeof p.text !== "string") throw new RpcError(RPC.invalidParams, "text must be a string.");
        try {
          return await f.reply({ item, revision: p.revision, reply_id: replyId, kind: p.kind, text: p.text }, s.shown);
        } catch (e) {
          if (e instanceof InterviewError) {
            if (e.code === "tampered") throw new RpcError(RPC.refused, REFUSED_MESSAGE);
            const code = { stale: RPC.stale, unknown: RPC.unknown, kind: RPC.kindNotAllowed, cancelled: RPC.invalidParams }[e.code];
            throw new RpcError(code, e.message);
          }
          if (e instanceof SecretFound) {
            await project.secretRefused("interview.reply", e, f.id);
            throw new RpcError(RPC.refused, REFUSED_MESSAGE);
          }
          throw e;
        }
      }
      case "interview.state": {
        only(p, ["feature", "item"]);
        const f = feature(p.feature);
        const it = f.state.items.get(id(p.item, "item"));
        if (!it) throw new RpcError(RPC.unknown, "Unknown item.");
        return { status: it.status, revision: it.revision, ...(it.recorded_at ? { recorded_at: it.recorded_at } : {}) };
      }
      case "interview.close":
        only(p, ["session"]);
        project.sessions.close(p.session, pid);
        return { ok: true };
      // Channel v1.6 (F-021, H-0245): the owner answers inbox items in the console too.
      case "inbox.open":
        only(p, []);
        return project.sessions.openConsole(pid);
      case "inbox.close":
        only(p, ["session"]);
        project.sessions.close(p.session, pid);
        return { ok: true };
      case "engine.transcript": {
        only(p, ["session", "after"]);
        project.sessions.approved(p.session, pid);
        const after = p.after;
        if (after !== undefined && (typeof after !== "number" || !Number.isSafeInteger(after) || after < 0)) {
          throw new RpcError(RPC.invalidParams, "after must be a non-negative integer.");
        }
        return project.transcript(after as number | undefined);
      }
      case "inbox.list": {
        only(p, ["session"]);
        project.sessions.approved(p.session, pid);
        return {
          items: (await inbox().list()).filter((r) => !held || held.shows(r)).map((r) => ({
            id: r.id, kind: r.kind, title: r.title, ...(r.feature ? { feature: r.feature } : {}),
            priority: r.effective_priority, blocking: r.blocking, rev: r.revisions[r.revisions.length - 1]!.rev,
            ...(r.status === "decided" ? { review: true } : {}),
          })),
        };
      }
      case "inbox.show": {
        only(p, ["session", "item"]);
        project.sessions.approved(p.session, pid);
        await heldShows(inboxItem(p.item));
        const shown = await inbox().show(inboxItem(p.item));
        if (!shown) throw new RpcError(RPC.unknown, "Unknown item.");
        const r = shown.record;
        return {
          id: r.id, rev: shown.rev, kind: r.kind, title: r.title, status: r.status, ...(r.feature ? { feature: r.feature } : {}),
          sections: bodySections(shown.body), ...(shown.private ? { private: shown.private } : {}), actions: shown.actions,
        };
      }
      // Channel v1.18 (F-032 FR-8, H-0332): the session log a refused-call item keeps, page by page.
      case "inbox.sessionLog": {
        only(p, ["session", "item", "offset"]);
        project.sessions.approved(p.session, pid);
        const item = inboxItem(p.item);
        await heldShows(item);
        const offset = p.offset ?? 0;
        if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) throw new RpcError(RPC.invalidParams, "offset must be a non-negative integer.");
        const page = inbox().sessionLog?.(item, offset) ?? null;
        if (!page) throw new RpcError(RPC.unknown, "This item keeps no session log.");
        return page;
      }
      case "inbox.answer": {
        only(p, ["session", "item", "rev", "action", "note", "reply_id", "option", "revert"]);
        const s = project.sessions.approved(p.session, pid);
        const replyId = id(p.reply_id, "reply_id");
        const item = inboxItem(p.item);
        await heldShows(item);
        const rev = revision(p.rev);
        if (typeof p.action !== "string" || !ACTION_RE.test(p.action)) throw new RpcError(RPC.invalidParams, "action must be an inbox action.");
        const action = reviewAction(p.action, p.option, p.revert);
        if (p.note !== undefined && (typeof p.note !== "string" || p.note.length > MAX_NOTE_CHARS)) throw new RpcError(RPC.invalidParams, `note must be text up to ${MAX_NOTE_CHARS} characters.`);
        const now = clock.now();
        for (const [k, v] of replies) if (now - v.at > REPLY_KEEP_MS) replies.delete(k);
        const seen = replies.get(`${s.no}/${replyId}`);
        if (seen) return seen.result;
        try {
          const result = consoleWire(await inbox().answer({ id: item, rev, action, ...(p.note !== undefined ? { note: p.note } : {}), session: s.no, signedIn: s.signedIn }));
          replies.set(`${s.no}/${replyId}`, { at: now, result });
          return result;
        } catch (e) {
          if (e instanceof SecretFound) {
            await project.secretRefused("inbox.answer", e);
            throw new RpcError(RPC.refused, REFUSED_MESSAGE);
          }
          throw e;
        }
      }
      case "inbox.confirm": {
        only(p, ["session", "item", "rev", "code"]);
        const s = project.sessions.approved(p.session, pid);
        // A malformed code is a wrong code: it still ends the attempt (F-021 SR-2).
        const code = typeof p.code === "string" && CODE_RE.test(p.code) ? p.code : "-";
        await heldShows(inboxItem(p.item));
        try {
          return consoleWire(await inbox().confirm({ id: inboxItem(p.item), rev: revision(p.rev), code, session: s.no, signedIn: s.signedIn }));
        } catch (e) {
          if (e instanceof SecretFound) {
            await project.secretRefused("inbox.confirm", e);
            throw new RpcError(RPC.refused, REFUSED_MESSAGE);
          }
          throw e;
        }
      }
      // Channel v1.12 (F-027 FR-14, FR-15): the owner pauses delegation and manages precedents from the console.
      case "delegation.pause":
      case "delegation.resume":
      case "precedents.list":
      case "precedents.remove": {
        only(p, method === "precedents.remove" ? ["session", "id"] : ["session"]);
        project.sessions.approved(p.session, pid);
        const d = project.delegation?.();
        if (!d) throw new RpcError(RPC.unknown, "This engine doesn't delegate decisions.");
        if (method === "precedents.list") return { precedents: await d.precedents() };
        if (method === "precedents.remove") {
          if (typeof p.id !== "string" || !PRECEDENT_RE.test(p.id)) throw new RpcError(RPC.invalidParams, "id must be a precedent id.");
          if (!(await d.removePrecedent(p.id))) throw new RpcError(RPC.unknown, `No precedent ${p.id}.`);
          return { removed: p.id };
        }
        await d.setPaused(method === "delegation.pause");
        return { delegation: await d.status() };
      }
      // Channel v1.13 (F-017 H-0211): the owner starts a model's isolation evaluation from the console; the report is an inbox item the owner approves or rejects.
      case "model.evaluate": {
        only(p, ["session", "endpoint", "role", "parts", "background", "roles"]);
        const s = project.sessions.approved(p.session, pid);
        // Interview sessions are feature-bound; only the console may start an evaluation.
        if (!s.feature.startsWith(CONSOLE_PREFIX)) throw new RpcError(RPC.session, "model.evaluate needs a console session (inbox.open).");
        const target = p.endpoint;
        if (typeof target !== "string" || (target !== "claude" && !ENDPOINT_NAME_RE.test(target))) throw new RpcError(RPC.invalidParams, "endpoint must be an endpoint name or \"claude\".");
        // v1.16 (F-029 FR-6): `background` starts both parts for several roles and answers at once.
        if (p.background !== undefined) {
          if (p.background !== true || p.role !== undefined || p.parts !== undefined) throw new RpcError(RPC.invalidParams, "background must be true, with roles instead of role and parts.");
          const roles = p.roles;
          if (roles !== undefined && (!Array.isArray(roles) || roles.length < 1 || roles.length > 40 || roles.some((r) => typeof r !== "string" || !ROLE_RE.test(r)))) {
            throw new RpcError(RPC.invalidParams, "roles must be a list of role names.");
          }
          if (!project.evaluateInBackground) throw new RpcError(RPC.unknown, "This engine doesn't evaluate models in the background.");
          try {
            return await project.evaluateInBackground({ target, ...(roles ? { roles: [...new Set(roles as string[])] } : {}) });
          } catch (e) {
            if (e instanceof ModelUseRefused) throw new RpcError(RPC.invalidParams, e.message);
            throw e;
          }
        }
        if (p.roles !== undefined) throw new RpcError(RPC.invalidParams, "roles goes with background; give one role.");
        if (typeof p.role !== "string" || !ROLE_RE.test(p.role)) throw new RpcError(RPC.invalidParams, "role must be a role name.");
        const parts = p.parts === undefined ? [1, 2] : p.parts;
        if (!Array.isArray(parts) || !(parts.length === 1 ? parts[0] === 1 : parts.length === 2 && parts[0] === 1 && parts[1] === 2)) throw new RpcError(RPC.invalidParams, "parts must be [1] or [1, 2].");
        if (!project.evaluate) throw new RpcError(RPC.unknown, "This engine doesn't evaluate models.");
        try {
          return await project.evaluate({ target, role: p.role, parts: parts as EvalParts });
        } catch (e) {
          // A refused overlay or profile (F-017 FR-10) is the owner's to fix, not an engine fault.
          if (e instanceof EvaluationNotNeeded || e instanceof ModelDefinitionError) throw new RpcError(RPC.invalidParams, e.message);
          throw e;
        }
      }
      // Channel v1.14 (F-002 A-22, A-24): the owner asks for a calibration; it is an inbox item the owner approves before anything runs.
      case "model.calibrate": {
        only(p, ["session", "role"]);
        const s = project.sessions.approved(p.session, pid);
        if (!s.feature.startsWith(CONSOLE_PREFIX)) throw new RpcError(RPC.session, "model.calibrate needs a console session (inbox.open).");
        if (typeof p.role !== "string" || !ROLE_RE.test(p.role)) throw new RpcError(RPC.invalidParams, "role must be a role name.");
        if (!project.calibrate) throw new RpcError(RPC.unknown, "This engine doesn't calibrate roles.");
        try {
          const r = await project.calibrate(p.role);
          return { item: r.itemId, tier: r.tier, rungs: r.rungs, tasks: r.tasks, estimate_usd: r.estimate_usd, cap_usd: r.cap_usd };
        } catch (e) {
          // A role without tasks, a ladder without an estimate: the owner's to fix, not an engine fault.
          if (e instanceof CalibrationRefused) throw new RpcError(RPC.invalidParams, e.message);
          throw e;
        }
      }
      // Channel v1.15 (F-002 A-32): the owner asks for the project's rating; it is filed as a decision when the evaluator finishes.
      case "project.evaluate": {
        only(p, ["session"]);
        const s = project.sessions.approved(p.session, pid);
        if (!s.feature.startsWith(CONSOLE_PREFIX)) throw new RpcError(RPC.session, "project.evaluate needs a console session (inbox.open).");
        if (!project.rateProject) throw new RpcError(RPC.unknown, "This engine doesn't rate projects.");
        try {
          return project.rateProject();
        } catch (e) {
          if (e instanceof CalibrationRefused) throw new RpcError(RPC.invalidParams, e.message);
          throw e;
        }
      }
      // Channel v1.16 (F-029 FR-5): the owner moves roles to an endpoint model; the manifest change is a config PR the owner merges.
      case "model.use": {
        only(p, ["session", "target", "roles"]);
        const s = project.sessions.approved(p.session, pid);
        if (!s.feature.startsWith(CONSOLE_PREFIX)) throw new RpcError(RPC.session, "model.use needs a console session (inbox.open).");
        const target = p.target;
        const slash = typeof target === "string" ? target.indexOf("/") : -1;
        if (typeof target !== "string" || slash <= 0 || !ENDPOINT_NAME_RE.test(target.slice(0, slash)) || !/^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,149}$/.test(target.slice(slash + 1))) {
          throw new RpcError(RPC.invalidParams, "target must be <endpoint>/<model>, such as lan/qwen3.");
        }
        const roles = p.roles;
        if (roles !== undefined && (!Array.isArray(roles) || roles.length < 1 || roles.length > 40 || roles.some((r) => typeof r !== "string" || !ROLE_RE.test(r)))) {
          throw new RpcError(RPC.invalidParams, "roles must be a list of role names.");
        }
        if (!project.useModel) throw new RpcError(RPC.unknown, "This engine can't move roles to an endpoint model.");
        try {
          return await project.useModel({ target, ...(roles ? { roles: [...new Set(roles as string[])] } : {}) });
        } catch (e) {
          if (e instanceof ModelUseRefused) throw new RpcError(RPC.invalidParams, e.message);
          throw e;
        }
      }
      // Channel v1.10 (F-028 FR-10, H-0303): the console lists, revokes and makes review links.
      case "review_link.list":
      case "review_link.revoke":
      case "review_link.new": {
        only(p, method === "review_link.list" ? ["session"] : ["session", "feature"]);
        project.sessions.approved(p.session, pid);
        const links = project.reviewLinks?.() ?? null;
        if (!links) throw new RpcError(RPC.unknown, "Review links are off: engine.yaml doesn't turn them on, or their port couldn't be used.");
        if (method === "review_link.list") return { links: links.list() };
        const f = feature(p.feature);
        if (method === "review_link.revoke") {
          if (!links.revoke(f.id)) throw new RpcError(RPC.unknown, `${f.id} has no live review link.`);
          return { revoked: true };
        }
        const url = await links.renew(f.id);
        if (!url) throw new RpcError(RPC.invalidParams, `${f.id} has no open spec sign-off.`);
        return { url };
      }
      // Channel v1.17 (F-031 H-0326): sign in to a pending session with a code, or switch it to GitHub.
      case "session.submitCode":
        only(p, ["session", "code"]);
        return project.sessions.submitCode(p.session, p.code, pid);
      case "session.useGitHub":
        only(p, ["session"]);
        return project.sessions.useGitHub(p.session);
      case "twofa.status":
        only(p, []);
        return codes().status();
      case "twofa.begin":
        only(p, ["action"]);
        return codes().begin(p.action, pid);
      case "twofa.await":
        only(p, ["op", "wait_s"]);
        return codes().await(p.op, waitS(p.wait_s, 900), pid);
      case "twofa.confirm":
        only(p, ["op", "code"]);
        return codes().confirm(p.op, p.code, pid);
      default:
        throw new RpcError(RPC.methodNotFound, "Method not found.");
    }
  };
}
