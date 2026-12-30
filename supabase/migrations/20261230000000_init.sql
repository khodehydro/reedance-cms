-- Reedance CMS on Supabase Postgres.
-- Metadata and signed snapshots only. Never store lesson/audio/image/pack bytes or secrets.
-- All tables have RLS enabled with NO public policies: clients must go through the
-- `cms` Edge Function, which uses the injected SUPABASE_DB_URL or CMS_DB_URL override.

CREATE TABLE languages (
  code TEXT PRIMARY KEY,
  name_fa TEXT NOT NULL,
  name_en TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  active SMALLINT NOT NULL DEFAULT 0 CHECK (active IN (0, 1)),
  updated_at TEXT NOT NULL
);

CREATE TABLE songs (
  song_id TEXT PRIMARY KEY,
  language_code TEXT NOT NULL REFERENCES languages(code),
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  manifest_url TEXT NOT NULL UNIQUE,
  cover_url TEXT,
  level TEXT,
  duration_ms INTEGER,
  sort_order INTEGER NOT NULL,
  visible SMALLINT NOT NULL DEFAULT 0 CHECK (visible IN (0, 1)),
  updated_at TEXT NOT NULL
);

CREATE INDEX songs_for_language ON songs(language_code, visible, sort_order, song_id);

CREATE TABLE catalog_state (
  singleton SMALLINT PRIMARY KEY CHECK (singleton = 1),
  draft_revision BIGINT NOT NULL DEFAULT 0,
  published_revision BIGINT NOT NULL DEFAULT 0
);

INSERT INTO catalog_state (singleton, draft_revision, published_revision) VALUES (1, 0, 0);

CREATE TABLE published_snapshots (
  scope TEXT PRIMARY KEY,
  revision BIGINT NOT NULL,
  envelope_json TEXT NOT NULL,
  etag TEXT NOT NULL,
  published_at TEXT NOT NULL
);

-- Locked identity after the first successful publish of a language code or song id.
CREATE TABLE published_identities (
  kind TEXT NOT NULL CHECK (kind IN ('language', 'song')),
  id TEXT NOT NULL,
  language_code TEXT,
  manifest_url TEXT,
  PRIMARY KEY (kind, id)
);

CREATE TABLE audit_log (
  id BIGSERIAL PRIMARY KEY,
  at TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL
);

-- Publish CAS uses SELECT ... FOR UPDATE on catalog_state inside a transaction
-- (Postgres row lock replaces the D1 publish_cas CHECK trick).

ALTER TABLE languages ENABLE ROW LEVEL SECURITY;
ALTER TABLE songs ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalog_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE published_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE published_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
