import { catalogConfig } from "./config.js";
import { HttpError } from "./errors.js";
import { bytesEqual, fromBase64Url, toBase64Url, utf8Decode, utf8Encode } from "./bytes.js";
import { adminCookiePath, cookieValue } from "./csrf.js";

const jwksCache = new Map();

function b64urlToJson(part) {
  const padded = part.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (part.length % 4)) % 4);
  return JSON.parse(utf8Decode(Uint8Array.from(atob(padded), (c) => c.charCodeAt(0))));
}

async function importRsaJwk(jwk) {
  return crypto.subtle.importKey(
    "jwk",
    { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
}

async function loadJwks(env, team) {
  if (typeof env.fetchJwks === "function") return env.fetchJwks();
  const cached = jwksCache.get(team);
  if (cached && cached.exp > Date.now()) return cached.keys;
  const response = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!response.ok) throw new HttpError(403, "access_jwks", "Access JWKS unavailable");
  const body = await response.json();
  jwksCache.set(team, { keys: body, exp: Date.now() + 60 * 60 * 1000 });
  return body;
}

export async function verifyAccessJwt(token, env) {
  const config = catalogConfig(env);
  const parts = token.split(".");
  if (parts.length !== 3) throw new HttpError(403, "access_denied", "Invalid Access assertion");
  const header = b64urlToJson(parts[0]);
  const payload = b64urlToJson(parts[1]);
  if (header.alg !== "RS256") throw new HttpError(403, "access_denied", "Unsupported Access algorithm");
  const iss = `https://${config.accessTeamDomain}`;
  if (payload.iss !== iss) throw new HttpError(403, "access_denied", "Access issuer mismatch");
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(config.accessAud)) throw new HttpError(403, "access_denied", "Access audience mismatch");
  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp < now) throw new HttpError(403, "access_denied", "Access assertion expired");
  if (typeof payload.nbf === "number" && payload.nbf > now + 5) throw new HttpError(403, "access_denied", "Access assertion not yet valid");
  const jwks = await loadJwks(env, config.accessTeamDomain);
  const jwk = (jwks.keys || []).find((key) => key.kid === header.kid) || (jwks.keys || [])[0];
  if (!jwk) throw new HttpError(403, "access_denied", "Access key not found");
  const key = await importRsaJwk(jwk);
  const signature = fromBase64Url(parts[2], 512);
  const data = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const ok = await crypto.subtle.verify({ name: "RSASSA-PKCS1-v1_5" }, key, signature, data);
  if (!ok) throw new HttpError(403, "access_denied", "Access assertion is invalid");
  const email = String(payload.email || payload.identity?.email || "").toLowerCase();
  if (!email || !config.allowedEmails.includes(email)) {
    throw new HttpError(403, "access_denied", "Identity is not allowed to administer the catalog");
  }
  return { email };
}

function isPlaceholder(value) {
  return !value || /replace|your[_-].*(?:project|ref)|project[_-]ref/i.test(value);
}

export function cloudflareAccessConfigured(env) {
  const config = catalogConfig(env);
  return !isPlaceholder(config.accessTeamDomain)
    && !isPlaceholder(config.accessAud)
    && config.allowedEmails.length > 0;
}

export function supabaseAuthConfigured(env) {
  const config = catalogConfig(env);
  const allowedEmails = config.supabaseAuthAllowedEmails.filter((email) => !isPlaceholder(email));
  return Boolean(
    config.supabaseAuthUrl
    && !isPlaceholder(config.supabaseAuthUrl)
    && config.supabaseAnonKey
    && !isPlaceholder(config.supabaseAnonKey)
    && allowedEmails.length > 0,
  );
}

function parseSupabaseCookie(value) {
  try {
    let raw = String(value || "");
    if (raw.startsWith("base64-")) {
      const encoded = raw.slice("base64-".length).replace(/-/g, "+").replace(/_/g, "/");
      const padded = encoded + "=".repeat((4 - (encoded.length % 4)) % 4);
      raw = utf8Decode(Uint8Array.from(atob(padded), (c) => c.charCodeAt(0)));
    }
    const parsed = JSON.parse(decodeURIComponent(raw));
    if (typeof parsed === "string") return parsed;
    if (parsed && typeof parsed.access_token === "string") return parsed.access_token;
  } catch {
    // Ignore malformed Supabase cookies and fall through to other auth methods.
  }
  return "";
}

export function supabaseAuthToken(request, env = {}) {
  const auth = request.headers.get("authorization") || "";
  const match = auth.match(/^Bearer\s+(.+)$/i);
  // Supabase user access tokens are JWTs. Gateway/client API keys can also be
  // JWTs; never treat those project keys as a user assertion.
  const bearer = match?.[1].trim() || "";
  const projectKeys = new Set([
    env.SUPABASE_ANON_KEY,
    env.SUPABASE_SERVICE_ROLE_KEY,
    env.CMS_AUTH_API_KEY,
  ].filter(Boolean));
  for (const variable of ["SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_SECRET_KEYS"]) {
    try {
      const keys = JSON.parse(env[variable] || "{}");
      for (const value of Object.values(keys)) {
        if (typeof value === "string") projectKeys.add(value);
      }
    } catch {
      // The regular Auth validation path still rejects malformed project keys.
    }
  }
  if (bearer.split(".").length === 3 && bearer && !projectKeys.has(bearer)) return bearer;

  const header = request.headers.get("cookie") || "";
  const chunks = new Map();
  let explicit = "";
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (name === "reedance_supabase_auth") {
      explicit = parseSupabaseCookie(value) || value;
      continue;
    }
    const chunk = name.match(/^(sb-.+-auth-token)(?:\.(\d+))?$/);
    if (chunk) chunks.set(chunk[2] == null ? "base" : chunk[2], value);
  }
  if (explicit) return explicit;
  if (chunks.size) {
    const keys = [...chunks.keys()].sort((a, b) => {
      if (a === "base") return -1;
      if (b === "base") return 1;
      return Number(a) - Number(b);
    });
    const token = parseSupabaseCookie(keys.map((key) => chunks.get(key)).join(""));
    if (token) return token;
  }
  return "";
}

async function supabaseUser(token, env, config) {
  if (typeof env.fetchAuthUser === "function") return env.fetchAuthUser(token, config);
  const base = config.supabaseAuthUrl.endsWith("/auth/v1")
    ? config.supabaseAuthUrl
    : `${config.supabaseAuthUrl}/auth/v1`;
  const response = await fetch(`${base}/user`, {
    headers: {
      apikey: config.supabaseAnonKey,
      authorization: `Bearer ${token}`,
    },
    cache: "no-store",
  });
  if (!response.ok) throw new HttpError(403, "access_denied", "Supabase Auth rejected the assertion");
  try {
    return await response.json();
  } catch {
    throw new HttpError(403, "access_denied", "Supabase Auth returned an invalid identity");
  }
}

export async function verifySupabaseAuthToken(token, env) {
  const config = catalogConfig(env);
  if (!supabaseAuthConfigured(env) || !token) {
    throw new HttpError(403, "access_denied", "Supabase Auth is not configured");
  }
  let user;
  try {
    user = await supabaseUser(token, env, config);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(403, "access_denied", "Supabase Auth is unavailable");
  }
  const email = String(user?.email || user?.user?.email || "").toLowerCase();
  if (!email || !config.supabaseAuthAllowedEmails.includes(email)) {
    throw new HttpError(403, "access_denied", "Identity is not allowed to administer the catalog");
  }
  return { email, supabaseAuth: true };
}

export function adminSecret(env) {
  return String(env.ADMIN_SHARED_SECRET || "").trim();
}

export function sharedSecretConfigured(env) {
  return adminSecret(env).length >= 16;
}

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    utf8Encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, utf8Encode(message)));
  return toBase64Url(sig);
}

export async function createAdminSessionCookie(request, env) {
  const exp = Date.now() + 12 * 60 * 60 * 1000;
  const body = `v1.${exp}`;
  const token = `${body}.${await hmacHex(adminSecret(env), body)}`;
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `reedance_admin=${token}; Path=${adminCookiePath(env)}; HttpOnly; SameSite=Strict${secure}; Max-Age=43200`;
}

export async function requireSharedSecretSession(request, env) {
  const token = cookieValue(request, "reedance_admin");
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") {
    throw new HttpError(401, "login_required", "Admin session required");
  }
  const body = `${parts[0]}.${parts[1]}`;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp < Date.now()) {
    throw new HttpError(401, "login_required", "Admin session expired");
  }
  const expected = await hmacHex(adminSecret(env), body);
  if (!bytesEqual(utf8Encode(parts[2]), utf8Encode(expected))) {
    throw new HttpError(401, "login_required", "Admin session invalid");
  }
  return { email: "operator@local", sharedSecret: true };
}

export function unlockOriginAllowed(request, env) {
  const expected = catalogConfig(env).adminOrigin;
  if (!expected) return false;
  const origin = request.headers.get("origin");
  const referer = request.headers.get("referer") || "";
  if (origin === expected || referer === expected || referer.startsWith(`${expected}/`)) return true;
  if (origin && origin !== "null" && origin !== expected) return false;
  try {
    const want = new URL(expected).host;
    const host = (request.headers.get("host") || "").split(":")[0].toLowerCase();
    return host === want.toLowerCase();
  } catch {
    return false;
  }
}

export async function verifySharedSecret(secret, env) {
  if (!sharedSecretConfigured(env) || typeof secret !== "string") {
    throw new HttpError(403, "access_denied", "Admin shared secret is not configured");
  }
  const a = utf8Encode(String(secret).trim());
  const b = utf8Encode(adminSecret(env));
  if (!bytesEqual(a, b)) throw new HttpError(403, "access_denied", "Invalid admin secret");
}

export async function requireAdminAccess(request, env) {
  const config = catalogConfig(env);
  if (config.environment === "production" && env.ALLOW_LOCAL_ADMIN === "true") {
    throw new HttpError(403, "access_denied", "Local admin bypass is forbidden in production");
  }
  if (config.allowLocalAdmin) {
    return { email: "local-dev@invalid", local: true };
  }
  // Cloudflare Access remains available only for the legacy Worker rollback.
  if (cloudflareAccessConfigured(env)) {
    const jwt = request.headers.get("cf-access-jwt-assertion");
    if (!jwt) throw new HttpError(403, "access_denied", "Missing Access assertion");
    return verifyAccessJwt(jwt, env);
  }
  if (supabaseAuthConfigured(env)) {
    const token = supabaseAuthToken(request, env);
    if (token) return verifySupabaseAuthToken(token, env);
  }
  if (sharedSecretConfigured(env)) {
    return requireSharedSecretSession(request, env);
  }
  throw new HttpError(403, "access_denied", "Admin is closed until ADMIN_SHARED_SECRET or Supabase Auth is configured");
}
