import test from "node:test";
import assert from "node:assert/strict";
import { createDenoDb } from "../supabase/functions/cms/db.js";

function fakePool() {
  const events = [];
  const connection = {
    async queryObject(sql, params) {
      events.push({ sql, params });
      return { rows: [{ sql }], rowCount: 1 };
    },
    release() { events.push({ release: true }); },
  };
  return {
    events,
    async connect() { return connection; },
  };
}

test("deno-postgres adapter binds parameters and releases non-transaction connections", async () => {
  const pool = fakePool();
  const db = createDenoDb(pool);
  const result = await db.query("SELECT $1", [7]);
  assert.equal(result.rowCount, 1);
  assert.deepEqual(pool.events[0], { sql: "SELECT $1", params: [7] });
  assert.deepEqual(pool.events.at(-1), { release: true });
});

test("deno-postgres adapter commits and rolls back one pinned connection", async () => {
  const pool = fakePool();
  const db = createDenoDb(pool);
  await db.transaction(async (tx) => {
    await tx.query("UPDATE catalog_state SET draft_revision = draft_revision + 1");
  });
  assert.deepEqual(pool.events.map((event) => event.sql || (event.release ? "release" : "")), [
    "BEGIN",
    "UPDATE catalog_state SET draft_revision = draft_revision + 1",
    "COMMIT",
    "release",
  ]);

  const failing = fakePool();
  const failingDb = createDenoDb(failing);
  await assert.rejects(() => failingDb.transaction(async () => {
    throw new Error("rollback me");
  }), /rollback me/);
  assert.deepEqual(failing.events.map((event) => event.sql || (event.release ? "release" : "")), [
    "BEGIN",
    "ROLLBACK",
    "release",
  ]);
});
