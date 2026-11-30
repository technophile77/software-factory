// F-023 FR-17: warn when the local config repo is behind GitHub; never pull.
import { afterEach, describe, expect, it } from "vitest";
import type { EngineHandle } from "../src/engine";
import { GitHttp } from "./git-http";
import { type World, git, start, tmpdir } from "./helpers";
import { inboxItems } from "./inbox-items";
import { remoteWorld } from "./remote-world";

let engines: EngineHandle[] = [];
let servers: GitHttp[] = [];
afterEach(async () => {
  for (const e of engines) await e.stop().catch(() => undefined);
  for (const s of servers) await s.close();
  engines = [];
  servers = [];
});

/** Commits on the remote's main as someone else, as a manifest change pushed from another clone would be. */
function pushToRemoteMain(w: World, bare: string, subject: string): string {
  const tmp = tmpdir();
  git(w.root, "clone", "-q", "-b", "main", bare, tmp);
  git(tmp, "commit", "-q", "--allow-empty", "-m", subject);
  git(tmp, "push", "-q", "origin", "main");
  return git(tmp, "rev-parse", "HEAD");
}

const behind = (w: World) => inboxItems(w.config).filter((i) => i.record.kind === "notice" && i.record.title.includes("config repo is behind GitHub"));

describe("F-023 FR-17: config repo behind GitHub", () => {
  it("AC-14: one Notice per remote main, naming the commit and the fix; local main is never moved", { timeout: 90_000 }, async () => {
    const r = await remoteWorld();
    servers.push(r.srv);
    const { w, bare } = r;
    const localMain = git(w.config, "rev-parse", "main");
    const first = pushToRemoteMain(w, bare, "mesbot: the test engineer may write .coveragerc");

    const e = await start(w, { push: true });
    engines.push(e);
    expect(behind(w)).toHaveLength(1);
    const body = JSON.stringify(behind(w)[0]);
    expect(body).toContain(first.slice(0, 7));
    expect(body).toContain("the test engineer may write .coveragerc");
    expect(body).toContain("git pull --ff-only");
    expect(git(w.config, "rev-parse", "main")).toBe(localMain);

    await e.sync();
    expect(behind(w)).toHaveLength(1);

    pushToRemoteMain(w, bare, "second change");
    await e.sync();
    expect(behind(w)).toHaveLength(2);
    expect(git(w.config, "rev-parse", "main")).toBe(localMain);
  });

  it("AC-14: nothing is filed when local main is current, or when the fetch fails", { timeout: 90_000 }, async () => {
    const r = await remoteWorld();
    servers.push(r.srv);
    const { w } = r;
    const e = await start(w, { push: true });
    engines.push(e);
    expect(behind(w)).toEqual([]);
    await r.srv.close();
    servers = [];
    await e.sync();
    expect(behind(w)).toEqual([]);
  });
});
