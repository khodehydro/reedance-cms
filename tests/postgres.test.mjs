import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { handlePublicRequest } from "../src/lib/public-api.js";
import { createPgStore } from "../src/lib/store-pg.js";
import { admin, createMemoryCache, quietStep, seedLanguages, testEnv } from "./helpers.mjs";

const migration = readFileSync(new URL("../supabase/migrations/20261230000000_init.sql", import.meta.url), "utf8");

async function createPostgresStore(t) {
  const db = new PGlite();
  await db.exec(migration);
  const query = async (sql, params = []) => {
    const result = await db.query(sql, params);
    return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
  };
  const adapter = {
    query,
    async transaction(callback) {
      await db.exec("BEGIN");
      try {
        const result = await callback({ query });
        await db.exec("COMMIT");
        return result;
      } catch (error) {
        await db.exec("ROLLBACK");
        throw error;
      }
    },
  };
  t.after(async () => { await db.close(); });
  return createPgStore(adapter);
}

test("Supabase Postgres store publishes signed snapshots and rolls back stale CAS", async (t) => {
  const store = await createPostgresStore(t);
  const env = testEnv();
  const { session } = await admin(store, env, "http://admin.test/admin/v1/csrf");
  await seedLanguages(store, env, session);
  const song = await admin(store, env, "http://admin.test/admin/v1/songs/quiet-step", {
    method: "PUT", session, json: quietStep,
  });
  assert.equal(song.response.status, 200);

  const state = await admin(store, env, "http://admin.test/admin/v1/state", { session });
  const published = await admin(store, env, "http://admin.test/admin/v1/publish", {
    method: "POST", session,
    json: { draftRevision: state.body.draftRevision, confirmHostFilesVerified: true },
  });
  assert.equal(published.response.status, 200);
  assert.equal(published.body.publishedRevision, 1);

  const response = await handlePublicRequest(
    new Request("https://cms.reedance.ir/functions/v1/cms/v1/languages/en/songs"),
    { store, pathPrefix: "/functions/v1/cms", cache: createMemoryCache(), ctx: {} },
  );
  assert.equal(response.status, 200);
  const etag = response.headers.get("etag");
  assert.match(etag, /^"sha256-[0-9a-f]{64}"$/);
  const envelope = await response.json();
  const payload = JSON.parse(Buffer.from(envelope.payload, "base64url").toString("utf8"));
  assert.equal(payload.revision, 1);
  assert.deepEqual(payload.songs.map((item) => item.songId), ["quiet-step"]);
  const notModified = await handlePublicRequest(
    new Request("https://cms.reedance.ir/functions/v1/cms/v1/languages/en/songs", {
      headers: { "if-none-match": etag },
    }),
    { store, pathPrefix: "/functions/v1/cms", cache: null, ctx: {} },
  );
  assert.equal(notModified.status, 304);

  const before = await store.getSnapshot("languages");
  await assert.rejects(
    () => store.publishAtomic({
      expectedDraft: 0,
      expectedPublished: 0,
      nextRevision: 2,
      snapshots: [],
      deleteScopes: [],
      identities: [],
      publishedAt: env.NOW,
    }),
    (error) => error.status === 409,
  );
  assert.deepEqual(await store.getSnapshot("languages"), before);
  assert.equal((await store.getState()).published_revision, 1);
});

test("Postgres unique violations keep the admin duplicate_url contract", async (t) => {
  const store = await createPostgresStore(t);
  const env = testEnv();
  const { session } = await admin(store, env, "http://admin.test/admin/v1/csrf");
  await seedLanguages(store, env, session);
  await admin(store, env, "http://admin.test/admin/v1/songs/quiet-step", {
    method: "PUT", session, json: quietStep,
  });
  const duplicate = await admin(store, env, "http://admin.test/admin/v1/songs/another-step", {
    method: "PUT", session,
    json: { ...quietStep, songId: "another-step" },
  });
  assert.equal(duplicate.response.status, 409);
  assert.equal(duplicate.body.error, "duplicate_url");
});
