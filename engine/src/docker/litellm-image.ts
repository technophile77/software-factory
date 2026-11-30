import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { DockerCli, DockerError } from "./cli";

/** The LiteLLM router image's repository (F-013, ADR 0019, SR-16): the project's non-root build, which holds the endpoint API keys. */
export const LITELLM_IMAGE = "ghcr.io/berriai/litellm-non_root";

/** A release the factory may run: its version, the multi-arch index digest (a tag can be moved after a compromise; a digest can't) and when it was published. */
export interface LitellmPin {
  version: string;
  digest: string;
  /** ISO 8601 time the release was published; the 14-day quarantine counts from it. */
  publishedAt: string;
  /**
   * Why a release off the LTS line is allowed: a record of the owner's decision
   * (id and date). Absent for an LTS release. Only a non-empty text lifts the
   * line rule; the 14-day quarantine still applies.
   */
  exception?: string;
}

/** The only release line the factory runs unless a pin carries an owner exception (OQ-12 (a), SR-17). */
export const LITELLM_LTS_LINE = "1.108";
/** Days a release must have been public before the factory may run it (SR-17). */
export const LITELLM_QUARANTINE_DAYS = 14;

/**
 * The LiteLLM release the factory runs, or null while none is approved.
 *
 * SR-17 rule (owner decision OQ-12 (a)): the factory runs only a 1.108.x LTS
 * release that is at least 14 days old. The owner then changed OQ-12 on
 * 13 Nov 2026 and approved 1.106.4 as a recorded exception to the LTS line,
 * until a 1.108.x release was 14 days old (SR-19). 1.108.9 (LTS, published
 * 14 Nov 2026) replaced it on 30 Nov 2026, so no exception is needed.
 * A hygiene item changes the pin, on one line in the form
 * `{ version: "1.108.N", digest: "sha256:...", publishedAt: "2026-.." }` (plus
 * `exception: "..."` for a release off the LTS line); `litellmPinProblem` and
 * CI both refuse a pin that breaks the rule, and the CI image scan reads the
 * digest from this line, so it must stay on one line.
 */
export const LITELLM_PIN: LitellmPin | null = { version: "1.108.9", digest: "sha256:49164609b06c4c579ea2f277177061a3339c10f26268ec7baf27ce104c1bce13", publishedAt: "2026-11-14T22:00:02Z" };

/** The pinned image by digest. @throws DockerError when `pin` is null. */
export function litellmImageRef(pin: LitellmPin | null): string {
  if (!pin) throw new NoLitellmPinError();
  return `${LITELLM_IMAGE}@${pin.digest}`;
}

/** Thrown when no approved LiteLLM release is pinned; its message is the plain reason an endpoint rung shows. */
export class NoLitellmPinError extends DockerError {
  constructor() {
    super("no approved LiteLLM release pinned yet (SR-17)");
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const ID_RE = /^sha256:[0-9a-f]{64}$/;
const LTS_VERSION_RE = new RegExp(`^${LITELLM_LTS_LINE.replace(".", "\\.")}\\.(0|[1-9][0-9]*)$`);
const DAY_MS = 86_400_000;

/**
 * Why a pin breaks the SR-17 rule, or null when it is acceptable: the version
 * must be on the 1.108.x LTS line unless the pin carries a non-empty
 * `exception`, the digest well formed, and `publishedAt` at least 14 days
 * before `nowMs` (a future or unreadable date fails, exception or not).
 *
 * @param nowMs the current time in epoch milliseconds, injected so the rule is testable.
 * @example
 * litellmPinProblem({ version: "1.108.2", digest: `sha256:${"a".repeat(64)}`, publishedAt: "2026-11-01T00:00:00Z" }, Date.parse("2026-11-20T00:00:00Z")); // null
 * litellmPinProblem({ version: "1.109.1", digest: `sha256:${"a".repeat(64)}`, publishedAt: "2026-10-01T00:00:00Z" }, Date.parse("2026-11-20T00:00:00Z")); // "version 1.109.1 isn't on the 1.108.x LTS line and has no owner exception"
 * litellmPinProblem({ version: "1.106.4", digest: `sha256:${"a".repeat(64)}`, publishedAt: "2026-10-25T09:39:15Z", exception: "OQ-12" }, Date.parse("2026-11-20T00:00:00Z")); // null
 */
export function litellmPinProblem(pin: LitellmPin, nowMs: number): string | null {
  const excepted = typeof pin.exception === "string" && pin.exception.trim() !== "";
  if (!excepted && !LTS_VERSION_RE.test(pin.version)) return `version ${pin.version} isn't on the ${LITELLM_LTS_LINE}.x LTS line and has no owner exception`;
  if (!ID_RE.test(pin.digest)) return "the digest isn't a sha256 image digest";
  const published = Date.parse(pin.publishedAt);
  if (!Number.isFinite(published)) return "the publication date isn't readable";
  if (nowMs - published < LITELLM_QUARANTINE_DAYS * DAY_MS) return `version ${pin.version} was published less than ${LITELLM_QUARANTINE_DAYS} days ago`;
  return null;
}

/** The pinned LiteLLM image as the router container needs it: by id, with the numeric user it runs as. */
export interface LitellmImage {
  id: string;
  /** `uid:gid` from the image's own `Config.User` (a bare uid is paired with the same gid); never root. */
  user: string;
}

/** Where the patch Dockerfile sits in the engine's docker folder. */
export const LITELLM_PATCH_DOCKERFILE = "litellm-patch.Dockerfile";
/** The label that ties a patched image to the exact Dockerfile it was built from. */
export const LITELLM_PATCH_LABEL = "factory.litellm.dockerfile-sha256";
/** The user the patched image must run as (the base image's `nobody`); the Dockerfile ends with `USER` of it. */
export const LITELLM_PATCH_USER = "65534";

/** The patch Dockerfile as the engine builds it: its text, its full sha256 and the image tag that hash names. */
export interface LitellmPatch {
  dockerfile: Buffer;
  /** Full lowercase hex sha256 of the Dockerfile's bytes. */
  sha256: string;
  /** `factory-litellm:` plus the first 16 hex of `sha256`, so any edit of the Dockerfile builds a new image. */
  tag: string;
  /** `name-version` as `apk info -v` prints each package the Dockerfile pins. */
  packages: string[];
}

/**
 * The `name-version` entries `apk info -v` must show for the packages the
 * Dockerfile pins with `name=version` in its `apk add` line. Reading them from
 * the Dockerfile keeps one list of versions.
 *
 * @throws DockerError when the Dockerfile pins no package.
 * @example
 * litellmPatchPackages('RUN apk add --no-cache "libexpat1=2.11.0-r0"'); // ["libexpat1-2.11.0-r0"]
 */
export function litellmPatchPackages(dockerfile: string): string[] {
  const pins = [...dockerfile.matchAll(/^RUN apk add\b.*$/gm)].flatMap((m) => [...m[0].matchAll(/"([a-z0-9][a-z0-9._+-]*)=([A-Za-z0-9._+-]+)"/g)].map((p) => `${p[1]}-${p[2]}`));
  if (pins.length === 0) throw new DockerError("the LiteLLM patch Dockerfile pins no package version");
  return pins;
}

/** The image digest the patch Dockerfile starts `FROM`, or null when its `FROM` isn't pinned by digest. */
export function litellmPatchBaseDigest(dockerfile: string): string | null {
  return /^FROM \S+@(sha256:[0-9a-f]{64})\s*$/m.exec(dockerfile)?.[1] ?? null;
}

/**
 * Reads the patch Dockerfile from the engine's docker folder and names the
 * image it builds. Refuses one whose `FROM` isn't the pinned base digest, so a
 * patch can't be built on a release the pin rule and cosign never checked.
 *
 * @param engineDockerDir the engine's docker folder.
 * @param pin the release the base image was verified for.
 * @throws DockerError when the file can't be read, pins no package, or doesn't start from `pin`'s digest.
 */
export function readLitellmPatch(engineDockerDir: string, pin: LitellmPin): LitellmPatch {
  let dockerfile: Buffer;
  try {
    dockerfile = fs.readFileSync(path.join(engineDockerDir, LITELLM_PATCH_DOCKERFILE));
  } catch {
    throw new DockerError(`the LiteLLM patch file ${LITELLM_PATCH_DOCKERFILE} couldn't be read`);
  }
  const text = dockerfile.toString("utf8");
  if (litellmPatchBaseDigest(text) !== pin.digest) throw new DockerError("the LiteLLM patch Dockerfile doesn't start from the pinned digest");
  const sha256 = crypto.createHash("sha256").update(dockerfile).digest("hex");
  return { dockerfile, sha256, tag: `factory-litellm:${sha256.slice(0, 16)}`, packages: litellmPatchPackages(text) };
}

/** The first image of an `image inspect` answer, with its id, user and labels when well formed. */
function readInspected(doc: unknown): { id: string; user: string; labels: Record<string, unknown> } | null {
  const img = Array.isArray(doc) ? doc[0] : doc;
  if (!isObj(img) || typeof img.Id !== "string" || !ID_RE.test(img.Id) || !isObj(img.Config)) return null;
  return { id: img.Id, user: typeof img.Config.User === "string" ? img.Config.User : "", labels: isObj(img.Config.Labels) ? img.Config.Labels : {} };
}

/**
 * The patched image's id once it is the right one: it carries the Dockerfile's
 * label, runs as 65534, and `apk info -v` inside it lists every pinned
 * version. Each check refuses with its own plain reason.
 */
async function checkPatched(docker: DockerCli, patch: LitellmPatch): Promise<string> {
  const img = readInspected(JSON.parse(await docker.out(["image", "inspect", patch.tag])) as unknown);
  if (!img) throw new DockerError("the patched LiteLLM image has no id");
  if (img.labels[LITELLM_PATCH_LABEL] !== patch.sha256) throw new DockerError("the patched LiteLLM image doesn't carry its Dockerfile's label");
  if (img.user !== LITELLM_PATCH_USER) throw new DockerError(`the patched LiteLLM image doesn't run as user ${LITELLM_PATCH_USER}`);
  // No network: the check only reads the package database.
  const listed = (await docker.out(["run", "--rm", "--network", "none", "--entrypoint", "apk", patch.tag, "info", "-v"])).split(/\r?\n/).map((l) => l.trim());
  const missing = patch.packages.filter((p) => !listed.includes(p));
  if (missing.length > 0) throw new DockerError(`the patched LiteLLM image lacks the pinned ${missing.join(", ")}`);
  return img.id;
}

/**
 * The factory's patched LiteLLM image: the one already tagged for this
 * Dockerfile (same label, user and package versions), else a fresh
 * `docker build` of it on the verified base. The Dockerfile goes in on stdin,
 * so no build context is read and nothing else of the engine's folder reaches
 * the build. Docker reuses layers, so an unchanged Dockerfile costs a few
 * inspects and one short run.
 *
 * @param engineDockerDir the engine's docker folder holding `litellm-patch.Dockerfile`.
 * @param pin the release whose base image was just verified.
 * @returns the patched image's id and its numeric user.
 * @throws DockerError with a plain reason when the build fails or the built image doesn't run as 65534 or lacks a pinned version.
 * @example
 * const { id, user } = await ensurePatchedLitellmImage(docker, engineDockerDir, LITELLM_PIN!);
 * // id "sha256:...", user "65534:65534"
 */
export async function ensurePatchedLitellmImage(docker: DockerCli, engineDockerDir: string, pin: LitellmPin): Promise<LitellmImage> {
  const patch = readLitellmPatch(engineDockerDir, pin);
  const have = await docker.run(["image", "inspect", patch.tag], { okCodes: [1] });
  const reusable = have.code === 0 && readInspected(JSON.parse(have.stdout.toString()) as unknown)?.labels[LITELLM_PATCH_LABEL] === patch.sha256;
  if (!reusable) {
    try {
      await docker.run(["build", "--tag", patch.tag, "--label", `${LITELLM_PATCH_LABEL}=${patch.sha256}`, "-"], { input: patch.dockerfile, timeoutMs: 30 * 60_000 });
    } catch (e) {
      throw new DockerError(`the patched LiteLLM image couldn't be built: ${(e as Error).message}`);
    }
  }
  return { id: await checkPatched(docker, patch), user: `${LITELLM_PATCH_USER}:${LITELLM_PATCH_USER}` };
}

/**
 * The local id and run-as user of the LiteLLM image the router runs: the
 * factory's patched build of the pinned release (`ensurePatchedLitellmImage`).
 * The pin rule (`litellmPinProblem`) and the cosign check (`verify`, see
 * `makeCosignVerifier`) run first on the upstream image, so an unapproved or
 * unverified image is never pulled or built on; an image without the pinned
 * digest, or whose user isn't a numeric non-root `uid:gid`, is refused. Nothing
 * in the environment counts as proof of a signature.
 *
 * @param docker the local docker client.
 * @param o.verify throws unless the image reference carries a valid signature.
 * @param o.engineDockerDir the engine's docker folder holding the patch Dockerfile.
 * @param o.pin the release to run; defaults to `LITELLM_PIN` (tests pass their own).
 * @param o.now the clock in epoch milliseconds for the 14-day rule; defaults to `Date.now`.
 * @example
 * const { id, user } = await litellmImageId(docker, { verify: makeCosignVerifier(cosignOptions), engineDockerDir });
 * // id "sha256:...", user "65534:65534"
 * @throws NoLitellmPinError when no release is pinned; DockerError when the pin breaks SR-17, the signature is refused, the digest is wrong, the user isn't numeric non-root, or the patched image can't be built or fails its checks.
 * @see baseImageId
 */
export async function litellmImageId(docker: DockerCli, o: { verify: (imageRef: string) => Promise<void>; engineDockerDir: string; pin?: LitellmPin | null; now?: () => number }): Promise<LitellmImage> {
  const pin = o.pin === undefined ? LITELLM_PIN : o.pin;
  if (!pin) throw new NoLitellmPinError();
  const problem = litellmPinProblem(pin, (o.now ?? Date.now)());
  if (problem) throw new DockerError(`the pinned LiteLLM release is refused: ${problem}`);
  const ref = litellmImageRef(pin);
  await o.verify(ref);
  const have = await docker.run(["image", "inspect", ref], { okCodes: [1] });
  // The first start has nothing local, and the image is large: allow for a slow pull.
  if (have.code !== 0) await docker.run(["pull", ref], { timeoutMs: 30 * 60_000 });
  const doc = JSON.parse(await docker.out(["image", "inspect", ref])) as unknown;
  const img = Array.isArray(doc) ? doc[0] : doc;
  if (!isObj(img) || typeof img.Id !== "string" || !ID_RE.test(img.Id)) throw new DockerError("the LiteLLM image has no id");
  const digests = Array.isArray(img.RepoDigests) ? img.RepoDigests.map(String) : [];
  if (!digests.some((d) => d.endsWith(`@${pin.digest}`))) throw new DockerError("the LiteLLM image doesn't carry the pinned digest");
  const reported = isObj(img.Config) && typeof img.Config.User === "string" ? img.Config.User : "";
  // The real image reports a bare uid ("65534", nobody, whose group is also 65534); a run needs both numbers.
  const user = /^[1-9][0-9]{0,9}$/.test(reported) ? `${reported}:${reported}` : reported;
  if (!/^[1-9][0-9]{0,9}:[1-9][0-9]{0,9}$/.test(user)) throw new DockerError("the LiteLLM image doesn't run as a numeric non-root uid:gid");
  return ensurePatchedLitellmImage(docker, o.engineDockerDir, pin);
}
