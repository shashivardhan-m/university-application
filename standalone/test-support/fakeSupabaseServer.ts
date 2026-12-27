/**
 * In-memory Supabase-compatible test double for integration and E2E tests.
 *
 * It implements the small subset of the Supabase Auth, PostgREST and Storage
 * APIs that AdmitPilot uses, including per-account owner isolation that mirrors
 * the row-level-security policies in supabase/migrations. It is a test
 * harness only: it never touches a real Supabase project and is never bundled
 * into the application.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";

export interface FakeOutboxEntry {
  id: string;
  email: string;
  type: string;
  tokenHash: string;
  token: string;
  verifyUrl: string;
  tokenHashUrl: string;
  redirectTo: string | null;
  createdAt: string;
}

export interface FakeSupabaseOptions {
  port?: number;
  host?: string;
  autoconfirm?: boolean;
  accessTokenTtlSeconds?: number;
  maxFileBytes?: number;
  maxFilesPerUser?: number;
  maxStorageBytesPerUser?: number;
}

export interface FakeFault {
  method: string;
  pathIncludes: string;
  mode: "network" | "status";
  status?: number;
  remaining: number;
}

interface UserRecord {
  id: string;
  email: string;
  password: string;
  email_confirmed_at: string | null;
  created_at: string;
  user_metadata: Record<string, unknown>;
  app_metadata: Record<string, unknown>;
}

interface SessionRecord {
  accessToken: string;
  refreshToken: string;
  userId: string;
  expiresAt: number;
}

interface OtpRecord {
  token: string;
  tokenHash: string;
  email: string;
  type: string;
  codeChallenge: string | null;
  redirectTo: string | null;
  expiresAt: number;
  used: boolean;
}

interface AuthCodeRecord {
  userId: string;
  codeChallenge: string | null;
  redirectType: string;
  expiresAt: number;
  used: boolean;
}

interface WorkspaceRow {
  owner: string;
  data: unknown;
  revision: number;
}

interface StoredObject {
  bucket: string;
  path: string;
  owner: string;
  bytes: Buffer;
  contentType: string;
  createdAt: string;
}

export interface FakeSupabaseServer {
  url: string;
  port: number;
  host: string;
  publishableKey: string;
  outbox: FakeOutboxEntry[];
  reset: () => void;
  close: () => Promise<void>;
  addFault: (fault: Omit<FakeFault, "remaining"> & { remaining?: number }) => void;
  workspaces: () => Map<string, WorkspaceRow>;
  storedObjects: () => Map<string, StoredObject>;
}

const FAKE_PUBLISHABLE_KEY = "sb_publishable_fake_test_key_0000000000000000";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function sha256Base64Url(value: string): string {
  return b64url(createHash("sha256").update(value).digest());
}

function randomToken(bytes = 24): string {
  return randomBytes(bytes).toString("hex");
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeEmail(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function workspaceShapeError(data: unknown): string | null {
  if (!isObject(data)) return "Workspace data must be an object";
  const keys = ["applications", "tasks", "expenses", "scholarships", "documents", "notes"] as const;
  for (const key of keys) {
    if (!Array.isArray(data[key])) return `Workspace field ${key} must be an array`;
  }
  if (!isObject(data.profile)) return "Workspace profile must be an object";
  if (Buffer.byteLength(JSON.stringify(data), "utf8") > 2_000_000) return "Workspace data is too large";
  return null;
}

function parseSelect(value: string | null): string[] | null {
  if (!value || value.trim() === "*") return null;
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

export async function startFakeSupabaseServer(options: FakeSupabaseOptions = {}): Promise<FakeSupabaseServer> {
  const host = options.host ?? "127.0.0.1";
  const autoconfirm = options.autoconfirm ?? false;
  const accessTokenTtlSeconds = options.accessTokenTtlSeconds ?? 3600;
  const maxFileBytes = options.maxFileBytes ?? 10_000_000;
  const maxFilesPerUser = options.maxFilesPerUser ?? 500;
  const maxStorageBytesPerUser = options.maxStorageBytesPerUser ?? 250 * 1024 * 1024;

  const users = new Map<string, UserRecord>();
  const userIdByEmail = new Map<string, string>();
  const sessions = new Map<string, SessionRecord>();
  const refreshTokens = new Map<string, SessionRecord>();
  const otps = new Map<string, OtpRecord>();
  const authCodes = new Map<string, AuthCodeRecord>();
  const workspaces = new Map<string, WorkspaceRow>();
  const objects = new Map<string, StoredObject>();
  const faults: FakeFault[] = [];
  const outbox: FakeOutboxEntry[] = [];

  let server: Server | null = null;
  let boundPort = options.port ?? 0;

  function baseUrl(): string {
    return `http://${host}:${boundPort}`;
  }

  function reset(): void {
    users.clear();
    userIdByEmail.clear();
    sessions.clear();
    refreshTokens.clear();
    otps.clear();
    authCodes.clear();
    workspaces.clear();
    objects.clear();
    faults.length = 0;
    outbox.length = 0;
  }

  function publicUser(user: UserRecord): Record<string, unknown> {
    return {
      id: user.id,
      aud: "authenticated",
      role: "authenticated",
      email: user.email,
      email_confirmed_at: user.email_confirmed_at,
      phone: "",
      confirmed_at: user.email_confirmed_at,
      last_sign_in_at: user.email_confirmed_at,
      app_metadata: user.app_metadata,
      user_metadata: user.user_metadata,
      identities: [],
      created_at: user.created_at,
      updated_at: user.created_at,
      is_anonymous: false,
    };
  }

  function issueSession(user: UserRecord): Record<string, unknown> {
    const now = Math.floor(Date.now() / 1000);
    const accessToken = `${b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64url(
      JSON.stringify({
        sub: user.id,
        email: user.email,
        role: "authenticated",
        aud: "authenticated",
        iat: now,
        exp: now + accessTokenTtlSeconds,
      })
    )}.${b64url(randomToken(12))}`;
    const refreshToken = `refresh-${randomToken(18)}`;
    const session: SessionRecord = {
      accessToken,
      refreshToken,
      userId: user.id,
      expiresAt: now + accessTokenTtlSeconds,
    };
    sessions.set(accessToken, session);
    refreshTokens.set(refreshToken, session);
    return {
      access_token: accessToken,
      token_type: "bearer",
      expires_in: accessTokenTtlSeconds,
      expires_at: now + accessTokenTtlSeconds,
      refresh_token: refreshToken,
      user: publicUser(user),
    };
  }

  function dropSession(session: SessionRecord | undefined): void {
    if (!session) return;
    sessions.delete(session.accessToken);
    refreshTokens.delete(session.refreshToken);
  }

  function bearerToken(req: IncomingMessage): string {
    const header = req.headers.authorization;
    if (typeof header !== "string") return "";
    const match = /^Bearer\s+(.+)$/i.exec(header);
    return match?.[1] ?? "";
  }

  function currentUser(req: IncomingMessage): UserRecord | null {
    const token = bearerToken(req);
    if (!token) return null;
    const session = sessions.get(token);
    if (!session) return null;
    if (session.expiresAt * 1000 <= Date.now()) return null;
    return users.get(session.userId) ?? null;
  }

  function createOtp(email: string, type: string, codeChallenge: string | null, redirectTo: string | null): OtpRecord {
    const token = randomToken(24);
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const otp: OtpRecord = {
      token,
      tokenHash,
      email,
      type,
      codeChallenge,
      redirectTo,
      expiresAt: Date.now() + 15 * 60 * 1000,
      used: false,
    };
    otps.set(tokenHash, otp);
    const base = baseUrl();
    const verifyParams = new URLSearchParams({
      token_hash: tokenHash,
      type,
      ...(redirectTo ? { redirect_to: redirectTo } : {}),
    });
    outbox.unshift({
      id: randomUUID(),
      email,
      type,
      tokenHash,
      token,
      verifyUrl: `${base}/auth/v1/verify?${verifyParams.toString()}`,
      tokenHashUrl: `${redirectTo ?? "/"}?${new URLSearchParams({ token_hash: tokenHash, type }).toString()}`,
      redirectTo,
      createdAt: new Date().toISOString(),
    });
    return otp;
  }

  function corsHeaders(req?: IncomingMessage): Record<string, string> {
    const origin = req?.headers.origin;
    const requested = req?.headers["access-control-request-headers"];
    const baseHeaders = [
      "authorization",
      "apikey",
      "content-type",
      "accept",
      "prefer",
      "x-client-info",
      "x-supabase-api-version",
      "x-supabase-client-platform",
      "x-supabase-client-runtime",
      "x-upsert",
      "cache-control",
      "accept-profile",
      "content-profile",
      "range",
      "x-retry-count",
      "upload-length",
      "upload-metadata",
      "upload-offset",
      "tus-resumable",
    ];
    // Reflect any additional headers the real client asks for during preflight.
    const extra = typeof requested === "string" ? requested.split(",").map((value) => value.trim()) : [];
    const allowHeaders = [...new Set([...baseHeaders, ...extra.filter(Boolean)])].join(", ");
    return {
      "access-control-allow-origin": typeof origin === "string" && origin ? origin : "*",
      "access-control-allow-headers": allowHeaders,
      "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
      "access-control-expose-headers": "content-range, content-location, location, retry-after",
      vary: "Origin",
    };
  }

  function sendJson(res: ServerResponse, req: IncomingMessage, status: number, body: unknown): void {
    const payload = body === undefined ? "" : JSON.stringify(body);
    res.writeHead(status, {
      ...corsHeaders(req),
      "content-type": "application/json; charset=utf-8",
      "content-length": Buffer.byteLength(payload),
    });
    res.end(payload);
  }

  function authError(res: ServerResponse, req: IncomingMessage, status: number, code: string, message: string): void {
    sendJson(res, req, status, { code, error_code: code, message, msg: message });
  }

  function postgrestError(
    res: ServerResponse,
    req: IncomingMessage,
    status: number,
    code: string,
    message: string,
    details = ""
  ): void {
    sendJson(res, req, status, { code, message, details, hint: null });
  }

  async function readBody(req: IncomingMessage): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      total += buffer.length;
      if (total > 30_000_000) throw new Error("request body too large");
      chunks.push(buffer);
    }
    return Buffer.concat(chunks);
  }

  async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
    const buffer = await readBody(req);
    if (buffer.length === 0) return {};
    try {
      const parsed: unknown = JSON.parse(buffer.toString("utf8"));
      return isObject(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function matchFault(req: IncomingMessage, url: URL): FakeFault | null {
    const method = (req.method ?? "GET").toUpperCase();
    const index = faults.findIndex(
      (fault) =>
        fault.remaining > 0 &&
        fault.method.toUpperCase() === method &&
        `${url.pathname}${url.search}`.includes(fault.pathIncludes)
    );
    if (index === -1) return null;
    const fault = faults[index] as FakeFault;
    fault.remaining -= 1;
    if (fault.remaining <= 0) faults.splice(index, 1);
    return fault;
  }

  async function handleAuth(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const method = (req.method ?? "GET").toUpperCase();
    const path = url.pathname.replace(/^\/auth\/v1/, "");

    if (method === "POST" && path === "/signup") {
      const body = await readJson(req);
      const email = normalizeEmail(body.email);
      const password = typeof body.password === "string" ? body.password : "";
      if (!email || !email.includes("@")) return authError(res, req, 400, "validation_failed", "Unable to validate email address: invalid format");
      if (password.length < 6) return authError(res, req, 422, "weak_password", "Password should be at least 6 characters.");
      if (userIdByEmail.has(email)) {
        return authError(res, req, 422, "user_already_exists", "User already registered");
      }
      const now = new Date().toISOString();
      const user: UserRecord = {
        id: randomUUID(),
        email,
        password,
        email_confirmed_at: autoconfirm ? now : null,
        created_at: now,
        user_metadata: isObject(body.data) ? body.data : {},
        app_metadata: { provider: "email", providers: ["email"] },
      };
      users.set(user.id, user);
      userIdByEmail.set(email, user.id);
      if (autoconfirm) {
        return sendJson(res, req, 200, issueSession(user));
      }
      const codeChallenge = typeof body.code_challenge === "string" ? body.code_challenge : null;
      const redirectTo = url.searchParams.get("redirect_to");
      createOtp(email, "signup", codeChallenge, redirectTo);
      return sendJson(res, req, 200, publicUser(user));
    }

    if (method === "POST" && path === "/token") {
      const grantType = url.searchParams.get("grant_type");
      const body = await readJson(req);
      if (grantType === "password") {
        const email = normalizeEmail(body.email);
        const userId = userIdByEmail.get(email);
        const user = userId ? users.get(userId) : undefined;
        if (!user || user.password !== body.password) {
          return authError(res, req, 400, "invalid_credentials", "Invalid login credentials");
        }
        if (!user.email_confirmed_at) {
          return authError(res, req, 400, "email_not_confirmed", "Email not confirmed");
        }
        return sendJson(res, req, 200, issueSession(user));
      }
      if (grantType === "refresh_token") {
        const token = typeof body.refresh_token === "string" ? body.refresh_token : "";
        const session = refreshTokens.get(token);
        if (!session) return authError(res, req, 400, "refresh_token_not_found", "Invalid Refresh Token: Refresh Token Not Found");
        const user = users.get(session.userId);
        dropSession(session);
        if (!user) return authError(res, req, 400, "refresh_token_not_found", "Invalid Refresh Token: Refresh Token Not Found");
        return sendJson(res, req, 200, issueSession(user));
      }
      if (grantType === "pkce") {
        const code = typeof body.auth_code === "string" ? body.auth_code : "";
        const verifier = typeof body.code_verifier === "string" ? body.code_verifier : "";
        const record = authCodes.get(code);
        if (!record || record.used || record.expiresAt <= Date.now()) {
          return authError(res, req, 400, "invalid_grant", "invalid flow state, no valid flow state found");
        }
        if (record.codeChallenge && sha256Base64Url(verifier) !== record.codeChallenge) {
          return authError(res, req, 400, "invalid_grant", "code challenge does not match code verifier");
        }
        record.used = true;
        authCodes.delete(code);
        const user = users.get(record.userId);
        if (!user) return authError(res, req, 400, "invalid_grant", "User no longer exists");
        return sendJson(res, req, 200, issueSession(user));
      }
      return authError(res, req, 400, "unsupported_grant_type", "Unsupported grant type");
    }

    if (method === "POST" && path === "/recover") {
      const body = await readJson(req);
      const email = normalizeEmail(body.email);
      const userId = userIdByEmail.get(email);
      if (userId) {
        createOtp(
          email,
          "recovery",
          typeof body.code_challenge === "string" ? body.code_challenge : null,
          url.searchParams.get("redirect_to")
        );
      }
      return sendJson(res, req, 200, {});
    }

    if (method === "POST" && path === "/resend") {
      const body = await readJson(req);
      const email = normalizeEmail(body.email);
      const userId = userIdByEmail.get(email);
      if (userId) {
        const user = users.get(userId);
        if (user && !user.email_confirmed_at) {
          createOtp(
            email,
            "signup",
            typeof body.code_challenge === "string" ? body.code_challenge : null,
            url.searchParams.get("redirect_to")
          );
        }
      }
      return sendJson(res, req, 200, {});
    }

    if (method === "POST" && path === "/verify") {
      const body = await readJson(req);
      const tokenHash = typeof body.token_hash === "string" ? body.token_hash : "";
      const requestedType = typeof body.type === "string" ? body.type : "";
      const otp = tokenHash ? otps.get(tokenHash) : undefined;
      if (!otp || otp.used || otp.expiresAt <= Date.now() || (requestedType && otp.type !== requestedType)) {
        return authError(res, req, 403, "otp_expired", "Email link is invalid or has expired");
      }
      otp.used = true;
      const user = userIdByEmail.get(otp.email) ? users.get(userIdByEmail.get(otp.email) as string) : undefined;
      if (!user) return authError(res, req, 403, "otp_expired", "Email link is invalid or has expired");
      if (otp.type === "signup" || otp.type === "email") {
        user.email_confirmed_at = user.email_confirmed_at ?? new Date().toISOString();
      }
      return sendJson(res, req, 200, issueSession(user));
    }

    if (path === "/verify" && method === "GET") {
      const tokenHash = url.searchParams.get("token_hash") ?? "";
      const type = url.searchParams.get("type") ?? "";
      const redirectTo = url.searchParams.get("redirect_to") ?? "/";
      const otp = otps.get(tokenHash);
      let target: string;
      if (!otp || otp.used || otp.expiresAt <= Date.now() || (type && otp.type !== type)) {
        const separator = redirectTo.includes("#") ? "&" : "#";
        target = `${redirectTo}${separator}${new URLSearchParams({
          error: "access_denied",
          error_code: "otp_expired",
          error_description: "Email link is invalid or has expired",
        }).toString()}`;
      } else {
        otp.used = true;
        const user = userIdByEmail.get(otp.email) ? users.get(userIdByEmail.get(otp.email) as string) : undefined;
        if (!user) {
          target = `${redirectTo}?${new URLSearchParams({ error: "access_denied", error_code: "otp_expired" }).toString()}`;
        } else if (otp.type === "signup" || otp.type === "email") {
          user.email_confirmed_at = user.email_confirmed_at ?? new Date().toISOString();
          const code = randomToken(24);
          const record: AuthCodeRecord = {
            userId: user.id,
            codeChallenge: otp.codeChallenge,
            redirectType: "signup",
            expiresAt: Date.now() + 10 * 60 * 1000,
            used: false,
          };
          authCodes.set(code, record);
          const separator = redirectTo.includes("?") ? "&" : "?";
          target = `${redirectTo}${separator}${new URLSearchParams({ code }).toString()}`;
        } else if (otp.type === "recovery") {
          const code = randomToken(24);
          const record: AuthCodeRecord = {
            userId: user.id,
            codeChallenge: otp.codeChallenge,
            redirectType: "recovery",
            expiresAt: Date.now() + 10 * 60 * 1000,
            used: false,
          };
          authCodes.set(code, record);
          const separator = redirectTo.includes("?") ? "&" : "?";
          target = `${redirectTo}${separator}${new URLSearchParams({ code }).toString()}`;
        } else {
          target = redirectTo;
        }
      }
      res.writeHead(302, { ...corsHeaders(req), location: target });
      res.end();
      return;
    }

    const user = currentUser(req);
    if (path === "/user" && method === "GET") {
      if (!user) return authError(res, req, 401, "bad_jwt", "invalid JWT: unable to parse or verify signature");
      return sendJson(res, req, 200, publicUser(user));
    }
    if (path === "/user" && method === "PUT") {
      if (!user) return authError(res, req, 401, "bad_jwt", "invalid JWT: unable to parse or verify signature");
      const body = await readJson(req);
      if (typeof body.password === "string") {
        if (body.password.length < 6) {
          return authError(res, req, 422, "weak_password", "Password should be at least 6 characters.");
        }
        if (body.password === user.password) {
          return authError(res, req, 422, "same_password", "New password should be different from the old password.");
        }
        user.password = body.password;
      }
      if (isObject(body.data)) user.user_metadata = { ...user.user_metadata, ...body.data };
      return sendJson(res, req, 200, publicUser(user));
    }
    if (path === "/logout" && method === "POST") {
      const token = bearerToken(req);
      const session = sessions.get(token);
      dropSession(session);
      res.writeHead(204, { ...corsHeaders(req), "content-length": "0" });
      res.end();
      return;
    }

    authError(res, req, 404, "not_found", `Unsupported auth endpoint ${method} ${path}`);
  }

  function asyncHashUsed(): void {
    // Kept for potential future hooks; no-op.
  }
  void asyncHashUsed;

  async function handleRest(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const method = (req.method ?? "GET").toUpperCase();
    const table = url.pathname.replace(/^\/rest\/v1\//, "");
    if (table !== "admitpilot_workspaces") {
      return postgrestError(res, req, 404, "42P01", `relation "public.${table}" does not exist`);
    }
    const user = currentUser(req);
    if (!user) return postgrestError(res, req, 401, "PGRST301", "JWT expired");
    const wantsObject = String(req.headers.accept ?? "").includes("application/vnd.pgrst.object+json");
    const select = parseSelect(url.searchParams.get("select"));
    const project = (row: Record<string, unknown>): Record<string, unknown> => {
      if (!select) return { ...row };
      const out: Record<string, unknown> = {};
      for (const column of select) if (column in row) out[column] = row[column];
      return out;
    };

    if (method === "GET") {
      const ownerFilter = url.searchParams.get("owner");
      if (ownerFilter && !ownerFilter.startsWith("eq.")) {
        return postgrestError(res, req, 400, "PGRST100", "Unsupported owner filter");
      }
      const requestedOwner = ownerFilter ? ownerFilter.slice(3) : user.id;
      // Row-level security: only rows owned by the authenticated user are visible.
      let rows: WorkspaceRow[] = [];
      if (requestedOwner === user.id) {
        const row = workspaces.get(user.id);
        if (row) rows = [row];
      }
      if (wantsObject) {
        if (rows.length === 0) {
          return postgrestError(
            res,
            req,
            406,
            "PGRST116",
            "JSON object requested, multiple (or no) rows returned",
            "The result contains 0 rows"
          );
        }
        return sendJson(res, req, 200, project({ ...rows[0] }));
      }
      return sendJson(res, req, 200, rows.map((row) => project({ ...row })));
    }

    if (method === "POST") {
      const raw = await readBody(req);
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw.toString("utf8"));
      } catch {
        return postgrestError(res, req, 400, "22P02", "invalid input syntax for type json");
      }
      const body = Array.isArray(parsed) ? parsed[0] : parsed;
      if (!isObject(body)) return postgrestError(res, req, 400, "PGRST102", "Empty or invalid json");
      if (body.owner !== user.id) {
        return postgrestError(res, req, 403, "42501", "new row violates row-level security policy for table \"admitpilot_workspaces\"");
      }
      if (body.revision !== 1) {
        return postgrestError(res, req, 400, "23514", "new row violates check constraint \"admitpilot_workspaces_revision_check\"");
      }
      const shapeError = workspaceShapeError(body.data);
      if (shapeError) {
        return postgrestError(res, req, 400, "23514", `new row violates check constraint: ${shapeError}`);
      }
      if (workspaces.has(user.id)) {
        return postgrestError(res, req, 409, "23505", "duplicate key value violates unique constraint \"admitpilot_workspaces_pkey\"");
      }
      const row: WorkspaceRow = { owner: user.id, data: body.data, revision: 1 };
      workspaces.set(user.id, row);
      return sendJson(res, req, 201, wantsObject ? project({ ...row }) : [project({ ...row })]);
    }

    if (method === "PATCH") {
      const body = await readJson(req);
      const existing = workspaces.get(user.id);
      const ownerFilter = url.searchParams.get("owner");
      const revisionFilter = url.searchParams.get("revision");
      const bodyOwner = body.owner;
      if (bodyOwner !== undefined && bodyOwner !== user.id) {
        return postgrestError(res, req, 403, "42501", "new row violates row-level security policy for table \"admitpilot_workspaces\"");
      }
      let matched = false;
      if (existing && (!ownerFilter || ownerFilter === `eq.${user.id}`)) {
        if (!revisionFilter || revisionFilter === `eq.${existing.revision}`) {
          matched = true;
        }
      }
      if (!matched) {
        if (wantsObject) {
          return postgrestError(
            res,
            req,
            406,
            "PGRST116",
            "JSON object requested, multiple (or no) rows returned",
            "The result contains 0 rows"
          );
        }
        return sendJson(res, req, 200, []);
      }
      const row = existing as WorkspaceRow;
      if (isObject(body.data)) {
        const shapeError = workspaceShapeError(body.data);
        if (shapeError) {
          return postgrestError(res, req, 400, "23514", `new row violates check constraint: ${shapeError}`);
        }
      }
      if (typeof body.revision !== "number" || !Number.isInteger(body.revision) || body.revision !== row.revision + 1) {
        return postgrestError(res, req, 400, "23514", "revision must increment by exactly 1");
      }
      if (isObject(body.data)) row.data = body.data;
      row.revision = body.revision;
      return sendJson(res, req, 200, wantsObject ? project({ ...row }) : [project({ ...row })]);
    }

    return postgrestError(res, req, 405, "PGRST117", "Unsupported method");
  }

  function storageError(res: ServerResponse, req: IncomingMessage, status: number, message: string, code = "StorageApiError"): void {
    sendJson(res, req, status, { statusCode: String(status), error: code, message });
  }

  async function handleStorage(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const method = (req.method ?? "GET").toUpperCase();
    const user = currentUser(req);
    if (!user) return storageError(res, req, 401, "Invalid JWT", "Unauthorized");
    const rest = url.pathname.replace(/^\/storage\/v1\//, "");

    // Bulk delete: DELETE /storage/v1/object/<bucket> with { prefixes }.
    // Must be checked before single-object routes (object/<bucket>/<path>).
    if (method === "DELETE" && /^object\/[^/]+$/.test(rest)) {
      const bucket = rest.slice("object/".length);
      if (bucket !== "admitpilot-documents") return storageError(res, req, 404, "Bucket not found", "not_found");
      const body = await readJson(req);
      const prefixes = Array.isArray(body.prefixes) ? body.prefixes : [];
      const removed: Array<Record<string, string>> = [];
      for (const prefix of prefixes) {
        if (typeof prefix !== "string") continue;
        const object = objects.get(prefix);
        // RLS: users can only delete objects in their own folder.
        if (!object || object.owner !== user.id || object.bucket !== bucket) continue;
        objects.delete(prefix);
        removed.push({ name: prefix, bucket_id: bucket, owner: user.id });
      }
      return sendJson(res, req, 200, removed);
    }

    if (rest.startsWith("object/")) {
      const target = decodeURIComponent(rest.slice("object/".length));
      const slash = target.indexOf("/");
      const bucket = slash === -1 ? target : target.slice(0, slash);
      const path = slash === -1 ? "" : target.slice(slash + 1);
      if (bucket !== "admitpilot-documents") return storageError(res, req, 404, "Bucket not found", "not_found");

      if (method === "POST" || method === "PUT") {
        if (!path) return storageError(res, req, 400, "Invalid path");
        const segments = path.split("/");
        if (segments.length !== 2 || segments[0] !== user.id || !UUID_PATTERN.test(segments[1] ?? "")) {
          return storageError(res, req, 403, "new row violates row-level security policy", "Unauthorized");
        }
        const upsert = String(req.headers["x-upsert"] ?? "false") === "true";
        const key = `${user.id}/${segments[1]}`;
        if (objects.has(key) && !upsert) return storageError(res, req, 409, "The resource already exists", "Duplicate");
        const raw = await readBody(req);
        let fileBytes = raw;
        let contentType = "application/octet-stream";
        const contentTypeHeader = String(req.headers["content-type"] ?? "");
        if (contentTypeHeader.toLowerCase().startsWith("multipart/form-data")) {
          try {
            const rawCopy = new Uint8Array(raw.byteLength);
            rawCopy.set(raw);
            const form = await new Response(rawCopy, { headers: { "content-type": contentTypeHeader } }).formData();
            let found: Blob | null = null;
            for (const value of form.values()) {
              if (value instanceof Blob) {
                found = value;
                break;
              }
            }
            if (!found) return storageError(res, req, 400, "No file found in upload");
            fileBytes = Buffer.from(await found.arrayBuffer());
            contentType = found.type || "application/octet-stream";
          } catch {
            return storageError(res, req, 400, "Invalid multipart upload");
          }
        }
        if (fileBytes.length === 0) return storageError(res, req, 400, "The file must not be empty");
        if (fileBytes.length > maxFileBytes) {
          return storageError(res, req, 413, "The object exceeded the maximum allowed size", "PayloadTooLarge");
        }
        const existingUserObjects = [...objects.values()].filter((object) => object.owner === user.id && object.path !== key);
        if (existingUserObjects.length >= maxFilesPerUser) {
          return storageError(res, req, 403, "File quota exceeded for this account", "QuotaExceeded");
        }
        const usedBytes = existingUserObjects.reduce((sum, object) => sum + object.bytes.length, 0);
        if (usedBytes + fileBytes.length > maxStorageBytesPerUser) {
          return storageError(res, req, 413, "Storage quota exceeded for this account", "QuotaExceeded");
        }
        objects.set(key, {
          bucket,
          path: key,
          owner: user.id,
          bytes: fileBytes,
          contentType,
          createdAt: new Date().toISOString(),
        });
        return sendJson(res, req, 200, { Id: randomUUID(), Key: `${bucket}/${key}` });
      }

      if (method === "GET" || method === "HEAD") {
        const object = objects.get(path);
        if (!object || object.owner !== user.id || object.bucket !== bucket) {
          return storageError(res, req, 404, "Object not found", "not_found");
        }
        res.writeHead(200, {
          ...corsHeaders(req),
          "content-type": object.contentType || "application/octet-stream",
          "content-length": object.bytes.length,
          "cache-control": "no-store",
        });
        res.end(method === "HEAD" ? undefined : object.bytes);
        return;
      }
      return storageError(res, req, 405, "Method not allowed");
    }

    return storageError(res, req, 404, "Unsupported storage endpoint", "not_found");
  }

  async function handleTestApi(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const method = (req.method ?? "GET").toUpperCase();
    if (url.pathname === "/__test__/reset" && method === "POST") {
      reset();
      return sendJson(res, req, 200, { ok: true });
    }
    if (url.pathname === "/__test__/shutdown" && method === "POST") {
      sendJson(res, req, 200, { ok: true });
      if (server) {
        server.closeAllConnections?.();
        server.close();
      }
      return;
    }
    if (url.pathname === "/__test__/outbox" && method === "GET") {
      const email = url.searchParams.get("email");
      const entries = email ? outbox.filter((entry) => entry.email === email.toLowerCase()) : outbox;
      return sendJson(res, req, 200, entries);
    }
    if (url.pathname === "/__test__/expire-otp" && method === "POST") {
      for (const otp of otps.values()) otp.expiresAt = Date.now() - 1000;
      return sendJson(res, req, 200, { ok: true });
    }
    if (url.pathname === "/__test__/expire-sessions" && method === "POST") {
      for (const session of sessions.values()) session.expiresAt = 0;
      return sendJson(res, req, 200, { ok: true });
    }
    if (url.pathname === "/__test__/fault" && method === "POST") {
      const body = await readJson(req);
      if (typeof body.method === "string" && typeof body.pathIncludes === "string") {
        faults.push({
          method: body.method,
          pathIncludes: body.pathIncludes,
          mode: body.mode === "network" ? "network" : "status",
          status: typeof body.status === "number" ? body.status : 503,
          remaining: typeof body.remaining === "number" ? body.remaining : 1,
        });
      }
      return sendJson(res, req, 200, { ok: true, faults: faults.length });
    }
    if (url.pathname === "/__test__/state" && method === "GET") {
      return sendJson(res, req, 200, {
        users: users.size,
        workspaces: [...workspaces.values()].map((row) => ({
          owner: row.owner,
          revision: row.revision,
          bytes: Buffer.byteLength(JSON.stringify(row.data), "utf8"),
        })),
        objects: [...objects.values()].map((object) => ({
          path: object.path,
          owner: object.owner,
          size: object.bytes.length,
        })),
        outbox: outbox.length,
      });
    }
    if (url.pathname === "/__test__/seed-user" && method === "POST") {
      const body = await readJson(req);
      const email = normalizeEmail(body.email);
      const password = typeof body.password === "string" ? body.password : "";
      const confirmed = body.confirmed !== false;
      if (!email || !password) return sendJson(res, req, 400, { error: "email and password are required" });
      if (userIdByEmail.has(email)) return sendJson(res, req, 200, { id: userIdByEmail.get(email) });
      const now = new Date().toISOString();
      const user: UserRecord = {
        id: randomUUID(),
        email,
        password,
        email_confirmed_at: confirmed ? now : null,
        created_at: now,
        user_metadata: {},
        app_metadata: { provider: "email", providers: ["email"] },
      };
      users.set(user.id, user);
      userIdByEmail.set(email, user.id);
      return sendJson(res, req, 200, { id: user.id, email });
    }
    if (url.pathname === "/__test__/create-session" && method === "POST") {
      const body = await readJson(req);
      const email = normalizeEmail(body.email);
      const userId = userIdByEmail.get(email);
      const user = userId ? users.get(userId) : undefined;
      if (!user) return sendJson(res, req, 404, { error: "user not found" });
      return sendJson(res, req, 200, { user_id: user.id, ...issueSession(user) });
    }
    return sendJson(res, req, 404, { error: "Unknown test endpoint" });
  }

  async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", baseUrl());
    if ((req.method ?? "GET").toUpperCase() === "OPTIONS") {
      res.writeHead(204, { ...corsHeaders(req), "content-length": "0" });
      res.end();
      return;
    }
    if (url.pathname.startsWith("/__test__/")) {
      await handleTestApi(req, res, url);
      return;
    }
    const fault = matchFault(req, url);
    if (fault) {
      if (fault.mode === "network") {
        req.socket.destroy();
        return;
      }
      const status = fault.status ?? 503;
      const code =
        status === 401 ? "PGRST301" : status === 403 ? "42501" : status === 409 ? "23505" : status === 413 ? "54000" : "57014";
      sendJson(res, req, status, {
        code,
        message: "Simulated upstream failure",
        error: "Simulated upstream failure",
        statusCode: String(status),
      });
      return;
    }
    if (url.pathname.startsWith("/auth/v1/")) return handleAuth(req, res, url);
    if (url.pathname.startsWith("/rest/v1/")) return handleRest(req, res, url);
    if (url.pathname.startsWith("/storage/v1/")) return handleStorage(req, res, url);
    sendJson(res, req, 404, { error: "not found", path: url.pathname });
  }

  server = createServer((req, res) => {
    handler(req, res).catch((error: unknown) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      sendJson(res, req, 500, {
        code: "500",
        message: error instanceof Error ? error.message : "Fake server error",
        error: "Fake server error",
      });
    });
  });

  await new Promise<void>((resolve, reject) => {
    server?.once("error", reject);
    server?.listen(options.port ?? 0, host, () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Fake server did not bind to a TCP port");
  boundPort = address.port;

  return {
    url: baseUrl(),
    port: boundPort,
    host,
    publishableKey: FAKE_PUBLISHABLE_KEY,
    outbox,
    reset,
    addFault: (fault) => {
      faults.push({ ...fault, remaining: fault.remaining ?? 1 });
    },
    workspaces: () => workspaces,
    storedObjects: () => objects,
    close: () =>
      new Promise<void>((resolve, reject) => {
        if (!server) {
          resolve();
          return;
        }
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
