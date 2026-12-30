import { CasConflictError, HttpError } from "./errors.js";

/**
 * Postgres implementation of the catalog store (Supabase).
 *
 * `db` is a tiny adapter with two methods:
 *   query(text, params)          -> { rows: object[], rowCount: number }
 *   transaction(fn(tx))         -> runs fn with the same { query } interface in a transaction
 *
 * No driver import here so the same module runs in Deno Edge Functions and
 * in Node tests against an embedded Postgres (PGlite).
 */

function pgCode(error) {
  // deno-postgres exposes SQLSTATE in fields.code; node-postgres/PGlite
  // adapters commonly expose it as error.code.
  return String(error?.code || error?.fields?.code || error?.cause?.code || error?.cause?.fields?.code || "");
}

function isUniqueViolation(error) {
  return pgCode(error) === "23505";
}

function isForeignKeyViolation(error) {
  return pgCode(error) === "23503";
}

function mapLanguage(row) {
  if (!row) return null;
  return {
    code: row.code,
    name_fa: row.name_fa,
    name_en: row.name_en,
    sort_order: Number(row.sort_order),
    active: Number(row.active),
    updated_at: row.updated_at,
  };
}

function mapSong(row) {
  if (!row) return null;
  return {
    song_id: row.song_id,
    language_code: row.language_code,
    title: row.title,
    artist: row.artist,
    manifest_url: row.manifest_url,
    cover_url: row.cover_url,
    level: row.level,
    duration_ms: row.duration_ms == null ? null : Number(row.duration_ms),
    sort_order: Number(row.sort_order),
    visible: Number(row.visible),
    updated_at: row.updated_at,
  };
}

function mapSnapshot(row) {
  return {
    scope: row.scope,
    revision: Number(row.revision),
    envelope_json: row.envelope_json,
    etag: row.etag,
    published_at: row.published_at,
  };
}

function mapIdentity(row) {
  return {
    kind: row.kind,
    id: row.id,
    language_code: row.language_code,
    manifest_url: row.manifest_url,
  };
}

const LANGUAGE_COLUMNS = "code, name_fa, name_en, sort_order, active, updated_at";
const SONG_COLUMNS = "song_id, language_code, title, artist, manifest_url, cover_url, level, duration_ms, sort_order, visible, updated_at";
const SNAPSHOT_COLUMNS = "scope, revision, envelope_json, etag, published_at";
const IDENTITY_COLUMNS = "kind, id, language_code, manifest_url";

export function createPgStore(db) {
  async function readState(q) {
    const { rows } = await q("SELECT draft_revision, published_revision FROM catalog_state WHERE singleton = 1", []);
    const row = rows[0];
    if (!row) throw new Error("catalog_state missing");
    return { draft_revision: Number(row.draft_revision), published_revision: Number(row.published_revision) };
  }

  return {
    async getState() {
      return readState(db.query.bind(db));
    },
    async listLanguages() {
      const { rows } = await db.query(
        `SELECT ${LANGUAGE_COLUMNS} FROM languages ORDER BY sort_order ASC, code ASC`,
        [],
      );
      return rows.map(mapLanguage);
    },
    async getLanguage(code) {
      const { rows } = await db.query(
        `SELECT ${LANGUAGE_COLUMNS} FROM languages WHERE code = $1`,
        [code],
      );
      return mapLanguage(rows[0]);
    },
    async upsertLanguage(row) {
      return db.transaction(async (tx) => {
        await tx.query(`
          INSERT INTO languages (code, name_fa, name_en, sort_order, active, updated_at)
          VALUES ($1, $2, $3, $4, $5, $6)
          ON CONFLICT (code) DO UPDATE SET
            name_fa = EXCLUDED.name_fa,
            name_en = EXCLUDED.name_en,
            sort_order = EXCLUDED.sort_order,
            active = EXCLUDED.active,
            updated_at = EXCLUDED.updated_at
        `, [row.code, row.name_fa, row.name_en, row.sort_order, row.active, row.updated_at]);
        await tx.query("UPDATE catalog_state SET draft_revision = draft_revision + 1 WHERE singleton = 1", []);
        return readState(tx.query.bind(tx));
      });
    },
    async deleteLanguage(code) {
      return db.transaction(async (tx) => {
        const published = await tx.query(
          "SELECT id FROM published_identities WHERE kind = 'language' AND id = $1",
          [code],
        );
        if (published.rows.length) {
          throw new HttpError(409, "immutable", "Published language cannot be deleted; deactivate it instead");
        }
        const song = await tx.query("SELECT song_id FROM songs WHERE language_code = $1 LIMIT 1", [code]);
        if (song.rows.length) throw new HttpError(409, "has_songs", "Delete songs first");
        const deleted = await tx.query("DELETE FROM languages WHERE code = $1", [code]);
        if (!deleted.rowCount) throw new HttpError(404, "not_found", "Language not found");
        await tx.query("UPDATE catalog_state SET draft_revision = draft_revision + 1 WHERE singleton = 1", []);
        return readState(tx.query.bind(tx));
      });
    },
    async listSongs() {
      const { rows } = await db.query(
        `SELECT ${SONG_COLUMNS} FROM songs ORDER BY sort_order ASC, song_id ASC`,
        [],
      );
      return rows.map(mapSong);
    },
    async getSong(id) {
      const { rows } = await db.query(
        `SELECT ${SONG_COLUMNS} FROM songs WHERE song_id = $1`,
        [id],
      );
      return mapSong(rows[0]);
    },
    async upsertSong(row) {
      const language = await db.query("SELECT code FROM languages WHERE code = $1", [row.language_code]);
      if (!language.rows.length) throw new HttpError(400, "missing_language", "targetLanguage does not exist");
      try {
        return await db.transaction(async (tx) => {
          await tx.query(`
            INSERT INTO songs (song_id, language_code, title, artist, manifest_url, cover_url, level, duration_ms, sort_order, visible, updated_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
            ON CONFLICT (song_id) DO UPDATE SET
              language_code = EXCLUDED.language_code,
              title = EXCLUDED.title,
              artist = EXCLUDED.artist,
              manifest_url = EXCLUDED.manifest_url,
              cover_url = EXCLUDED.cover_url,
              level = EXCLUDED.level,
              duration_ms = EXCLUDED.duration_ms,
              sort_order = EXCLUDED.sort_order,
              visible = EXCLUDED.visible,
              updated_at = EXCLUDED.updated_at
          `, [
            row.song_id, row.language_code, row.title, row.artist, row.manifest_url, row.cover_url,
            row.level, row.duration_ms, row.sort_order, row.visible, row.updated_at,
          ]);
          await tx.query("UPDATE catalog_state SET draft_revision = draft_revision + 1 WHERE singleton = 1", []);
          return readState(tx.query.bind(tx));
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw new HttpError(409, "duplicate_url", "manifestUrl must be unique");
        if (isForeignKeyViolation(error)) throw new HttpError(400, "missing_language", "targetLanguage does not exist");
        throw error;
      }
    },
    async deleteSong(id) {
      return db.transaction(async (tx) => {
        const published = await tx.query(
          "SELECT id FROM published_identities WHERE kind = 'song' AND id = $1",
          [id],
        );
        if (published.rows.length) {
          throw new HttpError(409, "immutable", "Published song cannot be deleted; hide it instead");
        }
        const deleted = await tx.query("DELETE FROM songs WHERE song_id = $1", [id]);
        if (!deleted.rowCount) throw new HttpError(404, "not_found", "Song not found");
        await tx.query("UPDATE catalog_state SET draft_revision = draft_revision + 1 WHERE singleton = 1", []);
        return readState(tx.query.bind(tx));
      });
    },
    async getSnapshot(scope) {
      const { rows } = await db.query(
        `SELECT ${SNAPSHOT_COLUMNS} FROM published_snapshots WHERE scope = $1`,
        [scope],
      );
      return rows.length ? mapSnapshot(rows[0]) : null;
    },
    async listSnapshots() {
      const { rows } = await db.query(`SELECT ${SNAPSHOT_COLUMNS} FROM published_snapshots`, []);
      return rows.map(mapSnapshot);
    },
    async getIdentity(kind, id) {
      const { rows } = await db.query(
        `SELECT ${IDENTITY_COLUMNS} FROM published_identities WHERE kind = $1 AND id = $2`,
        [kind, id],
      );
      return rows.length ? mapIdentity(rows[0]) : null;
    },
    async listIdentities() {
      const { rows } = await db.query(`SELECT ${IDENTITY_COLUMNS} FROM published_identities`, []);
      return rows.map(mapIdentity);
    },
    async logAudit(action, detail) {
      await db.query("INSERT INTO audit_log (at, action, detail) VALUES ($1, $2, $3)", [
        new Date().toISOString(), action, detail.slice(0, 2000),
      ]);
    },
    async publishAtomic({ expectedDraft, expectedPublished, nextRevision, snapshots, deleteScopes, identities, publishedAt }) {
      await db.transaction(async (tx) => {
        // Row lock serializes concurrent publishers; check-then-write is atomic.
        const locked = await tx.query(
          "SELECT draft_revision, published_revision FROM catalog_state WHERE singleton = 1 FOR UPDATE",
          [],
        );
        const current = locked.rows[0];
        if (!current
          || Number(current.draft_revision) !== expectedDraft
          || Number(current.published_revision) !== expectedPublished) {
          throw new CasConflictError();
        }
        await tx.query("UPDATE catalog_state SET published_revision = $1 WHERE singleton = 1", [nextRevision]);
        for (const snapshot of snapshots) {
          await tx.query(`
            INSERT INTO published_snapshots (scope, revision, envelope_json, etag, published_at)
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (scope) DO UPDATE SET
              revision = EXCLUDED.revision,
              envelope_json = EXCLUDED.envelope_json,
              etag = EXCLUDED.etag,
              published_at = EXCLUDED.published_at
          `, [snapshot.scope, snapshot.revision, snapshot.envelope_json, snapshot.etag, snapshot.published_at]);
        }
        for (const scope of deleteScopes) {
          await tx.query("DELETE FROM published_snapshots WHERE scope = $1", [scope]);
        }
        for (const identity of identities) {
          await tx.query(`
            INSERT INTO published_identities (kind, id, language_code, manifest_url)
            VALUES ($1, $2, $3, $4)
            ON CONFLICT (kind, id) DO NOTHING
          `, [identity.kind, identity.id, identity.language_code, identity.manifest_url]);
        }
        await tx.query("INSERT INTO audit_log (at, action, detail) VALUES ($1, $2, $3)", [
          publishedAt, "publish", `revision=${nextRevision} draft=${expectedDraft}`,
        ]);
      });
    },
  };
}
