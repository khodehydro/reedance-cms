import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { handleAdminRequest } from "../src/lib/admin-api.js";
import { handleCmsRequest } from "../src/lib/cms.js";
import { adminAppJs } from "../src/admin/ui.js";
import { stripFunctionPrefix } from "../src/lib/routing.js";
import { catalogConfig } from "../src/lib/config.js";
import { adminCookiePath } from "../src/lib/csrf.js";
import { safeErrorMessage } from "../src/lib/errors.js";
import { supabaseAuthConfigured, supabaseAuthToken } from "../src/lib/access.js";
import { createStore } from "./helpers.mjs";

const prefix = "/functions/v1/cms";
const origin = "https://cms.reedance.ir";
const base = `${origin}${prefix}`;

function productionEnv(overrides = {}) {
  return {
    ENVIRONMENT: "production",
    ALLOW_LOCAL_ADMIN: "false",
    ADMIN_ORIGIN: origin,
    ADMIN_BASE_URL: base,
    PUBLIC_BASE_URL: base,
    CMS_BASE_PATH: prefix,
    CATALOG_KEY_ID: "cat-prod-aaaa",
    ADMIN_SHARED_SECRET: "a-supabase-admin-secret-32chars",
    ALLOWED_MANIFEST_HOSTS: "dl.reedance.ir",
    ALLOWED_COVER_HOSTS: "dl.reedance.ir",
    SUPPORTED_LANGUAGE_CODES: "en,es,ko,ru,de",
    ...overrides,
  };
}

test("Supabase env template contains no reserved SUPABASE_ secret names", () => {
  const template = readFileSync(new URL("../supabase/env.example", import.meta.url), "utf8");
  const names = template.split(/\r?\n/).map((line) => line.match(/^([A-Z][A-Z0-9_]*)=/)?.[1]).filter(Boolean);
  assert.equal(names.some((name) => name.startsWith("SUPABASE_")), false);
  assert.ok(names.includes("CATALOG_SIGNING_PKCS8"));
  assert.ok(names.includes("ADMIN_SHARED_SECRET"));
});

test("Supabase mount prefix routes HTML, unlock redirect and public GET without a Worker", async () => {
  const store = createStore();
  const env = productionEnv();
  const options = { store, env, pathPrefix: prefix, ctx: {}, cache: null };

  const login = await handleCmsRequest(new Request(`${base}/admin`), options);
  assert.equal(login.status, 200);
  const html = await login.text();
  assert.match(html, /action="https:\/\/cms\.reedance\.ir\/functions\/v1\/cms\/admin\/v1\/unlock"/);
  assert.match(html, /href="https:\/\/cms\.reedance\.ir\/functions\/v1\/cms\/admin\/app\.css"/);

  const unlock = await handleCmsRequest(new Request(`${base}/admin/v1/unlock`, {
    method: "POST",
    headers: { origin, "content-type": "application/x-www-form-urlencoded" },
    body: `secret=${env.ADMIN_SHARED_SECRET}`,
  }), options);
  assert.equal(unlock.status, 303);
  assert.equal(unlock.headers.get("location"), `${base}/admin`);
  const cookie = (unlock.headers.get("set-cookie") || "").split(";")[0];
  assert.match(cookie, /^reedance_admin=/);
  assert.match(unlock.headers.get("set-cookie") || "", /Path=\/functions\/v1\/cms/);

  const dashboard = await handleCmsRequest(new Request(`${base}/admin`, {
    headers: { cookie },
  }), options);
  assert.equal(dashboard.status, 200);
  assert.match(await dashboard.text(), /src="https:\/\/cms\.reedance\.ir\/functions\/v1\/cms\/admin\/app\.js"/);
  const csrf = await handleCmsRequest(new Request(`${base}/admin/v1/csrf`, {
    headers: { cookie },
  }), options);
  assert.equal(csrf.status, 200);
  assert.match(csrf.headers.get("set-cookie") || "", /Path=\/functions\/v1\/cms/);

  const publicBeforePublish = await handleCmsRequest(new Request(`${base}/v1/languages`), options);
  assert.equal(publicBeforePublish.status, 503);
});

test("function prefix is removed only on an exact path segment and admin JS uses the mount", () => {
  assert.equal(stripFunctionPrefix(`${prefix}/v1/languages`, prefix), "/v1/languages");
  assert.equal(stripFunctionPrefix(`/cms/v1/languages`, prefix), "/v1/languages");
  assert.equal(stripFunctionPrefix(`${prefix}-other/v1/languages`, prefix), `${prefix}-other/v1/languages`);
  const js = adminAppJs(base);
  assert.match(js, /const ADMIN_BASE = "https:\/\/cms\.reedance\.ir\/functions\/v1\/cms"/);
  assert.match(js, /ADMIN_BASE \+ path/);
});

test("Supabase base URL and cookie scope are derived from the function mount", () => {
  assert.deepEqual([...catalogConfig().supportedLanguages], ["en", "es", "ko", "ru", "de"]);
  assert.equal(catalogConfig().supportedLanguages.has("tr"), false);
  const config = catalogConfig({ ADMIN_ORIGIN: origin, CMS_BASE_PATH: prefix });
  assert.equal(config.adminBaseUrl, base);
  assert.equal(config.publicBaseUrl, base);
  assert.equal(config.adminOrigin, origin);
  assert.equal(adminCookiePath({ ADMIN_ORIGIN: origin, CMS_BASE_PATH: prefix }), prefix);
});

test("Supabase Auth placeholders stay closed and user cookies are parsed", () => {
  assert.equal(supabaseAuthConfigured({
    SUPABASE_URL: "https://YOUR_PROJECT_REF.supabase.co",
    SUPABASE_ANON_KEY: "REPLACE_WITH_PROJECT_PUBLISHABLE_OR_ANON_KEY",
    CMS_AUTH_ALLOWED_EMAILS: "REPLACE_WITH_OWNER_EMAIL",
  }), false);
  const injected = catalogConfig({
    SUPABASE_URL: "https://projectref123.supabase.co",
    SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: "sb_publishable_test" }),
    CMS_AUTH_ALLOWED_EMAILS: "owner@example.com",
  });
  assert.equal(injected.supabaseAnonKey, "sb_publishable_test");
  assert.equal(supabaseAuthConfigured({
    SUPABASE_URL: "https://projectref123.supabase.co",
    SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: "sb_publishable_test" }),
    CMS_AUTH_ALLOWED_EMAILS: "owner@example.com",
  }), true);
  const token = "user.header.signature";
  const encoded = Buffer.from(JSON.stringify({ access_token: token })).toString("base64url");
  const explicit = new Request(`${base}/admin/v1/state`, {
    headers: { cookie: `reedance_supabase_auth=base64-${encoded}` },
  });
  assert.equal(supabaseAuthToken(explicit), token);
  const split = Math.floor(encoded.length / 2);
  const chunked = new Request(`${base}/admin/v1/state`, {
    headers: { cookie: `sb-project-ref-auth-token.0=base64-${encoded.slice(0, split)}; sb-project-ref-auth-token.1=${encoded.slice(split)}` },
  });
  assert.equal(supabaseAuthToken(chunked), token);
  const projectKey = new Request(`${base}/admin/v1/state`, {
    headers: { authorization: "Bearer anon.header.signature" },
  });
  assert.equal(supabaseAuthToken(projectKey, { SUPABASE_ANON_KEY: "anon.header.signature" }), "");
});

test("Supabase Auth uses Auth user validation and enforces the owner email allowlist", async () => {
  const store = createStore();
  const env = productionEnv({
    ADMIN_SHARED_SECRET: "",
    SUPABASE_URL: "https://projectref123.supabase.co",
    SUPABASE_ANON_KEY: "anon.header.signature",
    CMS_AUTH_ALLOWED_EMAILS: "owner@example.com",
    fetchAuthUser: async (token) => {
      if (token === "good.a.b") return { email: "owner@example.com" };
      if (token === "other.a.b") return { email: "someone-else@example.com" };
      throw new Error("invalid token");
    },
  });
  const request = (token) => new Request(`${base}/admin/v1/state`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const ok = await handleAdminRequest(request("good.a.b"), { store, env, pathPrefix: prefix });
  assert.equal(ok.status, 200);
  const wrongEmail = await handleAdminRequest(request("other.a.b"), { store, env, pathPrefix: prefix });
  assert.equal(wrongEmail.status, 403);
  const invalid = await handleAdminRequest(request("bad.a.b"), { store, env, pathPrefix: prefix });
  assert.equal(invalid.status, 403);
  // The project anon key is not a user access token and must not authenticate.
  const anon = await handleAdminRequest(new Request(`${base}/admin/v1/state`, {
    headers: { authorization: "Bearer anon.header.signature" },
  }), { store, env, pathPrefix: prefix });
  assert.equal(anon.status, 403);
});

test("Supabase Auth cookie flow validates against the real HTTP user endpoint", async (t) => {
  const server = createServer((request, response) => {
    if (request.url !== "/auth/v1/user" || request.headers.apikey !== "sb_publishable_test") {
      response.writeHead(404).end();
      return;
    }
    const token = request.headers.authorization;
    const identities = {
      "Bearer good.a.b": { id: "owner-1", email: "Owner@Example.com" },
      "Bearer other.a.b": { id: "other-1", email: "someone-else@example.com" },
    };
    const identity = identities[token];
    if (!identity) {
      response.writeHead(401).end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(identity));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const address = server.address();
  const env = productionEnv({
    ADMIN_SHARED_SECRET: "",
    SUPABASE_URL: `http://127.0.0.1:${address.port}`,
    CMS_AUTH_API_KEY: "sb_publishable_test",
    CMS_AUTH_ALLOWED_EMAILS: "owner@example.com",
  });
  const encoded = Buffer.from(JSON.stringify({ access_token: "good.a.b" })).toString("base64url");
  const response = await handleAdminRequest(new Request(`${base}/admin/v1/state`, {
    headers: { cookie: `reedance_supabase_auth=base64-${encoded}` },
  }), { store: createStore(), env, pathPrefix: prefix });
  assert.equal(response.status, 200);
  const denied = await handleAdminRequest(new Request(`${base}/admin/v1/state`, {
    headers: { authorization: "Bearer other.a.b" },
  }), { store: createStore(), env, pathPrefix: prefix });
  assert.equal(denied.status, 403);
});

test("database credentials are redacted from internal error responses", () => {
  const message = safeErrorMessage(new Error("postgresql://user:password@db.example/postgres?sslmode=require"));
  assert.doesNotMatch(message, /password|postgresql:\/\//);
  assert.match(message, /redacted-database-url/);
});

test("production local admin bypass remains forbidden on Supabase", async () => {
  const env = productionEnv({ ALLOW_LOCAL_ADMIN: "true", ADMIN_SHARED_SECRET: "" });
  const response = await handleAdminRequest(new Request(`${base}/admin/v1/state`), {
    store: createStore(), env, pathPrefix: prefix,
  });
  assert.equal(response.status, 403);
});

