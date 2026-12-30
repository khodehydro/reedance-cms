import { DEFAULT_SUPPORTED_LANGUAGES, KEY_ID_RE, TEST_HOST } from "./constants.js";
import { normalizeFunctionBasePath } from "./routing.js";

const FALLBACK_CATALOG_KEY_ID = "cat-reedance-1";

function splitList(value) {
  if (!value || typeof value !== "string") return [];
  return [...new Set(value.split(",").map((item) => item.trim()).filter(Boolean))];
}

function cleanUrl(value) {
  return String(value || "").trim().replace(/\/+$/, "");
}

function injectedPublishableKey(value) {
  if (!value) return "";
  try {
    const keys = JSON.parse(value);
    if (keys && typeof keys.default === "string") return keys.default;
    if (keys && typeof keys.publishable === "string") return keys.publishable;
  } catch {
    // Fall back to the legacy injected anon key when the new dictionary is absent/invalid.
  }
  return "";
}

function authApiKey(env) {
  return String(
    env.CMS_AUTH_API_KEY
    || injectedPublishableKey(env.SUPABASE_PUBLISHABLE_KEYS)
    || env.SUPABASE_ANON_KEY
    || "",
  );
}

/** Resolve CATALOG_KEY_ID, tolerating quoted or placeholder values from secret stores. */
export function resolveCatalogKeyId(env = {}) {
  const raw = String(env.CATALOG_KEY_ID || "").trim().replace(/^["']|["']$/g, "");
  if (!raw || raw === "cat-REPLACE_ME") return FALLBACK_CATALOG_KEY_ID;
  return raw;
}

export function catalogConfig(env = {}) {
  const environment = env.ENVIRONMENT || "production";
  const isDev = environment === "development";
  const manifestHosts = splitList(env.ALLOWED_MANIFEST_HOSTS).map((h) => h.toLowerCase());
  const coverHosts = splitList(env.ALLOWED_COVER_HOSTS).map((h) => h.toLowerCase());
  const supported = splitList(env.SUPPORTED_LANGUAGE_CODES).map((c) => c.toLowerCase());
  const allowedEmails = splitList(env.ACCESS_ALLOWED_EMAILS).map((e) => e.toLowerCase());
  const catalogKeyId = resolveCatalogKeyId(env);
  let cmsBasePath = normalizeFunctionBasePath(env.CMS_BASE_PATH);
  let adminBaseUrl = cleanUrl(env.ADMIN_BASE_URL);
  if (!adminBaseUrl && cmsBasePath && env.ADMIN_ORIGIN) {
    adminBaseUrl = `${cleanUrl(env.ADMIN_ORIGIN)}${cmsBasePath === "/" ? "" : cmsBasePath}`;
  }
  // ADMIN_ORIGIN is an origin (scheme + host), not a path. It is used for
  // Origin/CSRF checks; ADMIN_BASE_URL additionally contains the function mount.
  let adminOrigin = cleanUrl(env.ADMIN_ORIGIN);
  if (!adminOrigin && adminBaseUrl) {
    try { adminOrigin = new URL(adminBaseUrl).origin; } catch { adminOrigin = ""; }
  }
  if (!cmsBasePath && adminBaseUrl) {
    try {
      const path = new URL(adminBaseUrl).pathname.replace(/\/+$/, "");
      if (path && path !== "/") cmsBasePath = path;
    } catch { /* Keep an explicitly supplied legacy base URL. */ }
  }
  const publicBaseUrl = cleanUrl(env.PUBLIC_BASE_URL)
    || adminBaseUrl
    || (adminOrigin && cmsBasePath ? `${adminOrigin}${cmsBasePath === "/" ? "" : cmsBasePath}` : "");
  // SUPABASE_* values are injected by Supabase and cannot be created as secrets.
  // CMS_* names are the only overrides intended for `supabase secrets set`.
  const supabaseUrl = cleanUrl(env.SUPABASE_URL);
  return {
    environment,
    isDev,
    catalogKeyId,
    prettyPayload: env.PRETTY_PAYLOAD === "true" || isDev,
    manifestHosts: new Set(manifestHosts.length ? manifestHosts : (isDev ? [TEST_HOST] : [])),
    coverHosts: new Set(coverHosts.length ? coverHosts : (isDev ? [TEST_HOST] : [])),
    supportedLanguages: new Set(supported.length ? supported : [...DEFAULT_SUPPORTED_LANGUAGES]),
    adminOrigin,
    adminBaseUrl,
    publicBaseUrl,
    cmsBasePath,
    accessTeamDomain: env.ACCESS_TEAM_DOMAIN || "",
    accessAud: env.ACCESS_AUD || "",
    allowedEmails,
    supabaseUrl,
    supabaseAuthUrl: cleanUrl(env.CMS_AUTH_URL) || cleanUrl(env.SUPABASE_AUTH_URL) || supabaseUrl,
    supabaseAnonKey: authApiKey(env),
    supabaseAuthAllowedEmails: splitList(env.CMS_AUTH_ALLOWED_EMAILS || env.SUPABASE_AUTH_ALLOWED_EMAILS).map((e) => e.toLowerCase()),
    allowLocalAdmin: isDev && env.ALLOW_LOCAL_ADMIN === "true",
    keyIdOk: KEY_ID_RE.test(catalogKeyId),
  };
}
