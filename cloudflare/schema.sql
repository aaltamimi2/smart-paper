-- Smart Paper D1 (SQLite) schema for Cloudflare Pages + Workers deployment.
-- Large binary assets (cropped figures/pages, synthesized audio) and oversized paper bodies
-- are stored in Cloudflare Workers KV (BLOBS), keeping every D1 row fast and compact.

CREATE TABLE IF NOT EXISTS papers (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  title TEXT NOT NULL,
  authors TEXT NOT NULL DEFAULT '',
  venue TEXT NOT NULL DEFAULT '',
  abstract TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL,
  source_ref TEXT NOT NULL DEFAULT '',
  page_count INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'ready',
  math_mode TEXT NOT NULL DEFAULT 'professor',
  figure_interludes INTEGER NOT NULL DEFAULT 0,
  estimated_duration_ms INTEGER NOT NULL DEFAULT 0,
  progress_segment_index INTEGER NOT NULL DEFAULT 0,
  -- The exact place: {segmentIndex, word, at, page?}. store.js adds this column to older databases.
  position_json TEXT,
  shelf TEXT,
  rating REAL,
  started_on TEXT,
  finished_on TEXT,
  tags_json TEXT,
  body_in_kv INTEGER NOT NULL DEFAULT 0,
  body_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_papers_owner_updated
  ON papers (owner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS paper_assets (
  paper_id TEXT NOT NULL,
  asset_key TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  page_number INTEGER NOT NULL DEFAULT 1,
  mime_type TEXT NOT NULL,
  width INTEGER NOT NULL DEFAULT 1,
  height INTEGER NOT NULL DEFAULT 1,
  kv_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (paper_id, asset_key)
);

CREATE INDEX IF NOT EXISTS idx_paper_assets_owner_paper
  ON paper_assets (owner_id, paper_id);

CREATE TABLE IF NOT EXISTS paper_audio (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  paper_id TEXT NOT NULL,
  segment_id TEXT NOT NULL,
  voice_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  word_timings_json TEXT NOT NULL DEFAULT '[]',
  kv_key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_paper_audio_owner_paper_voice
  ON paper_audio (owner_id, paper_id, voice_id);

CREATE TABLE IF NOT EXISTS reading_goals (
  owner_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  target INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, year)
);

CREATE TABLE IF NOT EXISTS queues (
  owner_id TEXT PRIMARY KEY,
  paper_ids_json TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS followed_topics (
  owner_id TEXT PRIMARY KEY,
  topics_json TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS preview_tokens (
  token TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  paper_id TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_preview_tokens_owner_created
  ON preview_tokens (owner_id, created_at DESC);
