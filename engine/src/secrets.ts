import { CREDENTIAL_SERVICE } from "./constants";
import type { CredentialApi } from "./os/ffi";
import type { SecretSlot } from "./owner-codes/codes";

/**
 * Secrets live in the OS credential store under the factory's own service
 * name (SR-20, OQ-7). Only these names exist, so nothing from a manifest or
 * a request can make the engine read an arbitrary item of the owner's.
 */
export const MODEL_CREDENTIAL = "model-credential";
const FACTORY_TOKEN_RE = /^factory-token\/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;
// F-015 FR-19: a project's token for one GitHub owner; the login part is a GitHub login.
const OWNER_TOKEN_RE = /^factory-token\/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}\/[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
// F-013 FR-3: the same shape as an endpoint name, so an `api_key_ref` can't reach any other item.
const ENDPOINT_KEY_RE = /^endpoint-key\/[a-z0-9-]{1,32}$/;
// F-025 FR-4: one key of one project MCP server, named so it can reach no other server's or project's item.
const MCP_SECRET_RE = /^mcp-secret\/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}\/[a-z][a-z0-9-]{0,31}\/[a-z0-9_-]{1,32}$/;
// F-026 OQ-1 A: a project's CI token for one GitHub owner, read only by src/ci/push.ts.
const CI_TOKEN_RE = /^ci-token\/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}\/[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const MAX_SECRET_BYTES = 2048;

export function factoryTokenName(project: string): string {
  const name = `factory-token/${project}`;
  if (!FACTORY_TOKEN_RE.test(name)) throw new SecretError("That project name can't name a factory token.");
  return name;
}

/**
 * The store name of a project's token for one GitHub owner (F-015 FR-19).
 * Logins are case-insensitive on GitHub, and some OS stores aren't, so the
 * login is always stored and looked up in lower case.
 */
export function factoryOwnerTokenName(project: string, owner: string): string {
  const name = `factory-token/${project}/${owner.toLowerCase()}`;
  if (!OWNER_TOKEN_RE.test(name)) throw new SecretError("That project and owner can't name a factory token.");
  return name;
}

/** The name `secret set` stores under: an owner token's login part in lower case, anything else as given. */
export function canonicalSecretName(name: string): string {
  if (!OWNER_TOKEN_RE.test(name) && !CI_TOKEN_RE.test(name)) return name;
  const cut = name.lastIndexOf("/");
  return name.slice(0, cut + 1) + name.slice(cut + 1).toLowerCase();
}

/**
 * The credential store name of an endpoint's API key (F-013 FR-3).
 *
 * @param ref the endpoint's `api_key_ref`: lower-case letters, digits and `-`, up to 32 characters.
 * @example
 * endpointKeyName("lan-key"); // "endpoint-key/lan-key"
 * @throws SecretError when `ref` is not that shape.
 */
export function endpointKeyName(ref: string): string {
  const name = `endpoint-key/${ref}`;
  if (!ENDPOINT_KEY_RE.test(name)) throw new SecretError("That reference can't name an endpoint key.");
  return name;
}

/** The credential store name of one MCP server secret (F-025 FR-4, SR-1). */
export function mcpSecretItem(project: string, server: string, key: string): string {
  const name = `mcp-secret/${project}/${server}/${key}`;
  if (!MCP_SECRET_RE.test(name)) throw new SecretError("That project, server and key can't name an MCP secret.");
  return name;
}

export function isSecretName(name: string): boolean {
  return name === MODEL_CREDENTIAL || FACTORY_TOKEN_RE.test(name) || OWNER_TOKEN_RE.test(name) || ENDPOINT_KEY_RE.test(name) || MCP_SECRET_RE.test(name) || CI_TOKEN_RE.test(name);
}

export class SecretError extends Error {
  override name = "SecretError";
}

export interface CredentialStore {
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  delete(name: string): Promise<boolean>;
}

function check(name: string): void {
  if (!isSecretName(name)) throw new SecretError("Not a factory secret name.");
}

function checkValue(value: string): void {
  // Tokens and keys are one printable line; anything else is a paste mistake
  // that would otherwise be stored and sent as a header later.
  if (value.length === 0 || Buffer.byteLength(value, "utf8") > MAX_SECRET_BYTES || !/^[\x21-\x7e]+$/.test(value)) {
    throw new SecretError("A secret must be one line of printable ASCII, without spaces, up to 2 KB.");
  }
}

/** The OS store, through the FFI module's CredentialApi. Every failure is closed. */
export class OsCredentialStore implements CredentialStore {
  constructor(private readonly api: () => CredentialApi) {}

  async get(name: string): Promise<string | null> {
    check(name);
    let raw: Buffer | null;
    try {
      raw = this.api().read(CREDENTIAL_SERVICE, name);
    } catch {
      throw new SecretError("The OS credential store couldn't be read.");
    }
    if (raw === null) return null;
    const value = raw.toString("utf8");
    raw.fill(0);
    try {
      checkValue(value);
    } catch {
      throw new SecretError("The stored secret is malformed; store it again.");
    }
    return value;
  }

  async set(name: string, value: string): Promise<void> {
    check(name);
    checkValue(value);
    const buf = Buffer.from(value, "utf8");
    try {
      this.api().write(CREDENTIAL_SERVICE, name, buf);
    } catch {
      throw new SecretError("The OS credential store refused the secret.");
    } finally {
      buf.fill(0);
    }
  }

  async delete(name: string): Promise<boolean> {
    check(name);
    try {
      return this.api().remove(CREDENTIAL_SERVICE, name);
    } catch {
      throw new SecretError("The OS credential store couldn't remove the secret.");
    }
  }
}

/** For tests and for driving the engine without an OS store. */
export class MemoryCredentialStore implements CredentialStore {
  readonly values = new Map<string, string>();
  constructor(initial: Record<string, string> = {}) {
    for (const [k, v] of Object.entries(initial)) this.values.set(k, v);
  }
  async get(name: string) {
    check(name);
    return this.values.get(name) ?? null;
  }
  async set(name: string, value: string) {
    check(name);
    checkValue(value);
    this.values.set(name, value);
  }
  async delete(name: string) {
    check(name);
    return this.values.delete(name);
  }
}

/**
 * F-031 FR-3: the owner's authenticator secret, one fixed item of the OS
 * store (DPAPI-encrypted to the owner's login on Windows). Deliberately not
 * an `isSecretName` name, so `secret set` can't plant a secret someone else
 * knows (SR-2): only setup, after the owner's GitHub sign-in, writes it.
 */
export const OWNER_2FA_CREDENTIAL = "owner-2fa";
const BASE32_RE = /^[A-Z2-7]{32}$/;

export function ownerCodeSlot(api: () => CredentialApi): SecretSlot {
  return {
    async read() {
      let raw: Buffer | null;
      try {
        raw = api().read(CREDENTIAL_SERVICE, OWNER_2FA_CREDENTIAL);
      } catch {
        throw new SecretError("The OS credential store couldn't be read.");
      }
      if (raw === null) return null;
      const v = raw.toString("utf8");
      raw.fill(0);
      return BASE32_RE.test(v) ? v : null;
    },
    async write(base32) {
      if (!BASE32_RE.test(base32)) throw new SecretError("Not an authenticator secret.");
      const buf = Buffer.from(base32, "utf8");
      try {
        api().write(CREDENTIAL_SERVICE, OWNER_2FA_CREDENTIAL, buf);
      } catch {
        throw new SecretError("The OS credential store refused the secret.");
      } finally {
        buf.fill(0);
      }
    },
    async remove() {
      try {
        api().remove(CREDENTIAL_SERVICE, OWNER_2FA_CREDENTIAL);
      } catch {
        throw new SecretError("The OS credential store couldn't remove the secret.");
      }
    },
  };
}

/** For tests: the same slot in memory. */
export function memoryCodeSlot(): SecretSlot & { value: string | null } {
  const slot = {
    value: null as string | null,
    async read() {
      return slot.value;
    },
    async write(v: string) {
      slot.value = v;
    },
    async remove() {
      slot.value = null;
    },
  };
  return slot;
}
