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
  -- store.js adds position_json, opened_at and published_on to databases from before they were kept.
  -- The exact place: {segmentIndex, word, at, page?}
  position_json TEXT,
  shelf TEXT,
  rating REAL,
  started_on TEXT,
  finished_on TEXT,
  tags_json TEXT,
  -- When its page was last opened
  opened_at INTEGER,
  -- YYYY, YYYY-MM or YYYY-MM-DD, as exact as it is known. Empty when it was looked for and not found
  published_on TEXT,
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

CREATE TABLE IF NOT EXISTS followed_sources (
  owner_id TEXT PRIMARY KEY,
  journals_json TEXT NOT NULL DEFAULT '[]',
  authors_json TEXT NOT NULL DEFAULT '[]',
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

-- A project groups papers of the library. A paper can be in several.
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_projects_owner
  ON projects (owner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS project_papers (
  project_id TEXT NOT NULL,
  paper_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, paper_id)
);

CREATE INDEX IF NOT EXISTS idx_project_papers_owner_paper
  ON project_papers (owner_id, paper_id);

-- Highlights and notes. A highlight is a row whose note is empty.
CREATE TABLE IF NOT EXISTS paper_notes (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  paper_id TEXT NOT NULL,
  quote TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  -- Where it is: {from: [segment, word], to: [segment, word]} or {block}
  place_json TEXT,
  -- How it was made, such as by voice. Empty for a typed one.
  meta_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_paper_notes_owner_paper
  ON paper_notes (owner_id, paper_id, created_at);

-- How far each AI lab that reads along is with a paper. Its notes are in paper_notes.
CREATE TABLE IF NOT EXISTS paper_labs (
  paper_id TEXT NOT NULL,
  lab TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  -- When it had read the paper, and the time of the latest note by others that it has read
  read_at INTEGER NOT NULL DEFAULT 0,
  heard_at INTEGER NOT NULL DEFAULT 0,
  -- Until when nobody else may give it a turn
  busy_until INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (paper_id, lab)
);

-- AI readers that the owner described, and what they changed about the ones that come with the app, which are in
-- cloudflare/personas.js. Empty text there means no change. A removed one keeps its row, and can be brought back.
CREATE TABLE IF NOT EXISTS ai_readers (
  owner_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  about TEXT NOT NULL DEFAULT '',
  -- Who it is and what it asks, in Markdown, as the model gets it
  persona TEXT NOT NULL DEFAULT '',
  -- The colour it writes in, as a place in PENS of src/lib/readers/roster.ts
  pen INTEGER NOT NULL DEFAULT 0,
  removed_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, id)
);

-- The explainer film of a paper, and the one that is being made
CREATE TABLE IF NOT EXISTS paper_films (
  paper_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  film_json TEXT,
  -- What the steps came to so far. Empty when no film is being made.
  work_json TEXT,
  -- Until when nobody else may do the next step. It also tells a request whether the turn is still its own.
  busy_until INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

-- Questions to the literature: what was found, and the searches that are still going on. They outlive the paper or
-- project they were asked from.
CREATE TABLE IF NOT EXISTS research (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  question TEXT NOT NULL,
  paper_id TEXT,
  project_id TEXT,
  result_json TEXT,
  -- What the steps came to so far. Empty when it is finished.
  work_json TEXT,
  -- Which paper of the library a found one became, by its key
  added_json TEXT NOT NULL DEFAULT '{}',
  -- Until when nobody else may do the next step. It also tells a request whether the turn is still its own.
  busy_until INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_research_owner
  ON research (owner_id, created_at DESC);

-- Lists of papers to read in order
CREATE TABLE IF NOT EXISTS roadmaps (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  -- What the list says about itself, its parts, and the shorter ways through it
  about_json TEXT NOT NULL,
  -- The project that its papers go into
  project_id TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_roadmaps_owner
  ON roadmaps (owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS roadmap_steps (
  roadmap_id TEXT NOT NULL,
  -- Its place in the list, from 1
  number INTEGER NOT NULL,
  owner_id TEXT NOT NULL,
  -- What the list says of the paper
  listed_json TEXT NOT NULL,
  -- Its record in the archives. Empty when they don't have it, and before they were asked.
  work_json TEXT,
  looked_at INTEGER,
  -- The paper of the library that it became
  paper_id TEXT,
  -- 1 or 0 when the reader said whether they have read it. Empty when its shelf tells.
  done INTEGER,
  skipped INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (roadmap_id, number)
);

CREATE INDEX IF NOT EXISTS idx_roadmap_steps_owner
  ON roadmap_steps (owner_id, roadmap_id, number);

-- What is known of the works that a paper cites, and how much they matter in their field. A row comes when the reader
-- taps a reference or asks for the stars.
CREATE TABLE IF NOT EXISTS paper_references (
  owner_id TEXT NOT NULL,
  paper_id TEXT NOT NULL,
  -- Made from the printed entry, so it stays the same when the paper is read again
  ref_key TEXT NOT NULL,
  -- 'doi:…', 'arxiv:…' or 'pmid:…', which can be known before anything else is
  work_id TEXT,
  -- Its record in the archives. Empty when they don't have it, and before they were asked.
  work_json TEXT,
  -- When the archives were asked for its record, and for its abstract and an open copy
  looked_at INTEGER,
  detailed_at INTEGER,
  -- 0, 1 or 2 for how much it matters in its field, empty before that was asked
  stars INTEGER,
  why TEXT,
  -- The model that gave the stars, or 'counts' when they go by citations alone
  rated_by TEXT,
  PRIMARY KEY (owner_id, paper_id, ref_key)
);

CREATE INDEX IF NOT EXISTS idx_paper_references_work
  ON paper_references (owner_id, work_id);

-- Which references of a paper cite each other, and the order in which they are worth reading
CREATE TABLE IF NOT EXISTS reference_maps (
  paper_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  -- [[citing, cited], …] by the keys of the references. Empty before the archives were asked.
  links_json TEXT,
  -- [{key, why}, …], the most important first. Empty before the reader asked for it.
  order_json TEXT,
  -- The model that gave the order, or 'counts' when it goes by what can be counted
  ranked_by TEXT,
  updated_at INTEGER NOT NULL
);

-- The references that the reader picked to read
CREATE TABLE IF NOT EXISTS reference_picks (
  owner_id TEXT NOT NULL,
  paper_id TEXT NOT NULL,
  ref_key TEXT NOT NULL,
  -- Its place in the list, from 0, and the entry as it is printed
  place INTEGER NOT NULL,
  entry TEXT NOT NULL,
  -- 1 or 0 when the reader said whether they have read it. Empty when its shelf tells.
  done INTEGER,
  picked_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, paper_id, ref_key)
);

-- Questions and the answers they got, asked about one paper or across one project.
CREATE TABLE IF NOT EXISTS exchanges (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  -- The language model that answered
  model TEXT NOT NULL DEFAULT '',
  paper_id TEXT,
  project_id TEXT,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  -- The passage of the paper that was open, and its text
  segment_index INTEGER,
  place_label TEXT,
  quote TEXT NOT NULL DEFAULT '',
  -- What the answer cites
  sources_json TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_exchanges_owner_paper
  ON exchanges (owner_id, paper_id, created_at);

CREATE INDEX IF NOT EXISTS idx_exchanges_owner_project
  ON exchanges (owner_id, project_id, created_at);

-- The folder of each project in the notes repository, which wrangler.toml names. It keeps its name when the
-- project gets another, since coding agents look for it there.
CREATE TABLE IF NOT EXISTS git_folders (
  project_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  folder TEXT NOT NULL UNIQUE,
  -- The repository, branch and place that the last send went to
  target TEXT NOT NULL DEFAULT '',
  -- The project's updated_at that the folder has, and when it got it
  synced_change INTEGER NOT NULL DEFAULT 0,
  synced_at INTEGER NOT NULL DEFAULT 0,
  -- When the last try began, and what went wrong
  tried_at INTEGER NOT NULL DEFAULT 0,
  error TEXT NOT NULL DEFAULT ''
);

-- Files uploaded by hand, as they were. The bytes are in KV.
CREATE TABLE IF NOT EXISTS paper_files (
  paper_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- Voice calls about a paper. body_json holds the turns, the background findings and the summary.
CREATE TABLE IF NOT EXISTS calls (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  paper_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  body_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_calls_owner_paper
  ON calls (owner_id, paper_id, started_at);
