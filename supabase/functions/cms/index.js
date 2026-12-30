import { Pool } from "jsr:@db/postgres@0.19.5";
import { handleCmsRequest } from "../../../src/lib/cms.js";
import { HttpError, jsonError } from "../../../src/lib/errors.js";
import { createPgStore } from "../../../src/lib/store-pg.js";
import { createDenoDb } from "./db.js";

const env = Deno.env.toObject();
let store;

function getStore() {
  // Supabase injects SUPABASE_DB_URL. CMS_DB_URL is an optional non-reserved
  // override for a direct/session connection; never log either value.
  const databaseUrl = env.CMS_DB_URL || env.SUPABASE_DB_URL;
  if (!databaseUrl) {
    throw new HttpError(503, "database_unavailable", "Postgres connection URL is not configured");
  }
  if (!store) {
    // Lazy connections avoid opening database connections during cold starts.
    // A direct/session connection is required for explicit transactions; see
    // docs/DEPLOY-SUPABASE.md.
    const pool = new Pool(databaseUrl, 2, true);
    store = createPgStore(createDenoDb(pool));
  }
  return store;
}

function edgeError(error) {
  if (error instanceof HttpError) return jsonError(error.status, error.code, error.message);
  // Do not return database errors or connection details to clients.
  console.error("cms_request_failed", error?.name || "Error", error?.fields?.code || error?.code || "");
  return jsonError(500, "internal", "CMS request failed");
}

export default {
  async fetch(request) {
    try {
      return await handleCmsRequest(request, {
        store: getStore(),
        env,
        ctx: {},
        // Supabase's edge gateway does not provide Cloudflare's Cache API.
        // Postgres remains the source of truth; ETag/304 still work.
        cache: null,
        pathPrefix: env.CMS_BASE_PATH || "/functions/v1/cms",
      });
    } catch (error) {
      return edgeError(error);
    }
  },
};
